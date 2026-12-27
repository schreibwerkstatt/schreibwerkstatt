// Ideen-Karte gegen die ECHTE App: die Erledigt-Liste ist klappbar, und der Stand
// wird je Abschnitt gemerkt — über Abschnittswechsel und Neuladen hinweg.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

let created = [];

test.afterEach(async ({ page }) => {
  for (const id of created) await page.evaluate((i) => fetch(`/ideen/${i}`, { method: 'DELETE' }), id);
  created = [];
});

async function openIdeenAt(page, pageId) {
  await page.evaluate(async (pid) => {
    await window.__app.selectPage(window.Alpine.store('nav').pages.find(p => p.id === pid));
    if (!window.__app.showIdeenCard) window.__app.toggleIdeenCard();
  }, pageId);
}

test('ideen: Erledigt-Liste klappt zu, gemerkt je Abschnitt', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const seeded = await page.evaluate(async (id) => {
    const send = (url, method, body) => fetch(url, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).then(r => r.json());
    const out = [];
    for (const p of window.Alpine.store('nav').pages.slice(0, 2)) {
      const row = await send('/ideen', 'POST', { book_id: id, page_id: p.id, content: `Erledigt an ${p.id}` });
      await send(`/ideen/${row.id}`, 'PATCH', { status: 'erledigt' });
      out.push({ pageId: p.id, id: row.id });
    }
    return out;
  }, bookId);
  created = seeded.map(s => s.id);
  expect(seeded).toHaveLength(2);
  const [a, b] = seeded;
  const row = (s) => page.locator(`#ideen-card [data-idee-id="${s.id}"]`);
  const toggle = page.locator('#ideen-card .ideen-section > .collapsible-toggle');

  await openIdeenAt(page, a.pageId);
  await expect(row(a)).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.click();
  await expect(row(a)).toBeHidden();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');

  // Der andere Abschnitt bleibt offen, der erste kommt zugeklappt zurück.
  await openIdeenAt(page, b.pageId);
  await expect(row(b)).toBeVisible();
  await openIdeenAt(page, a.pageId);
  await expect(row(a)).toHaveCount(1);
  await expect(row(a)).toBeHidden();

  await page.reload();
  await bootApp(page);
  await selectSeededBook(page);
  await openIdeenAt(page, a.pageId);
  await expect(row(a)).toHaveCount(1);
  await expect(row(a)).toBeHidden();

  // Wieder aufgeklappt: auch das bleibt.
  await toggle.click();
  await expect(row(a)).toBeVisible();
  await openIdeenAt(page, b.pageId);
  await expect(row(b)).toBeVisible();
  await openIdeenAt(page, a.pageId);
  await expect(row(a)).toBeVisible();
});
