// Notebook-Editor (Einzelseiten-Edit-Modus) gegen die ECHTE App: Einstieg in den
// Edit-Modus und Lese-Helfer, die die Notebook-Specs teilen.
//
// SSoT hier, nicht je Spec kopiert: die Einstiegs-Sequenz haengt an Root-Details
// (`selectPage`, `showEditorCard`, `startEdit`), die sich beim Refactoring
// verschieben — dann bricht eine Stelle, nicht jede Spec.

const { expect } = require('@playwright/test');
const { bootApp, selectSeededBook } = require('./app');

const EDIT_SEL = '#editor-card .page-content-view--editing';

// Editor-Karte offen und im Edit-Modus.
async function startEditMode(page) {
  await page.waitForFunction(() => window.__app.showEditorCard === true, null, { timeout: 15000 });
  await page.evaluate(() => window.__app.startEdit());
  await page.waitForSelector(EDIT_SEL, { timeout: 15000 });
}

// Booten, Seed-Buch waehlen, Abschnitt oeffnen, Edit-Modus.
//
// Ohne `freshPage` der erste geseedete Abschnitt (Specs, die nur DOM-Zustand
// pruefen und nichts speichern). Mit `freshPage: '<Name>'` ein eigens angelegter
// Abschnitt mit `<p>Start.</p>`: fuer Faelle, die speichern — den geseedeten
// Abschnitt 1 teilen sich die Specs, die im selben Shard danach laufen. Liefert
// dann dessen id; abraeumen ist Sache des Aufrufers (`deletePageById`).
// `onCreated(id)` meldet die id, sobald der Abschnitt existiert — vor dem
// Edit-Modus, damit das Aufraeumen auch greift, wenn der Edit-Modus scheitert.
async function enterNotebookEdit(page, { freshPage = null, onCreated = null } = {}) {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  let pageId = null;
  if (freshPage) {
    pageId = await page.evaluate(async ({ bid, name }) => {
      const { contentRepo } = await import('/js/repo/content.js');
      const created = await contentRepo.createPage({ book_id: parseInt(bid, 10), name, html: '<p>Start.</p>' });
      await window.__app.loadPages();
      await window.__app.selectPage(window.Alpine.store('nav').pages.find((x) => x.id === created.id));
      return created.id;
    }, { bid: bookId, name: freshPage });
    if (onCreated) onCreated(pageId);
  } else {
    await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[0]); });
  }
  await startEditMode(page);
  await page.waitForTimeout(300);
  return pageId;
}

// Edit-Modus verlassen, Ungespeichertes verwerfen. `cancelEdit()` allein fragt bei
// geaendertem Text nach; mit geteilter App (warm-app) laege die Rueckfrage ueber
// dem naechsten Test.
async function discardEdit(page) {
  await page.evaluate(async () => {
    if (!window.__app?.editMode) return;
    window.__app.editDirty = false;
    await window.__app.cancelEdit();
  });
}

// Abschnitt `pageIdx` des (schon gewaehlten) Buchs im Edit-Modus oeffnen.
// `boot: true` bootet vorher und waehlt das Seed-Buch.
async function openPageInEdit(page, pageIdx, { boot = false } = {}) {
  if (boot) {
    await bootApp(page);
    await selectSeededBook(page);
  }
  await page.evaluate(async (i) => {
    await window.__app.selectPage(window.Alpine.store('nav').pages[i]);
  }, pageIdx);
  await startEditMode(page);
}

// Editor-Inhalt setzen und den Caret in `target` (CSS-Selektor im Editor)
// legen: `pos` = 'start' | 'end' | Zahl (Textoffset ueber alle Textknoten) |
// 'el:N' (Kind-Index im Element selbst, z.B. vor der Checkbox). Kein
// input-Event — `editDirty` bleibt false, der Seed wird nicht gespeichert.
async function seedCaret(page, html, target, pos) {
  await page.evaluate(({ html, target, pos, s }) => {
    const editEl = document.querySelector(s);
    editEl.innerHTML = html;
    editEl.focus({ preventScroll: true });
    const el = editEl.querySelector(target);
    const r = document.createRange();
    if (typeof pos === 'number') {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let n; let left = pos;
      while ((n = walker.nextNode())) {
        if (left <= n.data.length) { r.setStart(n, left); break; }
        left -= n.data.length;
      }
      r.collapse(true);
    } else if (typeof pos === 'string' && pos.startsWith('el:')) {
      r.setStart(el, Number(pos.slice(3)));
      r.collapse(true);
    } else {
      r.selectNodeContents(el);
      r.collapse(pos === 'start');
    }
    const sel = document.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }, { html, target, pos, s: EDIT_SEL });
}

// Auswahl von (`sc`, `so`) bis (`ec`, `eo`): Selektor im Editor + Offset, als
// Zahl im ersten Textknoten des Elements, als 'el:N' Kind-Index im Element.
async function selectRange(page, sc, so, ec, eo) {
  await page.evaluate(({ sc, so, ec, eo, s }) => {
    const ed = document.querySelector(s);
    const pt = (sel, o) => {
      const el = ed.querySelector(sel);
      return typeof o === 'string' ? [el, Number(o.slice(3))] : [el.firstChild, o];
    };
    const r = document.createRange();
    r.setStart(...pt(sc, so));
    r.setEnd(...pt(ec, eo));
    const g = document.getSelection();
    g.removeAllRanges();
    g.addRange(r);
  }, { sc, so, ec, eo, s: EDIT_SEL });
}

// Einfuegen mit synthetischer Zwischenablage (`{ mime: inhalt }`). Gecko
// reicht ein synthetisches DataTransfer im ClipboardEvent nicht durch — Specs
// mit `paste` laufen dort nicht.
async function paste(page, data) {
  await page.evaluate(({ data, s }) => {
    const dt = new DataTransfer();
    for (const [k, v] of Object.entries(data)) dt.setData(k, v);
    document.querySelector(s).dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, { data, s: EDIT_SEL });
}

// Editor-HTML zum Vergleich. Die Block-IDs (`data-bid`, vergibt erst der
// Save-Pfad) fallen immer weg; `strip` nimmt zusaetzlich:
//   'contenteditable' — ` contenteditable="false"` atomarer Bloecke,
//   'px'              — GIF-data-URIs, ersetzt durch `PX`.
function readHtml(page, { strip = [] } = {}) {
  return page.evaluate(({ s, strip }) => {
    let html = document.querySelector(s).innerHTML.replace(/ data-bid="[^"]*"/g, '');
    if (strip.includes('contenteditable')) html = html.replace(/ contenteditable="false"/g, '');
    if (strip.includes('px')) html = html.replace(/data:image\/gif;base64,[^"]*/g, 'PX');
    return html;
  }, { s: EDIT_SEL, strip });
}

// Kein Element im Editor traegt ein Inline-`style` (Styles nur in public/css).
async function expectNoStyle(page, label) {
  const n = await page.evaluate((s) => document.querySelector(s).querySelectorAll('[style]').length, EDIT_SEL);
  expect(n, `${label}: kein Inline-style`).toBe(0);
}

// Tag des Elements, in dem der Caret steht.
function caretTag(page) {
  return page.evaluate(() => {
    const n = document.getSelection().getRangeAt(0).startContainer;
    return (n.nodeType === 3 ? n.parentNode : n).tagName;
  });
}

module.exports = {
  EDIT_SEL, startEditMode, enterNotebookEdit, discardEdit, openPageInEdit, seedCaret, selectRange, paste, readHtml, expectNoStyle, caretTag,
};
