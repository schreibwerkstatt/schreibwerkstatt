// Nutzungs-Events am Root (docs/usage-events.md) gegen die ECHTE App: der
// Sitzungsstart beim Boot und die Editor-Sitzung, abgeleitet aus der innersten
// offenen Flaeche (Bucheditor › Fokus › Notebook) — nur im vollen Baum mit den
// echten Show-Flags pruefbar.

const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

function eventsOf(page) {
  const seen = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/usage/event') seen.push(JSON.parse(r.postData() || '{}'));
  });
  return seen;
}

test('Boot meldet session.start; Bucheditor oeffnen/schliessen meldet eine Sitzung', async ({ page }) => {
  const seen = eventsOf(page);
  await bootApp(page);
  await expect.poll(() => seen.find(e => e.event === 'session.start')).toBeTruthy();
  const start = seen.find(e => e.event === 'session.start');
  expect(['browser', 'pwa']).toContain(start.meta.surface);
  const { winW, winH, screenW, screenH } = start.meta;
  expect({ winW, winH, screenW, screenH }).toEqual(await page.evaluate(() => (
    { winW: innerWidth, winH: innerHeight, screenW: screen.width, screenH: screen.height })));

  await page.evaluate(() => { window.__app.showBookEditorCard = true; });
  await expect.poll(() => seen.find(e => e.event === 'editor.open')?.meta).toEqual({ editor: 'book' });
  await page.evaluate(() => { window.__app.showBookEditorCard = false; });
  await expect.poll(() => seen.find(e => e.event === 'editor.close')?.meta?.editor).toBe('book');
  expect(Number.isInteger(seen.find(e => e.event === 'editor.close').meta.durationSec)).toBe(true);
});

test('Fokus innerhalb des Edit-Modus zaehlt als Fokus-Sitzung, nicht doppelt', async ({ page }) => {
  const seen = eventsOf(page);
  await bootApp(page);
  // Flags direkt: geprueft wird die Ableitung, nicht der Einstieg in die Editoren.
  await page.evaluate(() => { window.__app.editMode = true; });
  await expect.poll(() => seen.filter(e => e.event === 'editor.open').map(e => e.meta.editor)).toEqual(['notebook']);
  await page.evaluate(() => { window.__app.focusActive = true; });
  await expect.poll(() => seen.filter(e => e.event.startsWith('editor.')).map(e => `${e.event}:${e.meta.editor}`))
    .toEqual(['editor.open:notebook', 'editor.close:notebook', 'editor.open:focus']);
  await page.evaluate(() => { window.__app.focusActive = false; window.__app.editMode = false; });
  await expect.poll(() => seen.filter(e => e.event === 'editor.close').map(e => e.meta.editor)).toEqual(['notebook', 'focus']);
});

test('Karte schliessen meldet card.close mit Dauer', async ({ page }) => {
  const seen = eventsOf(page);
  await bootApp(page);
  await page.evaluate(() => { window.__app.showBookStatsCard = true; });
  await page.waitForTimeout(300);
  await page.evaluate(() => { window.__app.showBookStatsCard = false; });
  await expect.poll(() => seen.find(e => e.event === 'card.close')?.meta?.feature).toBe('stats');
  expect(Number.isInteger(seen.find(e => e.event === 'card.close').meta.durationSec)).toBe(true);
});

test('Avatar-Karten ohne Palette-Eintrag zaehlen als card.open/close, ohne Zuletzt-Liste', async ({ page }) => {
  const seen = eventsOf(page);
  const tracked = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/usage/track') tracked.push(JSON.parse(r.postData() || '{}'));
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await bootApp(page);
  await page.evaluate(() => window.__app.toggleMyStatsCard());
  await expect(page.locator('.card--mystats')).toBeVisible();
  await expect.poll(() => tracked.map(t => t.key)).toContain('myStats');
  const res = await page.evaluate(() => fetch('/usage/track', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: 'userSettings' }) }).then(r => r.status));
  expect(res).toBe(200);
  await page.evaluate(() => window.__app.toggleUserSettingsCard());
  await expect.poll(() => seen.filter(e => e.event === 'card.close').map(e => e.meta.feature)).toContain('myStats');
  expect(await page.evaluate(() => window.__app.recentFeatureKeys)).not.toContain('myStats');
  expect(errors).toEqual([]);
});

test('Werkzeuge am Abschnitt: Leiste und Befundliste melden panel.open/close, Abschnitt einen page.view', async ({ page }) => {
  const seen = eventsOf(page);
  await bootApp(page);
  await selectSeededBook(page);
  const pid = await page.evaluate(async () => {
    const p = window.Alpine.store('nav').pages[0];
    await window.__app.selectPage(p);
    return p.id;
  });
  // Flags direkt: geprueft wird die Ableitung an der Wurzel (_rootPanels).
  await page.evaluate(() => { window.__app.showChatCard = true; window.__app.checkDone = true; });
  await expect.poll(() => seen.filter(e => e.event === 'panel.open').map(e => e.meta.panel).sort()).toEqual(['chat', 'lektorat']);
  await page.evaluate(() => { window.__app.showChatCard = false; });
  await expect.poll(() => seen.find(e => e.event === 'panel.close')?.meta?.panel).toBe('chat');
  expect(seen.find(e => e.event === 'panel.close').meta.editor).toBe('notebook');

  // Besuch unter 3 s zaehlt nicht; laenger offen → page.view beim Wechsel.
  await page.waitForTimeout(3300);
  await page.evaluate(() => { window.__app.showBookEditorCard = true; });
  await expect.poll(() => seen.find(e => e.event === 'page.view')?.meta?.pageId).toBe(pid);
  const view = seen.find(e => e.event === 'page.view').meta;
  expect(view.durationSec).toBeGreaterThanOrEqual(3);
  expect(view.editSec).toBe(0);
  expect(view.changed).toBe('no');
  await page.evaluate(() => { window.__app.checkDone = false; });
  await expect.poll(() => seen.filter(e => e.event === 'panel.close').map(e => e.meta.panel)).toContain('lektorat');
});

test('Datenschutzerklaerung nennt die Nutzungsdaten und verspricht keine Tracking-Freiheit mehr', async ({ page }) => {
  await page.goto('/datenschutz');
  const body = page.locator('body');
  await expect(body).toContainText(/Nutzungsdaten|Usage data/);
  await expect(body).not.toContainText(/kein Tracking|No tracking/);
  await expect(body).not.toContainText('{{');
});

// Quelle der Karten-Öffnung aus der letzten Geste (public/js/usage-source.js):
// Klick im Seitenbaum, Tastenkürzel, Öffnung ohne Geste.
test('card.open trägt die Quelle: Seitenbaum, Tastenkürzel, automatisch', async ({ page }) => {
  const tracked = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/usage/track') tracked.push(JSON.parse(r.postData() || '{}'));
  });
  await bootApp(page);
  await selectSeededBook(page);
  const sourceOf = (key) => tracked.filter(t => t.key === key).map(t => t.source).pop();

  // Buchorganizer-Knopf im Kopf des Seitenbaums.
  const organizerLabel = await page.evaluate(() => window.__app.t('tile.bookOrganizer'));
  await page.locator(`.layout-sidebar button[aria-label="${organizerLabel}"]`).click();
  await expect.poll(() => sourceOf('bookOrganizer')).toBe('sidebar');

  await page.locator('body').click({ position: { x: 2, y: 2 } });
  await page.keyboard.press('Control+Shift+F');
  await expect.poll(() => sourceOf('search')).toBe('shortcut');

  // Ohne Geste kurz davor (Deeplink, Wiederherstellen): 'auto'.
  await page.waitForTimeout(4200);
  await page.evaluate(() => window.__app.toggleBookStatsCard());
  await expect.poll(() => sourceOf('stats')).toBe('auto');
});

test('Filter ändern meldet filter.use ohne Wert; Öffnen mit gemerktem Filter nicht', async ({ page }) => {
  const seen = eventsOf(page);
  const uses = () => seen.filter(e => e.event === 'filter.use').map(e => e.meta);
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(() => window.__app.toggleIdeenBoardCard());
  const set = (name, patch) => page.evaluate(([n, p]) => {
    const el = [...document.querySelectorAll('[x-data]')].find(e => e.getAttribute('x-data').startsWith(n));
    Object.assign(window.Alpine.$data(el), p);
  }, [name, patch]);
  await expect(page.locator('[x-data^="ideenBoardCard"]')).toBeVisible();
  await page.waitForTimeout(2000);
  expect(uses()).toEqual([]);

  await set('ideenBoardCard', { query: 'streng geheim', onlyStale: true });
  await expect.poll(uses, { timeout: 5000 }).toHaveLength(2);
  expect(uses()).toEqual(expect.arrayContaining([
    { filter: 'ideenBoard', field: 'query', action: 'set' },
    { filter: 'ideenBoard', field: 'onlyStale', action: 'set' },
  ]));

  await page.evaluate(() => window.__app.togglePlotCard());
  await expect(page.locator('[x-data^="plotCard"]')).toBeVisible();
  await page.waitForTimeout(2000);
  expect(uses()).toHaveLength(2);
  await set('plotCard', { plotHideImBuch: true });
  await expect.poll(uses, { timeout: 5000 }).toHaveLength(3);
  expect(uses()[2]).toEqual({ filter: 'plotFilters', field: 'plotHideImBuch', action: 'set' });

  // Katalog-Leiste (Store): derselbe Weg.
  await page.evaluate(() => window.__app.toggleSzenenCard());
  await page.waitForTimeout(300);
  await page.evaluate(() => { window.Alpine.store('catalogUi').szenenFilters.suche = 'x'; });
  await expect.poll(uses, { timeout: 5000 }).toHaveLength(4);
  expect(uses()[3]).toEqual({ filter: 'szenenFilters', field: 'suche', action: 'set' });

  // Neu laden: der gemerkte Suchtext kommt zurück, ohne als Benutzung zu zählen.
  await page.reload();
  await page.waitForFunction(() => !!window.__app?.showBookCard || !!window.Alpine?.store('nav')?.selectedBookId);
  if (!await page.evaluate(() => window.__app.showIdeenBoardCard)) await page.evaluate(() => window.__app.toggleIdeenBoardCard());
  await page.waitForTimeout(2500);
  expect(uses()).toHaveLength(4);
});
