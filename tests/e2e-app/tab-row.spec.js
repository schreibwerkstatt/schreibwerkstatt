// Tab-Reihen (`.tabs`, public/js/tab-row.js) gegen die ECHTE App: Mitscrollen,
// Tastatur und Beschriftung hängen am Layout und am echten Template-Baum —
// ein Fixture-Harness sieht weder die Scrollbreite noch die Karten-Scopes.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootSeededBook } = require('./_helpers/app');

const inRow = (row) => row.evaluate((el) => {
  const b = el.querySelector('.tabs-btn--active')?.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  return !!b && b.left >= r.left - 1 && b.right <= r.right + 1;
});

test.describe('schmal', () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test('von aussen gesetzter Reiter wird in den sichtbaren Teil der Reihe gescrollt', async ({ page }) => {
    await bootSeededBook(page);
    await page.evaluate(() => window.__app.toggleBookSettingsCard());
    const row = page.locator('.card--settings [role="tablist"]:visible').first();
    await expect(row).toBeVisible();
    const y = await page.evaluate(() => window.scrollY);
    await row.evaluate((el) => { window.Alpine.$data(el).value = 'danger'; });
    await expect.poll(() => inRow(row)).toBe(true);
    expect(await row.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.scrollY), 'die Seite scrollt nicht mit').toBe(y);
  });
});

test('Motiv-Ansicht: Pfeiltaste wechselt, nur der aktive Reiter ist Tab-Stopp', async ({ page }) => {
  await bootSeededBook(page);
  await page.evaluate(() => window.__app.toggleMotivCard());
  const tabs = page.locator('.motiv-view-tabs [role="tab"]');
  await tabs.first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.nth(1)).toBeFocused();
  expect(await tabs.evaluateAll((els) => els.map((e) => e.tabIndex))).toEqual([-1, 0, -1, -1]);
  await tabs.first().click();
});

test('Alt+Pfeil bleibt dem Browser: Reiter wechselt nicht', async ({ page }) => {
  await bootSeededBook(page);
  await page.evaluate(() => window.__app.toggleAdminUsersCard());
  const tabs = page.locator('[role="tablist"]:visible [role="tab"]');
  await tabs.first().focus();
  const prevented = await tabs.first().evaluate((el) => {
    const e = new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true, cancelable: true });
    el.dispatchEvent(e);
    return e.defaultPrevented;
  });
  expect(prevented).toBe(false);
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
});

test('Äussere Reihe springt mit End nicht in die Unterreiter ihres Panels', async ({ page }) => {
  await bootSeededBook(page);
  await page.evaluate(() => window.__app.toggleAdminSettingsCard());
  const rail = page.locator('.tabs--rail[role="tablist"]:visible');
  await expect(rail).toBeVisible();
  await rail.evaluate((el) => { window.Alpine.$data(el).value = 'provider'; });
  await expect(page.locator('.admin-settings-subtabs-wrap [role="tablist"]')).toBeVisible();
  await rail.locator('.tabs-btn--active').focus();
  await page.keyboard.press('End');
  await expect(rail.locator('[role="tab"]').last()).toBeFocused();
});

test('Figuren-Reiter: Tabliste mit mittig stehender Beschriftung', async ({ page }) => {
  const bookId = await bootSeededBook(page);
  const before = await page.evaluate(async (id) => {
    const cur = (await (await fetch(`/figures/${id}`)).json())?.figuren || [];
    await fetch(`/figures/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ figuren: [...cur, { id: 'fig_tabrow', name: 'Tabrow Anna', typ: 'hauptfigur', beziehungen: [], kapitel: [], eigenschaften: [] }] }) });
    await window.__app.loadFiguren(id);
    return cur;
  }, bookId);
  try {
    await page.evaluate(() => window.__app.toggleFiguresCard());
    const row = page.locator('.card--figuren .tabs--fullwidth');
    await expect(row).toHaveAttribute('role', 'tablist');
    const [l, r] = await row.locator('.tabs-btn').first().evaluate((b) => {
      const range = document.createRange(); range.selectNodeContents(b);
      const t = range.getBoundingClientRect(); const q = b.getBoundingClientRect();
      return [t.left - q.left, q.right - t.right];
    });
    expect(Math.abs(l - r)).toBeLessThanOrEqual(2);
  } finally {
    await page.evaluate(({ id, figuren }) => fetch(`/figures/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ figuren, allow_empty: true }) }), { id: bookId, figuren: before });
  }
});
