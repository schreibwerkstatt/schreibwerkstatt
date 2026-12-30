// Notebook-Editor, Link-Bar und Dreifachklick an der Bubble-Toolbar
// (docs/notebook-editor.md, «Toolbar» → «Link-Bar»).
//
//   1. Nach Esc, Übernehmen und Entfernen bleibt kein Linktext markiert — der
//      nächste Buchstabe überschriebe ihn.
//   2. Ein stiller Merge, der den Absatz austauscht, während die Bar offen ist:
//      der Link landet trotzdem auf dem markierten Wort.
//   3. Ungültige Adresse: Bar bleibt offen und meldet es, der Text unberührt.
//   4. Leeren + Enter entfernt den Link; Klick daneben übernimmt eine
//      geänderte, gültige Adresse; «Link öffnen» öffnet das Ziel.
//   5. Dreifachklick endet in Chromium am Anfang des Folgeabsatzes: der zählt
//      nicht als markiert.

const { test, expect } = require('./_helpers/warm-app');
const { EDIT_SEL, enterNotebookEdit, selectRange } = require('./_helpers/notebook');

const BUBBLE = '.edit-bubble-toolbar';
const BAR = '.edit-link-bar';
const INPUT = '.edit-link-input';
const LINKED = '<p id="a">Siehe <a href="https://alt.ch/">den Artikel</a> dazu.</p><p id="b">Zwei.</p>';

const setHtml = (page, html) => page.evaluate(({ html, s }) => {
  const ed = document.querySelector(s);
  ed.innerHTML = html;
  ed.focus({ preventScroll: true });
}, { html, s: EDIT_SEL });

const text = (page, sel) => page.evaluate((s) => document.querySelector(s).textContent.replace(/ /g, ' '), `${EDIT_SEL} ${sel}`);
const href = (page, sel = 'a') => page.evaluate((s) => document.querySelector(s)?.getAttribute('href') ?? null, `${EDIT_SEL} ${sel}`);

async function openBar(page) {
  await page.keyboard.press('Control+Shift+k');
  await expect(page.locator(BAR)).toBeVisible();
  await expect(page.locator(INPUT)).toBeFocused();
}
async function openOnLink(page) {
  await setHtml(page, LINKED);
  await selectRange(page, '#a a', 4, '#a a', 4);
  await openBar(page);
}

test('weitertippen nach Esc, Übernehmen und Entfernen lässt den Linktext stehen', async ({ page }) => {
  await enterNotebookEdit(page);
  await openOnLink(page);
  await page.keyboard.press('Escape');
  await expect(page.locator(BAR)).toBeHidden();
  await page.keyboard.type('x');
  expect(await text(page, '#a'), 'Esc: Caret an der alten Stelle').toBe('Siehe den xArtikel dazu.');

  await openOnLink(page);
  await page.locator(INPUT).fill('neu.ch');
  await page.keyboard.press('Enter');
  await expect(page.locator(BAR)).toBeHidden();
  await page.keyboard.type('x');
  expect(await text(page, '#a'), 'Übernehmen: Caret hinter dem Link').toBe('Siehe den Artikelx dazu.');
  expect(await href(page)).toBe('https://neu.ch');

  await openOnLink(page);
  await page.locator(`${BAR} [data-act="remove"]`).click();
  await expect(page.locator(BAR)).toBeHidden();
  await page.keyboard.type('x');
  expect(await text(page, '#a'), 'Entfernen').toBe('Siehe den Artikelx dazu.');
  expect(await href(page)).toBeNull();

  // Neuer Link auf einer Markierung.
  await setHtml(page, '<p id="a">Ein Satz hier.</p>');
  await selectRange(page, '#a', 0, '#a', 3);
  await openBar(page);
  await page.keyboard.type('n.ch');
  await page.keyboard.press('Enter');
  await expect(page.locator(BAR)).toBeHidden();
  await page.keyboard.type('x');
  expect(await text(page, '#a')).toBe('Einx Satz hier.');
});

test('Absatz bei offener Link-Bar ausgetauscht (stiller Merge): Link sitzt am gemeinten Wort', async ({ page }) => {
  await enterNotebookEdit(page);
  const merge = (html) => page.evaluate((h) => window.__notebookCard._applyMergedToEditor(h), html);
  const doc = (a, b, c) => `<p id="a" data-bid="aaaaaaaaaaaaaaa1">${a}</p><p id="b" data-bid="aaaaaaaaaaaaaaa2">${b}</p><p id="c" data-bid="aaaaaaaaaaaaaaa3">${c}</p>`;

  await setHtml(page, doc('Eins.', 'Zwei Worte hier.', 'Drei.'));
  await selectRange(page, '#b', 5, '#b', 10);
  await openBar(page);
  await page.keyboard.type('neu.ch');
  await merge(doc('EINS.', 'Zwei Worte hier.', 'DREI.'));
  await page.keyboard.press('Enter');
  await expect(page.locator(BAR)).toBeHidden();
  expect(await page.evaluate((s) => document.querySelector(`${s} a`)?.parentElement.id + ':' + document.querySelector(`${s} a`)?.textContent, EDIT_SEL)).toBe('b:Worte');

  // Bestehender Link, Absatz ausgetauscht.
  const link = 'Zum <a href="https://alt.ch/">Artikel</a>.';
  await setHtml(page, doc('Eins.', link, 'Drei.'));
  await selectRange(page, '#b a', 2, '#b a', 2);
  await openBar(page);
  await page.locator(INPUT).fill('neu.ch');
  await merge(doc('EINS.', link, 'DREI.'));
  await page.locator(INPUT).press('Enter');
  expect(await href(page, '#b a')).toBe('https://neu.ch');

  // Das markierte Wort gibt es nicht mehr: nichts schreiben.
  await setHtml(page, doc('Eins.', 'Zwei Worte hier.', 'Drei.'));
  await selectRange(page, '#b', 5, '#b', 10);
  await openBar(page);
  await page.keyboard.type('neu.ch');
  await merge(doc('EINS.', 'Ganz anderer Satz.', 'DREI.'));
  await page.locator(INPUT).press('Enter');
  await expect(page.locator(BAR)).toBeHidden();
  expect(await page.evaluate((s) => document.querySelectorAll(`${s} a`).length, EDIT_SEL)).toBe(0);
});

test('ungültige Adresse: Bar bleibt offen und meldet es', async ({ page }) => {
  await enterNotebookEdit(page);
  for (const bad of ['foo bar', '/pfad', '#anker', 'wort']) {
    await setHtml(page, '<p>Davor.</p><p>Davor.</p><p>Davor.</p><p id="a">Ein Satz hier.</p>');
    await selectRange(page, '#a', 0, '#a', 3);
    await openBar(page);
    await page.keyboard.type(bad);
    await page.keyboard.press('Enter');
    await expect(page.locator(`${BAR} [role="alert"]`), bad).toBeVisible();
    await expect(page.locator(INPUT)).toHaveAttribute('aria-invalid', 'true');
    // Der Hinweis macht die Bar höher: sie verdeckt die Stelle trotzdem nicht.
    await expect.poll(() => page.evaluate(([bar, s]) => {
      const b = document.querySelector(bar).getBoundingClientRect();
      const t = document.querySelector(`${s} #a`).getBoundingClientRect();
      return b.bottom <= t.top + 1 || b.top >= t.bottom - 1;
    }, [BAR, EDIT_SEL]), { message: 'Bar neben der Stelle', timeout: 3000 }).toBe(true);
    expect(await href(page), bad).toBeNull();
    await page.locator(INPUT).fill('gut.ch');
    await expect(page.locator(`${BAR} [role="alert"]`)).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.locator(BAR)).toBeHidden();
  }
});

test('unverändert übernommen bleibt ein ungewöhnliches Ziel, wie es ist', async ({ page }) => {
  await enterNotebookEdit(page);
  await setHtml(page, '<p id="a">Zum <a href="#fn1">Punkt</a>.</p>');
  await selectRange(page, '#a a', 2, '#a a', 2);
  await openBar(page);
  await page.keyboard.press('Enter');
  await expect(page.locator(BAR)).toBeHidden();
  expect(await href(page)).toBe('#fn1');
});

test('Leeren + Enter entfernt; Klick daneben übernimmt nur Gültiges; Esc verwirft', async ({ page }) => {
  await enterNotebookEdit(page);
  await openOnLink(page);
  await page.locator(INPUT).fill('');
  await page.keyboard.press('Enter');
  await expect(page.locator(BAR)).toBeHidden();
  expect(await href(page)).toBeNull();
  expect(await text(page, '#a')).toBe('Siehe den Artikel dazu.');

  const clickB = () => page.locator(`${EDIT_SEL} #b`).click({ position: { x: 4, y: 8 } });
  await openOnLink(page);
  await page.locator(INPUT).fill('neu.ch');
  await clickB();
  await expect(page.locator(BAR)).toBeHidden();
  expect(await href(page)).toBe('https://neu.ch');
  await page.keyboard.type('x');
  expect(await text(page, '#b'), 'der Klick bestimmt den Caret').toContain('x');

  for (const val of ['foo bar', '']) {
    await openOnLink(page);
    await page.locator(INPUT).fill(val);
    await clickB();
    await expect(page.locator(BAR)).toBeHidden();
    expect(await href(page), `«${val}»`).toBe('https://alt.ch/');
  }
  await openOnLink(page);
  await page.locator(INPUT).fill('neu.ch');
  await page.keyboard.press('Escape');
  await expect(page.locator(BAR)).toBeHidden();
  expect(await href(page)).toBe('https://alt.ch/');
});

test('«Link öffnen»: neuer Tab mit dem Ziel, nur bei Webadressen', async ({ page }) => {
  await enterNotebookEdit(page);
  await page.evaluate(() => { window.__opened = []; window.open = (...a) => { window.__opened.push(a); return null; }; });
  await openOnLink(page);
  const open = page.locator(`${BAR} [data-act="open"]`);
  await open.click();
  expect(await page.evaluate(() => window.__opened)).toEqual([['https://alt.ch/', '_blank', 'noopener,noreferrer']]);
  await expect(page.locator(BAR), 'Bar bleibt offen').toBeVisible();
  await page.locator(INPUT).fill('a@b.ch');
  await expect(open).toBeHidden();
});

test('Dreifachklick: der Folgeabsatz zählt nicht als markiert', async ({ page }) => {
  await enterNotebookEdit(page);
  const triple = () => page.locator(`${EDIT_SEL} #a`).click({ clickCount: 3, position: { x: 20, y: 10 } });
  await setHtml(page, '<h2 id="a">Eine Zeile Titel</h2><p id="b">Text danach.</p>');
  await triple();
  await expect(page.locator(BUBBLE)).toBeVisible();
  await expect(page.locator(`${BUBBLE} .edit-bubble-btn--bold`)).toHaveAttribute('aria-disabled', 'true');

  await setHtml(page, '<p id="a">Hallo du</p><blockquote><p id="b">Zitat</p></blockquote>');
  await triple();
  await expect(page.locator(`${BUBBLE} .edit-bubble-btn--msg`).first()).toBeVisible();
});

test('Beleg-Knopf trägt dasselbe Symbol wie in der Seiten-Toolbar', async ({ page }) => {
  await enterNotebookEdit(page);
  expect(await page.evaluate(() => document.querySelector('.edit-bubble-btn--cite use').getAttribute('href'))).toBe('/icons.svg#book-open');
});
