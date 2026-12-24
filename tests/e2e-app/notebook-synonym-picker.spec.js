// Synonym-Picker im Notebook-Editor (Alpine-Karte editorSynonymeCard, dieselbe
// läuft im Focus-Editor): das Kürzel öffnet den Picker direkt, Wortposition an
// den KI-Job, Bedeutungsgruppen des Thesaurus mit «Weitere anzeigen»,
// KI-Dubletten ausgeblendet, Ersetzung am gemeinten Vorkommen, Tastatur
// (↑/↓/Enter/Escape bei Fokus im Editor), keine Ersetzung an einer inzwischen
// veränderten Stelle, Schliessen ohne Übernahme setzt einen blossen Caret
// zurück, schmales Fenster. Thesaurus und Job sind gemockt — geprüft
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

// Caret in das Zeichen `offset` des ersten Absatzes; mit `end` die Auswahl bis dort.
async function caretAt(page, offset, end = null) {
  await page.evaluate(([off, to]) => {
    const el = window.__app._getEditEl();
    el.focus();
    const text = el.querySelector('p').firstChild;
    const r = document.createRange();
    r.setStart(text, off);
    if (to != null) r.setEnd(text, to); else r.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }, [offset, end]);
}

const selection = (page) => page.evaluate(() => {
  const s = window.getSelection();
  return { collapsed: s.isCollapsed, offset: s.anchorOffset, text: s.toString() };
});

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

  await caretAt(page, ZWEITES_ARM, ZWEITES_ARM + 3);
  await page.keyboard.press('Control+Shift+S');
  const picker = page.locator('.synonym-picker');
  await expect(picker.locator('.synonym-word').first()).toHaveText('mittellos');

  // Eigene Auswahl: Tippen ersetzt sie, der Picker bleibt offen.
  await page.keyboard.type('reich');
  await expect.poll(() => paraText(page)).toBe('Er ist arm, sehr reich.');
  await expect(picker).toBeVisible();

  await picker.locator('.synonym-entry').first().click();
  await expect(picker).toBeHidden();
  expect(await paraText(page)).toBe('Er ist arm, sehr reich.');
});

test('Synonym-Picker: Caret → Escape / × / tippen setzt den Caret zurück, das Wort bleibt', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await mockSources(page);
  await openEditorWith(page, `<p>${SATZ}</p>`);
  const picker = page.locator('.synonym-picker');
  const open = async () => {
    await caretAt(page, ZWEITES_ARM + 1);
    await page.keyboard.press('Control+Shift+S');
    await expect(picker.locator('.synonym-word').first()).toHaveText('mittellos');
  };

  // Escape → tippen.
  await open();
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();
  expect(await selection(page)).toEqual({ collapsed: true, offset: ZWEITES_ARM + 1, text: '' });
  await page.keyboard.type('X');
  await expect.poll(() => paraText(page)).toBe('Er ist arm, sehr aXrm.');

  // × → tippen.
  await page.evaluate((s) => { const el = window.__app._getEditEl(); el.innerHTML = `<p>${s}</p>`; el.dispatchEvent(new Event('input', { bubbles: true })); }, SATZ);
  await open();
  await picker.locator('.synonym-picker-close').click();
  await expect(picker).toBeHidden();
  await page.keyboard.type('X');
  await expect.poll(() => paraText(page)).toBe('Er ist arm, sehr aXrm.');

  // Tippen bei offenem Picker: Picker zu, Anschlag am Caret.
  await page.evaluate((s) => { const el = window.__app._getEditEl(); el.innerHTML = `<p>${s}</p>`; el.dispatchEvent(new Event('input', { bubbles: true })); }, SATZ);
  await open();
  await page.keyboard.type('X');
  await expect(picker).toBeHidden();
  await expect.poll(() => paraText(page)).toBe('Er ist arm, sehr aXrm.');
});

test('Synonym-Picker: Klick daneben gilt, eigene Auswahl bleibt beim Schliessen', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await mockSources(page);
  await openEditorWith(page, `<p>${SATZ}</p>`);
  const picker = page.locator('.synonym-picker');

  // Klick daneben (Absatzanfang): die neue Klickposition gilt.
  await caretAt(page, ZWEITES_ARM + 1);
  await page.keyboard.press('Control+Shift+S');
  await expect(picker.locator('.synonym-word').first()).toHaveText('mittellos');
  const box = await page.locator('#editor-card .page-content-view--editing p').first().boundingBox();
  await page.mouse.click(box.x + 1, box.y + box.height / 2);
  await expect(picker).toBeHidden();
  await page.keyboard.type('X');
  await expect.poll(() => paraText(page)).toBe('X' + SATZ);

  // Eigene Auswahl → Escape: Auswahl bleibt.
  await page.evaluate((s) => { const el = window.__app._getEditEl(); el.innerHTML = `<p>${s}</p>`; el.dispatchEvent(new Event('input', { bubbles: true })); }, SATZ);
  await caretAt(page, ZWEITES_ARM, ZWEITES_ARM + 3);
  await page.keyboard.press('Control+Shift+S');
  await expect(picker.locator('.synonym-word').first()).toHaveText('mittellos');
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();
  expect((await selection(page)).text).toBe('arm');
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
  // Sektionen untereinander: der Rumpf trägt die Listen, nicht nur die Titelzeile.
  const body = await picker.locator('.synonym-picker-body').boundingBox();
  expect(body.height).toBeGreaterThan(100);
});

// Echte Vorschläge zu «Garten»: die Hinweise der KI sind bis 70 Zeichen lang.
const GARTEN_KI = [
  { wort: 'Gärtchen', hinweis: 'verkleinernd, Schweizer Alltag, passt zum nüchternen Register nur bedingt' },
  { wort: 'Grünanlage', hinweis: 'sachlich-nüchtern, eher öffentlich oder kollektiv konnotiert' },
  { wort: 'Schrebergarten', hinweis: 'umgangssprachlich, konkreter als Kleingarten, leicht spiessig konnotiert' },
  { wort: 'Hinterhof', hinweis: 'Alltagswort, betont den Ort hinter dem Haus, weniger grün' },
  { wort: 'Umschwung', hinweis: 'helvetisch, bezeichnet das Grundstück rund ums Haus, sachlich' },
  { wort: 'Donaudampfschifffahrtsgesellschaftskapitänsgarten', hinweis: '' },
];

for (const width of [1600, 1000]) {
  test(`Synonym-Picker: Wort am rechten Rand in voller Breite, lange Hinweise passen hinein (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    // Die KI antwortet erst, wenn der Picker mit der kurzen Liste gemessen ist.
    let releaseKi;
    const kiGate = new Promise((r) => { releaseKi = r; });
    await page.route('**/openthesaurus/synonyms?*', (route) => route.fulfill({
      json: { synonyme: ['Anlage', 'Gartenanlage'].map((wort) => ({ wort, hinweis: '', gruppe: 0 })), disabled: false, lemma: null },
    }));
    await page.route('**/jobs/synonym', (route) => route.fulfill({ json: { jobId: 'syn-e2e-r' } }));
    await page.route('**/jobs/syn-e2e-r', async (route) => {
      await kiGate;
      await route.fulfill({ json: { id: 'syn-e2e-r', type: 'synonym', status: 'done', progress: 100, result: { synonyme: GARTEN_KI } } });
    });
    await openEditorWith(page, `<p>${'Sie ging in den Garten hinaus und sah. '.repeat(40)}</p>`);
    await page.evaluate(() => { window.__app.pageEditorFitWidth = true; });
    await expect(page.locator('.page-content-view--fit-width')).toBeVisible();

    // Das am weitesten rechts stehende «Garten» nahe am unteren Fensterrand.
    await page.evaluate(() => {
      const el = window.__app._getEditEl();
      el.focus();
      const text = el.querySelector('p').firstChild;
      let best = null;
      for (let i = text.data.indexOf('Garten'); i >= 0; i = text.data.indexOf('Garten', i + 1)) {
        const r = document.createRange();
        r.setStart(text, i);
        r.setEnd(text, i + 6);
        const b = r.getBoundingClientRect();
        if (b.bottom < innerHeight - 10 && (!best || b.right >= best.right)) best = { r, right: b.right };
      }
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(best.r);
    });
    await page.keyboard.press('Control+Shift+S');
    const picker = page.locator('.synonym-picker');
    await expect(picker.locator('.synonym-word')).toHaveCount(2);
    const before = await picker.boundingBox();
    releaseKi();
    await expect(picker.locator('.synonym-word')).toHaveCount(8);

    const read = () => picker.evaluate((p) => {
      const b = p.getBoundingClientRect();
      return {
        x: b.x, width: b.width, height: b.height,
        inside: b.left >= 0 && b.right <= document.documentElement.getBoundingClientRect().right && b.top >= 0 && b.bottom <= innerHeight,
        overflowing: [p, ...p.querySelectorAll('*')].filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth).map((e) => e.className),
      };
    });
    // Nachgeladene Liste: Popup wächst, statt auf der Ladehöhe zu bleiben.
    await expect.poll(async () => (await read()).height).toBeGreaterThan(300);
    const after = await read();
    expect(after.inside).toBe(true);
    expect(after.overflowing).toEqual([]);
    // Die Formatleiste hängt am selben Wort und läge sonst über den Vorschlägen.
    await expect(page.locator('.edit-bubble-toolbar')).toBeHidden();
    expect(after.width).toBe(before.width);
    expect(after.x).toBe(before.x);
    if (process.env.SYN_SHOT) await page.screenshot({ path: `${process.env.SYN_SHOT}/syn${width}.png` });
  });
}
