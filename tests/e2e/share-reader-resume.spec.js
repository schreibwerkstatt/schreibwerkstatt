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

// Weite Sprünge rasen nicht durch das ganze Buch (utils/glide.js): sie setzen
// höchstens zwei Fensterhöhen vor dem Ziel an und gleiten das letzte Stück.
test('weite Sprünge gleiten nur das letzte Stück', async ({ page }) => {
  await page.addInitScript((k) => { localStorage.setItem(k, JSON.stringify({ bid: 'b50', off: 0 })); }, KEY);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => document.fonts.ready);
  const jump = (selector) => page.evaluate(async (sel) => {
    const from = window.scrollY;
    document.querySelector(sel).click();
    const path = [];
    for (let still = 0; still < 20 && path.length < 400;) {
      await new Promise((r) => requestAnimationFrame(r));
      still = window.scrollY === path.at(-1) ? still + 1 : 0;
      path.push(window.scrollY);
    }
    const end = path.at(-1);
    return { way: Math.abs(end - from), glide: Math.abs(end - path[0]), steps: new Set(path).size, end, screen: window.innerHeight };
  }, selector);

  const down = await jump('.share-resume__btn');
  expect(await topBid(page)).toBe('b50');
  const up = await jump('.share-back-to-top');
  expect(up.end).toBe(0);
  for (const r of [down, up]) {
    expect(r.way).toBeGreaterThan(3 * r.screen);
    expect(r.glide).toBeLessThanOrEqual(2 * r.screen + 1);
    expect(r.steps, 'gleitet statt zu springen').toBeGreaterThan(5);
  }
});

// Kommt die Leseschrift erst unterwegs an (font-display: swap) oder wächst Text über
// dem Ziel, bricht der Browser das Gleiten ab bzw. zielt daneben (utils/glide.js).
for (const fall of ['Schrift lädt unterwegs', 'Text über dem Ziel wächst']) {
  test(`der Sprung kommt an, auch wenn sich das Layout verschiebt: ${fall}`, async ({ page }) => {
    const font = fall.startsWith('Schrift');
    if (font) {
      await page.route('**/*.woff2', async (route) => {
        await new Promise((r) => setTimeout(r, 300));
        await route.continue();
      });
    }
    await page.addInitScript((k) => { localStorage.setItem(k, JSON.stringify({ bid: 'b50', off: 0 })); }, KEY);
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await page.evaluate((grow) => {
      document.querySelector('.share-resume__btn').click();
      if (!grow) return;
      setTimeout(() => {
        const d = document.createElement('div');
        d.style.height = '400px';
        document.getElementById('share-article').prepend(d);
      }, 150);
    }, !font);
    await expect.poll(() => topBid(page), { timeout: 4000 }).toBe('b50');
  });
}

test('wer während des Sprungs selbst scrollt, wird nicht zurückgeholt', async ({ page }) => {
  await page.addInitScript((k) => { localStorage.setItem(k, JSON.stringify({ bid: 'b50', off: 0 })); }, KEY);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(async () => {
    document.querySelector('.share-resume__btn').click();
    await new Promise((r) => setTimeout(r, 100));
    window.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }));
    window.scrollTo({ top: 3000, behavior: 'instant' });
  });
  await page.waitForTimeout(1200);
  expect(Math.abs(await page.evaluate(() => window.scrollY) - 3000)).toBeLessThan(400);
});
