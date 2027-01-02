// Seitenbaum-Kalender eines Tagebuchs gegen die ECHTE App.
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

const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook, ensureSecondBook, setBuchtyp } = require('./_helpers/app');

const RUN = String(Date.now()).slice(-6);
const BOOK = `Tagebuch-Kalender ${RUN}`;
const CAL = '.sidebar-calendar';
const day = (page, iso) => page.locator(`${CAL} .sidebar-calendar-day[data-date="${iso}"]`);
const currentName = (page) => page.evaluate(() => window.__app.currentPage?.name || null);

test.describe('Tagebuch: Seitenbaum-Kalender', () => {
  let bookId = null;

  test.beforeEach(async ({ page }) => {
    await bootApp(page);
    await selectSeededBook(page);
    bookId = await ensureSecondBook(page, BOOK);
    await page.evaluate((id) => { location.hash = '#book/' + id; }, bookId);
    await page.waitForFunction((id) => String(window.Alpine.store('nav').selectedBookId) === String(id), bookId);
    await setBuchtyp(page, 'tagebuch');
    await page.evaluate(async (bid) => {
      const contentRepo = await window.__testContentRepo();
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

  test('Zeitraum-Felder: auf einer Zeile ohne abgeschnittenes Datum, in der schmalsten Leiste untereinander', async ({ page }) => {
    const felder = page.locator('.diary-range-field .date-input');
    await expect(felder).toHaveCount(2);
    const messen = (breite) => page.evaluate(async (b) => {
      const box = document.querySelector('.diary-range-fields');
      box.style.width = b;
      const zeile = box.getBoundingClientRect();
      const els = [...box.querySelectorAll('.date-input')];
      const f = els.map((e) => e.getBoundingClientRect());
      // So viel braucht das Datum samt Kalender-Knopf; schmaler wäre abgeschnitten.
      const noetig = els.map((e) => {
        e.style.width = 'max-content';
        const w = e.getBoundingClientRect().width;
        e.style.width = '';
        return w;
      });
      box.style.width = '';
      return {
        ueberstand: f.some((r) => r.right > zeile.right + 1),
        abgeschnitten: f.some((r, i) => r.width < noetig[i] - 1),
        eineZeile: f[0].top === f[1].top,
      };
    }, breite);
    const gut = { ueberstand: false, abgeschnitten: false, eineZeile: true };
    expect(await messen('')).toEqual(gut);      // Standardbreite (Tablet quer, Desktop)
    expect(await messen('352px')).toEqual(gut); // Schublade (Tablet hoch)
    // Leiste auf Mindestbreite gezogen: umbrechen statt abschneiden.
    expect(await messen('180px')).toEqual({ ...gut, eineZeile: false });
  });

  test('Zeitraum: das Leeren-X steht in der Titelzeile und leert beide Felder', async ({ page }) => {
    await page.evaluate(() => { window.__app.diaryRangeFrom = '2020-01-01'; });
    const x = page.locator('.diary-range-header button');
    await expect(x).toBeVisible();
    const lage = await page.evaluate(() => {
      const kopf = document.querySelector('.diary-range-header').getBoundingClientRect();
      const k = document.querySelector('.diary-range-header button').getBoundingClientRect();
      return { inZeile: k.top >= kopf.top - 1 && k.bottom <= kopf.bottom + 1, rechts: Math.round(kopf.right - k.right) };
    });
    expect(lage).toEqual({ inZeile: true, rechts: 0 });
    await x.click();
    expect(await page.evaluate(() => window.__app.diaryRangeFrom)).toBe('');
    await expect(x).toBeHidden();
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

  test('solange der Baum lädt, lässt sich nichts anlegen', async ({ page }) => {
    const heute = await page.evaluate(async (bid) => {
      const contentRepo = await window.__testContentRepo();
      const iso = window.__app._diaryToday();
      const year = await contentRepo.createChapter({ book_id: parseInt(bid, 10), name: iso.slice(0, 4) });
      await contentRepo.createPage({ book_id: parseInt(bid, 10), chapter_id: year.id, name: iso, html: '<p>Heute früh.</p>' });
      return iso;
    }, bookId);
    await selectSeededBook(page);
    let weiter;
    const angehalten = new Promise((resolve) => { weiter = resolve; });
    await page.route(`**/content/books/${bookId}/tree*`, async (route) => { await angehalten; await route.continue(); });
    await page.evaluate((id) => { location.hash = '#book/' + id; }, bookId);
    await expect(page.locator(CAL)).toBeVisible();
    await expect(page.locator(`${CAL}-today`)).toBeHidden();
    await expect(day(page, heute)).toBeDisabled();
    weiter();
    await expect(day(page, heute)).toHaveClass(/sidebar-calendar-day--has-page/);
    await expect(page.locator(`${CAL}-today`)).toBeHidden();
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });

  test('Tastatur verliert den Fokus nie, Kalender folgt dem geöffneten Eintrag', async ({ page }) => {
    const heute = await page.evaluate(() => window.__app._diaryToday());
    await page.evaluate(() => window.__app.diaryCalendarGoToday());
    await day(page, heute).focus();
    for (const taste of ['ArrowRight', 'ArrowDown', 'PageDown']) {
      await page.keyboard.press(taste);
      await expect(day(page, heute), taste).toBeFocused();
    }
    await page.keyboard.press('PageUp');
    await expect.poll(() => page.evaluate(() => document.activeElement?.dataset?.date?.slice(0, 7))).not.toBe(heute.slice(0, 7));
    await page.evaluate(() => {
      const p = window.Alpine.store('nav').pages.find(x => x.name === '2020-01-15 Abend');
      return window.__app.selectPage(p);
    });
    await expect(day(page, '2020-01-15')).toHaveClass(/sidebar-calendar-day--active/);
  });

  test('Zeitraum über viele Einträge zeigt sie schrittweise', async ({ page }) => {
    // Die Einträge stehen nur im Browser: weder der leise Nachzug noch ein Ladelauf
    // aus dem Vorspann darf sie durch die echten ersetzen.
    await page.evaluate(() => {
      window.__app._catchUpTree = async () => {};
      window.__app.loadPages = async () => {};
    });
    const fill = () => page.evaluate(() => {
      const start = Date.UTC(2010, 0, 1);
      window.Alpine.store('nav').pages = Array.from({ length: 1000 }, (_, i) => ({
        id: 9e6 + i, name: new Date(start + i * 864e5).toISOString().slice(0, 10), preview_text: 'Text',
      }));
      window.__app.diaryRangeFrom = '2010-01-01';
    });
    await expect(async () => {
      await fill(); // ein schon laufender Ladelauf kann noch dazwischenkommen
      await expect(page.locator('.diary-range .list-window-more')).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 15000 });
    await expect(page.locator('.diary-range li').first()).toBeVisible();
    expect(await page.locator('.diary-range li').count()).toBeLessThan(500);
  });
});
