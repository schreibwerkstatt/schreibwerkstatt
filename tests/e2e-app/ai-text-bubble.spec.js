// Leiste an markiertem KI-Text (cards/ai-text-bubble-card.js) gegen die echte App:
// sie hängt an Selektion, teleportiertem Markup und per Direktive angemeldeten
// Containern in lazy geladenen Karten.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook, json } = require('./_helpers/app');

const BAR = '.read-bubble-toolbar--ai';
const action = (page, name) => page.locator(`${BAR} [data-read-action="${name}"]`);
const board = (page, bookId) => page.evaluate((id) => fetch(`/ideen/board?book_id=${id}`).then((r) => r.json()), bookId);

async function openReview(page) {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const ch = await page.evaluate(() => {
    const c = window.Alpine.store('nav').tree.find((i) => i.type === 'chapter' && !i.solo && (i.pages || []).length >= 2);
    return { id: c.id, name: c.name };
  });
  await page.route(`**/history/chapter-reviews/${bookId}`, json({
    [ch.id]: [{ id: 9, chapter_id: ch.id, reviewed_at: '2026-10-03T10:00:00.000Z', model: 'm1',
      review_json: { gesamtnote: 4, gesamtnote_begruendung: 'b', zusammenfassung: 'Ein ruhiges Kapitel.', staerken: ['Dialoge'],
        schwaechen: ['Mitte zieht sich <zäh>'], empfehlungen: [{ text: 'Kürzen', prio: 'hoch', kategorie: 'tempo' }], fazit: 'f' } }],
  }));
  await page.evaluate((id) => { window.__app.kapitelReviewChapterId = String(id); if (!window.__app.showKapitelReviewCard) return window.__app.toggleKapitelReviewCard(); }, ch.id);
  const card = page.locator('.card--kapitel');
  await card.locator('.history-item-open').click({ timeout: 20000 });
  await expect(card.locator('.bullet-list.neg li')).toBeVisible();
  return { bookId, ch, card };
}

const mark = (locator) => locator.evaluate((el) => {
  el.scrollIntoView({ block: 'center' });
  document.getSelection().selectAllChildren(el);
});

test('Kapitelbewertung: keine Glühbirnen; Markierung → Leiste → Idee am Kapitel', async ({ page }) => {
  const { bookId, ch, card } = await openReview(page);
  await expect(card.locator('.history-detail .idee-capture-btn')).toHaveCount(0);
  await expect(page.locator(BAR)).toBeHidden();
  const before = new Set((await board(page, bookId)).ideen.map((i) => i.id));
  await mark(card.locator('.bullet-list.neg li'));
  for (const a of ['bookChat', 'idee', 'stash', 'search']) await expect(action(page, a), a).toBeVisible();
  await action(page, 'idee').click();
  await expect(page.locator(BAR)).toBeHidden();
  let mine = [];
  try {
    await expect.poll(async () => { mine = (await board(page, bookId)).ideen.filter((i) => !before.has(i.id)); return mine.length; }).toBe(1);
    expect(mine[0]).toMatchObject({ chapter_id: ch.id, page_id: null, content: 'Mitte zieht sich <zäh>', sources: [{ kind: 'chapter_review' }] });
  } finally {
    await page.evaluate((ids) => Promise.all(ids.map((i) => fetch(`/ideen/${i}`, { method: 'DELETE' }))), mine.map((i) => i.id));
  }
});

test('Ablage bekommt den reinen Text, Esc blendet aus', async ({ page }) => {
  const { card } = await openReview(page);
  await mark(card.locator('.stilbox--review-summary'));
  await expect(page.locator(BAR)).toBeVisible();
  await page.route(/\/stash\/\d+$/, (r) => (r.request().method() === 'POST' ? r.fulfill({ json: { id: 1 } }) : r.continue()));
  const posted = page.waitForRequest((r) => r.method() === 'POST' && /\/stash\/\d+$/.test(r.url()));
  await action(page, 'stash').click();
  expect((await posted).postDataJSON().html).toBe('Ein ruhiges Kapitel.');
  await page.keyboard.press('Escape');
  await expect(page.locator(BAR)).toBeHidden();
});

test('Buch-Chat: Entwurf nennt Bewertung und Kapitel', async ({ page }) => {
  const { ch, card } = await openReview(page);
  await mark(card.locator('.stilbox--review-summary'));
  await action(page, 'bookChat').click();
  const input = page.locator('#book-chat-card .chat-input');
  await expect(input).toHaveValue(/„Ein ruhiges Kapitel\.“\n$/, { timeout: 15000 });
  expect(await input.inputValue()).toContain(`«${ch.name}»`);
});

test('Ausserhalb angemeldeter Texte bleibt die Leiste aus; Klick nach Markierung klappt nicht zu', async ({ page }) => {
  const { card } = await openReview(page);
  await mark(card.locator('.card-title').first());
  await page.waitForTimeout(200);
  await expect(page.locator(BAR)).toBeHidden();
  // Zeile, die per Klick klappt: mit Markierung darin kommt der Klick nicht an, ohne schon.
  const clicks = await page.evaluate(async () => {
    const row = document.createElement('div');
    row.setAttribute('x-data', '{ n: 0 }');
    row.innerHTML = '<div x-ai-text="{ title: \'T\' }" @click="n++"><p>Ein Satz zum Markieren.</p></div>';
    document.body.appendChild(row);
    await window.Alpine.nextTick();
    const p = row.querySelector('p');
    const n = () => window.Alpine.$data(row).n;
    document.getSelection().selectAllChildren(p);
    p.click();
    const marked = n();
    document.getSelection().removeAllRanges();
    p.click();
    const plain = n();
    row.remove();
    return { marked, plain };
  });
  expect(clicks).toEqual({ marked: 0, plain: 1 });
});
