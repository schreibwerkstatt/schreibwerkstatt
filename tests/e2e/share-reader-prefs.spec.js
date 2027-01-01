const { test, expect } = require('./_helpers/fixtures');

// Lese-Einstellungen des Share-Readers (Schriftgrösse, Zeilenbreite, Schriftart):
// wirken vor dem ersten Paint (share-theme-init.js), die Zeilenbreite auch im
// Grid ab 1100px, Überschriften wachsen mit der Schriftgrösse.
const URL = '/tests/fixtures/share-reading-harness.html';
const PREFS = 'sw_share_reading_prefs';

// Speicher setzen und neu laden (kein addInitScript: das schriebe den ersten
// Wert bei jedem Reload zurück).
async function open(page, prefs, width = 1280) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await setPrefs(page, prefs);
}
async function setPrefs(page, prefs) {
  await page.evaluate(([k, v]) => { if (v) localStorage.setItem(k, JSON.stringify(v)); else localStorage.removeItem(k); }, [PREFS, prefs]);
  await page.reload({ waitUntil: 'domcontentloaded' });
}
const articleWidth = (page) => page.evaluate(() => document.getElementById('share-article').getBoundingClientRect().width);

test('gespeicherte Einstellungen stehen schon vor den Modulen am Dokument', async ({ page }) => {
  await open(page, { font: 1.3, width: 'wide', face: 'sans' });
  const got = await page.evaluate(() => ({
    scale: document.documentElement.style.getPropertyValue('--share-reader-font-scale'),
    measure: document.documentElement.style.getPropertyValue('--share-reader-measure'),
    face: document.documentElement.getAttribute('data-reader-font'),
  }));
  expect(got).toEqual({ scale: '1.3', measure: '82ch', face: 'sans' });
});

// Lesetext in der selbst gehosteten Serif statt in einer Systemschrift, die je
// Gerät anders aussieht; «Serifenlos» lädt sie nicht.
test('Serif-Lesetext nutzt die mitgelieferte Schrift', async ({ page }) => {
  const loaded = () => page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replace(/["']/g, ''));
  });
  await open(page, { font: 1, width: 'normal', face: 'serif' });
  await page.waitForLoadState('load');
  expect(await loaded()).toContain('Source Serif 4');
  await setPrefs(page, { font: 1, width: 'normal', face: 'sans' });
  await page.waitForLoadState('load');
  expect(await loaded()).toEqual([]);
});

test('ungültige Werte im Speicher werden ignoriert', async ({ page }) => {
  await open(page, { font: 9, width: 'riesig', face: 'comic' });
  const got = await page.evaluate(() => [document.documentElement.style.getPropertyValue('--share-reader-font-scale'),
    document.documentElement.style.getPropertyValue('--share-reader-measure'), document.documentElement.getAttribute('data-reader-font')]);
  expect(got).toEqual(['1', '70ch', 'serif']); // Standard aus reading-prefs.js

});

test('Zeilenbreite wirkt auch ab 1100px Fensterbreite', async ({ page }) => {
  await open(page, { font: 1, width: 'narrow', face: 'serif' });
  const narrow = await articleWidth(page);
  await setPrefs(page, { font: 1, width: 'wide', face: 'serif' });
  const wide = await articleWidth(page);
  expect(wide - narrow).toBeGreaterThan(100);
});

test('Standardbreite bleibt ab 1100px unverändert', async ({ page }) => {
  await open(page, null);
  const base = await articleWidth(page);
  await setPrefs(page, { font: 1, width: 'normal', face: 'serif' });
  expect(await articleWidth(page)).toBeCloseTo(base, 0);
});

test('Überschriften wachsen mit der Schriftgrösse', async ({ page }) => {
  await open(page, { font: 1, width: 'normal', face: 'serif' });
  const h2 = () => page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('#share-article h2')).fontSize));
  const base = await h2();
  await setPrefs(page, { font: 1.3, width: 'normal', face: 'serif' });
  expect(await h2()).toBeCloseTo(base * 1.3, 0);
});

test('Lesetiefe bleibt nach Schriftgrössen-Wechsel beim gelesenen Anteil', async ({ page }) => {
  await open(page, null, 900);
  await page.evaluate(() => {
    const a = document.getElementById('share-article').getBoundingClientRect();
    window.scrollTo(0, window.scrollY + a.top + a.height * 0.5 - window.innerHeight);
  });
  await page.waitForTimeout(100);
  // Grössere Schrift: der Artikel wird länger, gelesen ist trotzdem die Hälfte.
  await page.evaluate(() => document.documentElement.style.setProperty('--share-reader-font-scale', '1.3'));
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await page.waitForFunction(() => window.__beacons.some(b => b.url.endsWith('/read-depth')));
  const pct = await page.evaluate(() => window.__beacons.find(b => b.url.endsWith('/read-depth')).body.maxScrollPct);
  expect(pct).toBeGreaterThanOrEqual(45);
  expect(pct).toBeLessThanOrEqual(55);
});

test('Schriftgrössen-Knöpfe haben sprechende Namen', async ({ page }) => {
  await open(page, null);
  const labels = await page.locator('.share-prefs__group').first().locator('button').evaluateAll(bs => bs.map(b => b.getAttribute('aria-label')));
  expect(labels).toEqual(['prefs_size_small', 'prefs_size_normal', 'prefs_size_large', 'prefs_size_xlarge']);
});

test('Nach-oben-Knopf ohne Übersetzung zeigt den Schlüssel, keinen englischen Text', async ({ page }) => {
  await open(page, null);
  await expect(page.locator('.share-back-to-top')).toHaveAttribute('aria-label', 'back_to_top');
});

test('App-Hinweis verdeckt weder Nach-oben-Knopf noch Vorlese-Dock', async ({ page }) => {
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    const hit = await page.evaluate(() => {
      const mk = (cls) => { const e = document.createElement('div'); e.className = cls; e.textContent = 'x'; document.body.appendChild(e); return e; };
      const promo = mk('share-promo');
      promo.style.height = '120px';
      const top = document.querySelector('.share-back-to-top');
      top.classList.add('share-back-to-top--visible');
      const dock = mk('dock tts-dock');
      dock.style.width = '300px'; dock.style.height = '40px';
      const p = promo.getBoundingClientRect();
      const overlap = (r) => !(r.right <= p.left || r.left >= p.right || r.bottom <= p.top || r.top >= p.bottom);
      return { top: overlap(top.getBoundingClientRect()), dock: overlap(dock.getBoundingClientRect()) };
    });
    expect(hit, `Breite ${width}`).toEqual({ top: false, dock: false });
  }
});

test('Druckansicht: nur der Text, ohne schwebende Bedienung und klebenden Kopf', async ({ page }) => {
  await open(page, null);
  await page.evaluate(() => window.scrollTo(0, 2000));
  await page.emulateMedia({ media: 'print' });
  const got = await page.evaluate(() => ({
    top: getComputedStyle(document.querySelector('.share-back-to-top')).display,
    tools: getComputedStyle(document.querySelector('.share-header__tools')).display,
    head: getComputedStyle(document.querySelector('.share-header')).position,
  }));
  expect(got).toEqual({ top: 'none', tools: 'none', head: 'static' });
});
