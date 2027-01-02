// Command-Palette gegen die ECHTE App: Fokus nach Klicks neben einen Eintrag,
// Optik des Suchfelds (generische input[type=text]-Regel darf nicht gewinnen),
// Handy: Schliessen-Knopf und Panelhöhe über der Bildschirmtastatur.
const { test, expect } = require('./_helpers/warm-app');
const { bootSeededBook } = require('./_helpers/app');

const open = async (page) => {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('palette:open')));
  await expect(page.locator('.palette-input')).toBeFocused();
};

test('Palette: Klick auf Überschrift, Legende oder deaktivierten Eintrag lässt die Tastatur im Suchfeld', async ({ page }) => {
  await bootSeededBook(page);
  await open(page);
  const input = page.locator('.palette-input');
  for (const sel of ['.palette-section-label', '.palette-legend']) {
    await page.locator(sel).first().click();
    await expect(input).toBeFocused();
  }
  await page.evaluate(() => { window.Alpine.store('nav').selectedBookId = ''; });
  await page.locator('.palette-item--disabled').first().click({ force: true });
  await expect(page.locator('.palette-toast')).toBeVisible();
  await expect(input).toBeFocused();
  await page.keyboard.type('fig');
  await expect(input).toHaveValue('fig');
  await page.keyboard.press('Escape');
  await expect(page.locator('.palette-overlay')).toBeHidden();
});

test('Palette: Suchfeld ohne eigenen Kasten, Text bündig mit der Liste', async ({ page }) => {
  await bootSeededBook(page);
  await open(page);
  const g = await page.evaluate(() => {
    const input = document.querySelector('.palette-input');
    const cs = getComputedStyle(input);
    const label = document.querySelector('.palette-section-label');
    return {
      top: cs.borderTopWidth, left: cs.borderLeftWidth, font: cs.fontSize,
      textX: input.getBoundingClientRect().left + parseFloat(cs.paddingLeft),
      labelX: label.getBoundingClientRect().left + parseFloat(getComputedStyle(label).paddingLeft),
    };
  });
  expect(g.top).toBe('0px');
  expect(g.left).toBe('0px');
  expect(g.font).toBe('16px');
  expect(Math.abs(g.textX - g.labelX)).toBeLessThanOrEqual(1);
  await expect(page.locator('.palette-close')).toBeHidden();
});

test.describe('frischer Start', () => {
  test.use({ freshApp: true }); // Skript vor dem Start
  test('Palette am Handy: Schliessen-Knopf, Panel endet über der Bildschirmtastatur', async ({ page }) => {
    // Tastatur-Attrappe: Headless-Chromium fährt keine aus, darum ein eigener
    // visualViewport, dessen Höhe der Test ändert.
    await page.addInitScript(() => {
      const vv = new EventTarget();
      Object.assign(vv, { offsetTop: 0, offsetLeft: 0, pageTop: 0, pageLeft: 0, width: 390, height: 844, scale: 1 });
      Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await bootSeededBook(page);
    await open(page);
    const bottom = () => page.evaluate(() => document.querySelector('.palette-panel').getBoundingClientRect().bottom);
    expect(await bottom()).toBeGreaterThan(700);
    await page.evaluate(() => { window.visualViewport.height = 500; window.visualViewport.dispatchEvent(new Event('resize')); });
    await expect.poll(bottom).toBeLessThanOrEqual(500);
    // iOS schiebt das sichtbare Band zusätzlich nach unten.
    await page.evaluate(() => { window.visualViewport.offsetTop = 60; window.visualViewport.dispatchEvent(new Event('scroll')); });
    await expect.poll(() => page.evaluate(() => document.querySelector('.palette-panel').getBoundingClientRect().top)).toBeGreaterThanOrEqual(60);
    await expect.poll(bottom).toBeLessThanOrEqual(560);
    const box = await page.locator('.palette-close').boundingBox();
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(40);
    await page.locator('.palette-close').click();
    await expect(page.locator('.palette-overlay')).toBeHidden();
  });
});

test('Palette: Label verschiebt sich beim Tippen nicht (Treffer so breit wie der Rest)', async ({ page }) => {
  await bootSeededBook(page);
  await open(page);
  const input = page.locator('.palette-input');
  for (const q of ['we', 'wer', 'werk', 'fi', 'fig', 'figu']) {
    await input.fill(q);
    await expect(page.locator('.palette-item-label .palette-mark').filter({ hasText: new RegExp(`^${q}$`, 'i') }).first()).toBeVisible();
    // Jedes markierte Label gegen dasselbe Element ohne Markierung.
    const shifted = await page.evaluate(() => {
      const width = (node) => { const r = document.createRange(); r.selectNodeContents(node); return r.getBoundingClientRect().width; };
      return [...document.querySelectorAll('.palette-item-label')].filter((el) => el.querySelector('.palette-mark')).map((el) => {
        const plain = el.cloneNode(false);
        plain.textContent = el.textContent;
        el.after(plain);
        const diff = width(el) - width(plain);
        plain.remove();
        return { label: el.textContent, diff };
      }).filter((r) => Math.abs(r.diff) >= 0.1);
    });
    expect(shifted, `Verschoben bei «${q}»`).toEqual([]);
  }
});

for (const width of [1280, 390]) {
  test(`Palette: Eintrag mit Plakette so hoch wie ohne (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await bootSeededBook(page);
    await open(page);
    await page.locator('.palette-input').fill('figuren');
    await expect(page.locator('.palette-item .badge-info:visible').first()).toBeVisible();
    // Derselbe Eintrag mit und ohne Plaketten, damit Umbrüche in der Beschreibung
    // nicht mitzählen; alle Plaketten-Arten der Zeile, am Handy auch neben einem
    // überlangen Label (dort kürzt es mit «…»).
    const befunde = await page.evaluate((mobil) => {
      const item = [...document.querySelectorAll('.palette-item')].find((e) => e.querySelector('.badge-info')?.checkVisibility());
      const probe = item.cloneNode(true);
      item.after(probe);
      const row = probe.querySelector('.palette-item-headrow');
      const label = row.querySelector('.palette-item-label');
      const out = [];
      for (const text of [label.textContent, ...(mobil ? ['Sehr langer Eintrag '.repeat(6)] : [])]) {
        label.textContent = text;
        row.replaceChildren(label);
        const ohne = probe.getBoundingClientRect().height;
        for (const cls of ['badge badge--sm badge-info', 'badge badge--sm badge-neutral', 'stage-badge stage--offen', 'gz-subtyp-badge gz-subtyp-badge--tod']) {
          const b = document.createElement('span');
          b.className = cls;
          b.textContent = 'Komplettanalyse';
          row.replaceChildren(label, b);
          const mit = probe.getBoundingClientRect().height;
          const ragt = b.getBoundingClientRect().right > probe.getBoundingClientRect().right;
          if (Math.abs(mit - ohne) > 0.1 || ragt) out.push({ cls, text: text.slice(0, 20), ohne, mit, ragt });
        }
      }
      probe.remove();
      return out;
    }, width < 600);
    expect(befunde).toEqual([]);
  });
}

for (const width of [1280, 390]) {
  test(`Palette: Panel steht beim Tippen still, Volltexttreffer flackern nicht (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await bootSeededBook(page);
    await open(page);
    await page.evaluate(() => {
      const seen = window.__seen = { heights: new Set(), fulltext: [] };
      const tick = () => {
        const panel = document.querySelector('.palette-panel');
        if (!panel?.checkVisibility()) return;
        seen.heights.add(Math.round(panel.getBoundingClientRect().height));
        const n = document.querySelectorAll('.palette-section[aria-labelledby="palette-sec-fulltext"] .palette-item').length;
        if (seen.fulltext.at(-1) !== n) seen.fulltext.push(n);
        requestAnimationFrame(tick);
      };
      tick();
    });
    const input = page.locator('.palette-input');
    const hits = page.locator('.palette-section[aria-labelledby="palette-sec-fulltext"] .palette-item');
    await input.pressSequentially('das', { delay: 30 });
    await expect(hits.first()).toBeVisible();
    const antwort = page.waitForResponse((r) => r.url().includes('/search?') && r.url().includes('q=dass'));
    await input.pressSequentially('s');
    await antwort;
    await expect(hits.first()).toBeVisible();
    await input.fill('qqxxqq');
    await expect(hits).toHaveCount(0);
    const seen = await page.evaluate(() => ({ heights: [...window.__seen.heights], fulltext: window.__seen.fulltext }));
    expect(seen.heights).toHaveLength(1);
    // 0 nur ganz am Anfang und nach der fremden Eingabe, nie zwischen zwei Buchstaben.
    expect(seen.fulltext.slice(1, -1)).not.toContain(0);
  });
}
