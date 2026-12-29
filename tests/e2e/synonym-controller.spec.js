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

test('Wort verändert, während der Picker offen ist → Klick ersetzt nichts', async ({ page }) => {
  await open(page, '', { select: true });
  const picker = page.locator('.synonym-picker');
  await expect(picker.locator('.synonym-word')).toHaveCount(2);
  // Ohne Tastendruck (Tippen schliesst den Picker): Merge, Diktat, Autokorrektur.
  await page.evaluate(() => { const t = document.querySelector('#editor p').firstChild; t.insertData(t.data.lastIndexOf('arm') + 1, 'x'); });
  await picker.locator('.synonym-entry').first().click();
  await expect(picker).toHaveCount(0);
  expect(await text(page)).toBe('Er ist arm, sehr axrm.');
});

test('Eigene Auswahl → tippen: ersetzt das Wort und schliesst den Picker', async ({ page }) => {
  await open(page, '', { select: true });
  await expect(page.locator('.synonym-picker .synonym-word')).toHaveCount(2);
  await page.keyboard.type('reich');
  await expect(page.locator('.synonym-picker')).toHaveCount(0);
  expect(await text(page)).toBe('Er ist arm, sehr reich.');
});

// Editor-Inhalt setzen und Auswahl per Skript bauen (`js` bekommt el und Range r).
async function openWith(page, html, js, query = '') {
  await page.goto(HARNESS + query, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__harnessReady === true);
  await page.evaluate(([h, code]) => {
    const el = document.getElementById('editor');
    el.innerHTML = h;
    el.focus();
    const r = document.createRange();
    new Function('el', 'r', code)(el, r);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }, [html, js]);
  await page.keyboard.press('Control+Shift+S');
}
const applyFirst = (page) => page.locator('.synonym-picker .synonym-entry').first().click();
const editorHtml = (page) => page.evaluate(() => document.getElementById('editor').innerHTML);
const title = (page) => page.locator('.synonym-picker-header span');

test('Auswahl mit Leerzeichen bzw. Bindestrich: ersetzt wird nur das Wort', async ({ page }) => {
  const sel49 = 'const t = el.querySelector("p").firstChild; r.setStart(t, 4); r.setEnd(t, 9);';
  await openWith(page, '<p>Das Haus steht.</p>', sel49);
  await applyFirst(page);
  expect(await editorHtml(page)).toBe('<p>Das mittellos steht.</p>');
  await openWith(page, '<p>Die Haus- und Gartenarbeit.</p>', sel49);
  await applyFirst(page);
  expect(await editorHtml(page)).toBe('<p>Die mittellos- und Gartenarbeit.</p>');
});

test('Dreifachklick auf Ein-Wort-Überschrift: das Wort bleibt in der Überschrift', async ({ page }) => {
  await openWith(page, '<h2>Haus</h2><p>Text.</p>',
    'r.setStart(el.querySelector("h2").firstChild, 0); r.setEnd(el.querySelector("p"), 0);');
  await applyFirst(page);
  expect(await editorHtml(page)).toBe('<h2>Mittellos</h2><p>Text.</p>');  // Satzanfang: gross
});

test('Teilweise formatiertes Wort: gesucht und ersetzt wird das ganze', async ({ page }) => {
  await openWith(page, '<p>Das <em>Haus</em>tier schläft.</p>',
    'r.setStart(el.querySelector("em").nextSibling, 2); r.collapse(true);');
  await expect(title(page)).toHaveText('synonym.picker.titleFor:Haustier');
  await applyFirst(page);
  expect(await text(page)).toBe('Das mittellos schläft.');
  expect(await page.locator('#editor em').count(), 'kein leeres <em> zurückgelassen').toBe(0);
});

test('Caret am Rand eines formatierten Worts findet es; über <br> hinweg wächst kein Wort', async ({ page }) => {
  await openWith(page, '<p>Das <em>Haus</em> steht.</p>', 'r.setStart(el.querySelector("p").firstChild, 4); r.collapse(true);');
  await expect(title(page)).toHaveText('synonym.picker.titleFor:Haus');
  await applyFirst(page);
  expect(await editorHtml(page)).toBe('<p>Das <em>mittellos</em> steht.</p>');
  await openWith(page, '<p>Morgen<br>Haus</p>', 'r.setStart(el.querySelector("p").lastChild, 0); r.collapse(true);');
  await expect(title(page)).toHaveText('synonym.picker.titleFor:Haus');
});

test('Satz-Kontext: Zeilenumbruch trennt Wörter, die Wortposition stimmt', async ({ page }) => {
  let body = null;
  await page.route('**/jobs/synonym', (route) => { body = route.request().postDataJSON(); return route.fulfill({ json: { jobId: 'syn-br' } }); });
  await page.route('**/jobs/syn-br', (route) => route.fulfill({ json: { status: 'running' } }));
  await openWith(page, '<p>Grauer Morgen<br>Haus am See<br>Nebel steigt</p>',
    'r.setStart(el.querySelector("p").childNodes[2], 2); r.collapse(true);', '?ai=default');
  await expect.poll(() => body?.satz).toBe('Grauer Morgen Haus am See Nebel steigt');
  expect(body.wort_offset).toBe(14);
});

test('Schliessen und sofort neu öffnen: der gemeinsame Job wird nicht gelöscht', async ({ page }) => {
  let posts = 0;
  let deletes = 0;
  await page.route('**/jobs/synonym', async (route) => {
    posts++;
    await new Promise((r) => setTimeout(r, posts === 1 ? 300 : 500));
    await route.fulfill({ json: { jobId: 'syn-same', existing: posts > 1 } });
  });
  await page.route('**/jobs/syn-same', (route) => {
    if (route.request().method() === 'DELETE') deletes++;
    return route.fulfill({ json: deletes
      ? { status: 'cancelled', error: 'job.cancelled' }
      : { status: 'done', result: { synonyme: [{ wort: 'bedürftig', hinweis: '' }] } } });
  });
  await open(page, '?ai=default');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Shift+S');
  await expect(page.locator('.synonym-picker .synonym-picker-section').last().locator('.synonym-word')).toHaveText(['bedürftig']);
  expect(posts).toBe(2);
  expect(deletes).toBe(0);
});

test('Grundform-Treffer: KI-Vorschläge stehen oben, ↓ beginnt dort', async ({ page }) => {
  await open(page, '?lemma=1');
  const heads = page.locator('.synonym-picker .synonym-picker-subheader');
  await expect(heads).toHaveText(['synonym.ki', 'synonym.thesaurus']);
  await page.evaluate(() => window.__resolveAi([{ wort: 'bedürftig', hinweis: '' }]));
  await expect(page.locator('.synonym-picker .synonym-word')).toHaveText(['bedürftig', 'mittellos', 'besitzlos']);
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.synonym-entry--active .synonym-word')).toHaveText('bedürftig');
});

test('Grundform-Treffer: eingeklappt hinter eigenem Knopf, KI-Liste bleibt beim Aufklappen vollständig', async ({ page }) => {
  await open(page, '?lemma=1&more=1');
  await page.evaluate(() => window.__resolveAi([{ wort: 'bedürftig', hinweis: '' }, { wort: 'mittellos', hinweis: '' }]));
  const words = page.locator('.synonym-picker .synonym-word');
  const more = page.locator('.synonym-picker .synonym-more');
  await expect(words).toHaveText(['bedürftig', 'mittellos']);
  await expect(more).toHaveText('Grundformen anzeigen');
  await more.click();
  await expect(words).toHaveText(['bedürftig', 'mittellos', 'mittellos', 'besitzlos']);
  await expect(more).toHaveCount(0);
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

  // ↑ geht zyklisch auf den Knopf, dann auf das letzte sichtbare Wort; die
  // verborgenen Gruppen zählen nicht.
  await page.keyboard.press('ArrowUp');
  await expect(more).toHaveClass(/synonym-entry--active/);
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
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowDown'); // 4 Wörter, Knopf, KI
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

test('Lange Thesaurus-Liste: ↓ erreicht «Weitere Bedeutungen», Enter klappt auf und wählt das erste neue Wort', async ({ page }) => {
  await open(page, '?thes=long&more=1');
  const active = page.locator('.synonym-entry--active');
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown');
  await expect(active).toHaveClass(/synonym-more/);
  // Die KI-Antwort zeichnet neu, der Knopf bleibt gewählt.
  await page.evaluate(() => window.__resolveAi([{ wort: 'klamm', hinweis: '' }]));
  await expect(aiSection(page).locator('.synonym-word')).toHaveText(['klamm']);
  await expect(active).toHaveClass(/synonym-more/);

  await page.keyboard.press('Enter');
  await expect(thesSection(page).locator('.synonym-word')).toHaveCount(11);
  await expect(active.locator('.synonym-word')).toHaveText('bedürftig');
  await page.keyboard.press('Enter');
  await expect(page.locator('#editor p')).toHaveText('Er ist arm, sehr bedürftig.');
});

test('Gehaltenes Enter auf «Weitere Bedeutungen» klappt nur auf und übernimmt kein Wort', async ({ page }) => {
  await open(page, '?thes=long&more=1');
  const text = await page.locator('#editor p').textContent();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown');
  // Zweites `down` ohne `up` = Tastenwiederholung (`event.repeat`).
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(thesSection(page).locator('.synonym-word')).toHaveCount(11);
  await expect(page.locator('.synonym-entry--active .synonym-word')).toHaveText('bedürftig');
  await expect(page.locator('#editor p')).toHaveText(text);
});

test('Neuzeichnen einer Liste scrollt nicht zur gewählten Zeile', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 420 });
  await open(page, '?thes=long&more=1');
  const body = page.locator('.synonym-picker-body');
  const scrollTop = () => body.evaluate((b) => b.scrollTop);
  await page.evaluate(() => window.__resolveAi(Array.from({ length: 12 }, (_, i) => ({ wort: `ki${i}`, hinweis: '' }))));
  await expect(aiSection(page).locator('.synonym-word')).toHaveCount(12);
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('.synonym-entry--active .synonym-word')).toHaveText('ki11');
  expect(await scrollTop(), 'Pfeiltaste scrollt zur Zeile').toBeGreaterThan(0);

  await body.evaluate((b) => { b.scrollTop = 0; });
  // DOM-Klick: `locator.click()` scrollt den Knopf selbst ins Bild.
  await thesSection(page).locator('.synonym-more').evaluate((b) => b.click());
  await expect(thesSection(page).locator('.synonym-word')).toHaveCount(11);
  await expect(page.locator('.synonym-entry--active .synonym-word')).toHaveText('ki11');
  expect(await scrollTop()).toBe(0);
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
