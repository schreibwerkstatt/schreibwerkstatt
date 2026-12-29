// Nackte Knöpfe in Listenzeilen (Klapp-Griff, Name): kein eigener Kasten beim
// Überfahren, kein Schrumpfen beim Drücken. Das globale `button:hover`/`:active`
// (buttons-badges.css) gewinnt sonst gegen ihr `background: none` im Ruhezustand.
// Gemessen am echten Stylesheet der App mit je einem Knopf der Klasse.
const { test, expect } = require('@playwright/test');
const { bootApp } = require('./_helpers/app');

const KLASSEN = [
  'history-item-open', 'board-lane-fold', 'motiv-outline-name',
  'mybooks-book-name', 'organizer-chapter-toggle', 'page-revisions-group-toggle',
  'heatmap-tree-toggle', 'log-row-toggle',
];

test('Nackte Zeilen-Knöpfe: Hover ohne Kasten, Druck ohne Schrumpfen', async ({ page }) => {
  await bootApp(page);
  await page.evaluate((klassen) => {
    const host = document.createElement('div');
    host.id = 'probe-host';
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:var(--color-surface);display:flex;flex-direction:column;align-items:flex-start;gap:20px;padding:40px';
    for (const k of klassen) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = k;
      b.textContent = 'Probe';
      host.append(b);
    }
    document.body.append(host);
  }, KLASSEN);

  const mess = (loc) => loc.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map(a => a.finished));
    const cs = getComputedStyle(el);
    return { hover: el.matches(':hover'), bg: cs.backgroundColor, transform: cs.transform };
  });
  for (const k of KLASSEN) {
    const btn = page.locator(`#probe-host > .${k}`);
    await btn.hover();
    const soll = { hover: true, bg: 'rgba(0, 0, 0, 0)', transform: 'none' };
    expect.soft(await mess(btn), `${k}: Hover`).toEqual(soll);
    await page.mouse.down();
    expect.soft(await mess(btn), `${k}: gedrückt`).toEqual(soll);
    await page.mouse.up();
  }
});
