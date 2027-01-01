// «Als Pendenz festhalten» gegen die ECHTE App (siehe playwright.app.config.js):
// Direktive `x-idee-capture` (Kontinuität) schreibt über POST /ideen mit Herkunft; der zweite Klick auf denselben Befund legt nichts an; das
// Ideen-Board zeigt die Herkunft in Raster und Liste.
// Das Dev-Seed-Buch hat keine Befunde — der Kontinuitäts-Check
// kommt per Route-Interception mit den echten IDs des Seeds.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook, json } = require('./_helpers/app');

test.describe.configure({ mode: 'serial' });

const tr = (page, key, params) => page.evaluate(([k, p]) => window.__app.t(k, p), [key, params || null]);
const board = (page, bookId) => page.evaluate((id) => fetch(`/ideen/board?book_id=${id}`).then(r => r.json()), bookId);
const removeIdeen = (page, ids) => page.evaluate((list) => Promise.all(list.map(i => fetch(`/ideen/${i}`, { method: 'DELETE' }))), ids);

async function seedChapter(page) {
  const ch = await page.evaluate(() => window.Alpine.store('nav').tree
    .find(i => i.type === 'chapter' && !i.solo && (i.pages || []).length >= 2));
  expect(ch, 'Seed-Buch braucht ein Kapitel mit >= 2 Abschnitten').toBeTruthy();
  return { id: ch.id, name: ch.name, pageName: ch.pages[0].name, pageId: ch.pages[0].id };
}

test('Kontinuität → Pendenz am Abschnitt, Dublette gesperrt, Herkunft im Board', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const before = new Set((await board(page, bookId)).ideen.map(i => i.id));
  const ch = await seedChapter(page);
  await page.route(`**/jobs/kontinuitaet/${bookId}`, json({
    checked_at: '2026-10-01T10:00:00Z', model: 'mock', summary: '',
    issues: [{ id: 4711, typ: 'figur', schwere: 'kritisch', stelle_a: `${ch.name}: ${ch.pageName}`, chapter_ids: [ch.id],
      beschreibung: 'Augenfarbe wechselt.', empfehlung: 'Eine Farbe festlegen.', resolved: false, dismissed: false }],
  }));
  let created = [];
  try {
    await page.evaluate(() => window.__app.toggleKontinuitaetCard());
    const card = page.locator('.card--kontinuitaet');
    const row = card.locator('.entity-list .entity-row').first();
    await expect(row).toBeVisible({ timeout: 20000 });
    // Nicht die Zeilenmitte: dort liegt je nach Breite der Abschnitts-Chip, der springt.
    await row.locator('.row-expand').click();
    const btn = card.locator('.idee-capture-btn').first();
    await expect(btn).toBeVisible();
    await expect(btn).toHaveAttribute('aria-label', await tr(page, 'ideen.capture.action'));
    // Platz: in der Icon-Gruppe der Zeile, keine eigene Zeile, auch schmal im Bild.
    const size = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 900 });
    await expect.poll(() => btn.evaluate((el) => {
      const b = el.getBoundingClientRect(), c = el.closest('.row-end').querySelector('.row-expand').getBoundingClientRect();
      const btns = [...el.closest('.entity-list').querySelectorAll('button')].filter(x => x.offsetParent);
      const tag = el.closest('.entity-row').querySelector('.severity-tag').getBoundingClientRect();
      return Math.abs(b.top - c.top) < 2 && tag.top < b.bottom && tag.bottom > b.top && b.right <= c.left && btns.every(x => x.getBoundingClientRect().right <= document.documentElement.clientWidth);
    })).toBe(true);
    await page.setViewportSize(size);

    await btn.click();
    await expect(page.locator('.job-toast-msg')).toHaveText(await tr(page, 'ideen.capture.done'));
    await expect(btn).toHaveClass(/idee-capture-btn--done/);
    // Klick auf den Knopf klappt die Zeile nicht zu (Propagation gestoppt).
    await expect(btn).toBeVisible();

    let mine = (await board(page, bookId)).ideen.filter(i => !before.has(i.id));
    created = mine.map(i => i.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ page_id: ch.pageId, sources: [{ kind: 'continuity', ref: 'issue:4711' }] });
    expect(mine[0].content).toBe('Augenfarbe wechselt.\nEine Farbe festlegen.');

    await btn.click();
    await expect(page.locator('.job-toast-msg')).toHaveText(await tr(page, 'ideen.capture.duplicate'));
    mine = (await board(page, bookId)).ideen.filter(i => !before.has(i.id));
    expect(mine).toHaveLength(1);

    // Board: Herkunft an der Karte im Raster und in der Liste.
    await page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId);
    const boardCard = page.locator('#ideen-board-card');
    const label = await tr(page, 'ideen.source.continuity');
    const gridCard = boardCard.locator(`[data-idee-card-id="${created[0]}"]`);
    await expect(gridCard.locator('.idee-source')).toHaveText(label, { timeout: 20000 });
    await boardCard.evaluate((el) => window.Alpine.$data(el).setView('list'));
    await expect(boardCard.locator(`tr[data-idee-row-id="${created[0]}"] .idee-source`)).toHaveText(label);
    await boardCard.evaluate((el) => window.Alpine.$data(el).setView('board'));
  } finally {
    await removeIdeen(page, created);
  }
});

test('Zusammengeführte Idee zeigt jede Herkunft ihrer Teile im Board', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const ch = await seedChapter(page);
  const post = (body) => page.evaluate((b) => fetch('/ideen', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b),
  }).then(r => r.json()), { book_id: bookId, page_id: ch.pageId, ...body });
  const a = await post({ content: 'Aus dem Buch-Chat', source: { kind: 'chat_book', ref: `msg:e2e-${Date.now()}:0` } });
  const b = await post({ content: 'Aus der Prüfung', source: { kind: 'continuity', ref: `issue:e2e-${Date.now()}` } });
  const created = [a.id];
  try {
    const m = await page.evaluate(([t, s]) => fetch(`/ideen/${t}/merge`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source_ids: [s] }),
    }).then(r => r.json()), [a.id, b.id]);
    expect(m.idee.sources.map(x => x.kind)).toEqual(['chat_book', 'continuity']);

    await page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId);
    const boardCard = page.locator('#ideen-board-card');
    const label = `${await tr(page, 'ideen.source.chat_book')}, ${await tr(page, 'ideen.source.continuity')}`;
    await expect(boardCard.locator(`[data-idee-card-id="${a.id}"] .idee-source`)).toHaveText(label, { timeout: 20000 });
    await boardCard.evaluate((el) => window.Alpine.$data(el).setView('list'));
    await expect(boardCard.locator(`tr[data-idee-row-id="${a.id}"] .idee-source`)).toHaveText(label);
    await boardCard.evaluate((el) => window.Alpine.$data(el).setView('board'));
  } finally {
    await removeIdeen(page, created);
  }
});
