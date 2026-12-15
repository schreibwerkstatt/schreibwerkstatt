// Bucheditor gegen die ECHTE App: Karte oeffnen, Karten-State lesen, tippen.

const { expect } = require('@playwright/test');
const { bootApp, selectSeededBook } = require('./app');

const card = (page) => page.locator('.card--bookeditor');

// Funktion `fn(d, arg)` im Karten-Scope (`Alpine.$data` der Karte) ausfuehren.
// `fn` reist als Quelltext — sie sieht keine Variablen dieser Datei.
const data = (page, fn, arg) => page.evaluate(([src, a]) => {
  // eslint-disable-next-line no-new-func
  const f = new Function('d', 'a', `return (${src})(d, a);`);
  return f(window.Alpine.$data(document.querySelector('.card--bookeditor')), a);
}, [fn.toString(), arg]);

// Booten, Seed-Buch waehlen, Bucheditor oeffnen, ersten Abschnitt sichtbar.
// Auch zum Neuladen: `bootApp` navigiert frisch.
async function openBookEditor(page) {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(() => window.__app.toggleBookEditorCard());
  await expect(card(page).locator('.book-editor-page-body').first()).toBeVisible({ timeout: 15000 });
}

// Aktivierung eines Abschnitts abwarten.
//
// Inaktive Abschnitte tragen `tabindex=0` (Tastatur-Navigation). Ein Klick
// fokussiert den Block darum sofort — BEVOR `activateBlock` in seinem
// `$nextTick` Undo-Historie (`_historyOnActivate`) und Caret (`_placeCaret`)
// setzt. «Block ist activeElement» ist deshalb kein Bereitschaftssignal: auf
// einem langsamen Runner liefen Tasten vor dem nextTick ins Leere bzw. an die
// Klickstelle. Alpines nextTick-Queue läuft in Reihenfolge ab — ein hier
// angehängter Callback kommt sicher nach dem der Aktivierung.
async function settleActivation(page) {
  await page.evaluate(() => new Promise((resolve) => window.Alpine.nextTick(resolve)));
}

// Ersten Abschnitt aktivieren und am Zeilenende `text` tippen.
async function typeInFirstBlock(page, text) {
  const body = card(page).locator('.book-editor-page-body').first();
  await body.click();
  await expect.poll(
    () => page.evaluate(() => document.activeElement?.classList?.contains('book-editor-page-body') === true),
    { timeout: 5000 },
  ).toBe(true);
  await settleActivation(page);
  await page.keyboard.press('End');
  await page.keyboard.type(text);
}

// Naechsten Seiten-PUT zum Server durchlassen, die Antwort verwerfen (Zug,
// Funkloch): der Save landet, der Client sieht einen Netzfehler. Gilt fuer
// jeden Editor, der ueber PUT /content/pages/:id speichert (Notebook wie
// Bucheditor). `done` loest auf, sobald der PUT durch ist; `status()` ist der
// Status, den der Server geliefert hat.
async function loseNextSaveResponse(page) {
  let landed = null;
  const done = new Promise((resolve) => {
    page.route(/\/content\/pages\/\d+$/, async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      const res = await route.fetch();
      landed = res.status();
      await route.abort('timedout');
      await page.unroute(/\/content\/pages\/\d+$/);
      resolve();
    });
  });
  return { done, status: () => landed };
}

module.exports = { card, data, openBookEditor, settleActivation, typeInFirstBlock, loseNextSaveResponse };
