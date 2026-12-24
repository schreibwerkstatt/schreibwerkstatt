// Schwebende Elemente am rechten Rand enden vor dem reservierten
// Scrollbalken-Streifen (`scrollbar-gutter: stable`, public/js/viewport-band.js).
// Echte App, weil Streifen und Breiten am vollen CSS hängen. Nur Chromium
// reserviert ihn in der Testumgebung; anderswo sind beide Breiten gleich.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const drawnWidth = (page) => page.evaluate(() => document.documentElement.getBoundingClientRect().width);
const right = async (loc) => { const b = await loc.boundingBox(); return b.x + b.width; };

test('Formatleiste und Tooltip am rechten Rand werden nicht angeschnitten', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await bootApp(page);
  if (browserName === 'chromium') expect(await drawnWidth(page)).toBeLessThan(1600);
  await selectSeededBook(page);
  await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[0]); });
  await page.waitForFunction(() => window.__app.showEditorCard === true);
  await page.evaluate(() => window.__app.startEdit());
  await page.waitForSelector('#editor-card .page-content-view--editing');
  await page.evaluate(() => { window.__app.pageEditorFitWidth = true; });
  await expect(page.locator('.page-content-view--fit-width')).toBeVisible();
  // Markiert wird das am weitesten rechts endende Wort.
  await page.evaluate(() => {
    const el = window.__app._getEditEl();
    el.innerHTML = `<p>${'Sie ging in den Garten hinaus und sah. '.repeat(20)}</p>`;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.focus();
    const text = el.querySelector('p').firstChild;
    let best = null;
    for (const m of text.data.matchAll(/\p{L}+/gu)) {
      const r = document.createRange();
      r.setStart(text, m.index);
      r.setEnd(text, m.index + m[0].length);
      const x = r.getBoundingClientRect().right;
      if (!best || x > best.x) best = { r, x };
    }
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(best.r);
  });
  const bubble = page.locator('.edit-bubble-toolbar');
  await expect(bubble).toBeVisible();
  await expect.poll(async () => await right(bubble) <= await drawnWidth(page)).toBe(true);

  await page.evaluate(() => {
    const b = document.createElement('button');
    b.id = 'rand-knopf';
    b.style.cssText = 'position:fixed;right:0;top:300px;width:20px;height:20px;z-index:99999';
    b.setAttribute('data-tip', 'Ein langer Hinweis am rechten Fensterrand');
    document.body.appendChild(b);
  });
  await page.hover('#rand-knopf');
  const tip = page.locator('.tip-layer');
  await expect(tip).toBeVisible();
  await expect.poll(async () => await right(tip) <= await drawnWidth(page)).toBe(true);
});
