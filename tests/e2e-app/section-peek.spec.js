// Leiste «Abschnitt daneben» gegen die ECHTE App, alles per Tastatur
// (docs/notebook-editor.md). Warum E2E: Fokus, Scrollfläche, Combobox und
// Abschnittswechsel greifen über Root, Leiste und Editor ineinander.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');
const { EDIT_SEL } = require('./_helpers/notebook');

const CARD = '#section-peek-card';
const BODY = `${CARD} .section-peek__body`;
const TEXT = `${CARD} .section-peek__text`;
const FILL = '<p>Lorem ipsum dolor sit amet, consetetur sadipscing elitr.</p>'.repeat(60);
let ids = [];

const current = (page) => page.evaluate(() => window.__app.currentPage?.id ?? null);
const open = async (page, id) => {
  await page.evaluate((pid) => window.__app.gotoPageById(pid), id);
  await page.waitForFunction((pid) => window.__app.currentPage?.id === pid && window.__app.originalHtml !== null && !window.__app.pageContentLoading, id);
};
const peeked = (page, text) => expect(page.locator(TEXT)).toContainText(text);

test.beforeEach(async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  ids = await page.evaluate(async ({ bid, fill }) => {
    const repo = await window.__testContentRepo();
    const out = [];
    for (const n of ['A', 'B', 'C']) out.push((await repo.createPage({ book_id: parseInt(bid, 10), name: `Peek ${n}`, html: `<p>Anfang ${n}.</p>${fill}` })).id);
    await window.__app.loadPages();
    return out;
  }, { bid: bookId, fill: FILL });
  await open(page, ids[0]);
  await open(page, ids[1]);
});
test.afterEach(async ({ page }) => {
  for (const id of ids) await page.evaluate((pid) => window.__app.deletePageById(pid, { confirm: false }), id).catch(() => {});
  ids = [];
});

test('öffnen, scrollen, blättern, tauschen, wählen, zurück', async ({ page }) => {
  const [a, b] = ids;
  await page.keyboard.press('Control+Shift+Digit0');
  await peeked(page, 'Anfang A.');
  await expect(page.locator(BODY)).toBeFocused();

  await page.keyboard.press('PageDown');
  await expect.poll(() => page.locator(BODY).evaluate(el => el.scrollTop)).toBeGreaterThan(50);

  // Blättern bewegt nur die Leiste.
  await page.keyboard.press('j');
  await peeked(page, 'Anfang B.');
  await expect.poll(() => page.locator(BODY).evaluate(el => el.scrollTop)).toBe(0);
  await page.keyboard.press('k');
  await peeked(page, 'Anfang A.');
  await page.keyboard.press('b');
  await page.waitForTimeout(300); // ein Wechsel bräuchte einen Moment
  expect(await current(page)).toBe(b);

  await page.keyboard.press('Enter');
  await expect.poll(() => current(page)).toBe(a);
  await peeked(page, 'Anfang B.');
  await expect(page.locator(BODY)).toBeFocused();

  await page.keyboard.press('/');
  const list = page.locator(`${CARD} .combobox-trigger`);
  await expect(list).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator(`${CARD} .combobox-wrap input`)).toBeFocused();
  await page.keyboard.type('Peek C');
  await page.keyboard.press('Enter');
  await peeked(page, 'Anfang C.');
  await expect(page.locator(BODY)).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(page.locator(CARD)).toBeVisible();
  expect(await page.locator(CARD).evaluate(el => el.contains(document.activeElement))).toBe(false);
  await page.keyboard.press('Control+Shift+Digit0');
  await expect(page.locator(BODY)).toBeFocused();
  await page.keyboard.press('Control+Shift+Digit0');
  await expect(page.locator(CARD)).toBeHidden();
});

test('B und Alt+Ende pendeln, die Leiste bleibt auf ihrem Abschnitt', async ({ page }) => {
  const [a, b, c] = ids;
  await page.evaluate((id) => window.__app.openSectionPeek(id), c);
  await peeked(page, 'Anfang C.');
  await page.keyboard.press('Escape');
  await page.keyboard.press('b');
  await expect.poll(() => current(page)).toBe(a);
  // Letzter Nachlader des Wechsels: sonst läuft er ins Aufräumen (404).
  const settled = page.waitForResponse(r => r.url().endsWith(`/history/page/${b}`));
  await page.keyboard.press('Alt+End');
  await settled;
  await expect.poll(() => current(page)).toBe(b);
  await expect(page.locator(CARD)).toBeVisible();
  await peeked(page, 'Anfang C.');
});

test('beim Bearbeiten lesen: Text unberührt, gespeicherter Abschnitt zieht nach', async ({ page }) => {
  const [a] = ids;
  await page.evaluate(() => window.__app.startEdit());
  await page.waitForSelector(EDIT_SEL);
  const before = await page.locator(EDIT_SEL).innerHTML();
  await page.keyboard.press('Control+Shift+Digit0');
  await peeked(page, 'Anfang A.');
  await page.keyboard.press('j');
  await page.keyboard.press('k');
  await peeked(page, 'Anfang A.');
  expect(await page.locator(EDIT_SEL).innerHTML()).toBe(before);

  await page.evaluate(async (id) => {
    const repo = await window.__testContentRepo();
    await repo.savePage(id, { html: '<p>Neu gefasst.</p>' });
  }, a);
  await peeked(page, 'Neu gefasst.');

  await page.keyboard.press('Escape');
  await expect(page.locator(EDIT_SEL)).toBeFocused();
});

test('Palette: Strg+Enter öffnet den Abschnitt daneben', async ({ page }) => {
  const [, b] = ids;
  await page.keyboard.press('Control+k');
  await page.keyboard.type('Peek C');
  await expect(page.locator('.palette-item, .palette-row').filter({ hasText: 'Peek C' }).first()).toBeVisible();
  await page.keyboard.press('Control+Enter');
  await peeked(page, 'Anfang C.');
  expect(await current(page)).toBe(b);
  await expect(page.locator(BODY)).toBeFocused();
});

test('Leisten wechseln und kurz gross, auch aus dem Eingabefeld', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 850 });
  const slot = () => page.evaluate(() => window.__app.asideSlot);
  const width = (sel) => page.locator(sel).evaluate(el => Math.round(el.getBoundingClientRect().width));
  await page.keyboard.press('Control+Shift+Digit2');
  await expect(page.locator('#ideen-card .ideen-input')).toBeFocused();
  await page.keyboard.press('Control+Shift+Digit0');
  await expect(page.locator(BODY)).toBeFocused();
  await page.keyboard.press('Control+Shift+Digit7');
  await expect(page.locator('#ideen-card .ideen-input')).toBeFocused();

  const before = await width('#ideen-card');
  await page.keyboard.press('Control+Shift+Period');
  await expect.poll(() => width('#ideen-card')).toBeGreaterThan(before + 100);
  await expect(page.locator('#ideen-card .ideen-input')).toBeFocused();
  await page.keyboard.press('Control+Shift+Digit7');
  await expect(page.locator(BODY)).toBeFocused();
  await expect.poll(() => width(CARD)).toBeGreaterThan(before + 100);
  await page.keyboard.press('Control+Shift+Period');
  await expect.poll(() => width(CARD)).toBe(before);

  // Beide stehen übereinander: jedes Kürzel schliesst seine eigene.
  await page.keyboard.press('Control+Shift+Digit2');
  await expect(page.locator('#ideen-card .ideen-input')).toBeFocused();
  await page.keyboard.press('Control+Shift+Digit2');
  await expect.poll(slot).toBe('peek');
  await page.keyboard.press('Control+Shift+Digit0');
  await expect(page.locator(BODY)).toBeFocused();
  await page.keyboard.press('Control+Shift+Digit0');
  await expect.poll(slot).toBe(null);
  await page.keyboard.press('Control+Shift+Digit7');
  await expect.poll(slot).toBe('peek');
});
