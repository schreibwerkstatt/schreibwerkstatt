// Recherche-Liste: kompakte zugeklappte Zeile und das Verhalten beim Klick —
// gegen die echte App, weil Scroll-Lage, Fokus und Zeilenbreite nur mit dem
// vollen Shell-CSS und der echten Alpine-Zeile entstehen.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const PARA = 'Im Landesarchiv liegen die Prozessakten in zwoelf Kartons, sortiert nach Jahr und Gericht.\n\n';

let made = [];
const create = async (page, bookId, payload) => {
  const id = await page.evaluate(async (body) => (await (await fetch('/research', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })).json()).id, { book_id: bookId, kind: 'note', ...payload });
  made.push(id);
  return id;
};
const open = async (page, bookId) => {
  await page.evaluate((id) => { location.hash = `#book/${id}/recherche`; }, bookId);
  await expect(page.locator('#recherche-card')).toBeVisible();
};
const rowOf = (page, id) => page.locator(`[data-research-id="${id}"]`);

test.afterEach(async ({ page }) => {
  await page.evaluate(async (ids) => {
    for (const id of ids) await fetch(`/research/${id}`, { method: 'DELETE' });
  }, made);
  made = [];
});

test('zugeklappte Zeile: Fusszeile statt Link-Liste und Quelle, Titel klappt zum Lesen auf', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const many = await create(page, bookId, {
    title: 'Viele Links', body: PARA, source: 'Landesarchiv, Findbuch',
    urls: [1, 2, 3, 4, 5].map(n => ({ url: `https://archiv.example.org/${n}`, label: `Blatt ${n}` })),
    tags: ['Archiv', 'Brief', 'Gericht', 'Haft', 'Justiz', 'Karton'],
  });
  const one = await create(page, bookId, { kind: 'link', title: 'Ein Link', urls: [{ url: 'https://www.beispiel.example/a/b' }] });
  await open(page, bookId);

  const row = rowOf(page, many);
  const foot = row.locator('.research-item-foot');
  await expect(foot).toContainText('5 Links');
  await expect(foot.locator('.research-tag')).toHaveCount(4);
  await expect(foot).toContainText('+2');
  await expect(row.locator('.research-item-url-row')).toHaveCount(0);
  await expect(row).not.toContainText('Landesarchiv, Findbuch');
  // Genau ein Link: die Seite selbst, direkt zu oeffnen.
  await expect(rowOf(page, one).locator('.research-item-foot a')).toHaveAttribute('href', 'https://www.beispiel.example/a/b');
  await expect(rowOf(page, one).locator('.research-item-foot a')).toHaveText('beispiel.example');

  await row.locator('.research-item-title').click();
  await expect(row.locator('.research-detail__text')).toBeVisible();
  await expect(row.locator('.recherche-form')).toHaveCount(0);
  await expect(row.locator('.research-item-url-row')).toHaveCount(5);
  await expect(row.locator('.research-item-source')).toHaveText('Landesarchiv, Findbuch');
  await expect(row.locator('.research-detail .research-tag')).toHaveCount(6);
  // Zweiter Klick auf den Titel klappt zu.
  await row.locator('.research-item-title').click();
  await expect(row.locator('.research-detail')).toHaveCount(0);
});

test('Bearbeiten setzt den Fokus ins Formular, Esc verwirft ohne weiteren Klick', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const id = await create(page, bookId, { title: 'Fokusfund', body: PARA });
  await open(page, bookId);
  const row = rowOf(page, id);

  // Weg 1: Knopf in der offenen Zeile.
  await row.locator('.research-item-title').click();
  await row.locator('.research-detail__edit').click();
  await expect(row.locator('.recherche-title-input')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(row.locator('.recherche-form')).toHaveCount(0);
  await expect(row.locator('.research-detail__text')).toBeVisible();

  // Weg 2: Aktionsmenue.
  await row.locator('.research-item-actions button').click();
  await page.locator('.research-item-menu .context-menu-item', { hasText: 'Bearbeiten' }).click();
  await expect(row.locator('.recherche-title-input')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(row.locator('.recherche-form')).toHaveCount(0);
});

test('«Weniger anzeigen» am Ende eines langen Textes holt den Zeilenkopf zurueck ins Bild', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const tail = [];
  for (let i = 0; i < 12; i++) tail.push(await create(page, bookId, { title: `Nachbar ${i}`, body: PARA }));
  const id = await create(page, bookId, { title: 'Langer Artikel', body: PARA.repeat(120) });
  await open(page, bookId);
  const row = rowOf(page, id);
  await row.locator('.row-expand').click();
  const more = row.locator('.research-detail__more');
  await more.click();
  // Lesebreite: hoechstens rund 80 Zeichen je Zeile.
  expect((await row.locator('.research-detail__text').boundingBox()).width).toBeLessThan(620);
  await more.scrollIntoViewIfNeeded();
  expect((await row.boundingBox()).y).toBeLessThan(-500);
  await more.click();
  const headY = async () => (await row.locator('.research-item-head').boundingBox()).y;
  await expect.poll(headY).toBeGreaterThanOrEqual(0);
  expect(await headY()).toBeLessThan(600);
});

test('«Ganzen Text anzeigen» nur, wenn die Kappung wirklich Zeilen verdeckt', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  // Ueber 900 Zeichen, aber knapp ueber den zehn sichtbaren Zeilen: ganz zeigen.
  const fits = await create(page, bookId, { title: 'Passt knapp', body: PARA.trim().concat(' ').repeat(10) });
  // Wenige Zeichen, aber viele Zeilen: kappen.
  const lines = await create(page, bookId, { title: 'Viele Zeilen', kind: 'quote', body: Array.from({ length: 30 }, (_, i) => `Zeile ${i}`).join('\n') });
  await open(page, bookId);
  const hidden = (row) => row.locator('.research-detail__text').evaluate(el => el.scrollHeight - el.clientHeight);

  const short = rowOf(page, fits);
  await short.locator('.row-expand').click();
  await expect(short.locator('.research-detail__text')).toBeVisible();
  await expect.poll(() => hidden(short)).toBeLessThanOrEqual(1);
  await expect(short.locator('.research-detail__more')).toBeHidden();

  const long = rowOf(page, lines);
  await long.locator('.row-expand').click();
  await expect(long.locator('.research-detail__more')).toBeVisible();
  expect(await hidden(long)).toBeGreaterThan(100);
  await long.locator('.research-detail__more').click();
  await expect.poll(() => hidden(long)).toBeLessThanOrEqual(1);
  await expect(long.locator('.research-detail__more')).toBeVisible();

  // Schmaler: derselbe Text bricht in mehr Zeilen um und wird dann gekappt.
  await long.locator('.row-expand').click();
  await page.setViewportSize({ width: 390, height: 844 });
  if (!(await short.locator('.research-detail').count())) await short.locator('.row-expand').click();
  await expect(short.locator('.research-detail__more')).toBeVisible();
  expect(await hidden(short)).toBeGreaterThan(60);
});

test('schmale Liste: Titel steht unter Typ und Status ueber die volle Breite', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const id = await create(page, bookId, { title: 'Eheschutz und Gewalt in der Ehe: Wohnung, Obhut, Sorge, Offizialdelikt' });
  await open(page, bookId);
  const row = rowOf(page, id);
  const box = (sel) => row.locator(sel).first().boundingBox();
  const [title, badge, end, head] = [await box('.research-item-title'), await box('.research-status-badge'), await box('.row-end'), await box('.research-item-head')];
  expect(title.y).toBeGreaterThanOrEqual(badge.y + badge.height);
  expect(title.width).toBeGreaterThan(head.width * 0.8);
  // Aufklappen bleibt oben rechts in der ersten Zeile.
  expect(end.y).toBeLessThan(title.y);
  expect(end.x + end.width).toBeGreaterThan(head.x + head.width - 30);
});

test('erste Zeile aufklappen: der Abstand zur Filterleiste bleibt gleich', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await create(page, bookId, { title: 'Zweite Zeile', body: PARA });
  await create(page, bookId, { title: 'Erste Zeile', body: PARA });
  await open(page, bookId);

  const first = page.locator('.recherche-list > .research-item').first();
  await expect(first).toBeVisible();
  const gap = () => page.evaluate(() => {
    const bar = document.querySelector('#recherche-card .card-toolbar').getBoundingClientRect();
    return document.querySelector('.recherche-list > .research-item').getBoundingClientRect().top - bar.bottom;
  });
  const closed = await gap();
  await first.locator('.research-item-title').click();
  await expect(first).toHaveClass(/research-item--open/);
  expect(await gap()).toBeCloseTo(closed, 0);
});
