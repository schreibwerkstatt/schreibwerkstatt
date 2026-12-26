// Schreibhilfen je Buch (Bucheinstellungen → Schreibhilfen) gegen die ECHTE App
// (docs/notebook-editor.md «Schreibhilfen je Buch»).
//
// Warum E2E: die Wirkung hängt an der Kette Route → Store → Buchwechsel-Sync →
// Highlight-API im Notebook-Editor und am Speichern-Knopf der Bucheinstellungen;
// die Normalisierung selbst prüft tests/unit/writing-aids.test.mjs.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, reboot, selectSeededBook } = require('./_helpers/app');
const { enterNotebookEdit, seedCaret } = require('./_helpers/notebook');

const LONG = 'Er ging am Morgen durch die Stadt und sah die Häuser und die Bäume und die Menschen, die an ihm vorbei zur Arbeit eilten, während er an nichts dachte und einfach weiterging.';
const STYLE_ON = { enabled: true, sentenceMax: 20, repWindow: 50, cats: { filler: true, weak: true, long: true, repeat: true } };

const hlSize = (page, name) => page.evaluate((n) => (CSS.highlights.get(n)?.size ?? 0), name);

async function putAids(page, aids) {
  return page.evaluate(async (aids) => {
    const id = window.Alpine.store('nav').selectedBookId;
    const r = await fetch(`/me/books/${id}/writing-aids`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ writing_aids: aids }),
    });
    return r.status;
  }, aids);
}

async function getAids(page) {
  return page.evaluate(async () => {
    const id = window.Alpine.store('nav').selectedBookId;
    return (await (await fetch(`/me/books/${id}/writing-aids`)).json()).writing_aids;
  });
}

test.describe('Schreibhilfen je Buch', () => {
  // Der Server ist mit den übrigen Specs geteilt: Übersteuerung immer zurücksetzen.
  test.afterEach(async ({ page }) => {
    await putAids(page, null).catch(() => {});
  });

  test('Buch schaltet Stilmarkierungen und Lesbarkeit aus, die Werkzeugleiste sperrt ihre Schalter', async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, `<p>Das war eigentlich klar.</p><p>${LONG}</p>`, 'p', 'end');
    await page.evaluate(async (style) => {
      const { setGlobalWritingPrefs } = await import('/js/writing-aids.js');
      setGlobalWritingPrefs({ styleMarks: { ...style, readability: true } });
    }, STYLE_ON);
    await expect.poll(() => hlSize(page, 'style-filler')).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.__app.styleMarksBookLocked())).toBe(false);

    await page.evaluate(async (style) => {
      const { patchBookWritingAids } = await import('/js/writing-aids.js');
      await patchBookWritingAids(window.Alpine.store('nav').selectedBookId, {
        set: { readability: false, styleMarks: { ...style, enabled: false } },
      });
    }, STYLE_ON);
    await expect.poll(() => hlSize(page, 'style-filler')).toBe(0);
    const state = await page.evaluate(() => {
      const s = window.Alpine.store('shell');
      return {
        enabled: s.styleMarks.enabled, readability: s.styleMarks.readability,
        globalEnabled: s.styleMarksGlobal.enabled,
        lockedStyle: window.__app.styleMarksBookLocked(), lockedRead: window.__app.readabilityBookLocked(),
      };
    });
    expect(state).toEqual({ enabled: false, readability: false, globalEnabled: true, lockedStyle: true, lockedRead: true });
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('beim Öffnen des Buchs gilt seine Übersteuerung, global bleibt unberührt', async ({ page }) => {
    await bootApp(page);
    await selectSeededBook(page);
    expect(await putAids(page, { nameAutocomplete: true, styleMarks: STYLE_ON })).toBe(200);
    await reboot(page);
    await selectSeededBook(page);
    await expect.poll(() => page.evaluate(() => window.Alpine.store('shell').styleMarks.enabled)).toBe(true);
    const s = await page.evaluate(() => {
      const sh = window.Alpine.store('shell');
      return { nac: sh.nameAutocomplete, sentenceMax: sh.styleMarks.sentenceMax, globalEnabled: sh.styleMarksGlobal.enabled };
    });
    expect(s.nac).toBe(true);
    expect(s.sentenceMax).toBe(20);
    expect(s.globalEnabled).toBe(false);
  });

  test('Reiter «Schreibhilfen»: Auswahl speichert über den Kopf-Knopf', async ({ page }) => {
    await bootApp(page);
    await selectSeededBook(page);
    await page.evaluate(async () => {
      const { openBookSettingsTab } = await import('/js/book/book-settings/open-tab.js');
      await openBookSettingsTab('aids');
    });
    const panel = page.locator('.card--book-settings [role="tabpanel"]:visible');
    await expect(panel.locator('input[type="radio"]').first()).toBeVisible({ timeout: 15000 });
    // Zweite Gruppe = Lesbarkeit je Absatz → «Aus».
    await panel.locator('.form-radio-group').nth(1).locator('input[value="off"]').check();
    await page.locator('.card--book-settings > .card-header .card-actions button[data-label-ok]').click();
    await expect.poll(() => getAids(page)).toEqual({ readability: false });
    await expect.poll(() => page.evaluate(() => window.Alpine.store('shell').writingAids)).toEqual({ readability: false });
  });

  // Die Ignorier-Liste der Wortwiederholung ist kein Feld des Reiters, liegt aber
  // im selben JSON: der Kopf-Knopf ersetzt den ganzen Stand und darf sie nicht
  // verlieren — weder die beim Öffnen geladene noch ein Wort, das der Editor
  // ignoriert, während der Reiter offen ist.
  test('Reiter «Schreibhilfen»: Speichern behält die ignorierten Wörter', async ({ page }) => {
    await bootApp(page);
    const bookId = await selectSeededBook(page);
    expect(await putAids(page, { repeatIgnore: ['kunst'] })).toBe(200);
    await page.evaluate(async () => {
      const { openBookSettingsTab } = await import('/js/book/book-settings/open-tab.js');
      await openBookSettingsTab('aids');
    });
    const panel = page.locator('.card--book-settings [role="tabpanel"]:visible');
    await expect(panel.locator('input[type="radio"]').first()).toBeVisible({ timeout: 15000 });
    await expect.poll(() => page.evaluate(() =>
      window.Alpine.$data(document.querySelector('.card--book-settings')).bookAidsLoaded)).toBe(true);
    // Während der Reiter offen ist, ignoriert der Editor ein zweites Wort.
    await page.evaluate(async (id) => {
      const { setRepeatIgnored } = await import('/js/writing-aids.js');
      await setRepeatIgnored(id, 'board', true);
    }, bookId);
    await panel.locator('.form-radio-group').nth(1).locator('input[value="off"]').check();
    await page.locator('.card--book-settings > .card-header .card-actions button[data-label-ok]').click();
    await expect.poll(() => getAids(page)).toEqual({ readability: false, repeatIgnore: ['kunst', 'board'] });
  });

  // Bis die Übersteuerung des frisch geöffneten Buchs geladen ist, ist der
  // Stand unbekannt: «Ignorieren» darf dann nicht auf {} aufsetzen.
  test('Ignorieren vor dem Laden der Übersteuerung behält die übrigen Einstellungen', async ({ page }) => {
    await bootApp(page);
    const bookId = await selectSeededBook(page);
    expect(await putAids(page, { readability: false })).toBe(200);
    // Neu laden; das erste Laden der Übersteuerung hängt, bis «Ignorieren» lief.
    let release;
    const held = new Promise((r) => { release = r; });
    let first = true;
    await page.route(`**/me/books/${bookId}/writing-aids`, async (route) => {
      if (route.request().method() === 'GET' && first) { first = false; await held; }
      await route.continue();
    });
    await reboot(page);
    expect(String(await page.evaluate(() => window.Alpine.store('nav').selectedBookId))).toBe(String(bookId));
    expect(first).toBe(false);
    await page.evaluate(async (id) => {
      const { setRepeatIgnored } = await import('/js/writing-aids.js');
      await setRepeatIgnored(id, 'kunst', true);
    }, bookId);
    release();
    await expect.poll(() => getAids(page)).toEqual({ readability: false, repeatIgnore: ['kunst'] });
  });

  test('«Profil & Einstellungen»: Stilmarkierungs-Formular und Hinweis auf übersteuerte Bücher', async ({ page }) => {
    await bootApp(page);
    await selectSeededBook(page);
    expect(await putAids(page, { readability: false })).toBe(200);
    const bookName = await page.evaluate(() => window.__app.selectedBookName);
    await page.evaluate(async () => {
      if (!window.__app.showUserSettingsCard) await window.__app.toggleUserSettingsCard();
    });
    const card = page.locator('[x-data="userSettingsCard"]');
    await expect(card).toBeVisible();
    await expect(card.getByText(bookName, { exact: false }).first()).toBeVisible({ timeout: 15000 });

    // Gemeinsamer Formular-Baustein: An → Kategorien und Schwellen erscheinen.
    const master = card.getByRole('switch', { name: 'Stilmarkierungen beim Schreiben' });
    if (await master.getAttribute('aria-checked') !== 'true') await master.click();
    await expect(card.getByRole('switch', { name: 'Wortwiederholung' })).toBeVisible();
    await expect(card.getByText('Langer Satz mit mehr als')).toBeVisible();
  });
});
