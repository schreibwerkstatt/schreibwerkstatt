// Buchorganizer gegen das ECHTE CSS: ruhige Namen, klebende Koepfe, Umfang,
// Menue-Wege «Abschnitt öffnen» und «Umbenennen».

const { test, expect } = require('./_helpers/warm-app');
const { attachConsoleGuard } = require('../e2e/_helpers/console-guard.js');
const { bootApp, selectSeededBook } = require('./_helpers/app.js');
const { openOrganizer, seedChapter, cleanupSeedsAfterEach } = require('./_helpers/organizer.js');

cleanupSeedsAfterEach(test);

const NAMES = Array.from({ length: 24 }, (_, i) => 'Zeile ' + (i + 1));

async function openWithChapter(page) {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const seeded = await seedChapter(page, bookId, 'Langes Kapitel', NAMES);
  await openOrganizer(page);
  return seeded;
}

const row = (page, id) => page.locator(`.card--organizer .organizer-page[data-page-id="${id}"]`);

test('Name steht in Ruhe ohne Kasten, bei Fokus als Feld; Spalten sind buendig', async ({ page }) => {
  const { chapterId, pageIds } = await openWithChapter(page);
  const input = row(page, pageIds[0]).locator('input.organizer-name');
  await page.mouse.move(0, 0);
  await expect(input).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
  await expect(input).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await input.focus();
  await expect(input).not.toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');

  const right = (loc) => loc.evaluate((el) => el.getBoundingClientRect().right);
  const chapterMenu = page.locator(`.organizer-chapter[data-chapter-id="${chapterId}"] > .organizer-chapter-header .organizer-menu-btn`);
  expect(Math.abs(await right(chapterMenu) - await right(row(page, pageIds[0]).locator('.organizer-menu-btn')))).toBeLessThan(1);
  await expect(row(page, pageIds[0]).locator('.size-text')).toBeVisible();
});

for (const [label, size] of [['breit', { width: 1280, height: 800 }], ['schmal', { width: 390, height: 800 }]]) {
  test(`Toolbar und Kapitelkopf kleben beim Scrollen (${label})`, async ({ page }) => {
    await page.setViewportSize(size);
    const { chapterId, pageIds } = await openWithChapter(page);
    // Eintritts-Animation der Karte (cardFadeIn, translateY) abwarten.
    await page.locator('.card--organizer').evaluate((el) => Promise.all(el.getAnimations().map((x) => x.finished)));
    await row(page, pageIds[18]).evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const g = await page.evaluate((id) => {
      const bar = document.querySelector('.card--organizer .organizer-toolbar').getBoundingClientRect();
      const headEl = document.querySelector(`.organizer-chapter[data-chapter-id="${id}"] > .organizer-chapter-header`);
      const head = headEl.getBoundingClientRect();
      const hit = document.elementFromPoint(head.left + head.width / 2, head.top + 20);
      return { barTop: bar.top, barBottom: bar.bottom, headTop: head.top, onTop: headEl.contains(hit), hit: hit?.outerHTML.slice(0, 160) };
    }, chapterId);
    // Breit beginnt sie an der gemeinsamen Oberkante (--sticky-top, layout/twocolumn.css).
    expect(Math.abs(g.barTop - (label === 'breit' ? 24 : 0))).toBeLessThan(1);
    expect(Math.abs(g.headTop - g.barBottom), 'Kopf schliesst an die Leiste an').toBeLessThan(1);
    expect(g.onTop, 'Kopf liegt ueber den Zeilen, getroffen: ' + g.hit).toBe(true);
  });
}

test('Menue: Umbenennen fokussiert das Namensfeld, Oeffnen fuehrt zum Abschnitt', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  const { pageIds } = await openWithChapter(page);
  const menu = page.locator('.context-menu:visible');
  const target = row(page, pageIds[2]);

  await target.locator('.organizer-menu-btn').click();
  await menu.locator('.context-menu-item').nth(1).click();
  await expect(target.locator('input.organizer-name')).toBeFocused();
  expect(await page.evaluate(() => window.getSelection().toString())).toBe(NAMES[2]);
  await page.keyboard.press('Escape');

  await target.locator('.organizer-menu-btn').click();
  await menu.locator('.context-menu-item').first().click();
  await expect.poll(() => page.evaluate(() => window.__app.currentPage?.id)).toBe(pageIds[2]);
  await expect(page.locator('.card--organizer')).toBeHidden();
  guard.assertClean('organizer menue');
});
