// Ideen-Karte gegen die ECHTE App: eine offene Idee wird mit einem Klick auf den
// Haken neben dem ⋯-Knopf erledigt (Hover-Reveal, gleicher Schreibpfad wie das
// Menü), und ein Hinweis des Erledigt-Checks steht schon ohne offene Karte an
// der Plakette des ⋯-Knopfs im Editor-Kopf.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

let created = [];

test.afterEach(async ({ page }) => {
  for (const id of created) await page.evaluate((i) => fetch(`/ideen/${i}`, { method: 'DELETE' }), id);
  created = [];
});

async function seedIdeen(page, bookId, contents) {
  return page.evaluate(async ({ id, contents }) => {
    const tree = await fetch(`/content/books/${id}/tree`).then(r => r.json());
    const pageId = tree.chapters[0].pages[0].id;
    const ids = [];
    for (const content of contents) {
      const row = await fetch('/ideen', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: id, page_id: pageId, content }),
      }).then(r => r.json());
      ids.push(row.id);
    }
    return { pageId, ids };
  }, { id: bookId, contents });
}

test('ideen: Haken an der Zeile erledigt die Idee mit einem Klick', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const { pageId, ids } = await seedIdeen(page, bookId, ['Brief erwähnen']);
  created = ids;

  await page.evaluate(async (pid) => {
    await window.__app.selectPage(window.Alpine.store('nav').pages.find(p => p.id === pid));
  }, pageId);
  await page.evaluate(() => window.__app.toggleIdeenCard());
  const item = page.locator(`#ideen-card [data-idee-id="${ids[0]}"]`);
  await expect(item).toBeVisible();

  const done = item.locator('.idee-done-btn');
  await item.hover();
  await done.click();
  await expect.poll(() => page.evaluate(async ({ pid, id }) => {
    const rows = await fetch(`/ideen?page_id=${pid}`, { cache: 'no-store' }).then(r => r.json());
    return rows.find(i => i.id === id)?.status;
  }, { pid: pageId, id: ids[0] })).toBe('erledigt');
  // Erledigt: kein Haken mehr (die Zeile steht unter dem Strich ohne Abkürzung).
  await expect(page.locator(`#ideen-card [data-idee-id="${ids[0]}"] .idee-done-btn`)).toHaveCount(0);
});

// Abhaken in Serie: der Haken wirkt sofort (optimistisch), ein noch laufender
// Request sperrt nur seine eigene Idee — der Klick auf die nächste geht nicht
// verloren. Scheitert das Speichern, steht die Idee wieder offen da.
async function openIdeenAt(page, pageId) {
  await page.evaluate(async (pid) => {
    await window.__app.selectPage(window.Alpine.store('nav').pages.find(p => p.id === pid));
  }, pageId);
  await page.evaluate(() => { if (!window.__app.showIdeenCard) window.__app.toggleIdeenCard(); });
}

test('ideen: Haken in Serie, während der erste Request noch läuft', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const { pageId, ids } = await seedIdeen(page, bookId, ['Erste Szene', 'Zweite Szene']);
  created = ids;
  // Der erste PATCH hängt, bis der zweite Klick erfolgt ist.
  let release;
  const gate = new Promise(r => { release = r; });
  await page.route(new RegExp(`/ideen/${ids[0]}$`), async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    await gate;
    await route.continue();
  });
  await openIdeenAt(page, pageId);
  for (const id of ids) await expect(page.locator(`#ideen-card [data-idee-id="${id}"] .idee-done-btn`)).toHaveCount(1);

  const first = page.locator(`#ideen-card [data-idee-id="${ids[0]}"]`);
  await first.hover();
  await first.locator('.idee-done-btn').click();
  // Sofort erledigt, obwohl der Server noch nicht geantwortet hat.
  await expect(page.locator(`#ideen-card [data-idee-id="${ids[0]}"] .idee-done-btn`)).toHaveCount(0);
  const second = page.locator(`#ideen-card [data-idee-id="${ids[1]}"]`);
  await second.hover();
  await expect(second.locator('.idee-done-btn')).toBeEnabled();
  await second.locator('.idee-done-btn').click();
  release();
  // Nur die eigenen Ideen: frühere Specs im selben Shard lassen erledigte Ideen
  // am selben Abschnitt zurück.
  await expect.poll(() => page.evaluate(async ({ pid, own }) => {
    const rows = await fetch(`/ideen?page_id=${pid}`, { cache: 'no-store' }).then(r => r.json());
    return rows.filter(i => own.includes(i.id) && i.status === 'erledigt').map(i => i.id).sort((a, b) => a - b);
  }, { pid: pageId, own: ids })).toEqual([...ids].sort((a, b) => a - b));
});

test('ideen: scheitert das Abhaken, steht die Idee wieder offen da', async ({ page, consoleGuard }) => {
  consoleGuard.ignore(/500|Internal Server Error/);
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const { pageId, ids } = await seedIdeen(page, bookId, ['Bleibt offen']);
  created = ids;
  await page.route(new RegExp(`/ideen/${ids[0]}$`), (route) => (route.request().method() === 'PATCH'
    ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error_code: 'INTERNAL' }) })
    : route.continue()));
  await openIdeenAt(page, pageId);
  const item = page.locator(`#ideen-card [data-idee-id="${ids[0]}"]`);
  await item.hover();
  await item.locator('.idee-done-btn').click();
  await expect(page.locator('#ideen-card .card-status--error')).toBeVisible();
  await expect(page.locator(`#ideen-card [data-idee-id="${ids[0]}"] .idee-done-btn`)).toHaveCount(1);
});

// Haken und ⋯ liegen beim Überfahren über dem Zeilenende: ohne deckende Fläche
// wären sie und der Text unlesbar. In Ruhe hat der Text die ganze Breite.
test('ideen: Text nutzt die ganze Breite, Haken und ⋯ decken beim Überfahren', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const { pageId, ids } = await seedIdeen(page, bookId, ['mm '.repeat(120).trim()]);
  created = ids;
  await openIdeenAt(page, pageId);
  const item = page.locator(`#ideen-card [data-idee-id="${ids[0]}"]`);
  const menu = item.locator('.idee-menu');
  await page.mouse.move(0, 0);
  await expect(menu).toHaveCSS('opacity', '0');
  await item.hover();
  await expect(menu).toHaveCSS('opacity', '1');
  const { free, alpha } = await item.evaluate((el) => {
    const bg = getComputedStyle(el.querySelector('.idee-menu')).backgroundColor;
    const box = (sel) => el.querySelector(sel).getBoundingClientRect().right;
    return { free: el.getBoundingClientRect().right - box('.idee-content'), alpha: /^rgb\(/.test(bg) };
  });
  expect(free).toBeLessThanOrEqual(2);
  expect(alpha).toBe(true);

  // Der Stufen-Punkt steht neben der ersten Zeile und rückt keine Zeile ein.
  await page.evaluate((id) => {
    const d = window.Alpine.$data(document.getElementById('ideen-card'));
    return d.setIdeeStatus(d.ideen.find(i => i.id === id), 'in_arbeit');
  }, ids[0]);
  await page.mouse.move(0, 0);
  await expect(item.locator('.idee-status-mark')).toHaveCSS('opacity', '1');
  const mark = await item.evaluate((el) => {
    const text = el.querySelector('.idee-content');
    const range = document.createRange();
    range.selectNodeContents(text);
    const [first] = range.getClientRects();
    const dot = el.querySelector('.idee-status-mark .dot').getBoundingClientRect();
    return {
      indent: first.left - text.getBoundingClientRect().left,
      gap: first.left - dot.right,
      offCenter: Math.abs((dot.top + dot.bottom) / 2 - (first.top + first.bottom) / 2),
    };
  });
  expect(mark.indent).toBeLessThan(1);
  expect(mark.gap).toBeGreaterThan(2);
  expect(mark.offCenter).toBeLessThan(1.5);
});

test('ideen: Hinweis des Erledigt-Checks färbt die Plakette am ⋯-Knopf und steht im Menü', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  // Frühere Specs im selben Shard können offene Ideen am ersten Abschnitt
  // liegen lassen: die Plakette zählt sie mit, also gegen den Ausgangsstand prüfen.
  // Zählung wie badges.js: offene Ideen des Abschnitts, beim Einabschnitts-Kapitel
  // plus die des Kapitels. Den Abschnitt dafür NICHT öffnen — eine zweite Auswahl
  // desselben Abschnitts lädt die Plakette nicht neu.
  const before = await page.evaluate(async (id) => {
    const { isOpenIdee, ideenPlace } = await import('/js/book/ideen-shared.js');
    const tree = await fetch(`/content/books/${id}/tree`).then(r => r.json());
    const pid = tree.chapters[0].pages[0].id;
    const chapterId = ideenPlace(window.Alpine.store('nav').tree, { kind: 'page', id: pid })?.chapterId ?? null;
    const open = async (q) => (await fetch(`/ideen?${q}`, { cache: 'no-store' }).then(r => r.json())).filter(isOpenIdee).length;
    return (await open(`page_id=${pid}`)) + (chapterId ? await open(`chapter_id=${chapterId}`) : 0);
  }, bookId);
  const { pageId, ids } = await seedIdeen(page, bookId, ['Hund einführen', 'Ofen beschreiben']);
  created = ids;
  // Hinweis direkt über die Antwort der Ideen-Route einspielen: der Check-Job
  // bräuchte einen KI-Provider. Geprüft wird die Anzeige, nicht der Job.
  await page.route(/\/ideen\?page_id=\d+$/, async (route) => {
    const res = await route.fetch();
    const rows = await res.json();
    for (const r of rows) if (r.id === ids[0]) r.check_hint = { beleg: 'Der Hund', page_id: pageId, page_name: 'x', begruendung: '' };
    await route.fulfill({ response: res, json: rows });
  });

  await page.evaluate(async (pid) => {
    await window.__app.selectPage(window.Alpine.store('nav').pages.find(p => p.id === pid));
  }, pageId);
  await page.waitForFunction(() => window.__app.currentPageIdeenHintCount === 1);
  const badge = page.locator('#editor-card .icon-btn-badge--ok');
  await expect(badge).toBeVisible();
  await expect(badge).toHaveText(String(before + 2));
});
