// Leiste «Kontinuität» neben dem Notebook-Editor gegen die ECHTE App
// (docs/notebook-editor.md, «Leiste «Kontinuität»»). Warum E2E: Knopf, Leiste und
// Abschnittswechsel hängen am Root-Slot, der Sprung an Highlight-API und dem
// jeweils sichtbaren Text (Leseansicht bzw. Schreibbereich).
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');
const { EDIT_SEL } = require('./_helpers/notebook');

const ASIDE = '#kontinuitaet-aside-card';
const json = (body, status = 200) => (r) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const tr = (page, key, p) => page.evaluate(([k, x]) => window.__app.t(k, x), [key, p || null]);
const button = (page) => page.locator('#editor-card .card-actions .icon-btn:visible').filter({ has: page.locator('use[href="/icons.svg#git-compare"]') });
const hit = (page) => page.evaluate(() => [...(CSS.highlights.get('passage-hit') || [])].map(r => ({
  text: r.toString(), edit: !!r.startContainer.parentElement.closest('.page-content-view--editing') }))[0] || null);

const FILL = '<p>Lorem ipsum dolor sit amet, consetetur sadipscing elitr.</p>'.repeat(40);
let ids = [];

// Zwei Abschnitte mit bekanntem Text und je einem offenen Befund dazwischen.
async function seed(page, { html1 = `${FILL}<p>Am Morgen nahm sie die Zahnradbahn.</p>`, extra = [] } = {}) {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  ids = await page.evaluate(async ({ bid, htmls }) => {
    const repo = await window.__testContentRepo();
    const out = [];
    for (const [name, html] of htmls) out.push((await repo.createPage({ book_id: parseInt(bid, 10), name, html })).id);
    await window.__app.loadPages();
    return out;
  }, { bid: bookId, htmls: [['Kont A', html1], ['Kont B', `${FILL}<p>Am Abend fuhr die Seilbahn nicht mehr.</p>`]] });
  const [a, b] = ids;
  const base = { resolved: false, dismissed: false, kapitel: [], chapter_ids: [], changed: false };
  await page.route(`**/jobs/kontinuitaet/${bookId}`, json({
    checked_at: '2026-10-01T10:00:00Z', model: 'mock', summary: '', discarded: [],
    issues: [
      { ...base, id: 91, typ: 'objekt', schwere: 'mittel', beschreibung: 'Zahnradbahn oder Seilbahn.', empfehlung: 'Angleichen.',
        stelle_a: 'Kont A: «nahm sie die Zahnradbahn»', page_a_id: a, stelle_b: 'Kont B: «fuhr die Seilbahn nicht mehr»', page_b_id: b },
      { ...base, id: 92, typ: 'figur', schwere: 'niedrig', beschreibung: 'Ohne Abschnitt.', stelle_a: 'Irgendwo', page_a_id: null, page_b_id: null },
      ...extra.map(x => ({ ...base, ...x, page_a_id: a })),
    ],
  }));
  await page.evaluate(() => window.Alpine.store('kontinuitaet').reset());
  return { a, b };
}
const open = (page, id) => page.evaluate((pid) => window.__app.gotoPageById(pid), id);
async function startEdit(page) {
  await page.waitForFunction(() => window.__app.originalHtml !== null && !window.__app.pageContentLoading);
  await page.evaluate(() => window.__app.startEdit());
  await page.waitForSelector(EDIT_SEL);
}

test.afterEach(async ({ page }) => {
  for (const id of ids) await page.evaluate((pid) => window.__app.deletePageById(pid, { confirm: false }), id).catch(() => {});
  ids = [];
});

test('Knopf mit Anzahl, Sprung im Abschnitt und in den anderen, Leiste bleibt offen', async ({ page }) => {
  const { a, b } = await seed(page);
  await open(page, a);
  await expect(button(page)).toBeVisible();
  await expect(button(page).locator('xpath=following-sibling::span')).toHaveText('1');
  await button(page).click();
  const aside = page.locator(ASIDE);
  const item = aside.locator('.kont-aside-item');
  await expect(item).toHaveCount(1);
  await expect(aside.locator('.card-subline')).toHaveText(await tr(page, 'kontinuitaet.openCount', { n: 1 }));
  await expect(aside.locator('.kont-aside-foot')).toContainText('1');

  const stellen = item.locator('.kont-aside-stelle');
  await stellen.nth(0).click();
  await expect.poll(() => hit(page)).toEqual({ text: 'nahm sie die Zahnradbahn', edit: false });

  await expect(stellen.nth(1)).toContainText('Kont B');
  await stellen.nth(1).click();
  await expect.poll(() => page.evaluate(() => window.__app.currentPage?.id)).toBe(b);
  await expect.poll(() => hit(page)).toEqual({ text: 'fuhr die Seilbahn nicht mehr', edit: false });
  await expect(aside).toBeVisible();
  await expect(aside.locator('.card-eyebrow')).toHaveText('Kont B');
  await expect(item).toHaveCount(1);
});

test('Beim Bearbeiten: Sprung markiert im Schreibbereich und ändert den Text nicht', async ({ page }) => {
  const { a } = await seed(page);
  await open(page, a);
  await startEdit(page);
  await button(page).click();
  const before = await page.locator(EDIT_SEL).innerHTML();
  const stelle = page.locator(`${ASIDE} .kont-aside-stelle`).first();
  await stelle.click();
  await expect.poll(() => hit(page)).toEqual({ text: 'nahm sie die Zahnradbahn', edit: true });
  await expect(page.locator(`${EDIT_SEL} p`).last()).toBeInViewport();
  expect(await page.locator(EDIT_SEL).innerHTML()).toBe(before);
  expect(await page.evaluate(() => window.__app.editDirty)).toBe(false);

  // Ungespeichert umgeschrieben: der Klick findet nichts mehr und sagt es.
  await page.evaluate((s) => { document.querySelector(`${s} p:last-of-type`).textContent = 'Am Morgen ging sie zu Fuss.'; }, EDIT_SEL);
  await stelle.click();
  await expect(page.locator(ASIDE).locator('.badge-warn:visible')).toHaveText(await tr(page, 'kontinuitaet.changedBadge'));
  await expect(stelle).toBeDisabled();
});

test('Erledigt bleibt bis zum Wechsel rückgängig, der Zähler geht sofort zurück', async ({ page }) => {
  const { a } = await seed(page);
  const posts = [];
  await page.route('**/jobs/kontinuitaet/issue/*/resolved', (r) => { posts.push(r.request().postDataJSON()); return json({ ok: true })(r); });
  await open(page, a);
  await button(page).click();
  const aside = page.locator(ASIDE);
  const done = aside.locator('.kontinuitaet-resolve-btn:visible').first();
  await expect(done).toHaveText(await tr(page, 'kontinuitaet.resolved'));
  await done.click();
  await expect(aside.locator('.card-subline')).toBeHidden();
  await expect(aside.locator('.kont-aside-item')).toHaveCount(1);
  await expect(done).toHaveText(await tr(page, 'kontinuitaet.markOpen'));
  await done.click();
  await expect(aside.locator('.card-subline')).toBeVisible();
  expect(posts).toEqual([{ resolved: true }, { resolved: false }]);
});

test('Im Chat besprechen legt einen Entwurf an und sendet nichts', async ({ page }) => {
  const { a } = await seed(page);
  const sent = [];
  page.on('request', (r) => { if (r.method() === 'POST' && /\/jobs\/chat/.test(r.url())) sent.push(r.url()); });
  await open(page, a);
  await button(page).click();
  await page.locator(ASIDE).getByRole('button', { name: await tr(page, 'lektorat.discussInChat') }).click();
  await expect(page.locator('#partial-chat .chat-input').first()).toHaveValue(/Zahnradbahn oder Seilbahn\.[\s\S]*Angleichen\./);
  // Der Chat kommt dazu, der Befund bleibt daneben stehen.
  await expect(page.locator(ASIDE)).toBeVisible();
  expect(await page.evaluate(() => [window.__app.asideAt('top'), window.__app.asideAt('bottom')])).toEqual(['chat', 'kontinuitaet']);
  expect(sent).toEqual([]);
});

test('Ohne Befund kein Knopf; «Alle Befunde ansehen» öffnet die Karte', async ({ page }) => {
  const { a } = await seed(page);
  await page.evaluate((own) => window.__app.selectPage(window.Alpine.store('nav').pages.find(p => !own.includes(p.id))), ids);
  await page.waitForFunction(() => window.Alpine.store('kontinuitaet').result);
  await expect(button(page)).toHaveCount(0);
  await open(page, a);
  await button(page).click();
  await page.locator(ASIDE).getByRole('button', { name: await tr(page, 'kontinuitaet.aside.all') }).click();
  await expect(page.locator('.card--kontinuitaet')).toBeVisible();
  await expect(page.locator(ASIDE)).toBeHidden();
});
