// Browser-Zurück/Vorwärts über Reiter gegen die echte App: ein Reiterwechsel des
// Users ist ein eigener Schritt, das Öffnen einer Karte auf ihrem gemerkten
// Reiter nicht. Gegenstück zu catalog-history.spec.js (Einträge einer Karte).
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, waitBooted, selectSeededBook } = require('./_helpers/app');

const hash = (page) => page.evaluate(() => location.hash);
const at = (page, h) => expect.poll(() => hash(page)).toBe(h);
// Feld der Karte; undefined, solange sie nicht gemountet ist.
const cardField = (page, sel, field) => page.evaluate(([q, f]) => {
  const el = document.querySelector(q);
  return el?._x_dataStack ? window.Alpine.$data(el)[f] : undefined;
}, [sel, field]);
const steps = (page) => page.evaluate(() => history.length);

test('Figuren: aus der Präsenz auf andere Reiter, Zurück und Vorwärts treffen jeden', async ({ page }) => {
  await bootApp(page);
  const b = await selectSeededBook(page);
  await page.route(new RegExp(`/figures/${b}(\\?.*)?$`), r => r.fulfill({ json: { figuren: [
    { id: 'fig_t1', name: 'Reiter Eins', typ: 'hauptfigur', beziehungen: [], kapitel: [], eigenschaften: [] }] } }));
  await page.evaluate((h) => { location.hash = h; }, `#book/${b}/figuren`);
  const tab = (id) => page.locator(`.card--figuren .tabs [data-tab="${id}"]`).first();
  const shown = (id) => expect(tab(id)).toHaveAttribute('aria-selected', 'true');
  await tab('praesenz').click(); await at(page, `#book/${b}/figuren/praesenz`);
  await tab('alter').click(); await at(page, `#book/${b}/figuren/alter`);
  await tab('liste').click(); await at(page, `#book/${b}/figuren`);

  await page.goBack(); await at(page, `#book/${b}/figuren/alter`); await shown('alter');
  await page.goBack(); await at(page, `#book/${b}/figuren/praesenz`); await shown('praesenz');
  await page.goForward(); await at(page, `#book/${b}/figuren/alter`); await shown('alter');
  await page.goForward(); await at(page, `#book/${b}/figuren`); await shown('liste');
});

test('Hilfe: Reiter sind Schritte, erneutes Öffnen auf dem gemerkten Reiter ist einer', async ({ page }) => {
  await bootApp(page);
  const b = await selectSeededBook(page);
  await page.evaluate(() => { location.hash = '#hilfe'; });
  const tab = (id) => page.locator(`[data-tab="${id}"]:visible`).first();
  await tab('changelog').click(); await at(page, '#hilfe/changelog');
  await page.goBack(); await at(page, '#hilfe');
  await expect(tab('features')).toHaveAttribute('aria-selected', 'true');
  await page.goForward(); await at(page, '#hilfe/changelog');
  await expect(tab('changelog')).toHaveAttribute('aria-selected', 'true');

  await page.evaluate(() => window.__app.toggleOrteCard()); await at(page, `#book/${b}/orte`);
  const before = await steps(page);
  await page.evaluate(() => { document.body.click(); window.__app.toggleHelpCard(); });
  await at(page, '#hilfe/changelog');
  expect(await steps(page)).toBe(before + 1);
  await page.goBack(); await at(page, `#book/${b}/orte`);
});

test('Profil: Reiter ohne Buch', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(() => window.__app.toggleUserSettingsCard());
  await at(page, '#profil');
  const tab = (id) => page.locator(`[data-tab="${id}"]:visible`).first();
  await tab('devices').click(); await at(page, '#profil/devices');
  await page.goBack(); await at(page, '#profil');
  await page.goForward(); await at(page, '#profil/devices');
});

test('Kapitelbewertung: Kapitel für Kapitel zurück und vor', async ({ page }) => {
  await bootApp(page);
  const b = await selectSeededBook(page);
  // Nur Kapitel mit Bewertung: andere Specs desselben Shards lassen leere Kapitel
  // im Baum zurück, und ein leeres Kapitel hat keine Bewertung zum Öffnen.
  const ids = await page.evaluate(() => window.__app.kapitelReviewChapterOptions()
    .slice(0, 2).map(c => String(c.id)));
  expect(ids).toHaveLength(2);
  await page.evaluate((h) => { location.hash = h; }, `#book/${b}/kapitel/${ids[0]}`);
  await expect.poll(() => page.evaluate(() => window.__app.showKapitelReviewCard)).toBe(true);
  // Sidebar-Kapitel per Klick: der übliche Weg von Kapitel zu Kapitel.
  await page.evaluate((id) => {
    document.body.click();
    window.__app.openKapitelReviewForChapter(id);
  }, ids[1]);
  await at(page, `#book/${b}/kapitel/${ids[1]}`);
  await page.goBack(); await at(page, `#book/${b}/kapitel/${ids[0]}`);
  expect(await page.evaluate(() => window.__app.kapitelReviewChapterId)).toBe(ids[0]);
  await page.goForward(); await at(page, `#book/${b}/kapitel/${ids[1]}`);
});

test('Schauplätze: Liste → Tabelle, Sprung auf einen Ort führt in die Liste, Zurück in die Tabelle', async ({ page }) => {
  await bootApp(page);
  const b = await selectSeededBook(page);
  await page.route(new RegExp(`/locations/${b}(\\?.*)?$`), r => r.fulfill({ json: { orte: [
    { id: 'ort_t1', name: 'Reiter Ort', typ: 'stadt', figuren: [], kapitel: [] }] } }));
  await page.evaluate((h) => { location.hash = h; }, `#book/${b}/orte`);
  const tab = (id) => page.locator(`.card--orte .tabs [data-tab="${id}"]`).first();
  await tab('grid').click(); await at(page, `#book/${b}/orte/grid`);
  await page.evaluate(() => window.__app.openOrtById('ort_t1'));
  await at(page, `#book/${b}/ort/ort_t1`);
  await expect(tab('list')).toHaveAttribute('aria-selected', 'true');
  await page.goBack(); await at(page, `#book/${b}/orte/grid`);
  await expect(tab('grid')).toHaveAttribute('aria-selected', 'true');
  await page.goBack(); await at(page, `#book/${b}/orte`);
  await expect(tab('list')).toHaveAttribute('aria-selected', 'true');
  await page.goForward(); await at(page, `#book/${b}/orte/grid`);
  await page.goForward(); await at(page, `#book/${b}/ort/ort_t1`);
});

test('Motive: Motiv für Motiv und Reiter für Reiter, Reload und gelöschtes Motiv', async ({ page }) => {
  await bootApp(page);
  const b = await selectSeededBook(page);
  await page.evaluate((h) => { location.hash = h; }, `#book/${b}/motiv`);
  const field = (f) => cardField(page, '.card--motiv', f);
  await expect.poll(() => field('loading')).toBe(false);
  const [m1, m2] = await page.evaluate(async () => {
    const c = window.Alpine.$data(document.querySelector('.card--motiv'));
    c.motivDetailTab = 'details';
    const out = [];
    for (const n of ['Verlauf A', 'Verlauf B']) { c.newMotifName = n; await c.addMotif(); out.push(c.selectedMotifId); }
    await c.selectMotif(null);
    return out;
  });
  await at(page, `#book/${b}/motiv`);
  const pick = (id) => page.evaluate((i) => { document.body.click(); return window.Alpine.$data(document.querySelector('.card--motiv')).selectMotif(i); }, id);
  await pick(m1); await at(page, `#book/${b}/motiv/${m1}`);
  await page.locator('.card--motiv .motiv-editor [role="tab"][id$="-tab-occ"]').first().click();
  await at(page, `#book/${b}/motiv/${m1}/occ`);
  await pick(m2); await at(page, `#book/${b}/motiv/${m2}/occ`);

  await page.goBack(); await at(page, `#book/${b}/motiv/${m1}/occ`);
  await expect.poll(() => field('selectedMotifId')).toBe(m1);
  await page.goBack(); await at(page, `#book/${b}/motiv/${m1}`);
  await expect.poll(() => field('motivDetailTab')).toBe('details');
  await page.goBack(); await at(page, `#book/${b}/motiv`);
  await expect.poll(() => field('selectedMotifId')).toBe(null);
  await page.goForward(); await page.goForward(); await at(page, `#book/${b}/motiv/${m1}/occ`);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitBooted(page);
  await expect.poll(() => field('selectedMotifId')).toBe(m1);
  await expect.poll(() => field('motivDetailTab')).toBe('occ');
  expect(await hash(page)).toBe(`#book/${b}/motiv/${m1}/occ`);

  await page.evaluate((h) => { location.hash = h; }, `#book/${b}/motiv/99999999`);
  await expect.poll(() => page.evaluate(() => window.__app.status)).toBe('Diesen Eintrag gibt es nicht mehr.');
  await expect.poll(() => hash(page)).not.toContain('99999999');
  await page.evaluate(async (ids) => { for (const id of ids) await fetch('/motifs/' + id, { method: 'DELETE' }); }, [m1, m2]);
});

test('Admin: Unterreiter des KI-Anbieters, auch als Link', async ({ page }) => {
  await bootApp(page);
  await page.evaluate(() => { location.hash = '#admin/settings/provider/ollama'; });
  const sub = () => cardField(page, '.card--admin-settings', 'adminSettingsProviderSubtab');
  await expect.poll(() => cardField(page, '.card--admin-settings', 'adminSettingsLoadedOnce')).toBe(true);
  expect(await sub()).toBe('ollama');
  await at(page, '#admin/settings/provider/ollama');
  await page.locator('.card--admin-settings [role="tab"][id*="profiles"]:visible').first().click();
  await at(page, '#admin/settings/provider/profiles');
  await page.goBack(); await at(page, '#admin/settings/provider/ollama');
  await expect.poll(sub).toBe('ollama');
  await page.goForward(); await at(page, '#admin/settings/provider/profiles');
});
