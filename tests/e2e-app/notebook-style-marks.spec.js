// Live-Stilmarkierungen im Notebook-Editor gegen die ECHTE App
// (docs/notebook-editor.md «Stilmarkierungen»).
//
// Warum E2E: die harten Anforderungen hängen an der Highlight-API, echter
// Tastatur und der Save-Pipeline — Markierungen nie im gespeicherten HTML, nie
// im Editor-DOM, Tippen über die entprellte Neuberechnung ohne Caret-Sprung.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { EDIT_SEL, enterNotebookEdit, seedCaret, readHtml } = require('./_helpers/notebook');

const LONG = 'Er ging am Morgen durch die Stadt und sah die Häuser und die Bäume und die Menschen, die an ihm vorbei zur Arbeit eilten, während er an nichts dachte und einfach weiterging.';

async function arm(page, prefs = {}) {
  await page.evaluate((prefs) => {
    const shell = window.Alpine.store('shell');
    shell.styleMarks = {
      ...shell.styleMarks, enabled: true, sentenceMax: 20, repWindow: 50,
      cats: { filler: true, weak: true, long: true, repeat: true },
      ...prefs,
    };
  }, prefs);
}

const hlSize = (page, name) => page.evaluate((n) => (CSS.highlights.get(n)?.size ?? 0), name);
const hlTexts = (page, name) => page.evaluate((n) => [...(CSS.highlights.get(n) || [])].map(r => r.toString()), name);

async function serverHtml(page) {
  return page.evaluate(async () => {
    const srv = await (await fetch(`/content/pages/${window.__app.currentPage.id}?__fresh=1`)).json();
    return srv.html;
  });
}

test.describe('Notebook — Stilmarkierungen', () => {
  let pageId = null;
  test.afterEach(async ({ page }) => {
    if (pageId) await page.evaluate((pid) => window.__app.deletePageById(pid, { confirm: false }), pageId).catch(() => {});
    pageId = null;
  });

  test('markiert Füllwort, langen Satz und Wiederholung — nichts davon im Editor-DOM oder im gespeicherten HTML', async ({ page }) => {
    pageId = await enterNotebookEdit(page, { freshPage: 'Stil', onCreated: (id) => { pageId = id; } });
    const html = `<p>Das war eigentlich klar. Der Garten lag still, im Garten blühte nichts.</p><p>${LONG}</p>`;
    await seedCaret(page, html, 'p', 'end');
    await arm(page);
    await expect.poll(() => hlTexts(page, 'style-filler')).toContain('eigentlich');
    expect(await hlTexts(page, 'style-repeat')).toEqual(['Garten', 'Garten']);
    expect(await hlSize(page, 'style-long')).toBe(1);

    // Kein Leck in den Editor-DOM …
    expect(await readHtml(page)).toBe(html);
    // … und keins in die Save-Pipeline.
    await page.keyboard.type(' Ende.');
    await page.evaluate(() => window.__app.quickSave());
    const saved = await serverHtml(page);
    expect(saved).toContain('eigentlich klar');
    expect(saved).not.toMatch(/style-|highlight/);
    expect(await readHtml(page)).toBe(html.replace('nichts.</p>', 'nichts. Ende.</p>'));
  });

  test('Tippen über die Neuberechnung: kein Caret-Sprung, Text bleibt zusammenhängend', async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, `<p>Er war wirklich müde.</p><p id="z">${LONG}</p>`, '#z', 'end');
    await arm(page);
    await expect.poll(() => hlSize(page, 'style-long')).toBe(1);
    for (const chunk of [' Dann', ' kam', ' eigentlich', ' nichts', ' mehr.']) {
      await page.keyboard.type(chunk);
      await page.waitForTimeout(550); // länger als die Entprellung (400 ms) → Neuberechnung dazwischen
    }
    expect(await readHtml(page)).toContain(`${LONG} Dann kam eigentlich nichts mehr.</p>`);
    const caret = await page.evaluate((s) => {
      const sel = getSelection();
      const z = document.querySelector(`${s} #z`);
      return { inZ: z.contains(sel.anchorNode), atEnd: sel.anchorOffset === sel.anchorNode.nodeValue?.length };
    }, EDIT_SEL);
    expect(caret).toEqual({ inZ: true, atEnd: true });
    await expect.poll(() => hlTexts(page, 'style-filler')).toEqual(['wirklich', 'einfach', 'eigentlich']);
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('Tippen blendet die Marken des Absatzes nicht aus — nur die am Caret entfällt', async ({ page }) => {
    await enterNotebookEdit(page);
    // Ein langer Absatz wie im Manuskript: Marken vorn, getippt wird am Ende.
    await seedCaret(page, `<p id="z">Das war eigentlich klar. Der Garten lag still, im Garten blühte nichts. ${LONG} Am Ende stand er wirklich</p>`, '#z', 'end');
    await arm(page);
    await expect.poll(() => hlTexts(page, 'style-filler')).toEqual(['eigentlich', 'einfach', 'wirklich']);
    expect(await hlTexts(page, 'style-repeat')).toEqual(['Garten', 'Garten']);
    expect(await hlSize(page, 'style-long')).toBe(1);

    // Direkt nach dem Tastendruck, vor der Entprellung: das Wort am Caret
    // («wirklich», wird gerade weitergetippt) verliert die Marke, der Rest bleibt.
    await page.keyboard.type('x');
    expect(await hlTexts(page, 'style-filler')).toEqual(['eigentlich', 'einfach']);
    expect(await hlTexts(page, 'style-repeat')).toEqual(['Garten', 'Garten']);
    expect(await hlSize(page, 'style-long')).toBe(1);

    // Neuberechnung danach: «wirklichx» ist kein Füllwort.
    await page.waitForTimeout(550);
    expect(await hlTexts(page, 'style-filler')).toEqual(['eigentlich', 'einfach']);
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('Wiederholung nach Grundform (Lexikon nachgeladen) und ohne Namen aus dem Benutzer-Wörterbuch', async ({ page }) => {
    const word = 'Gwunderbach';
    await enterNotebookEdit(page);
    await page.evaluate(async (w) => {
      await fetch('/dictionary', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ word: w, bookId: 0, lang: '*' }) });
      window.dispatchEvent(new CustomEvent('user-dictionary:changed'));
    }, word);
    try {
      // «ging»/«gegangen» = gehen, «Hauses»/«Haus» = Haus; «Gwunderbachs» ist
      // Genitiv eines Wörterbuch-Namens und keine Wiederholung.
      await seedCaret(page, `<p>Er ging zum Haus. ${word} stand vor dem Tor des Hauses. ${word}s Hund war gegangen.</p>`, 'p', 'end');
      await arm(page, { cats: { filler: false, weak: false, long: false, repeat: true } });
      await expect.poll(() => hlTexts(page, 'style-repeat'), { timeout: 15000 }).toEqual(['ging', 'Haus', 'Hauses', 'gegangen']);
      // Das Lexikon liegt unter vendor/ (Vendor-Cache des Service Workers).
      expect(await page.evaluate(async () => (await fetch('/vendor/german-pos-dict-1.2.4.dict', { method: 'HEAD' })).status)).toBe(200);
    } finally {
      await page.evaluate(async (w) => {
        await fetch('/dictionary', { method: 'DELETE', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ word: w, bookId: 0, lang: '*' }) });
        window.__app.cancelEdit();
      }, word);
    }
  });

  test('Abschalten leert alle Marken und meldet leere Blöcke; Kategorie einzeln aus', async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, '<p>Das war eigentlich wirklich klar.</p>', 'p', 'end');
    await arm(page);
    await expect.poll(() => hlSize(page, 'style-filler')).toBe(2);

    await arm(page, { cats: { filler: false, weak: true, long: true, repeat: true } });
    await expect.poll(() => hlSize(page, 'style-filler')).toBe(0);
    // «wirklich» ist auch Adverb — ohne Füllwort-Kategorie zeigt es die Marke
    // der Kategorie Adverb & Passiv.
    await expect.poll(() => hlTexts(page, 'style-weak')).toContain('wirklich');

    const empty = page.evaluate(() => new Promise((res) => {
      window.addEventListener('style-marks:updated', (e) => { if (e.detail.blocks.length === 0) res(true); });
    }));
    await arm(page, { enabled: false });
    expect(await empty).toBe(true);
    await expect.poll(() => hlSize(page, 'style-weak')).toBe(0);
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('Tooltip: Maus auf der Marke und Tastaturweg «Markierung am Cursor»', async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, '<p>Das war eigentlich klar.</p>', 'p', 'end');
    await arm(page);
    await expect.poll(() => hlSize(page, 'style-filler')).toBe(1);
    const r = await page.evaluate(() => {
      const b = [...CSS.highlights.get('style-filler')][0].getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    });
    await page.mouse.move(r.x, r.y);
    const tip = page.locator('.style-tip');
    await expect(tip).toBeVisible();
    await expect(tip).toContainText('eigentlich');
    await page.keyboard.press('Escape');
    await expect(tip).toBeHidden();

    // Caret in das Wort setzen und über das Ansicht-Menü öffnen.
    await page.mouse.move(0, 0);
    await page.evaluate((s) => {
      const t = document.querySelector(`${s} p`).firstChild;
      const i = t.nodeValue.indexOf('eigentlich') + 3;
      getSelection().setBaseAndExtent(t, i, t, i);
    }, EDIT_SEL);
    await page.evaluate(() => window.__app.styleMarksTipAtCaret());
    await expect(tip).toBeVisible();
    await expect(tip.locator('button')).toHaveCount(2); // Alternative + Kategorie ausblenden
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('Tooltip: Weg von der Marke zum Tooltip schliesst nicht, zurück aufs Wort bleibt er offen', async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, '<p>Das war eigentlich klar und deutlich zu sehen.</p><p>Danach folgt ein zweiter Absatz ohne Marken.</p>', 'p', 'end');
    await arm(page, { cats: { filler: true, weak: false, long: false, repeat: false } });
    await expect.poll(() => hlTexts(page, 'style-filler')).toEqual(['eigentlich']);
    const w = await page.evaluate(() => {
      const b = [...CSS.highlights.get('style-filler')][0].getBoundingClientRect();
      return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), right: b.right };
    });
    const tip = page.locator('.style-tip');
    await page.mouse.move(w.x, w.y);
    await expect(tip).toBeVisible();

    // Langsam (1 px je Schritt) senkrecht hinunter in den Tooltip: die Lücke
    // zwischen Wort und Tooltip darf ihn nicht schliessen.
    const tb = await tip.boundingBox();
    for (let y = w.y; y <= Math.round(tb.y) + 10; y++) await page.mouse.move(w.x, y);
    await page.waitForTimeout(400);
    await expect(tip).toBeVisible();

    // Vom Tooltip direkt zurück aufs selbe Wort: bleibt offen.
    await page.mouse.move(w.x, w.y);
    await page.waitForTimeout(600);
    await expect(tip).toBeVisible();

    // Auf unmarkierten Text: geht (nach kurzer Schonfrist) zu.
    await page.mouse.move(w.right + 40, w.y);
    await expect(tip).toBeHidden();
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('Tooltip: Hover öffnet nichts, solange Synonyme oder LanguageTool offen sind', async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, '<p>Das war eigentlich klar und deutlich zu sehen.</p>', 'p', 'end');
    await arm(page, { cats: { filler: true, weak: false, long: false, repeat: false } });
    await expect.poll(() => hlTexts(page, 'style-filler')).toEqual(['eigentlich']);
    const w = await page.evaluate(() => {
      const b = [...CSS.highlights.get('style-filler')][0].getBoundingClientRect();
      return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), right: b.right };
    });
    const tip = page.locator('.style-tip');
    const hover = async () => {
      await page.mouse.move(w.right + 40, w.y);
      await page.mouse.move(w.x, w.y);
      await page.waitForTimeout(600);
    };

    // Synonym-Picker offen (Root-Flag, wie editorSynonymeCard es spiegelt).
    await page.evaluate(() => { window.__app._synonymPickerOpen = true; });
    await hover();
    await expect(tip).toBeHidden();
    await page.evaluate(() => { window.__app._synonymPickerOpen = false; });

    // LanguageTool-Popover im DOM (hängt nur, solange es offen ist).
    await page.evaluate(() => {
      const el = document.createElement('div');
      el.className = 'lt-popover';
      el.id = 'test-lt-popover';
      document.body.appendChild(el);
    });
    await hover();
    await expect(tip).toBeHidden();
    await page.evaluate(() => document.getElementById('test-lt-popover').remove());

    // Nichts mehr offen: Hover öffnet wieder.
    await hover();
    await expect(tip).toBeVisible();
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('Vier Kategorien: Adverb und Passiv teilen Marke und Schalter, Tooltip nennt die Regel', async ({ page }) => {
    await enterNotebookEdit(page);
    expect(await page.evaluate(() => window.__app.styleMarkKinds())).toEqual(['filler', 'weak', 'long', 'repeat']);
    await seedCaret(page, '<p>Er ging langsam. Das Haus wurde verkauft.</p>', 'p', 'end');
    await arm(page, { cats: { filler: false, weak: true, long: false, repeat: false } });
    await expect.poll(() => hlTexts(page, 'style-weak')).toEqual(['langsam', 'wurde']);
    expect(await page.evaluate(() => CSS.highlights.has('style-adverb') || CSS.highlights.has('style-passive'))).toBe(false);

    await page.mouse.move(0, 0);
    await page.evaluate((s) => {
      const t = document.querySelector(`${s} p`).firstChild;
      const i = t.nodeValue.indexOf('wurde') + 2;
      getSelection().setBaseAndExtent(t, i, t, i);
    }, EDIT_SEL);
    await page.evaluate(() => window.__app.styleMarksTipAtCaret());
    const tip = page.locator('.style-tip');
    await expect(tip).toBeVisible();
    await expect(tip).toHaveClass(/style-tip--weak/);
    await expect(tip.locator('.style-tip__kind')).toHaveText(await page.evaluate(() => window.__app.t('styleMarks.kind.weak')));
    await expect(tip.locator('.style-tip__text')).toHaveText(await page.evaluate(() => window.__app.t('styleMarks.tip.passive', { word: 'wurde' })));
    await expect(tip.locator('button')).toHaveCount(1); // Passiv: keine Alternative

    // Alte Einzelschalter: beide aus → Kategorie aus.
    await page.keyboard.press('Escape');
    await page.evaluate(async () => {
      const { normalizeStyleMarkPrefs } = await import('/js/shared/style-analysis.js');
      const shell = window.Alpine.store('shell');
      shell.styleMarks = normalizeStyleMarkPrefs({ ...shell.styleMarks, cats: { filler: false, long: false, repeat: false, adverb: false, passive: false } });
    });
    await expect.poll(() => hlSize(page, 'style-weak')).toBe(0);
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  // Tooltip am Wort `word` per Tastaturweg öffnen.
  async function tipAt(page, word) {
    await page.mouse.move(0, 0);
    await page.evaluate(([s, w]) => {
      const t = document.querySelector(`${s} p`).firstChild;
      const i = t.nodeValue.indexOf(w) + 2;
      getSelection().setBaseAndExtent(t, i, t, i);
    }, [EDIT_SEL, word]);
    await page.evaluate(() => window.__app.styleMarksTipAtCaret());
    const tip = page.locator('.style-tip');
    await expect(tip).toBeVisible();
    return tip;
  }

  test('Aktionen je Kategorie: Füllwort entfernen (Satzanfang, Undo), Wiederholung öffnet den Picker direkt', async ({ page }) => {
    await page.route('**/openthesaurus/synonyms?*', (route) => route.fulfill({ json: { synonyme: [{ wort: 'Park' }], disabled: false } }));
    await page.route('**/jobs/synonym', (route) => route.fulfill({ json: { jobId: 'syn-sm' } }));
    await page.route('**/jobs/syn-sm', (route) => route.fulfill({
      json: { id: 'syn-sm', type: 'synonym', status: 'done', progress: 100, result: { synonyme: [], model: 'mock' } },
    }));
    await enterNotebookEdit(page);
    const html = '<p>Eigentlich lag der Garten still, im Garten blühte nichts.</p>';
    await seedCaret(page, html, 'p', 'end');
    await arm(page, { cats: { filler: true, weak: false, long: false, repeat: true } });
    await expect.poll(() => hlTexts(page, 'style-filler')).toEqual(['Eigentlich']);

    // Füllwort: nur «Entfernen» + «Kategorie ausblenden».
    let tip = await tipAt(page, 'Eigentlich');
    await expect(tip.locator('[data-action="synonyms"]')).toHaveCount(0);
    await tip.locator('[data-action="remove"]').click();
    await expect(tip).toBeHidden();
    expect(await readHtml(page)).toBe('<p>Lag der Garten still, im Garten blühte nichts.</p>');

    // Eigener Undo-Schritt: der Editor-Stack holt das Wort zurück.
    await page.evaluate(() => window.__app.notebookUndo());
    await expect.poll(() => readHtml(page)).toBe(html);

    // Wiederholung: nur «Synonyme», der Picker lädt ohne Zwischenmenü.
    await expect.poll(() => hlTexts(page, 'style-repeat')).toEqual(['Garten', 'Garten']);
    tip = await tipAt(page, 'Garten');
    await expect(tip.locator('[data-action="remove"]')).toHaveCount(0);
    await tip.locator('[data-action="synonyms"]').click();
    await expect(page.locator('.synonym-menu')).toBeHidden();
    await expect(page.locator('.synonym-picker')).toBeVisible();
    await expect(page.locator('.synonym-picker .synonym-word').first()).toHaveText('Park');
    await page.keyboard.press('Escape');
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('Adverb: «Entfernen» und «Synonyme»; vor Satzzeichen fällt das Leerzeichen davor', async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, '<p>Er ging langsam.</p>', 'p', 'end');
    await arm(page, { cats: { filler: false, weak: true, long: false, repeat: false } });
    await expect.poll(() => hlTexts(page, 'style-weak')).toEqual(['langsam']);
    const tip = await tipAt(page, 'langsam');
    await expect(tip.locator('[data-action="synonyms"]')).toHaveCount(1);
    await tip.locator('[data-action="remove"]').click();
    expect(await readHtml(page)).toBe('<p>Er ging.</p>');
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });
});
