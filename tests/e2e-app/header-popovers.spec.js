// Kopf-Popovers oben rechts (Komplettanalyse ⋯, Schreibsprint, Tagesziel-Ring,
// Ablage, Avatar-Menü) gegen die ECHTE App mit vollem CSS.
//
// Warum diese Schicht: Rahmen und Breite entstehen aus der Kaskade mehrerer
// Dateien (header-actions.css, komplett-status.css, Tokens) — ein Unit-Test
// sieht nur eine davon. Geprüft wird der berechnete Stil.
//
// Rahmen nach DESIGN.md (Popover-Menüs): `--radius-lg`, `--shadow-md`, für alle
// fünf derselbe. Das Komplettanalyse-Panel hat eine feste Breite (Status und
// Token-Zähler ändern sich im Poll-Takt), aber nicht breiter als 17rem.

const { test, expect } = require('@playwright/test');
const { attachConsoleGuard } = require('../e2e/_helpers/console-guard');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const POPOVERS = ['komplett-status-panel', 'avatar-menu-panel', 'today-ring-popover', 'ablage-popover', 'header-sprint-popover'];

test.beforeEach(async ({ page }) => {
  attachConsoleGuard(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await bootApp(page);
  await selectSeededBook(page);
});

test('alle Kopf-Popovers tragen denselben Rahmen (Ecken, Schatten, Ebene)', async ({ page }) => {
  // Nicht jedes Popover rendert im Seed-Buch (Tagesziel braucht ein Ziel) —
  // der Rahmen hängt nur an der Klasse, also an Sonden im Kopf messen.
  const frames = await page.evaluate((classes) => {
    const host = document.querySelector('.header-actions');
    return classes.map((c) => {
      const el = document.createElement('div');
      el.className = c;
      el.style.display = 'block';
      host.appendChild(el);
      const cs = getComputedStyle(el);
      const f = { c, radius: cs.borderTopLeftRadius, shadow: cs.boxShadow, z: cs.zIndex, position: cs.position };
      el.remove();
      return f;
    });
  }, POPOVERS);
  const radiusLg = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--radius-lg').trim());
  for (const f of frames) {
    expect(f.radius, f.c).toBe(radiusLg);
    expect(f.position, f.c).toBe('absolute');
    expect(f.shadow, f.c).toBe(frames[0].shadow);
    expect(f.z, f.c).toBe(frames[0].z);
  }
});

test('Komplettanalyse-Panel hat eine feste Breite von höchstens 17rem', async ({ page }) => {
  await page.locator('.komplett-status-wrap .icon-btn').click();
  const panel = page.locator('.komplett-status-panel');
  await expect(panel).toBeVisible();
  const { w, rem } = await panel.evaluate((el) => ({
    w: el.getBoundingClientRect().width,
    rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
  }));
  expect(w).toBeLessThanOrEqual(17 * rem + 0.5);
  expect(w).toBeGreaterThanOrEqual(16 * rem);
});

test('Komplettanalyse-Status im Lauf: zwei feste Zeilen, kurz wie lang gleich hoch', async ({ page }) => {
  const setStatus = (text) => page.evaluate((t) => {
    const j = window.Alpine.store('jobs');
    j.alleAktualisierenLoading = true;
    j.alleAktualisierenProgress = 40;
    j.alleAktualisierenStatus = t;
    window.__app.showKomplettStatus = true;
  }, text);
  const status = page.locator('.komplett-status-panel .job-progress .card-status');
  const measure = () => status.evaluate((el) => ({
    h: el.getBoundingClientRect().height,
    fs: parseFloat(getComputedStyle(el).fontSize),
  }));

  await setStatus('Kurz');
  await expect(status).toHaveText('Kurz');
  const short = await measure();
  await setStatus('KI extrahiert Figuren, Schauplätze, Fakten, Szenen und Ereignisse aus Kapitel 7 von 11 …');
  await expect(status).toContainText('KI extrahiert');
  const long = await measure();

  expect(long.h).toBeCloseTo(short.h, 1);
  // Eine Zeile ist ~1.2 × Schriftgrösse hoch, zwei liegen sicher über 2 ×.
  expect(long.h).toBeGreaterThanOrEqual(2 * long.fs);
  await page.evaluate(() => { window.Alpine.store('jobs').alleAktualisierenLoading = false; });
});
