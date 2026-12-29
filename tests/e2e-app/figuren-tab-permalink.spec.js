// Reiter-Permalink der Figuren-Karte gegen die ECHTE App: #…/figuren/<reiter>.
//
// Warum diese Schicht: der Reiter lebt in der Sub-Komponente (figurenGraphModus),
// der Hash-Router liest den Store-Spiegel (catalogUi.figurenTab). Ob Spiegel-Watcher,
// Lazy-Partial und Karten-Wunsch beim Deep-Link zusammenspielen, sieht nur die
// gebootete App.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, waitBooted } = require('./_helpers/app');

const CARD = '.card--figuren';
const modus = (page) => page.evaluate(
  (sel) => window.Alpine.$data(document.querySelector(sel))?.figurenGraphModus, CARD);

test('figuren: Deep-Link öffnet den Reiter, Reiterwechsel schreibt den Hash', async ({ page }) => {
  await bootApp(page);
  const bookId = await page.evaluate(() => window.Alpine.store('nav').books[0].id);
  // Die Reiterleiste erscheint erst mit mindestens einer Figur.
  const before = await page.evaluate(async (id) => {
    const existing = (await (await fetch(`/figures/${id}`)).json())?.figuren || [];
    await fetch(`/figures/${id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ figuren: [...existing,
        { id: 'fig_tablink_a', name: 'Tablink Anna', typ: 'hauptfigur', beziehungen: [], kapitel: [], eigenschaften: [] }] }),
    });
    return existing;
  }, bookId);

  try {
    await page.evaluate((id) => { location.hash = `#book/${id}/figuren/praesenz`; }, bookId);
    await expect(page.locator(CARD)).toBeVisible();
    await expect.poll(() => modus(page)).toBe('praesenz');

    // Reload auf dem Permalink: Karte wird erst durch den Deep-Link gemountet.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitBooted(page);
    await expect(page.locator(CARD)).toBeVisible();
    await expect.poll(() => modus(page)).toBe('praesenz');
    expect(new URL(page.url()).hash).toBe(`#book/${bookId}/figuren/praesenz`);

    // Reiterwechsel per Klick → Hash folgt; zurück auf die Liste → ohne Suffix.
    // Die drei Graphen liegen unter «Beziehungen»; der Permalink nennt den Graphen.
    const tab = (k) => page.locator(`${CARD} .tabs-btn[data-tab="${k}"]`);
    await tab('beziehungen').click();
    await expect.poll(() => new URL(page.url()).hash).toBe(`#book/${bookId}/figuren/figur`);
    await tab('soziogramm').click();
    await expect.poll(() => new URL(page.url()).hash).toBe(`#book/${bookId}/figuren/soziogramm`);
    await tab('alter').click();
    await tab('beziehungen').click();
    await expect.poll(() => modus(page)).toBe('soziogramm');
    await tab('liste').click();
    await expect.poll(() => new URL(page.url()).hash).toBe(`#book/${bookId}/figuren`);
  } finally {
    await page.evaluate(async ({ id, before }) => {
      await fetch(`/figures/${id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ figuren: before, allow_empty: true }),
      });
    }, { id: bookId, before });
  }
});
