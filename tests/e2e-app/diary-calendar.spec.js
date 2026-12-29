// Sidebar-Kalender eines Tagebuchs gegen die ECHTE App.
//
// WARUM DIESE SCHICHT: der Kalender ist buchtyp-gegatet. Der Smoke läuft am
// Roman, der Kalender bleibt dort verborgen, und keine seiner Alpine-Expressions
// wird je ausgewertet; die Unit-Tests (diary-calendar-*.test.mjs) sehen weder
// Template noch Fokus noch die echte Kapitel-Anlage.
//
// Geprüfte Zusagen:
//   1. Zwei Abschnitte am selben Tag: Eckpunkt, Anzahl im aria-label, erneuter
//      Klick öffnet den zweiten.
//   2. Pfeiltasten bewegen den Fokus tagweise / wochenweise.
//   3. Nachtragen auf einem leeren Tag legt den Abschnitt ins Jahr-Kapitel, nicht
//      in ein eigenes Unterkapitel («Sommerreise» an Position 1).
//   4. «Zum aktuellen Monat» springt zurück und verschwindet dort.
//
// Läuft in einem eigenen Buch, damit das Seed-Buch der übrigen Specs unberührt bleibt.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook, ensureSecondBook, setBuchtyp } = require('./_helpers/app');

const RUN = String(Date.now()).slice(-6);
const BOOK = `Tagebuch-Kalender ${RUN}`;
const CAL = '.sidebar-calendar';
const day = (page, iso) => page.locator(`${CAL} .sidebar-calendar-day[data-date="${iso}"]`);
const currentName = (page) => page.evaluate(() => window.__app.currentPage?.name || null);

test.describe('Tagebuch: Sidebar-Kalender', () => {
  let bookId = null;

  test.beforeEach(async ({ page }) => {
    await bootApp(page);
    await selectSeededBook(page);
    bookId = await ensureSecondBook(page, BOOK);
    await page.evaluate((id) => { location.hash = '#book/' + id; }, bookId);
    await page.waitForFunction((id) => String(window.Alpine.store('nav').selectedBookId) === String(id), bookId);
    await setBuchtyp(page, 'tagebuch');
    await page.evaluate(async (bid) => {
      const { contentRepo } = await import('/js/repo/content.js');
      const b = parseInt(bid, 10);
      const year = await contentRepo.createChapter({ book_id: b, name: '2020', position: 2020 });
      await contentRepo.createChapter({ book_id: b, name: 'Sommerreise', parent_chapter_id: year.id });
      await contentRepo.createPage({ book_id: b, chapter_id: year.id, name: '2020-01-15 Morgen', html: '<p>Früh.</p>' });
      await contentRepo.createPage({ book_id: b, chapter_id: year.id, name: '2020-01-15 Abend', html: '<p>Spät.</p>' });
      await window.__app.loadPages();
    }, bookId);
    await expect(page.locator(CAL)).toBeVisible({ timeout: 15000 });
    await page.evaluate(() => window.__app.diaryCalendarJumpTo('2020-01'));
  });

  test.afterEach(async ({ page }) => {
    await page.evaluate((id) => fetch('/content/books/' + id, { method: 'DELETE', credentials: 'same-origin' }), bookId)
      .catch(() => {});
  });

  test('Zeitraum-Felder bleiben in der Seitenleiste, schmal untereinander, breit nebeneinander', async ({ page }) => {
    const felder = page.locator('.diary-range-field .date-input');
    await expect(felder).toHaveCount(2);
    const messen = (breite) => page.evaluate(async (b) => {
      const box = document.querySelector('.diary-range-fields');
      box.style.width = b;
      const rand = box.getBoundingClientRect().right;
      const f = [...box.querySelectorAll('.date-input')].map((e) => e.getBoundingClientRect());
      box.style.width = '';
      return { ueberstand: Math.round(Math.max(...f.map((r) => r.right)) - rand), nebeneinander: f[0].top === f[1].top };
    }, breite);
    expect(await messen('')).toEqual({ ueberstand: 0, nebeneinander: false });
    expect(await messen('320px')).toEqual({ ueberstand: 0, nebeneinander: true });
  });

  test('mehrere Einträge am Tag, Tastatur, Nachtragen, zurück zu heute', async ({ page }) => {
    // Monatswahl in der Oberflächensprache: die Leiste steht schon, bevor das
    // Profil die Browser-Sprache (hier en) ablöst.
    await expect(page.locator(`${CAL}-jumpwrap .combobox-trigger`)).toHaveText(/Monat mit Einträgen/);
    // 1. Zwei Einträge am 15.
    const d15 = day(page, '2020-01-15');
    await expect(d15.locator('.sidebar-calendar-day-multi')).toBeVisible();
    await expect(d15).toHaveAttribute('aria-label', /2 Einträge/);
    await d15.click();
    await expect.poll(() => currentName(page)).toBe('2020-01-15 Morgen');
    await expect(d15).toHaveClass(/sidebar-calendar-day--active/);
    await d15.click();
    await expect.poll(() => currentName(page)).toBe('2020-01-15 Abend');
    await expect(d15).toHaveClass(/sidebar-calendar-day--active/);
    await expect(d15).toHaveAttribute('tabindex', '0');

    // 2. Pfeiltasten: der 16. und 23. sind leere, nachtragbare Tage.
    await d15.focus();
    await page.keyboard.press('ArrowRight');
    await expect(day(page, '2020-01-16')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(day(page, '2020-01-23')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(day(page, '2020-01-16')).toBeFocused();

    // 3. Nachtragen: ins Jahr-Kapitel, kein Monatskapitel daneben.
    await page.keyboard.press('Enter');
    await expect.poll(() => currentName(page), { timeout: 15000 }).toBe('2020-01-16');
    const placed = await page.evaluate(() => {
      const nav = window.Alpine.store('nav');
      const created = nav.pages.find(p => p.name === '2020-01-16');
      const year = nav.tree.find(i => i.type === 'chapter' && i.name === '2020');
      const subs = nav.tree.filter(i => i.type === 'chapter' && String(i.parent_id) === String(year.id)).map(i => i.name);
      return { inYear: String(created.chapter_id) === String(year.id), subs };
    });
    expect(placed).toEqual({ inYear: true, subs: ['Sommerreise'] });

    // 4. Zurück zum aktuellen Monat.
    const goToday = page.locator(`${CAL} .sidebar-calendar-header button[aria-label="Zum aktuellen Monat"]`);
    await expect(goToday).toBeVisible();
    await goToday.click();
    await expect(goToday).toBeHidden();
    const todayIso = await page.evaluate(() => window.__app._diaryToday());
    await expect(day(page, todayIso)).toHaveAttribute('aria-current', 'date');
  });
});
