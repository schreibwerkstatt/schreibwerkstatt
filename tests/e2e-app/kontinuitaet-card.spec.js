// Kontinuitäts-Karte gegen die ECHTE App (siehe playwright.app.config.js).
//
// Das Dev-Seed-Buch hat keine Kontinuitätsbefunde — der Smoke öffnet die Karte,
// aber Befundliste, Filter-Tabs und Detail hängen an `x-for`/`x-show` über einem
// leeren Ergebnis. Hier liefert eine Route-Interception den Check mit den echten
// Kapitel-/Abschnitts-IDs des Seeds; geprüft wird, was nur am gerenderten DOM
// steht: aufgelöster `__i18n:`-Marker der Zusammenfassung, Schwere-Zähler mit
// derselben Normalisierung wie der Filter, abwählbarer aktiver Tab, Ansicht-Menü
// (Erledigte/«Kein Fehler», pro Konto+Buch gespeichert), Filter-Reset ohne
// Ansichts-Reset, «alles ausgeblendet», Tastatur-Aufklappen, Quellen-Link nur für http(s),
// Kapitelanfang-Kennzeichnung, sichtbarer Triage-Rollback und Lade-Fehler mit Retry.

const { test, expect } = require('@playwright/test');
const { attachConsoleGuard } = require('../e2e/_helpers/console-guard');
const { bootApp, selectSeededBook, focusUntilItSticks } = require('./_helpers/app');

test.describe.configure({ mode: 'serial' });

const json = (body, status = 200) => (route) => route.fulfill({
  status, contentType: 'application/json', body: JSON.stringify(body),
});

function mockCheck(ch1, ch2) {
  return {
    checked_at: '2026-10-01T10:00:00Z',
    model: 'mock',
    summary: '__i18n:kontinuitaet.faktencheck.summaryFound__',
    issues: [
      { id: 1, typ: 'figur', schwere: 'kritisch', stelle_a: `${ch1.name}: ${ch1.pageNames[0]}`, chapter_ids: [ch1.id],
        beschreibung: 'Augenfarbe wechselt.', quelle: 'javascript:alert(1)', resolved: false, dismissed: false },
      // Ohne Schwere → zählt (und filtert) als «niedrig»; Abschnitt unbekannt → Kapitelanfang.
      { id: 2, typ: 'faktenfehler', stelle_a: `${ch2.name}: Gibt es nicht`, chapter_ids: [ch2.id],
        beschreibung: 'Datum falsch.', quelle: 'https://example.org/beleg', resolved: false, dismissed: false },
      { id: 3, typ: 'ort', schwere: 'mittel', stelle_a: ch1.name, chapter_ids: [ch1.id], resolved: true, dismissed: false },
      { id: 4, typ: 'objekt', schwere: 'niedrig', stelle_a: ch1.name, chapter_ids: [ch1.id], resolved: false, dismissed: true },
    ],
  };
}

async function seedChapters(page) {
  const chapters = await page.evaluate(() =>
    window.Alpine.store('nav').tree
      .filter(i => i.type === 'chapter' && !i.solo && (i.pages || []).length)
      .map(i => ({ id: i.id, name: i.name, pageNames: i.pages.map(p => p.name), pageIds: i.pages.map(p => p.id) })));
  expect(chapters.length, 'Seed-Buch braucht >= 2 Kapitel mit Abschnitten').toBeGreaterThanOrEqual(2);
  return chapters;
}

const tr = (page, key, params) => page.evaluate(([k, p]) => window.__app.t(k, p), [key, params || null]);

async function openCard(page) {
  await page.evaluate(() => window.__app.toggleKontinuitaetCard());
  return page.locator('.card--kontinuitaet');
}

test('Kontinuität: Zusammenfassung, Zähler, Filter, Detail, Quelle', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const [ch1, ch2] = await seedChapters(page);
  await page.route(`**/jobs/kontinuitaet/${bookId}`, json(mockCheck(ch1, ch2)));
  const card = await openCard(page);
  const rows = card.locator('.entity-list .entity-row');
  await expect(rows.first()).toBeVisible({ timeout: 20000 });

  // Stand wie auf jeder Karte: kein Modell im Text, es steht im Tooltip.
  await expect(card.locator('.card-timestamp')).not.toContainText('mock');
  await expect(card.locator('.card-timestamp')).toHaveAttribute('data-tip', /mock/);

  // Marker in der Locale aufgelöst, nie roh.
  await card.locator('.collapsible-toggle', { hasText: await tr(page, 'kontinuitaet.summary') }).click();
  await expect(card.locator('.kontinuitaet-summary')).toHaveText(await tr(page, 'kontinuitaet.faktencheck.summaryFound'));

  // Grundansicht: Erledigte ausgeblendet, «kein Fehler» verborgen → 2 Befunde;
  // der ohne Schwere zählt als niedrig. Knopf «Ansicht» ohne Abweichungs-Zahl.
  const sevTabs = card.locator('.filter-bar .tabs').first().locator('.tabs-btn');
  const viewBtn = card.locator('.view-menu-toggle');
  const viewItems = card.locator('.view-menu-panel [role="menuitemcheckbox"]');
  await expect(rows).toHaveCount(2);
  await expect(sevTabs.nth(0).locator('.tabs-btn-count')).toHaveText('2');
  await expect(sevTabs.nth(1).locator('.tabs-btn-count')).toHaveText('1');
  await expect(sevTabs.nth(2).locator('.tabs-btn-count')).toHaveText('0');
  await expect(sevTabs.nth(2)).toBeDisabled();
  await expect(sevTabs.nth(3).locator('.tabs-btn-count')).toHaveText('1');
  await expect(viewBtn.locator('.count-badge')).toBeHidden();

  // Niedrig-Tab zeigt genau die gezählte Zeile.
  await sevTabs.nth(3).click();
  await expect(sevTabs.nth(3)).toHaveAttribute('aria-pressed', 'true');
  await expect(rows).toHaveCount(1);

  // Ansicht: Erledigte einblenden → der erledigte «mittel» zählt, das Menü bleibt offen.
  await viewBtn.click();
  const hideResolved = viewItems.filter({ hasText: await tr(page, 'kontinuitaet.view.hideResolved', { n: 1 }) });
  await expect(hideResolved).toHaveAttribute('aria-checked', 'true');
  await hideResolved.click();
  await expect(hideResolved).toHaveAttribute('aria-checked', 'false');
  await expect(hideResolved).toBeVisible();
  await expect(sevTabs.nth(2).locator('.tabs-btn-count')).toHaveText('1');
  await expect(viewBtn.locator('.count-badge')).toHaveText('1');
  // «Kein Fehler» einblenden → auch der markierte Befund kommt dazu.
  await viewItems.filter({ hasText: await tr(page, 'kontinuitaet.view.showDismissed', { n: 1 }) }).click();
  await expect(sevTabs.nth(0).locator('.tabs-btn-count')).toHaveText('4');
  await expect(viewBtn.locator('.count-badge')).toHaveText('2');
  await page.keyboard.press('Escape');

  // Gespeichert pro Konto und Buch.
  const saved = await page.evaluate((id) => {
    const key = Object.keys(localStorage).find(k => k.endsWith(`:${id}:kontinuitaetView`));
    return key ? JSON.parse(localStorage.getItem(key)) : null;
  }, bookId);
  expect(saved).toEqual({ hideResolved: false, showDismissed: true, showDiscarded: false, groupByChapter: false });

  // Alles weggefiltert → «Filter zurücksetzen» setzt nur die Filter zurück, die Ansicht bleibt.
  await card.locator('.filter-bar .filter-search-input').fill('gibt es sicher nicht');
  await expect(rows).toHaveCount(0);
  await card.locator('.kontinuitaet-nomatch button').click();
  await expect(rows).toHaveCount(4);
  await expect(viewBtn.locator('.count-badge')).toHaveText('2');

  // Zurück zur Grundansicht für den Rest des Tests.
  await page.evaluate(() => Object.assign(window.Alpine.store('catalogUi').kontinuitaetView,
    { hideResolved: true, showDismissed: false, showDiscarded: false }));
  await expect(rows).toHaveCount(2);

  // Nach Kapitel gruppiert: je Kapitel ein Kopf über seinem Befund, danach wieder flach.
  const koepfe = card.locator('.entity-group-head');
  await expect(koepfe).toHaveCount(0);
  await viewBtn.click();
  const nachKapitel = viewItems.filter({ hasText: await tr(page, 'chapterGroups.toggle') });
  await nachKapitel.click();
  await expect(koepfe.locator('.entity-ref--kapitel')).toHaveCount(2);
  await expect(koepfe.locator('.count-badge')).toHaveText(['1', '1']);
  await nachKapitel.click();
  await expect(koepfe).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Tastatur: Enter auf der Zeile klappt auf. Nach dem Filter-Reset zieht der
  // Editor den Fokus gelegentlich noch an sich — darum nachfassen, bis er sitzt
  // (_helpers/app.js#focusUntilItSticks).
  const first = rows.first();
  await expect(first).toHaveAttribute('aria-expanded', 'false');
  await focusUntilItSticks(first);
  await page.keyboard.press('Enter');
  await expect(first).toHaveAttribute('aria-expanded', 'true');
  const detail1 = card.locator('.entity-detail').first();
  await expect(detail1).toBeVisible();
  // javascript:-Quelle wird reiner Text, kein Link.
  await expect(detail1.locator('.kontinuitaet-quelle a')).toHaveCount(0);
  await expect(detail1.locator('.kontinuitaet-quelle')).toContainText('javascript:alert(1)');
  // Aktionsknopf heisst «Als Fehlalarm markieren», das Badge bleibt «Kein Fehler».
  await expect(detail1.locator('.kontinuitaet-resolve-btn:visible').nth(1)).toHaveText(await tr(page, 'kontinuitaet.dismiss'));

  // Befund 2: http(s)-Quelle ist ein Link, Stelle ohne Abschnitt als Kapitelanfang gekennzeichnet.
  const second = rows.nth(1);
  await expect(second.locator('.kontinuitaet-approx').first()).toBeVisible();
  await expect(first.locator('.kontinuitaet-approx').first()).toBeHidden();
  await focusUntilItSticks(second);
  await page.keyboard.press('Space');
  await expect(second).toHaveAttribute('aria-expanded', 'true');
  await expect(card.locator('.entity-detail').nth(1).locator('.kontinuitaet-quelle a')).toHaveAttribute('href', 'https://example.org/beleg');

  guard.assertClean('Kontinuitäts-Karte');
});

// Kapitel-Filter per ID aus den verankerten Abschnitten (docs/chapter-hierarchy.md):
// Befunde tragen nur page_a_id/page_b_id, die Stelle beginnt mit dem Abschnittsnamen,
// und das KI-Feld `kapitel` nennt das falsche Kapitel. Die Combobox muss trotzdem
// jedes betroffene Kapitel anbieten und nach dem Anker filtern.
test('Kontinuität: alles erledigt → Hinweis «ausgeblendet» mit Einblenden', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const [ch1, ch2] = await seedChapters(page);
  const check = mockCheck(ch1, ch2);
  check.issues = check.issues.map(i => ({ ...i, resolved: i.dismissed ? false : true }));
  await page.route(`**/jobs/kontinuitaet/${bookId}`, json(check));
  const card = await openCard(page);
  const hint = card.locator('.kontinuitaet-allhidden');
  await expect(hint).toBeVisible({ timeout: 20000 });
  await expect(hint.locator('.card-empty-text')).toHaveText(await page.evaluate(() => window.__app.tn('kontinuitaet.view.allHidden', 4)));
  await expect(card.locator('.entity-list .entity-row')).toHaveCount(0);
  await hint.locator('button').click();
  await expect(card.locator('.entity-list .entity-row')).toHaveCount(4);
  await expect(hint).toBeHidden();
  guard.assertClean('Kontinuität alles ausgeblendet');
});

test('Kontinuität: Kapitel-Filter folgt den verankerten Abschnitten', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const [ch1, ch2] = await seedChapters(page);
  await page.route(`**/jobs/kontinuitaet/${bookId}`, json({
    checked_at: '2026-10-01T10:00:00Z', model: 'mock', summary: '',
    issues: [
      { id: 11, typ: 'figur', schwere: 'mittel', stelle_a: `${ch1.pageNames[0]}: «a»`, page_a_id: ch1.pageIds[0],
        kapitel: [], chapter_ids: [], resolved: false, dismissed: false },
      { id: 12, typ: 'figur', schwere: 'mittel', stelle_a: `${ch2.pageNames[0]}: «b»`, page_a_id: ch2.pageIds[0],
        kapitel: [ch1.name], chapter_ids: [ch1.id], resolved: false, dismissed: false },
    ],
  }));
  const card = await openCard(page);
  const rows = card.locator('.entity-list .entity-row');
  await expect(rows).toHaveCount(2, { timeout: 20000 });

  const chBox = card.locator('.filter-bar .combobox-wrap').filter({ hasText: await tr(page, 'filter.allChapters') });
  await chBox.locator('.combobox-trigger').click();
  const options = card.locator('.combobox-option');
  await expect(options.filter({ hasText: ch1.name })).toHaveCount(1);
  await expect(options.filter({ hasText: ch2.name })).toHaveCount(1);
  await options.filter({ hasText: ch2.name }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(ch2.pageNames[0]);

  // Ein veralteter Wert (altes Namensformat aus dem localStorage) filtert nicht.
  await page.evaluate(() => { window.Alpine.store('catalogUi').kontinuitaetFilters.kapitelId = 'Kapitel ohne ID'; });
  await expect(rows).toHaveCount(2);

  guard.assertClean('Kontinuitäts-Kapitel-Filter');
});

test('Kontinuität: fehlgeschlagener Triage-Call rollt sichtbar zurück', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const [ch1, ch2] = await seedChapters(page);
  await page.route(`**/jobs/kontinuitaet/${bookId}`, json(mockCheck(ch1, ch2)));
  await page.route('**/jobs/kontinuitaet/issue/*/resolved', json({ error_code: 'INTERNAL' }, 500));
  const card = await openCard(page);
  const first = card.locator('.entity-list .entity-row').first();
  await expect(first).toBeVisible({ timeout: 20000 });
  await first.locator('.severity-tag').click();
  const btn = card.locator('.entity-detail').first().locator('.kontinuitaet-resolve-btn:visible').first();
  const label = await tr(page, 'kontinuitaet.markResolved');
  await expect(btn).toHaveText(label);
  await btn.click();
  await expect(page.locator('.job-toast--err')).toContainText(await tr(page, 'kontinuitaet.error.triageFailed'));
  await expect(btn).toHaveText(label);
});

test('Kontinuität: Lade-Fehler zeigt Retry statt «noch keine Analyse»', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const [ch1, ch2] = await seedChapters(page);
  let fail = true;
  await page.route(`**/jobs/kontinuitaet/${bookId}`, (route) => (fail
    ? json({ error_code: 'INTERNAL' }, 500)(route)
    : json(mockCheck(ch1, ch2))(route)));
  const card = await openCard(page);
  const errText = await tr(page, 'kontinuitaet.error.loadFailed');
  await expect(card.locator('.card-empty-text', { hasText: errText })).toBeVisible({ timeout: 20000 });
  await expect(card.locator('.card-empty-text', { hasText: await tr(page, 'common.noAnalysisYet') })).toBeHidden();
  fail = false;
  await card.locator('.card-empty button', { hasText: await tr(page, 'kontinuitaet.error.retry') }).click();
  await expect(card.locator('.entity-list .entity-row')).toHaveCount(2);
});

test('Kontinuität: «Nicht mehr gemeldet» — Tab, Badge, Datum, Sammel-Nachprüfen', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const [ch1, ch2] = await seedChapters(page);
  const check = mockCheck(ch1, ch2);
  check.issues.push({
    id: 5, typ: 'anachronismus', schwere: 'mittel', stelle_a: ch1.name, chapter_ids: [ch1.id],
    beschreibung: 'TV Total lief erst ab Dezember 1999.', resolved: false, dismissed: false,
    missing_since: '2026-10-15T06:31:49.177Z',
  });
  await page.route(`**/jobs/kontinuitaet/${bookId}`, json(check));
  const card = await openCard(page);
  await expect(card.locator('.entity-list .entity-row').first()).toBeVisible({ timeout: 20000 });

  // Zählt als offen (Grundansicht: 2 + 1) und trägt die Markierung.
  await expect(card.locator('.entity-list .entity-row')).toHaveCount(3);
  await expect(card.locator('.kontinuitaet-missing-badge:visible')).toHaveCount(1);

  const tab = card.locator('.filter-chip', { hasText: await tr(page, 'kontinuitaet.status.missing') });
  await expect(tab.locator('.count-badge')).toHaveText('1');
  await tab.click();
  await expect(tab).toHaveAttribute('aria-pressed', 'true');
  const rows = card.locator('.entity-list .entity-row');
  await expect(rows).toHaveCount(1);
  await expect(card.locator('.kontinuitaet-missing-hint .card-hint')).toHaveText(await tr(page, 'kontinuitaet.missing.hint'));
  await expect(card.locator('.kontinuitaet-missing-hint button'))
    .toHaveText(await tr(page, 'kontinuitaet.missing.recheckAll', { n: 1 }));

  await rows.first().click();
  const since = card.locator('.kontinuitaet-missing .entity-meta-value');
  await expect(since).toBeVisible();
  await expect(since).toContainText('2026');
  guard.assertClean('Kontinuität nicht mehr gemeldet');
});

test('Kontinuität: laufender Check zeigt Abbrechen, Abbruch ist kein Fehler', async ({ page }) => {
  const guard = attachConsoleGuard(page);
  // Ohne Event-Stream pollt startPoll alle 2 s — der Stream schickte für den
  // gemockten Job nie das Ende, der Sicherheits-Tick käme erst nach 30 s.
  await page.route('**/events/stream**', (r) => r.fulfill({ status: 204, body: '' }));
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const [ch1, ch2] = await seedChapters(page);
  await page.route(`**/jobs/kontinuitaet/${bookId}`, json(mockCheck(ch1, ch2)));
  const card = await openCard(page);
  await expect(card.locator('.entity-list .entity-row').first()).toBeVisible({ timeout: 20000 });

  // Lauf: Start liefert eine Job-ID, der Poll sieht ihn laufen bis zum DELETE.
  let started = false;
  let cancelled = false;
  await page.route('**/jobs/queue', (r) => json(started && !cancelled
    ? [{ id: 'job-kont-x', type: 'kontinuitaet', status: 'running', label: 'job.label.kontinuitaet', progress: 40, canCancel: true }] : [])(r));
  await page.route('**/jobs/kontinuitaet', (r) => {
    if (r.request().method() !== 'POST') return r.continue();
    started = true;
    return json({ jobId: 'job-kont-x' })(r);
  });
  await page.route('**/jobs/job-kont-x', (r) => {
    if (r.request().method() === 'DELETE') { cancelled = true; return json({ ok: true })(r); }
    return json(cancelled
      ? { id: 'job-kont-x', status: 'cancelled', error: 'job.cancelled', progress: 40 }
      : { id: 'job-kont-x', status: 'running', progress: 40, statusText: 'job.phase.aiReply' })(r);
  });
  await page.evaluate(() => window.Alpine.$data(document.querySelector('.card--kontinuitaet')).kontinuitaetRun());

  const progress = card.locator('.job-progress');
  // Lauf: Balken an der Kartenkante, «Abbrechen» in der Job-Leiste.
  const cancelBtn = page.locator('.job-queue-bar .job-queue-cancel-btn');
  await expect(card).toHaveAttribute('data-job-running', '');
  await page.evaluate(() => window.__app._pollJobQueue());
  await expect(cancelBtn).toBeVisible({ timeout: 10000 });
  const del = page.waitForRequest((r) => r.method() === 'DELETE' && r.url().endsWith('/jobs/job-kont-x'));
  await cancelBtn.click();
  await del;

  // Abgebrochen: neutrale Statuszeile, kein Fehlertext, kein Abbrechen mehr.
  const status = progress.locator('.card-status');
  await expect(status).toHaveText(await tr(page, 'kontinuitaet.run.cancelled'), { timeout: 10000 });
  await expect(progress.locator('.error-msg')).toHaveCount(0);
  await expect(status).not.toHaveClass(/card-status--error/);
  await expect(cancelBtn).toBeHidden();
  guard.assertClean('Kontinuität abbrechen');
});
