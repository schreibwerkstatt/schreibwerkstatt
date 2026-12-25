// Synonym-Controller des OTA-Editor-Bundles (cards/editor-synonyme/controller.js),
// so gemountet wie im nativen Mac-Focus-Writer: Kürzel öffnet den Picker direkt,
// ↑/↓ + Enter, Escape endet beim Picker (erreicht den Host nicht), keine
// Ersetzung an einer inzwischen veränderten Stelle, Schliessen ohne Übernahme
// setzt einen blossen Caret zurück, Abbruch während der POST-Antwort räumt den
// Job ab.

const { test, expect } = require('./_helpers/fixtures');

const HARNESS = '/tests/fixtures/synonym-controller-harness.html';

// Caret ins zweite «arm», mit `select` das ganze Wort markiert.
async function open(page, query = '', { select = false } = {}) {
  await page.goto(HARNESS + query, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__harnessReady === true);
  await page.evaluate((sel3) => {
    const el = document.getElementById('editor');
    el.focus();
    const t = el.querySelector('p').firstChild;
    const r = document.createRange();
    const at = t.data.lastIndexOf('arm');
    r.setStart(t, sel3 ? at : at + 1);
    if (sel3) r.setEnd(t, at + 3); else r.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }, select);
  await page.keyboard.press('Control+Shift+S');
}

const selection = (page) => page.evaluate(() => {
  const s = window.getSelection();
  return { collapsed: s.isCollapsed, offset: s.anchorOffset, text: s.toString() };
});

const text = (page) => page.evaluate(() => document.querySelector('#editor p').textContent);

test('Kürzel öffnet den Picker direkt, beide Quellen laden', async ({ page }) => {
  await open(page);
  await expect(page.locator('.synonym-menu')).toHaveCount(0);
  const picker = page.locator('.synonym-picker');
  await expect(picker).toBeVisible();
  await expect(picker.locator('.synonym-word')).toHaveText(['mittellos', 'besitzlos']);
  expect(await page.evaluate(() => window.__aiCalls)).toBe(1);
  await page.evaluate(() => window.__resolveAi([{ wort: 'bedürftig', hinweis: '' }]));
  await expect(picker.locator('.synonym-word')).toHaveText(['mittellos', 'besitzlos', 'bedürftig']);
});

test('↑/↓ + Enter übernimmt; Escape schliesst und erreicht den Host nicht', async ({ page }) => {
  await open(page);
  const picker = page.locator('.synonym-picker');
  await expect(picker.locator('.synonym-word')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  expect(await page.evaluate(() => window.__hostEscapes)).toBe(0);

  await open(page);
  await expect(picker.locator('.synonym-word')).toHaveCount(2);
  await page.keyboard.press('ArrowUp');       // zyklisch: letzter Eintrag
  await expect(picker.locator('.synonym-entry--active .synonym-word')).toHaveText('besitzlos');
  await page.keyboard.press('Enter');
  await expect(picker).toHaveCount(0);
  expect(await text(page)).toBe('Er ist arm, sehr besitzlos.');
});

test('Enter ohne Auswahl bleibt beim Editor, am zurückgesetzten Caret', async ({ page }) => {
  await open(page);
  await expect(page.locator('.synonym-picker .synonym-word')).toHaveCount(2);
  const handled = await page.evaluate(() => {
    const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    document.getElementById('editor').dispatchEvent(ev);
    return ev.defaultPrevented;
  });
  expect(handled).toBe(false);
  await expect(page.locator('.synonym-picker')).toHaveCount(0);
  expect(await selection(page)).toEqual({ collapsed: true, offset: 18, text: '' });
});

test('Caret → Escape → tippen: Caret zurück, Wort bleibt', async ({ page }) => {
  await open(page);
  const picker = page.locator('.synonym-picker');
  await expect(picker.locator('.synonym-word')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  expect(await selection(page)).toEqual({ collapsed: true, offset: 18, text: '' });
  await page.keyboard.type('X');
  expect(await text(page)).toBe('Er ist arm, sehr aXrm.');
});

test('Caret → × → tippen: Caret zurück, Wort bleibt', async ({ page }) => {
  await open(page);
  const picker = page.locator('.synonym-picker');
  await expect(picker.locator('.synonym-word')).toHaveCount(2);
  await picker.locator('.synonym-picker-close').click();
  await expect(picker).toHaveCount(0);
  await page.keyboard.type('X');
  expect(await text(page)).toBe('Er ist arm, sehr aXrm.');
});

test('Caret → tippen bei offenem Picker: Picker zu, Anschlag am Caret', async ({ page }) => {
  await open(page);
  const picker = page.locator('.synonym-picker');
  await expect(picker.locator('.synonym-word')).toHaveCount(2);
  await page.keyboard.type('X');
  await expect(picker).toHaveCount(0);
  expect(await text(page)).toBe('Er ist arm, sehr aXrm.');
});

test('Caret → Klick daneben: neue Klickposition gilt', async ({ page }) => {
  await open(page);
  const picker = page.locator('.synonym-picker');
  await expect(picker.locator('.synonym-word')).toHaveCount(2);
  // Klick ans Absatzende.
  const box = await page.locator('#editor p').boundingBox();
  await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2);
  await expect(picker).toHaveCount(0);
  await page.keyboard.type('X');
  expect(await text(page)).toBe('Er ist arm, sehr arm.X');
});

test('Eigene Auswahl → Escape: Auswahl bleibt', async ({ page }) => {
  await open(page, '', { select: true });
  const picker = page.locator('.synonym-picker');
  await expect(picker.locator('.synonym-word')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  expect((await selection(page)).text).toBe('arm');
});

test('Wort überschrieben, während der Picker offen ist → Klick ersetzt nichts', async ({ page }) => {
  await open(page, '', { select: true });
  const picker = page.locator('.synonym-picker');
  await expect(picker.locator('.synonym-word')).toHaveCount(2);
  await page.keyboard.type('reich');          // eigene Auswahl: Tippen ersetzt
  expect(await text(page)).toBe('Er ist arm, sehr reich.');
  await picker.locator('.synonym-entry').first().click();
  await expect(picker).toHaveCount(0);
  expect(await text(page)).toBe('Er ist arm, sehr reich.');
});

test('Standard-KI-Weg: Picker zu, während POST unterwegs war → Job wird gelöscht', async ({ page }) => {
  let releasePost;
  const postGate = new Promise((r) => { releasePost = r; });
  const deletes = [];
  await page.route('**/jobs/synonym', async (route) => {
    await postGate;
    await route.fulfill({ json: { jobId: 'syn-ctl' } });
  });
  await page.route('**/jobs/syn-ctl', (route) => {
    if (route.request().method() === 'DELETE') deletes.push('syn-ctl');
    return route.fulfill({ json: { id: 'syn-ctl', status: 'running' } });
  });
  await open(page, '?ai=default');
  await expect(page.locator('.synonym-picker')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.synonym-picker')).toHaveCount(0);
  releasePost();
  await expect.poll(() => deletes.length).toBe(1);
});

// ── Gekürzte Thesaurus-Liste ──────────────────────────────────────────────

const LONG_FIRST = ['mittellos', 'besitzlos', 'unvermögend', 'verarmt'];
const thesSection = (page) => page.locator('.synonym-picker .synonym-picker-section').first();
const aiSection = (page) => page.locator('.synonym-picker .synonym-picker-section').last();
const editorHasFocus = (page) => page.evaluate(() => document.activeElement === document.getElementById('editor'));

test('Lange Thesaurus-Liste: gekürzt mit Knopf, Aufklappen zeigt alles, Fokus bleibt im Editor', async ({ page }) => {
  await open(page, '?thes=long&more=1');
  const thes = thesSection(page);
  await expect(thes.locator('.synonym-word')).toHaveText(LONG_FIRST);
  const more = thes.locator('.synonym-more');
  await expect(more).toHaveText('Weitere Bedeutungen anzeigen');

  // ↓ wandert nur durch sichtbare Einträge: zyklisch vom letzten Thesaurus-
  // Wort nach oben, die verborgenen Gruppen zählen nicht.
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('.synonym-entry--active .synonym-word')).toHaveText('verarmt');

  await more.click();
  await expect(thes.locator('.synonym-group')).toHaveCount(3);
  await expect(thes.locator('.synonym-word')).toHaveCount(11);
  await expect(more).toHaveCount(0);
  // Gewählte Zeile bleibt gewählt, Fokus und Caret bleiben im Editor.
  await expect(page.locator('.synonym-entry--active .synonym-word')).toHaveText('verarmt');
  expect(await editorHasFocus(page)).toBe(true);
  expect(await selection(page)).toEqual({ collapsed: false, offset: 17, text: 'arm' });

  // Beim nächsten Öffnen wieder gekürzt.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Shift+S');
  await expect(thes.locator('.synonym-word')).toHaveText(LONG_FIRST);
  await expect(thes.locator('.synonym-more')).toBeVisible();
});

test('Lange Thesaurus-Liste: KI-Wort aus verborgener Gruppe erst sichtbar, nach dem Aufklappen weg', async ({ page }) => {
  await open(page, '?thes=long&more=1');
  const thes = thesSection(page);
  await expect(thes.locator('.synonym-word')).toHaveText(LONG_FIRST);
  await page.evaluate(() => window.__resolveAi([{ wort: 'Mittellos', hinweis: '' }, { wort: 'Bedürftig', hinweis: '' }, { wort: 'klamm', hinweis: '' }]));
  // «Mittellos» steht sichtbar im Thesaurus, «bedürftig» nur verborgen.
  await expect(aiSection(page).locator('.synonym-word')).toHaveText(['Bedürftig', 'klamm']);

  // Per ↓ das KI-«Bedürftig» wählen; nach dem Aufklappen steht es im Thesaurus
  // und bleibt dort gewählt.
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown');
  await expect(page.locator('.synonym-entry--active .synonym-word')).toHaveText('Bedürftig');
  await thes.locator('.synonym-more').click();
  await expect(aiSection(page).locator('.synonym-word')).toHaveText(['klamm']);
  await expect(page.locator('.synonym-entry--active .synonym-word')).toHaveText('bedürftig');
  await expect(page.locator('.synonym-entry--active')).toHaveCount(1);
});

test('Lange Thesaurus-Liste: KI antwortet vor dem Thesaurus → Filter nur gegen die sichtbaren Wörter', async ({ page }) => {
  await page.goto(HARNESS + '?thes=long&more=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__harnessReady === true);
  // Thesaurus erst nach der KI: lookupThesaurus anhalten, bis die KI da ist.
  await page.evaluate(() => {
    const el = document.getElementById('editor');
    el.focus();
    const t = el.querySelector('p').firstChild;
    const r = document.createRange();
    r.setStart(t, t.data.lastIndexOf('arm') + 1);
    r.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    window.__thesGate = new Promise((res) => { window.__releaseThes = res; });
  });
  await page.keyboard.press('Control+Shift+S');
  await page.evaluate(() => window.__resolveAi([{ wort: 'bedürftig', hinweis: '' }, { wort: 'verarmt', hinweis: '' }]));
  await expect(aiSection(page).locator('.synonym-word')).toHaveText(['bedürftig', 'verarmt']);
  await page.evaluate(() => window.__releaseThes());
  await expect(thesSection(page).locator('.synonym-word')).toHaveText(LONG_FIRST);
  await expect(aiSection(page).locator('.synonym-word')).toHaveText(['bedürftig']);
});

test('Host ohne i18n-Key synonym.moreGroups: Liste ungekürzt, kein Knopf', async ({ page }) => {
  await open(page, '?thes=long');
  const thes = thesSection(page);
  await expect(thes.locator('.synonym-word')).toHaveCount(11);
  await expect(thes.locator('.synonym-more')).toHaveCount(0);
  await expect(page.getByText('synonym.moreGroups')).toHaveCount(0);
  // Filter wie bisher gegen den ganzen Thesaurus.
  await page.evaluate(() => window.__resolveAi([{ wort: 'bedürftig', hinweis: '' }, { wort: 'klamm', hinweis: '' }]));
  await expect(aiSection(page).locator('.synonym-word')).toHaveText(['klamm']);
});
