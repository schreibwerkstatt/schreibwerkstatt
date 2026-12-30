const { test, expect } = require('./_helpers/fixtures');

// Weiterlesen im Share-Reader (public/js/share-reader/resume.js): Position an
// der Block-ID des obersten sichtbaren Absatzes, nicht als Scroll-Anteil;
// kein Überschreiben, solange der Leser nicht gelesen hat.
const URL = '/tests/fixtures/share-reading-harness.html';
const KEY = 'sw_share_pos_RESUMETOKEN';

const saved = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), KEY);
const hide = (page) => page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
async function topBid(page) {
  return page.evaluate(() => {
    const head = document.querySelector('.share-header').getBoundingClientRect().bottom;
    return [...document.querySelectorAll('[data-bid]')].find(b => b.getBoundingClientRect().bottom > head + 1)?.dataset.bid;
  });
}

test('merkt sich den obersten sichtbaren Absatz und springt nach Textänderung dorthin', async ({ page }) => {
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => document.querySelector('[data-bid="b30"]').scrollIntoView());
  await page.evaluate(() => window.scrollBy(0, -100)); // Header-Offset ausgleichen
  await page.waitForTimeout(50);
  const bid = await topBid(page);
  await hide(page);
  expect((await saved(page)).bid).toBe(bid);

  // Autor hat vorn zehn Absätze ergänzt — der Anteil stimmt nicht mehr, die ID schon.
  await page.goto(URL + '?extra=10', { waitUntil: 'domcontentloaded' });
  await page.locator('.share-resume__btn').click();
  await expect.poll(() => topBid(page)).toBe(bid);
});

test('offener Chip ohne Scrollen überschreibt die gemerkte Stelle nicht', async ({ page }) => {
  await page.addInitScript((k) => { localStorage.setItem(k, JSON.stringify({ bid: 'b40', off: 0 })); }, KEY);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.share-resume')).toBeVisible();
  await hide(page);
  expect((await saved(page)).bid).toBe('b40');
});

test('Schliessen-Knopf des Chips heisst «Schliessen», nicht «Abbrechen»', async ({ page }) => {
  await page.addInitScript((k) => { localStorage.setItem(k, JSON.stringify({ bid: 'b40', off: 0 })); }, KEY);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.share-resume__dismiss')).toHaveAttribute('aria-label', 'close');
});

test('alter Scroll-Anteil im Speicher wird weiter angeboten', async ({ page }) => {
  await page.addInitScript((k) => { localStorage.setItem(k, '0.5'); }, KEY);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.locator('.share-resume__btn').click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(1000);
});

test('Sprung hinter die gemerkte Stelle schliesst den Chip, neue Stelle wird gemerkt', async ({ page }) => {
  await page.addInitScript((k) => { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify({ bid: 'b20', off: 0 })); }, KEY);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.share-resume')).toBeVisible();
  // Verzeichnis-Sprung in einem Satz weit über b20 hinaus.
  await page.evaluate(() => document.querySelector('[data-bid="b45"]').scrollIntoView({ behavior: 'instant' }));
  await expect(page.locator('.share-resume')).toHaveCount(0);
  await hide(page);
  expect(Number((await saved(page)).bid.slice(1))).toBeGreaterThan(40);
});
