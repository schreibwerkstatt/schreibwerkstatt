// Ebenen rund um den Desktop-Seitenbaum: die fixe Job-Queue-Leiste muss über dem
// Pagetree liegen, und das Pagetree-Rechtsklickmenü muss trotzdem über allem
// Inhalt stehen. Beides hängt am Stacking-Context des `position: sticky`-Seitenbaums
// und am echten Shell-CSS, darum hier und nicht im Fixture-Harness.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

test('pagetree: Job-Queue-Leiste liegt über dem Seitenbaum, Kontextmenü bleibt bedienbar', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await bootApp(page);
  await selectSeededBook(page);

  const item = page.locator('.layout-sidebar .page-item').first();
  await expect(item).toBeVisible();

  // ── Job-Queue-Leiste: Tree endet darüber, und wo sie doch überlappt, liegt sie oben ──
  // Aufgeklappte Leiste mit vielen Jobs wächst nach oben. Die Leiste schreibt
  // ihre Höhe als `--job-queue-h` auf <html>; `--sticky-bottom` hebt das untere
  // Ende des klebenden Seitenbaums darüber (tokens/spacing.css).
  await page.evaluate(() => {
    const jobs = window.Alpine.store('jobs');
    jobs.jobQueueItems = Array.from({ length: 16 }, (_, i) => (
      { id: `fake-${i}`, status: 'running', label: 'jobQueue.label', statusText: 'jobQueue.label', progress: i }));
    jobs.jobQueueExpanded = true;
  });
  const bar = page.locator('.job-queue-bar');
  await expect(bar).toBeVisible();
  // Feste Höhe statt Pill-Zahl: wie hoch 16 Pills werden, hängt an Breite und
  // Label-Länge. Die Leiste meldet die neue Höhe selbst (x-resize).
  await bar.evaluate(el => { el.style.maxHeight = 'none'; el.style.height = '300px'; });
  await expect.poll(() => page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--job-queue-h'))).toBe('300px');
  // Oberkante + Deckel statt des Deckels allein: ganz oben auf der Seite beginnt der
  // Baum unter dem App-Kopf und ist um diesen Weg kürzer (aside-drop.js).
  const treeEnd = () => page.evaluate(() => {
    const side = document.querySelector('.layout-sidebar');
    const end = side.getBoundingClientRect().top + parseFloat(getComputedStyle(side).maxHeight);
    return Math.abs(end - (innerHeight - 300));
  });
  await expect.poll(treeEnd, 'klebender Seitenbaum endet an der Job-Queue-Leiste').toBeLessThanOrEqual(1);

  // Überlappung erzwingen (gemeldete Höhe auf 0) — dann muss die Leiste oben
  // liegen: der klebende Seitenbaum ist Stacking-Context und darf keinen hohen
  // z-index haben.
  await page.evaluate(() => document.documentElement.style.setProperty('--job-queue-h', '0px'));
  const barOnTop = await page.evaluate(() => {
    const side = document.querySelector('.layout-sidebar').getBoundingClientRect();
    const b = document.querySelector('.job-queue-bar').getBoundingClientRect();
    const x = side.left + side.width / 2;
    const y = b.top + 4;
    const hit = document.elementFromPoint(x, y);
    return { overlaps: b.top + 4 < side.bottom, onTop: !!hit && !!hit.closest('.job-queue-bar') };
  });
  expect(barOnTop.overlaps, 'Testaufbau: Leiste ragt in den Seitenbaum').toBe(true);
  expect(barOnTop.onTop, 'Job-Queue-Leiste verdeckt den Tree, nicht umgekehrt').toBe(true);
  await bar.evaluate(el => { el.style.maxHeight = ''; el.style.height = ''; });
  await page.evaluate(() => { const jobs = window.Alpine.store('jobs'); jobs.jobQueueItems = []; jobs.jobQueueExpanded = false; });

  // ── Kontextmenü: am <body>, ganz sichtbar, letzter Eintrag trifft ─────────
  await item.click({ button: 'right' });
  const menu = page.locator('.pagetree-context-menu');
  await expect(menu).toBeVisible();
  // Der erste Frame steht auf der Höhen-Schätzung; erst das Nachmessen nach dem
  // Render (action-menu.js#_remeasureActionMenu) klemmt ans Fenster.
  await expect.poll(() => menu.evaluate(el => el.getBoundingClientRect().bottom <= window.innerHeight)).toBe(true);
  const res = await menu.evaluate((el) => {
    const items = [...el.querySelectorAll('.context-menu-item')].filter(i => i.offsetParent !== null);
    const last = items[items.length - 1];
    const r = last.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return {
      outsideSidebar: !el.closest('.layout-sidebar'),
      hitInside: !!hit && last.contains(hit),
    };
  });
  expect(res.outsideSidebar, 'Menü hängt nicht im Stacking-Context des Seitenbaums').toBe(true);
  expect(res.hitInside, 'letzter Menüeintrag ist nicht verdeckt').toBe(true);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
});

// Wie in jedem Baum-Kontextmenue: die Zeile, an der das Menue haengt, ist
// markiert, solange es offen ist (action-menu.js setzt `data-menu-target`,
// Optik context-menu.css) — ohne die Auswahl zu verschieben.
test('pagetree: Rechtsklick markiert die Zielzeile, ohne die Auswahl zu ändern', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await bootApp(page);
  await selectSeededBook(page);

  const menu = page.locator('.pagetree-context-menu');
  const item = page.locator('.layout-sidebar .page-item').first();
  await expect(item).toBeVisible();
  const selectedBefore = await page.locator('.layout-sidebar .page-item.selected').count();

  await item.click({ button: 'right' });
  await expect(menu).toBeVisible();
  await expect(item).toHaveAttribute('data-menu-target', '');
  expect(await item.evaluate(el => getComputedStyle(el).outlineStyle), 'Ring sichtbar').toBe('solid');
  await expect(page.locator('[data-menu-target]')).toHaveCount(1);
  expect(await page.locator('.layout-sidebar .page-item.selected').count(), 'Auswahl unverändert').toBe(selectedBefore);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(page.locator('[data-menu-target]')).toHaveCount(0);

  // Kapitelkopf: Rechtsklick auf die nächste Zeile wandert die Markierung mit.
  const chapter = page.locator('.layout-sidebar .tree-chapter-header').first();
  if (await chapter.count()) {
    await item.click({ button: 'right' });
    await expect(item).toHaveAttribute('data-menu-target', '');
    await chapter.click({ button: 'right' });
    await expect(chapter).toHaveAttribute('data-menu-target', '');
    await expect(page.locator('[data-menu-target]')).toHaveCount(1);
    await page.mouse.click(5, 5);
    await expect(menu).toBeHidden();
    await expect(page.locator('[data-menu-target]')).toHaveCount(0);
  }
});
