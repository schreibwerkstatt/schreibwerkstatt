// Von einem offenen Inline-Edit direkt zum naechsten Eintrag: der erste wird
// gespeichert, nichts geht still verloren (public/CLAUDE.md «Niemand verliert
// Eingaben», unsaved.js#afterUnsaved). Gegen die echte App, weil der Fehlerfall an
// der Reihenfolge Menue-Klick / @click.outside / Blur haengt.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const post = (page, url, body) => page.evaluate(async ([u, b]) => {
  const r = await fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  if (!r.ok) throw new Error(`${u} ${r.status}`);
  return r.json();
}, [url, body]);
const del = (page, url) => page.evaluate((u) => fetch(u, { method: 'DELETE' }), url);
const menuItem = (page, name) => page.locator('.context-menu:visible').getByRole('menuitem', { name });

async function twoIdeas(page) {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const pageId = await page.evaluate(() => window.Alpine.store('nav').pages[0].id);
  const a = await post(page, '/ideen', { book_id: bookId, page_id: pageId, content: 'Wechsel A' });
  const b = await post(page, '/ideen', { book_id: bookId, page_id: pageId, content: 'Wechsel B' });
  const saved = () => page.evaluate(async ([id, x]) =>
    (await (await fetch(`/ideen/board?book_id=${id}`)).json()).ideen.find(i => i.id === x)?.content, [bookId, a.id]);
  return { bookId, pageId, a, b, saved };
}

for (const way of ['Rechtsklick', 'Klick auf den Text']) {
  test(`Ideen-Board: ${way} auf B speichert A`, async ({ page }) => {
    const { bookId, a, b, saved } = await twoIdeas(page);
    try {
      await page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId);
      const A = page.locator(`#ideen-board-card [data-idee-card-id="${a.id}"]`);
      const B = page.locator(`#ideen-board-card [data-idee-card-id="${b.id}"]`);
      await A.locator('.idee-board-text').click();
      await A.locator('textarea').fill('Wechsel A neu');
      if (way === 'Rechtsklick') {
        await B.click({ button: 'right' });
        await menuItem(page, 'Bearbeiten').click();
      } else {
        await B.locator('.idee-board-text').click();
      }
      await expect(B.locator('textarea')).toHaveValue('Wechsel B');
      await expect.poll(saved).toBe('Wechsel A neu');
      await page.keyboard.press('Escape');
    } finally {
      for (const i of [a, b]) await del(page, `/ideen/${i.id}`);
    }
  });
}

test('Ideen-Leiste: «Bearbeiten» bei B speichert A', async ({ page }) => {
  const { pageId, a, b, saved } = await twoIdeas(page);
  try {
    await page.evaluate(async (id) => {
      await window.__app.selectPage(window.Alpine.store('nav').pages.find(p => p.id === id));
      if (!window.__app.showIdeenCard) await window.__app.toggleIdeenCard();
    }, pageId);
    const A = page.locator(`#ideen-card [data-idee-id="${a.id}"]`);
    const B = page.locator(`#ideen-card [data-idee-id="${b.id}"]`);
    await A.click({ button: 'right' });
    await menuItem(page, 'Bearbeiten').click();
    await A.locator('textarea').fill('Wechsel A neu');
    await B.click({ button: 'right' });
    await menuItem(page, 'Bearbeiten').click();
    await expect(B.locator('textarea')).toHaveValue('Wechsel B');
    await expect.poll(saved).toBe('Wechsel A neu');
    await page.keyboard.press('Escape');
  } finally {
    for (const i of [a, b]) await del(page, `/ideen/${i.id}`);
  }
});

const plotNames = (page, bookId, kind) => page.evaluate(async ([b, k]) =>
  Object.fromEntries((await (await fetch(`/plot?book_id=${b}`)).json())[k].map(x => [x.id, x.name])), [bookId, kind]);

test('Plot: Klick auf den Namen von Strang B speichert Strang A', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const act = await post(page, '/plot/acts', { book_id: bookId, name: 'Wechsel-Akt' });
  const a = await post(page, '/plot/threads', { book_id: bookId, name: 'Wechsel S1' });
  const b = await post(page, '/plot/threads', { book_id: bookId, name: 'Wechsel S2' });
  try {
    await page.evaluate(() => window.__app.togglePlotCard());
    const name = (t) => page.locator('.card--plot .plot-swim-lane-name', { hasText: t });
    const input = page.locator('.card--plot .plot-thread-name-input:visible');
    await name('Wechsel S1').click();
    await input.fill('Wechsel S1 neu');
    await name('Wechsel S2').click();
    await expect(input).toHaveValue('Wechsel S2');
    await expect.poll(async () => (await plotNames(page, bookId, 'threads'))[a.id]).toBe('Wechsel S1 neu');
    await page.keyboard.press('Escape');
  } finally {
    for (const t of [a, b]) await del(page, `/plot/threads/${t.id}`);
    await del(page, `/plot/acts/${act.id}`);
  }
});

// Ohne Haltezeit liegen mousedown (Blur) und click im selben Frame, wie beim
// Antippen; mit Haltezeit laeuft das Speichern von A noch, wenn B aufgeht.
for (const delay of [0, 90]) {
  test(`Plot: Akt-Titel wechseln (${delay} ms gehalten) — jeder Akt behaelt seinen Namen`, async ({ page }) => {
    await bootApp(page);
    const bookId = await selectSeededBook(page);
    const a = await post(page, '/plot/acts', { book_id: bookId, name: 'Wechsel A1' });
    const b = await post(page, '/plot/acts', { book_id: bookId, name: 'Wechsel A2' });
    try {
      // Langsames Speichern: B geht auf, waehrend der PATCH von A noch laeuft.
      await page.route(/\/plot\/acts\/\d+$/, async (route) => {
        if (route.request().method() === 'PATCH') await new Promise(r => setTimeout(r, 300));
        await route.fallback();
      });
      await page.evaluate(() => window.__app.togglePlotCard());
      const title = (t) => page.locator('.card--plot .plot-column-title:visible', { hasText: t });
      const input = page.locator('.card--plot .plot-column-title-input:visible');
      await title('Wechsel A1').click();
      await input.fill('Wechsel A1 neu');
      await title('Wechsel A2').click({ delay });
      await expect.poll(() => plotNames(page, bookId, 'acts')).toMatchObject({ [a.id]: 'Wechsel A1 neu', [b.id]: 'Wechsel A2' });
      await expect(input).toHaveValue('Wechsel A2');
      await page.waitForTimeout(400);
      await expect(input).toHaveValue('Wechsel A2');
      await page.keyboard.press('Escape');
    } finally {
      for (const t of [a, b]) await del(page, `/plot/acts/${t.id}`);
    }
  });
}
