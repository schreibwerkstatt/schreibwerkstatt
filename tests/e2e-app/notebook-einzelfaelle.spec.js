// Einzelfaelle aus «notebook-*», je Thema ein describe: zusammen in einer Datei, weil sie
// sich so einen App-Start teilen (_helpers/warm-app).
const { test, expect } = require('./_helpers/warm-app');
const { bootSeededBook, serverHtml, setBuchtyp } = require('./_helpers/app');
const { EDIT_SEL, openPageInEdit, enterNotebookEdit, discardEdit } = require('./_helpers/notebook');

test.describe('notebook-img-placeholder', () => {
  // Bildplatzhalter im NOTEBOOK-Editor, gegen die ECHTE App.
  //
  // WARUM DIESE SCHICHT: das Slash-Menü ist buchtyp-gegatet (journalismus/blog),
  // der Block ist atomar (`contenteditable="false"`, von Chromium ausgewertet), und
  // die Persistenz-Zusage braucht den echten Save-Pfad mit Server-Cleaner.
  //
  // Geprüft:
  //   1. Im Roman fehlt der Slash-Eintrag, im Blog ist er da.
  //   2. Einfügen über die Rückfrage setzt einen atomaren, sichtbar gerahmten Block.
  //   3. Gespeichert wird `<p class="img-placeholder">` ohne `contenteditable`.
  //   4. Wieder öffnen erzeugt keine Scheinänderung; Klick → Rückfrage ändert den Text.

  const PH_SEL = `${EDIT_SEL} p.img-placeholder`;
  // Die Smoke-DB lebt über den ganzen Lauf (auch über Retries): eindeutiger Text
  // je Lauf, Locator nur auf genau diesen Block.
  const TEXT = `Grafik Wertstrom ${Date.now()}`;
  const EDITED = `Foto Team ${Date.now()}`;

  async function slashKeys(page) {
    return page.evaluate(() => {
      const card = window.Alpine.$data(document.querySelector('[x-data="editorToolbarCard"]'));
      card._slashLabels = null;
      card._slashFilterCache = null;
      card.slashQuery = '';
      return card.slashItems().map(it => it.key);
    });
  }

  test('Bildplatzhalter: nur im Blog, atomar, gespeichert ohne Editor-Attribut', async ({ page }) => {
    await bootSeededBook(page);
    const prev = await page.evaluate(() => window.__app.currentBuchtyp?.() || 'roman');
    // Abschnitt 3 teilen sich viele Specs desselben Shards: der atomare Platzhalter
    // am Ende darf nicht liegen bleiben (wer danach ans Textende tippt, träfe ihn).
    let original = null;
    try {
      await setBuchtyp(page, 'roman');
      await openPageInEdit(page, 3);
      original = await page.evaluate(async () => {
        const id = window.__app.currentPage.id;
        const cur = await (await fetch(`/content/pages/${id}?__fresh=1`)).json();
        return { id, html: cur.html };
      });
      expect(await slashKeys(page)).not.toContain('bildplatzhalter');

      await setBuchtyp(page, 'blog');
      expect(await slashKeys(page)).toContain('bildplatzhalter');

      // Einfügen auf einem leeren angehängten Absatz, Rückfrage beantwortet.
      await page.evaluate(async (t) => {
        const editEl = document.querySelector('#editor-card .page-content-view--editing');
        editEl.insertAdjacentHTML('beforeend', '<p><br></p>');
        const block = editEl.lastElementChild;
        window.__app.appPrompt = async () => t;
        const card = window.Alpine.$data(document.querySelector('[x-data="editorToolbarCard"]'));
        await card.insertImgPlaceholder(block);
      }, TEXT);
      const shape = await page.evaluate(({ sel, t }) => {
        const el = [...document.querySelectorAll(sel)].find(e => e.textContent === t);
        if (!el) return null;
        const cs = getComputedStyle(el);
        return { text: el.textContent, editable: el.getAttribute('contenteditable'), border: cs.borderTopStyle };
      }, { sel: PH_SEL, t: TEXT });
      expect(shape).toEqual({ text: TEXT, editable: 'false', border: 'dashed' });

      await page.evaluate(async () => { await window.__app.saveEdit(); });
      await page.waitForFunction(() => window.__app.editMode === false, null, { timeout: 15000 });
      const stored = await serverHtml(page);
      expect(stored).toMatch(new RegExp(`<p\\b[^>]*class="img-placeholder"[^>]*>${TEXT}</p>`));
      expect(stored).not.toContain('contenteditable');

      // Wieder öffnen: keine Scheinänderung; Klick öffnet die Rückfrage.
      await page.evaluate(() => window.__app.startEdit());
      const ph = page.locator(PH_SEL, { hasText: TEXT });
      await ph.waitFor({ timeout: 15000 });
      expect(await page.evaluate(() => window.__app.editDirty === true)).toBe(false);
      await page.evaluate((t) => { window.__app.appPrompt = async () => t; }, EDITED);
      await ph.click();
      await expect(page.locator(PH_SEL, { hasText: EDITED })).toHaveCount(1);
      expect(await page.evaluate(() => window.__app.editDirty === true)).toBe(true);
      await page.evaluate(async () => { await window.__app.saveEdit(); });
      await page.waitForFunction(() => window.__app.editMode === false, null, { timeout: 15000 });
      expect(await serverHtml(page)).toContain(EDITED);
    } finally {
      if (original) {
        await page.evaluate(async () => {
          if (window.__app.editMode) await window.__app.cancelEdit();
        }).catch(() => {});
        await page.evaluate(async ({ id, html }) => {
          const cur = await (await fetch(`/content/pages/${id}?__fresh=1`)).json();
          if (cur.html === html) return;
          await fetch(`/content/pages/${id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ html, expected_updated_at: cur.updated_at }),
          });
        }, original);
      }
      await setBuchtyp(page, prev);
    }
  });
});

test.describe('notebook-marks-empty-paragraph', () => {
  // Regression: Steuerzeichen-Anzeige (pageEditorShowMarks) im Notebook-Editor.
  // Ein leerer Absatz (<p><br></p>) — typisch am Ende eines Gedichts — darf NICHT
  // doppelt hoch werden: die ¶-Marke darf nicht via CSS-::after hinter den <br>
  // auf eine Phantom-Zweitzeile rutschen (entkoppelt die sichtbare Marke vom
  // Caret-Slot → leerer Absatz wirkt unklickbar). Stattdessen lässt CSS Blöcke mit
  // direktem <br> aus (`:not(:has(> br))`) und das Overlay (format-marks.js)
  // zeichnet die ¶ gemessen auf der richtigen Zeile. Siehe
  // public/css/page/page-view.css + public/js/editor/notebook/format-marks.js.

  const HTML =
    '<p>Klartext-Absatz</p>' +
    '<p>Weich<br>umbruch</p>' +
    '<p>Trailing<br></p>' +
    '<div class="poem">' +
      '<p>Ich liebe dich\nWeil so muss es sein</p>' +
      '<p>Aber anders nicht.\nVergeiss mein nicht</p>' +
      '<p><br></p>' +
    '</div>';

  test('Fix: leerer Absatz im Gedicht ist einzeilig, markiert + klickbar', async ({ page }) => {
    await enterNotebookEdit(page);

    await page.evaluate(({ sel, html }) => {
      const root = document.querySelector(sel);
      root.innerHTML = html;
      window.__app.pageEditorShowMarks = false;
      window.__notebookCard.togglePageEditorShowMarks(); // → an, installiert Overlay
      window.__notebookCard._renderFormatMarks();
    }, { sel: EDIT_SEL, html: HTML });
    await page.waitForTimeout(120);

    const data = await page.evaluate((sel) => {
      const root = document.querySelector(sel);
      const lineH = parseFloat(getComputedStyle(root).lineHeight) || 24;
      const poem = root.querySelector('.poem');
      const emptyP = poem.lastElementChild;
      const plain = root.querySelector('p'); // erster: Klartext (kein <br>)
      const layer = root.parentElement.querySelector('.page-editor-marks-layer');
      const pilcrows = [...layer.querySelectorAll('.format-mark--pilcrow')];
      const emptyRect = emptyP.getBoundingClientRect();
      // Pilcrow, der auf der leeren <p>-Zeile sitzt (top ~ emptyP.top).
      const onEmpty = pilcrows.some((m) => {
        const r = m.getBoundingClientRect();
        return Math.abs(r.top - emptyRect.top) < lineH;
      });
      return {
        lineH: Math.round(lineH),
        emptyP_h: Math.round(emptyRect.height),
        emptyP_html: emptyP.outerHTML,
        plainHasCssMark: !!plain && !/<br/.test(plain.innerHTML), // CSS ::after greift
        pilcrowCount: pilcrows.length,
        pilcrowOnEmptyLine: onEmpty,
      };
    }, EDIT_SEL);
    console.log('\n=== FIX CHECK ===\n' + JSON.stringify(data, null, 2));

    // 1) Leerer Absatz ist wieder EINZEILIG (vorher ~2× lineHeight wegen Phantom-Zeile).
    expect(data.emptyP_h).toBeLessThan(Math.round(data.lineH * 1.6));
    // 2) Overlay markiert die <br>-Blöcke: leerer <p>, Weichumbruch, Trailing-<br> → 3.
    expect(data.pilcrowCount).toBe(3);
    // 3) Eine ¶-Marke sitzt auf der Zeile des leeren Absatzes.
    expect(data.pilcrowOnEmptyLine).toBe(true);

    // 4) Klick auf den leeren Absatz platziert den Caret darin.
    const er = await page.evaluate((sel) => {
      const r = document.querySelector(sel).querySelector('.poem').lastElementChild.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    }, EDIT_SEL);
    await page.mouse.click(er.x, er.y);
    await page.waitForTimeout(50);
    const caretOk = await page.evaluate((sel) => {
      const root = document.querySelector(sel);
      const s = getSelection();
      if (!s || !s.rangeCount) return false;
      const el = s.anchorNode && s.anchorNode.nodeType === 3 ? s.anchorNode.parentElement : s.anchorNode;
      return !!(el && el.closest && el.closest('.poem') && el.tagName === 'P' && !el.textContent.trim());
    }, EDIT_SEL);
    expect(caretOk).toBe(true);

    // 5) Backspace entfernt den leeren Absatz aus dem Gedicht.
    await page.keyboard.press('Backspace');
    await page.waitForTimeout(50);
    const afterBs = await page.evaluate((sel) => document.querySelector(sel).querySelector('.poem').lastElementChild.outerHTML, EDIT_SEL);
    console.log('Poem-Ende nach Backspace:', afterBs);
    expect(afterBs).not.toContain('<br>');
  });
});

test.describe('notebook-merge-caret', () => {
  // Notebook-Editor: ein stiller Block-Merge (Pre-Save-Check im Autosave) laesst
  // den Caret in seinem Absatz stehen, statt ihn an den Seitenanfang zu werfen.
  //
  // Warum gegen die ECHTE App: Caret und Selection gibt es nur im Browser
  // (linkedom kennt kein Range#setStart), und der Merge-Pfad haengt am echten
  // OCC-Guard des Servers. Der Remote-Save setzt einen NEUEN Absatz vor alles —
  // ein globaler Text-Offset (edit-history.js#captureCaretOffset) landete danach
  // im falschen Block; nur der Block-Anker (shared/block-caret.js) haelt.

  // Geteilte App: Ungespeichertes verwerfen, sonst bekommt es der naechste Test.
  test.afterEach(async ({ page }) => { await discardEdit(page); });

  const OTHER_DEVICE = '0b5e8c1e-1111-4222-8333-444455556667';

  // Caret in den letzten Absatz, 3 Zeichen nach dessen Anfang.
  async function caretIntoLastBlock(page) {
    await page.locator(EDIT_SEL).click();
    await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      const block = el.lastElementChild;
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      const t = walker.nextNode();
      const r = document.createRange();
      r.setStart(t, 3);
      r.collapse(true);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
    }, EDIT_SEL);
  }

  // Block-bid + Text-Offset im Block, wo der Caret gerade steht.
  async function caretPos(page) {
    return page.evaluate((sel) => {
      const el = document.querySelector(sel);
      const s = getSelection();
      if (!s.rangeCount) return null;
      const r = s.getRangeAt(0);
      let b = r.startContainer;
      while (b && b.parentNode !== el) b = b.parentNode;
      if (!b) return null;
      const pre = r.cloneRange();
      pre.selectNodeContents(b);
      pre.setEnd(r.startContainer, r.startOffset);
      return { bid: b.getAttribute('data-bid'), offset: pre.toString().length, text: b.textContent };
    }, EDIT_SEL);
  }

  test('Stiller Auto-Merge im Autosave: Caret bleibt im eigenen Absatz an derselben Stelle', async ({ page }) => {
    await openPageInEdit(page, 2, { boot: true });
    await caretIntoLastBlock(page);
    await page.keyboard.type('XY');
    const before = await caretPos(page);
    expect(before?.bid).toBeTruthy();
    expect(before.offset).toBe(5);

    // Zweites Geraet setzt einen neuen Absatz an den Seitenanfang.
    const status = await page.evaluate(async (device) => {
      const p = window.__app.currentPage;
      const cur = await (await fetch(`/content/pages/${p.id}?__fresh=1`)).json();
      const r = await fetch(`/content/pages/${p.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          html: `<p>REMOTE_CARETPROBE ganz neuer Absatz vorne</p>${cur.html}`,
          device_id: device, expected_updated_at: cur.updated_at,
        }),
      });
      return r.status;
    }, OTHER_DEVICE);
    expect(status).toBe(200);

    await page.evaluate(() => window.__app.quickSave());

    const editorText = await page.locator(EDIT_SEL).innerText();
    expect(editorText).toContain('REMOTE_CARETPROBE');
    const after = await caretPos(page);
    expect(after).toEqual(before);

    // Weitertippen landet an derselben Stelle, nicht am Seitenanfang.
    await page.keyboard.type('Z');
    const final = await caretPos(page);
    expect(final.bid).toBe(before.bid);
    expect(final.text.slice(0, 6)).toBe(before.text.slice(0, 5) + 'Z');
  });

  // Der stille Merge hebt den Undo-Verlauf auf den Remote-Stand
  // (shared/history-rebase.js), statt ihn zu verwerfen: Strg+Z nimmt danach das
  // eigene Getippte zurück, den Remote-Absatz aber nie.
  test('Stiller Auto-Merge: Strg+Z nimmt nur das eigene Getippte zurück, der Remote-Absatz bleibt', async ({ page }) => {
    await openPageInEdit(page, 2, { boot: true });
    await caretIntoLastBlock(page);
    await page.keyboard.type('UNDOPROBE');

    const status = await page.evaluate(async (device) => {
      const p = window.__app.currentPage;
      const cur = await (await fetch(`/content/pages/${p.id}?__fresh=1`)).json();
      const r = await fetch(`/content/pages/${p.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          html: `<p>REMOTE_UNDOPROBE vorne</p>${cur.html}`,
          device_id: device, expected_updated_at: cur.updated_at,
        }),
      });
      return r.status;
    }, OTHER_DEVICE);
    expect(status).toBe(200);

    await page.evaluate(() => window.__app.quickSave());
    await expect(page.locator(EDIT_SEL)).toContainText('REMOTE_UNDOPROBE');
    expect(await page.evaluate(() => window.__app.notebookCanUndo())).toBe(true);

    await page.keyboard.press('Control+z');
    await expect(page.locator(EDIT_SEL)).toContainText('REMOTE_UNDOPROBE vorne');
    const text = await page.locator(EDIT_SEL).innerText();
    expect(text.replace('REMOTE_UNDOPROBE', '')).not.toContain('UNDOPROBE');
  });
});
