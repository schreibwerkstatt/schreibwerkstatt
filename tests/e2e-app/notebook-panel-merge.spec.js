// Notebook-Editor, Beleg- und Querverweis-Picker: die Stelle vom Öffnen gilt
// auch beim Übernehmen (docs/notebook-editor.md, «Beim Übernehmen nachgeprüft»).
// Die Link-Bar prüft dasselbe in notebook-link-bar.spec.js.
//
//   1. Stiller Merge tauscht den Absatz aus, während der Picker offen ist:
//      eingefügt wird an der markierten Stelle, nicht am Abschnittsende.
//   2. Steht der markierte Text nicht mehr da, wird nichts geschrieben.
//   3. Ein bearbeiteter Beleg/Verweis wird im ausgetauschten Absatz gefunden.
//   4. Dreifachklick (Chromium: Ende im Folgeabsatz): im markierten Absatz.

const { test, expect } = require('./_helpers/warm-app');
const { EDIT_SEL, enterNotebookEdit, discardEdit, selectRange } = require('./_helpers/notebook');

const CITE = '<span class="cite" data-src="7" data-loc="44">(Alt, 1920, S. 44)</span>';
const doc = (a, b, c) => `<p id="a" data-bid="aaaaaaaaaaaaaaa1">${a}</p><p id="b" data-bid="aaaaaaaaaaaaaaa2">${b}</p><p id="c" data-bid="aaaaaaaaaaaaaaa3">${c}</p>`;

const mount = async (page, html) => {
  // Über den echten Mount-Weg: Belege und Verweise sind danach atomar.
  await page.evaluate((h) => window.__notebookCard._applyMergedToEditor(h), html);
  await page.locator(EDIT_SEL).focus();
};
const merge = (page, html) => page.evaluate((h) => window.__notebookCard._applyMergedToEditor(h), html);
const texts = (page) => page.evaluate((s) => [...document.querySelectorAll(`${s} > *`)].map((p) => p.textContent.replace(/ /g, ' ').trim()), EDIT_SEL);

async function openPicker(page, kind) {
  await page.locator(`.edit-bubble-btn--${kind}`).click();
  await ready(page, kind);
}
const ready = (page, kind) => page.waitForFunction((k) => {
  const c = window.Alpine.$data(document.querySelector('[x-data="editorToolbarCard"]'));
  return k === 'cite' ? c.citeShow && !c.citeLoading : c.xrefShow && !c.xrefLoading && c.xrefTargets.length > 0;
}, kind);
// Übernehmen wie Enter/Klick auf den Treffer; die Quelle kommt direkt, damit der
// Test kein Quellenverzeichnis braucht.
const commit = (page, kind) => page.evaluate((k) => {
  const c = window.Alpine.$data(document.querySelector('[x-data="editorToolbarCard"]'));
  if (k === 'cite') c._commitCite({ id: 8, title: 'Das Schloss', year: '1926', authors: [{ family: 'Kafka' }] });
  else c._commitXref(c.xrefTargets[0]);
}, kind);

// Die App ist geteilt: ein liegengebliebener Entwurf oder ein Autosave des Testtexts
// öffnete im nächsten Test den Konfliktdialog über dem Editor.
test.afterEach(async ({ page }) => { await discardEdit(page); });

for (const kind of ['cite', 'xref']) {
  const mark = kind === 'cite' ? '(Kafka, 1926)' : 'Kapitel 1';

  test(`${kind}: Absatz bei offenem Picker ausgetauscht → markierte Stelle`, async ({ page }) => {
    await enterNotebookEdit(page);
    await mount(page, doc('Eins.', 'Zwei Worte hier.', 'Drei.'));
    await selectRange(page, '#b', 5, '#b', 10);
    await openPicker(page, kind);
    await merge(page, doc('EINS.', 'Zwei Worte hier.', 'DREI.'));
    await commit(page, kind);
    const [a, b, c] = await texts(page);
    expect([a, c]).toEqual(['EINS.', 'DREI.']);
    expect(b.replace(/\s+/g, ' ')).toBe(kind === 'cite' ? `Zwei Worte${mark} hier.` : `Zwei ${mark} hier.`);
  });

  test(`${kind}: markierter Text weg → nichts geschrieben`, async ({ page }) => {
    await enterNotebookEdit(page);
    await mount(page, doc('Eins.', 'Zwei Worte hier.', 'Drei.'));
    await selectRange(page, '#b', 5, '#b', 10);
    await openPicker(page, kind);
    await merge(page, doc('EINS.', 'Ganz anderer Satz.', 'DREI.'));
    await commit(page, kind);
    expect(await texts(page)).toEqual(['EINS.', 'Ganz anderer Satz.', 'DREI.']);
    expect(await page.evaluate((k) => window.Alpine.$data(document.querySelector('[x-data="editorToolbarCard"]'))[`${k}Show`], kind)).toBe(false);
  });

  test(`${kind}: bearbeiteter Eintrag im ausgetauschten Absatz`, async ({ page }) => {
    await enterNotebookEdit(page);
    const el = kind === 'cite' ? CITE : '<span class="xref" data-xref="chapter" data-xref-id="999">Kapitel 9</span>';
    await mount(page, doc('Eins.', `Satz ${el} weiter.`, 'Drei.'));
    await page.locator(`${EDIT_SEL} #b span`).click();
    await ready(page, kind);
    await merge(page, doc('EINS.', `Satz ${el} weiter.`, 'DREI.'));
    await commit(page, kind);
    expect(await page.evaluate((s) => document.querySelectorAll(`${s} span.cite, ${s} span.xref`).length, EDIT_SEL)).toBe(1);
    // Die Stellenangabe des bearbeiteten Belegs bleibt.
    expect((await texts(page))[1]).toBe(`Satz ${kind === 'cite' ? '(Kafka, 1926, S. 44)' : mark} weiter.`);
  });

  test(`${kind}: Dreifachklick bleibt im markierten Absatz`, async ({ page }) => {
    await enterNotebookEdit(page);
    await mount(page, doc('Eins.', 'Zwei Worte hier.', 'Drei.'));
    await page.locator(`${EDIT_SEL} #b`).click({ clickCount: 3, position: { x: 20, y: 8 } });
    await openPicker(page, kind);
    await commit(page, kind);
    expect(await texts(page)).toEqual(['Eins.', kind === 'cite' ? `Zwei Worte hier.${mark}` : mark, 'Drei.']);
  });
}
