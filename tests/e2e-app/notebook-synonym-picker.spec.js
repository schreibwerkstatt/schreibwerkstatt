// Synonym-Picker im Notebook-Editor (Alpine-Karte editorSynonymeCard, dieselbe
// läuft im Focus-Editor): das Kürzel öffnet den Picker direkt, Wortposition an
// den KI-Job, Bedeutungsgruppen des Thesaurus mit «Weitere anzeigen»,
// KI-Dubletten ausgeblendet, Ersetzung am gemeinten Vorkommen, Tastatur
// (↑/↓/Enter/Escape bei Fokus im Editor), keine Ersetzung an einer inzwischen
// veränderten Stelle, schmales Fenster. Thesaurus und Job sind gemockt — geprüft
// wird der gerenderte Picker in der echten App.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const SATZ = 'Er ist arm, sehr arm.';
const ZWEITES_ARM = SATZ.lastIndexOf('arm'); // 17

// Neun Bedeutungsgruppen à zwei Wörter; «mittellos» kommt auch von der KI.
const THES = Array.from({ length: 9 }, (_, g) => [
  { wort: g === 0 ? 'mittellos' : `wort${g}a`, hinweis: '', gruppe: g },
  { wort: `wort${g}b`, hinweis: g === 1 ? 'gehoben' : '', gruppe: g },
]).flat();
const KI = [{ wort: 'Mittellos', hinweis: '' }, { wort: 'bedürftig', hinweis: 'neutral' }];

async function openEditorWith(page, html) {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[0]); });
  await page.waitForFunction(() => window.__app.showEditorCard === true, null, { timeout: 15000 });
  await page.evaluate(() => window.__app.startEdit());
  await page.waitForSelector('#editor-card .page-content-view--editing', { timeout: 15000 });
  await page.evaluate((h) => {
    const el = window.__app._getEditEl();
    el.innerHTML = h;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, html);
}

// Caret in das Zeichen `offset` des ersten Absatzes.
async function caretAt(page, offset) {
  await page.evaluate((off) => {
    const el = window.__app._getEditEl();
    el.focus();
    const text = el.querySelector('p').firstChild;
    const r = document.createRange();
    r.setStart(text, off);
    r.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }, offset);
}

test('Synonym-Picker: Wortposition, Bedeutungsgruppen, KI-Dubletten, Ersetzung am gemeinten Vorkommen', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  let jobBody = null;
  await page.route('**/openthesaurus/synonyms?*', (route) => route.fulfill({
    json: { synonyme: THES, disabled: false, lemma: null },
  }));
  await page.route('**/jobs/synonym', (route) => {
    jobBody = route.request().postDataJSON();
    return route.fulfill({ json: { jobId: 'syn-e2e' } });
  });
  await page.route('**/jobs/syn-e2e', (route) => route.fulfill({
    json: { id: 'syn-e2e', type: 'synonym', status: 'done', progress: 100, result: { synonyme: KI, model: 'mock' } },
  }));

  await openEditorWith(page, `<p>${SATZ}</p>`);
  await caretAt(page, ZWEITES_ARM + 1);
  await page.keyboard.press('Control+Shift+S');
  await expect(page.locator('.synonym-menu')).toHaveCount(0);

  const picker = page.locator('.synonym-picker');
  await expect(picker).toBeVisible();

  // KI-Job bekommt das zweite Vorkommen.
  await expect.poll(() => jobBody?.wort_offset).toBe(ZWEITES_ARM);
  expect(jobBody.satz).toBe(SATZ);

  // Thesaurus: acht Gruppen sichtbar, die neunte hinter «Weitere anzeigen».
  const thesSection = picker.locator('.synonym-picker-section').first();
  await expect(thesSection.locator('.synonym-group')).toHaveCount(8);
  await thesSection.locator('.synonym-more').click();
  await expect(thesSection.locator('.synonym-group')).toHaveCount(9);
  await expect(thesSection.locator('.synonym-more')).toBeHidden();

  // KI: «Mittellos» steht schon im Thesaurus und fällt weg.
  const kiSection = picker.locator('.synonym-picker-section').last();
  await expect(kiSection.locator('.synonym-word')).toHaveText(['bedürftig']);

  // Ersetzen trifft das zweite «arm», nicht das erste.
  await kiSection.locator('.synonym-entry').first().click();
  await expect(picker).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.__app._getEditEl().querySelector('p').textContent))
    .toBe('Er ist arm, sehr bedürftig.');
});

test('Synonym-Picker: Ausfall von OpenThesaurus zeigt einen Fehler statt «Keine Treffer»', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.route('**/openthesaurus/synonyms?*', (route) => route.fulfill({
    status: 502, json: { error_code: 'THESAURUS_UNAVAILABLE' },
  }));
  await page.route('**/jobs/synonym', (route) => route.fulfill({ json: { jobId: 'syn-e2e-2' } }));
  await page.route('**/jobs/syn-e2e-2', (route) => route.fulfill({
    json: { id: 'syn-e2e-2', type: 'synonym', status: 'done', progress: 100, result: { synonyme: KI } },
  }));

  await openEditorWith(page, `<p>${SATZ}</p>`);
  await caretAt(page, 8);
  await page.keyboard.press('Control+Shift+S');

  const thesSection = page.locator('.synonym-picker .synonym-picker-section').first();
  const expected = await page.evaluate(() => window.__app.t('error.THESAURUS_UNAVAILABLE'));
  await expect(thesSection.locator('.synonym-picker-error')).toHaveText(expected);
  await expect(thesSection.locator('.synonym-picker-empty')).toBeHidden();
});

async function mockSources(page, { kiStatus = 'done' } = {}) {
  await page.route('**/openthesaurus/synonyms?*', (route) => route.fulfill({
    json: { synonyme: [{ wort: 'mittellos', hinweis: '', gruppe: 0 }, { wort: 'besitzlos', hinweis: '', gruppe: 0 }], disabled: false, lemma: null },
  }));
  await page.route('**/jobs/synonym', (route) => route.fulfill({ json: { jobId: 'syn-e2e-k' } }));
  await page.route('**/jobs/syn-e2e-k', (route) => route.fulfill({
    json: kiStatus === 'done'
      ? { id: 'syn-e2e-k', type: 'synonym', status: 'done', progress: 100, result: { synonyme: [{ wort: 'bedürftig', hinweis: '' }] } }
      : { id: 'syn-e2e-k', type: 'synonym', status: 'running', progress: 10 },
  }));
}

const paraText = (page) => page.evaluate(() => window.__app._getEditEl().querySelector('p').textContent);

test('Synonym-Picker: ↑/↓ + Enter übernimmt, Escape schliesst nur den Picker, Fokus bleibt im Editor', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await mockSources(page);
  await openEditorWith(page, `<p>${SATZ}</p>`);

  await caretAt(page, ZWEITES_ARM + 1);
  await page.keyboard.press('Control+Shift+S');
  const picker = page.locator('.synonym-picker');
  await expect(picker.locator('.synonym-picker-section').last().locator('.synonym-word')).toHaveText(['bedürftig']);
  expect(await page.evaluate(() => window.__app._getEditEl().contains(document.activeElement))).toBe(true);

  // Escape schliesst den Picker, der Edit-Modus bleibt.
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();
  expect(await page.evaluate(() => window.__app.editMode)).toBe(true);

  // ↓ ↓ ↓ = dritter Eintrag (zwei Thesaurus, dann KI), Enter übernimmt.
  await caretAt(page, ZWEITES_ARM + 1);
  await page.keyboard.press('Control+Shift+S');
  await expect(picker.locator('.synonym-entry')).toHaveCount(3);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(picker.locator('.synonym-entry--active .synonym-word')).toHaveText('bedürftig');
  await page.keyboard.press('Enter');
  await expect(picker).toBeHidden();
  await expect.poll(() => paraText(page)).toBe('Er ist arm, sehr bedürftig.');
});

test('Synonym-Picker: Wort während des Ladens überschrieben → Klick ersetzt nichts', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await mockSources(page, { kiStatus: 'running' });
  await openEditorWith(page, `<p>${SATZ}</p>`);

  await caretAt(page, ZWEITES_ARM + 1);
  await page.keyboard.press('Control+Shift+S');
  const picker = page.locator('.synonym-picker');
  await expect(picker.locator('.synonym-word').first()).toHaveText('mittellos');

  // Das Kürzel hat das Wort markiert: Tippen ersetzt es, der Picker bleibt offen.
  await page.keyboard.type('reich');
  await expect.poll(() => paraText(page)).toBe('Er ist arm, sehr reich.');
  await expect(picker).toBeVisible();

  await picker.locator('.synonym-entry').first().click();
  await expect(picker).toBeHidden();
  expect(await paraText(page)).toBe('Er ist arm, sehr reich.');
});

test('Synonym-Picker: schmales Fenster zeigt den Picker innerhalb der Breite', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await mockSources(page);
  await openEditorWith(page, `<p>${SATZ}</p>`);
  await page.setViewportSize({ width: 600, height: 800 });

  await caretAt(page, 8);
  await page.keyboard.press('Control+Shift+S');
  const picker = page.locator('.synonym-picker');
  await expect(picker).toBeVisible();
  await expect(picker.locator('.synonym-word').first()).toHaveText('mittellos');
  const box = await picker.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(600);
});
