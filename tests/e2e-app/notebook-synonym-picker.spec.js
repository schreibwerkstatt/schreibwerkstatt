// Synonym-Picker im Notebook-Editor (Alpine-Karte editorSynonymeCard, dieselbe
// läuft im Focus-Editor): das Kürzel öffnet den Picker direkt, Wortposition an
// den KI-Job, Bedeutungsgruppen des Thesaurus gekürzt auf acht Wörter mit
// «Weitere anzeigen», KI-Dubletten nur gegen sichtbare Wörter ausgeblendet, Ersetzung am gemeinten Vorkommen, Tastatur
// (↑/↓/Enter/Escape bei Fokus im Editor), keine Ersetzung an einer inzwischen
// veränderten Stelle, Schliessen ohne Übernahme setzt einen blossen Caret
// zurück, schmales Fenster. Thesaurus und Job sind gemockt — geprüft
// wird der gerenderte Picker in der echten App.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

// Playwright versteckt Scrollbalken; der Umklapp-Test braucht echte.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

const SATZ = 'Er ist arm, sehr arm.';
const ZWEITES_ARM = SATZ.lastIndexOf('arm'); // 17

// Neun Bedeutungsgruppen à zwei Wörter; «mittellos» (sichtbar) und «wort6a»
// (verborgen) kommen auch von der KI.
const THES = Array.from({ length: 9 }, (_, g) => [
  { wort: g === 0 ? 'mittellos' : `wort${g}a`, hinweis: '', gruppe: g },
  { wort: `wort${g}b`, hinweis: g === 1 ? 'gehoben' : '', gruppe: g },
]).flat();
const KI = [{ wort: 'Mittellos', hinweis: '' }, { wort: 'bedürftig', hinweis: 'neutral' }, { wort: 'Wort6a', hinweis: '' }];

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

  // Thesaurus: vier Gruppen = acht Wörter sichtbar, der Rest hinter «Weitere anzeigen».
  const thesSection = picker.locator('.synonym-picker-section').first();
  await expect(thesSection.locator('.synonym-group')).toHaveCount(4);
  await expect(thesSection.locator('.synonym-word')).toHaveCount(8);

  // KI: «Mittellos» steht sichtbar im Thesaurus und fällt weg; «Wort6a» steht
  // nur in einer verborgenen Gruppe und bleibt, bis aufgeklappt ist.
  const kiSection = picker.locator('.synonym-picker-section').last();
  await expect(kiSection.locator('.synonym-word')).toHaveText(['bedürftig', 'Wort6a']);

  // Per ↑ das KI-«Wort6a» wählen, aufklappen: es steht jetzt im Thesaurus und
  // bleibt dort gewählt; Fokus bleibt im Editor.
  await page.keyboard.press('ArrowUp');
  await expect(picker.locator('.synonym-entry--active .synonym-word')).toHaveText('Wort6a');
  await thesSection.locator('.synonym-more').click();
  await expect(thesSection.locator('.synonym-group')).toHaveCount(9);
  await expect(thesSection.locator('.synonym-more')).toBeHidden();
  await expect(kiSection.locator('.synonym-word')).toHaveText(['bedürftig']);
  await expect(picker.locator('.synonym-entry--active .synonym-word')).toHaveText('wort6a');
  expect(await page.evaluate(() => window.__app._getEditEl().contains(document.activeElement))).toBe(true);

  // Ersetzen trifft das zweite «arm», nicht das erste.
  await kiSection.locator('.synonym-entry').first().click();
  await expect(picker).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.__app._getEditEl().querySelector('p').textContent))
    .toBe('Er ist arm, sehr bedürftig.');
});

// «Haus» bei OpenThesaurus: fünf Bedeutungsgruppen mit zusammen 22 Wörtern.
const HAUS = [
  ['Gebäude', 'Bau', 'Bauwerk', 'Haus'],
  ['Heim', 'Daheim', 'Zuhause', 'Wohnung', 'Bleibe', 'Behausung'],
  ['Familie', 'Sippe', 'Geschlecht', 'Dynastie'],
  ['Firma', 'Unternehmen', 'Betrieb', 'Geschäft'],
  ['Publikum', 'Saal', 'Zuschauer', 'Theater'],
].flatMap((g, gruppe) => g.map((wort) => ({ wort, hinweis: '', gruppe })));

test('Synonym-Picker: lange Thesaurus-Liste lässt die KI-Vorschläge bei 1100×760 ohne Scrollen sichtbar', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.route('**/openthesaurus/synonyms?*', (route) => route.fulfill({
    json: { synonyme: HAUS, disabled: false, lemma: null },
  }));
  await page.route('**/jobs/synonym', (route) => route.fulfill({ json: { jobId: 'syn-e2e-h' } }));
  await page.route('**/jobs/syn-e2e-h', (route) => route.fulfill({
    json: { id: 'syn-e2e-h', type: 'synonym', status: 'done', progress: 100, result: { synonyme: [{ wort: 'Domizil', hinweis: 'gehoben' }, { wort: 'Anwesen', hinweis: '' }] } },
  }));
  await openEditorWith(page, '<p>Sie betrat das Haus am Ende der Strasse.</p>');
  await caretAt(page, 15);
  await page.keyboard.press('Control+Shift+S');

  const picker = page.locator('.synonym-picker');
  const thesSection = picker.locator('.synonym-picker-section').first();
  const kiSection = picker.locator('.synonym-picker-section').last();
  await expect(thesSection.locator('.synonym-word')).toHaveText(['Gebäude', 'Bau', 'Bauwerk', 'Haus']);
  await expect(thesSection.locator('.synonym-more')).toBeVisible();
  await expect(kiSection.locator('.synonym-word')).toHaveText(['Domizil', 'Anwesen']);

  // KI-Überschrift und erster Vorschlag liegen im sichtbaren Teil des Rumpfs,
  // ohne dass er gescrollt wurde.
  const layout = await picker.evaluate((p) => {
    const body = p.querySelector('.synonym-picker-body');
    const b = body.getBoundingClientRect();
    const ki = p.querySelectorAll('.synonym-picker-section')[1];
    const head = ki.querySelector('.synonym-picker-subheader').getBoundingClientRect();
    const first = ki.querySelector('.synonym-entry').getBoundingClientRect();
    return { scrollTop: body.scrollTop, bodyTop: b.top, bodyBottom: b.bottom, headTop: head.top, firstBottom: first.bottom, vh: innerHeight };
  });
  expect(layout.scrollTop).toBe(0);
  expect(layout.headTop).toBeGreaterThanOrEqual(layout.bodyTop);
  expect(layout.firstBottom).toBeLessThanOrEqual(Math.min(layout.bodyBottom, layout.vh));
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

test('Synonym-Picker: Wort während des Ladens verändert → Klick ersetzt nichts; Tippen schliesst', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await mockSources(page, { kiStatus: 'running' });
  await openEditorWith(page, `<p>${SATZ}</p>`);

  await caretAt(page, ZWEITES_ARM, ZWEITES_ARM + 3);
  await page.keyboard.press('Control+Shift+S');
  const picker = page.locator('.synonym-picker');
  await expect(picker.locator('.synonym-word').first()).toHaveText('mittellos');

  // Ohne Tastendruck verändert (Live-Abgleich, Diktat): der Picker bleibt offen.
  await page.evaluate(() => {
    const t = window.__app._getEditEl().querySelector('p').firstChild;
    t.insertData(t.data.lastIndexOf('arm') + 1, 'x');
  });
  await picker.locator('.synonym-entry').first().click();
  await expect(picker).toBeHidden();
  expect(await paraText(page)).toBe('Er ist arm, sehr axrm.');

  // Eigene Auswahl: Tippen ersetzt sie und schliesst den Picker.
  await caretAt(page, 7, 10);
  await page.keyboard.press('Control+Shift+S');
  await expect(picker).toBeVisible();
  await page.keyboard.type('reich');
  await expect(picker).toBeHidden();
  await expect.poll(() => paraText(page)).toBe('Er ist reich, sehr axrm.');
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

async function openHaus(page, id, ki) {
  await page.route('**/openthesaurus/synonyms?*', (route) => route.fulfill({
    json: { synonyme: HAUS, disabled: false, lemma: null },
  }));
  await page.route('**/jobs/synonym', (route) => route.fulfill({ json: { jobId: id } }));
  await page.route(`**/jobs/${id}`, (route) => route.fulfill({
    json: { id, type: 'synonym', status: 'done', progress: 100, result: { synonyme: ki.map((wort) => ({ wort, hinweis: '' })) } },
  }));
  await openEditorWith(page, '<p>Sie betrat das Haus am Ende der Strasse.</p>');
  await caretAt(page, 15);
  await page.keyboard.press('Control+Shift+S');
  const picker = page.locator('.synonym-picker');
  await expect(picker.locator('.synonym-picker-section').last().locator('.synonym-word')).toHaveCount(ki.length);
  return picker;
}

test('Synonym-Picker: ↓ erreicht «Weitere Bedeutungen», Enter klappt auf und wählt das erste neue Wort', async ({ page }) => {
  const picker = await openHaus(page, 'syn-e2e-more', ['Domizil']);
  const active = picker.locator('.synonym-entry--active');
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown');
  await expect(active).toHaveClass(/synonym-more/);
  await page.keyboard.press('Enter');
  await expect(picker.locator('.synonym-picker-section').first().locator('.synonym-word')).toHaveCount(HAUS.length);
  await expect(active.locator('.synonym-word')).toHaveText('Heim');
  // Aufgeklappt gibt es den Knopf nicht mehr: ↑ geht auf das Wort davor.
  await page.keyboard.press('ArrowUp');
  await expect(active.locator('.synonym-word')).toHaveText('Haus');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__app._getEditEl().querySelector('p').textContent))
    .toBe('Sie betrat das Heim am Ende der Strasse.');
});

test('Synonym-Picker: gehaltenes Enter auf «Weitere Bedeutungen» klappt nur auf und übernimmt kein Wort', async ({ page }) => {
  const picker = await openHaus(page, 'syn-e2e-hold', ['Domizil']);
  const active = picker.locator('.synonym-entry--active');
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown');
  await expect(active).toHaveClass(/synonym-more/);
  await page.keyboard.down('Enter');
  await expect(active.locator('.synonym-word')).toHaveText('Heim');
  // Weiteres `down` ohne `up` = Tastenwiederholung (`event.repeat`).
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(active.locator('.synonym-word')).toHaveText('Heim');
  expect(await page.evaluate(() => window.__app._getEditEl().textContent.trim()))
    .toBe('Sie betrat das Haus am Ende der Strasse.');
});

test('Synonym-Picker: Aufklappen per Maus scrollt nicht zur gewählten Zeile', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 520 });
  const picker = await openHaus(page, 'syn-e2e-scroll', Array.from({ length: 12 }, (_, i) => `Ki${i}`));
  const body = picker.locator('.synonym-picker-body');
  // Zwei Frames: der ResizeObserver begrenzt die Höhe erst nach dem Zeichnen der
  // Listen, vorher gibt es nichts zu scrollen.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.keyboard.press('ArrowUp');
  await expect(picker.locator('.synonym-entry--active .synonym-word')).toHaveText('Ki11');
  expect(await body.evaluate((b) => b.scrollTop), 'Pfeiltaste scrollt zur Zeile').toBeGreaterThan(0);
  await body.evaluate((b) => { b.scrollTop = 0; });
  // DOM-Klick: `locator.click()` scrollt den Knopf selbst ins Bild.
  await picker.locator('.synonym-more').evaluate((b) => b.click());
  await expect(picker.locator('.synonym-picker-section').first().locator('.synonym-word')).toHaveCount(HAUS.length);
  // Zwei Frames: die Auswahl wird erst nach dem Neuzeichnen wiederhergestellt.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await expect(picker.locator('.synonym-entry--active .synonym-word')).toHaveText('Ki11');
  expect(await body.evaluate((b) => b.scrollTop)).toBe(0);
});

// Der Picker klappt nach oben, sobald die Thesaurus-Liste unten nicht mehr passt.
// Verschwindet dabei der Scrollbalken, dürfen die beobachteten Sektionen nicht
// breiter werden: sonst meldet der Browser «ResizeObserver loop …».
test('Synonym-Picker: Umklappen nach oben ändert die Breite der Sektionen nicht', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Scrollbalken mit Platzbedarf nur in Chromium einschaltbar');
  await page.setViewportSize({ width: 1400, height: 900 });
  let releaseThes;
  const thesGate = new Promise((r) => { releaseThes = r; });
  await page.route('**/openthesaurus/synonyms?*', async (route) => {
    await thesGate;
    await route.fulfill({ json: { synonyme: THES, disabled: false, lemma: null } });
  });
  await page.route('**/jobs/synonym', (route) => route.fulfill({ json: { jobId: 'syn-loop' } }));
  await page.route('**/jobs/syn-loop', (route) => route.fulfill({ json: { id: 'syn-loop', type: 'synonym', status: 'running', progress: 10 } }));
  try {
    await openEditorWith(page, `<p>${SATZ}</p><div style="height:220px"></div><p>${SATZ}</p>`);
    await page.evaluate(() => {
      const el = window.__app._getEditEl();
      el.focus();
      const r = document.createRange();
      r.setStart(el.lastElementChild.firstChild, 8);
      r.collapse(true);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      // Wort so weit unten, dass nur der ladende Picker darunter passt.
      window.scrollBy(0, r.getBoundingClientRect().bottom - (innerHeight - 260));
    });
    await page.keyboard.press('Control+Shift+S');
    const picker = page.locator('.synonym-picker');
    await expect(picker).toBeVisible();
    const top = () => picker.evaluate((p) => Math.round(p.getBoundingClientRect().top - window.__app._getEditEl().lastElementChild.getBoundingClientRect().top));
    await expect.poll(top, 'ladend: unter dem Wort').toBeGreaterThan(0);
    await page.evaluate(() => {
      window.__roLoops = [];
      window.__onRoLoop = (e) => { if (/ResizeObserver loop/.test(e.message || '')) window.__roLoops.push(e.message); };
      window.addEventListener('error', window.__onRoLoop);
    });
    releaseThes();
    await expect(picker.locator('.synonym-word')).toHaveCount(8);
    await expect.poll(top, 'mit Liste: über dem Wort').toBeLessThan(0);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    // Voraussetzung der Probe: Scrollbalken nehmen Platz weg.
    expect(await page.evaluate(() => {
      const d = document.createElement('div');
      d.style.cssText = 'width:100px;height:50px;overflow-y:scroll';
      document.body.append(d);
      const w = d.offsetWidth - d.clientWidth;
      d.remove();
      return w;
    })).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.__roLoops)).toEqual([]);
  } finally {
    await page.evaluate(() => window.removeEventListener('error', window.__onRoLoop));
  }
});

test('Synonym-Picker: gehaltenes Kürzel startet eine Anfrage, der Job trägt den Abschnitt, Grundform-Treffer unter der KI', async ({ page }) => {
  const bodies = [];
  let deletes = 0;
  await page.route('**/openthesaurus/synonyms?*', (route) => route.fulfill({
    json: { synonyme: HAUS, disabled: false, lemma: 'Haus' },
  }));
  await page.route('**/jobs/synonym', (route) => { bodies.push(route.request().postDataJSON()); return route.fulfill({ json: { jobId: 'syn-hold' } }); });
  await page.route('**/jobs/syn-hold', (route) => {
    if (route.request().method() === 'DELETE') deletes++;
    return route.fulfill({ json: { id: 'syn-hold', type: 'synonym', status: 'done', progress: 100, result: { synonyme: [{ wort: 'Heimstatt', hinweis: '' }] } } });
  });
  await openEditorWith(page, '<p>Sie betrat das Haus am Ende der Strasse.</p>');
  await caretAt(page, 15);
  await page.keyboard.down('Control');
  await page.keyboard.down('Shift');
  for (let i = 0; i < 6; i++) await page.keyboard.down('S');
  await page.keyboard.up('S');
  await page.keyboard.up('Shift');
  await page.keyboard.up('Control');
  const picker = page.locator('.synonym-picker');
  await expect(picker.locator('.synonym-picker-section').first().locator('.synonym-word')).toHaveText(['Heimstatt']);
  // Grundform-Treffer sind ungebeugt: eingeklappt, bis man sie verlangt.
  const thes = picker.locator('.synonym-picker-section').last();
  await expect(thes.locator('.synonym-word')).toHaveCount(0);
  await expect(thes.locator('.synonym-more')).toHaveText('Grundformen anzeigen');
  await thes.locator('.synonym-more').click();
  await expect(thes.locator('.synonym-word')).toHaveCount(HAUS.length);
  expect(bodies).toHaveLength(1);
  expect(deletes).toBe(0);
  expect(bodies[0].page_id).toBe(await page.evaluate(() => window.__app.currentPage.id));
  await page.keyboard.press('ArrowDown');
  await expect(picker.locator('.synonym-entry--active .synonym-word')).toHaveText('Heimstatt');
});

test('Synonym-Picker: «Syn»-Knopf ersetzt nur das Wort, nicht das mitmarkierte Leerzeichen', async ({ page }) => {
  await mockSources(page);
  await openEditorWith(page, `<p>${SATZ}</p>`);
  await caretAt(page, 7, 10);
  await page.evaluate(() => {
    const el = window.__app._getEditEl();
    const p = el.querySelector('p');
    p.firstChild.data = 'Er ist arm und still.';
    const r = document.createRange();
    r.setStart(p.firstChild, 7); r.setEnd(p.firstChild, 11);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    window.__app.openSynonymForCurrentSelection();
  });
  await page.locator('.synonym-picker .synonym-entry').first().click();
  expect(await paraText(page)).toBe('Er ist mittellos und still.');
});

test('Synonym-Picker: Kürzel ohne Wort an der Stelle zeigt einen Hinweis', async ({ page }) => {
  await openEditorWith(page, '<p>Er kam – und ging.</p>');
  await caretAt(page, 8);
  await page.evaluate(() => {
    const t = window.__app._getEditEl().querySelector('p').firstChild;
    const r = document.createRange(); r.setStart(t, 7); r.setEnd(t, 8);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
  });
  await page.keyboard.press('Control+Shift+S');
  await expect(page.locator('.synonym-picker')).toBeHidden();
  await expect(page.locator('.job-toast-msg')).toHaveText(await page.evaluate(() => window.__app.t('synonym.noWord')));
});
