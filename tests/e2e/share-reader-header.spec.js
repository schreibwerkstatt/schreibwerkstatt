const { test, expect } = require('./_helpers/fixtures');

// Sprungziele im Share-Reader gegen den klebenden Kopf: seine Höhe hängt an
// Titel, Autor und Umfang und wird gemessen (share-reader/header-offset.js).
const fs = require('fs');
const path = require('path');
const URL = '/tests/fixtures/share-reader-harness.html';
const HTML = fs.readFileSync(path.join(__dirname, '../fixtures/share-reader-harness.html'), 'utf8');

const para = (i) => `<p data-bid="p${i}">Absatz ${i}. ${'Der Wind strich über die Felder und niemand sprach. '.repeat(6)}</p>`;
const HEAD = `<div class="share-header__inner"><div class="share-header__book">Mein Buch</div>
  <h1 class="share-header__title">Kapitel Eins</h1><div class="share-header__author">von Anna Autor</div>
  <div class="share-header__meta"><span class="share-header__meta-item">12000 Zeichen</span><span class="share-header__meta-item">11 Min</span></div></div>`;
const TOC = `<aside class="share-toc"><nav class="share-toc__inner"><h2 class="share-toc__heading">Inhaltsverzeichnis</h2><ol class="share-toc__list">${
  Array.from({ length: 40 }, (_, i) => `<li class="share-toc__item share-toc__item--l1"><a class="share-toc__link" href="#sec${i}">Kapitel ${i}</a></li>`).join('')}</ol></nav></aside>`;
const THREAD = { id: 1, parent_id: null, body: 'x', created_at: '2026-06-20T10:00:00Z', name: 'L', mine: false,
  is_author: false, resolved: false, anchor: { bid: 'p40', quote: 'Absatz 40', start: 0, end: 9 } };

async function open(page, { toc = false } = {}) {
  const body = HTML
    .replace(/<article[\s\S]*?<\/article>/, `<article class="share-content" id="share-article">${
      Array.from({ length: 60 }, (_, i) => `<h2 id="sec${i}">Titel ${i}</h2>${para(i)}`).join('')}</article>`)
    .replace(/<div class="share-header__inner">[\s\S]*?<\/h1>\s*<\/div>/, HEAD)
    .replace('<div class="share-layout">', toc ? `<div class="share-layout share-layout--has-toc">${TOC}` : '<div class="share-layout">');
  await page.addInitScript((c) => { window.__mockThreads = { comments: [c] }; }, THREAD);
  await page.route('**' + URL, (r) => r.fulfill({ contentType: 'text/html', body }));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.comment-rail__anchor')).toHaveCount(1);
}
const headBottom = (page) => page.evaluate(() => document.querySelector('.share-header').getBoundingClientRect().bottom);
const settled = async (page) => {
  let last = -1;
  await expect.poll(async () => { const y = await page.evaluate(() => scrollY); const same = y === last && y > 0; last = y; return same; }, { intervals: [150] }).toBe(true);
};

for (const [name, vp] of [['Desktop', { width: 1300, height: 900 }], ['Telefon', { width: 390, height: 800 }]]) {
  test(`Sprung zur Textstelle landet unter dem Kopf (${name})`, async ({ page }) => {
    await page.setViewportSize(vp);
    await open(page);
    await page.locator('.comment-rail__anchor').first().click();
    await settled(page);
    const top = await page.evaluate(() => document.querySelector('[data-bid="p40"]').getBoundingClientRect().top);
    const head = await headBottom(page);
    expect(top).toBeGreaterThanOrEqual(head);
    expect(top).toBeLessThan(head + 60);
  });
}

test('Anker-Sprung ohne Klick-Handler (Hash) hält Abstand zum Kopf, auch nach Resize', async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 900 });
  await open(page);
  const jump = () => page.evaluate(() => { document.getElementById('sec30').scrollIntoView(); return document.getElementById('sec30').getBoundingClientRect().top; });
  expect(await jump()).toBeGreaterThanOrEqual(await headBottom(page));
  await page.setViewportSize({ width: 390, height: 800 });
  await expect.poll(async () => (await jump()) - (await headBottom(page))).toBeGreaterThanOrEqual(0);
  await expect.poll(async () => (await jump()) - (await headBottom(page))).toBeLessThan(40);
});

test('Inhaltsverzeichnis klebt unter dem Kopf, nicht dahinter', async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 900 });
  await open(page, { toc: true });
  await page.evaluate(() => window.scrollTo(0, 5000));
  await expect.poll(async () => (await page.evaluate(() => document.querySelector('.share-toc').getBoundingClientRect().top)) - (await headBottom(page))).toBeGreaterThanOrEqual(0);
  const bottom = await page.evaluate(() => document.querySelector('.share-toc').getBoundingClientRect().bottom);
  expect(bottom).toBeLessThanOrEqual(900);
});

test('Auf dem Telefon nimmt der Kopf höchstens ein Achtel des Fensters', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page);
  expect(await headBottom(page)).toBeLessThanOrEqual(100);
});
