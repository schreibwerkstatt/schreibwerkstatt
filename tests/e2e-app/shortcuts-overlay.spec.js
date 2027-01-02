// Tastenkürzel gegen die ECHTE App: das Overlay (`?`) samt nachgeladenem
// zweitem Teil, Ctrl/Cmd+Shift+F → Volltextsuche, und dass Ctrl+Enter in der
// Fassungsansicht nur die Fassung wiederherstellt, nicht zusätzlich das
// Lektorat startet.
//
// WARUM DIESE SCHICHT: das Overlay hängt an der Partial-Kaskade
// (shortcuts.html lädt shortcuts-more.html nach), die Kürzel an globalen
// Window-Listenern mehrerer Module — beides sieht nur die gebootete App.

const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

// Ein Boot für die drei Overlay-Prüfungen: zwischen den Schritten wird das
// Overlay geschlossen und die Plattform zurückgesetzt.
test('Overlay: Teile, Übersetzung und Tastennamen je Plattform', async ({ page }) => {
  await bootApp(page);
  const dlg = page.locator('#shortcuts-dialog');
  const isMacInitial = await page.evaluate(() => window.Alpine.store('shell').isMac);
  const reset = async () => {
    if (await dlg.isVisible()) await page.keyboard.press('Escape');
    await expect(dlg).toBeHidden();
    await page.evaluate((v) => { window.Alpine.store('shell').isMac = v; }, isMacInitial);
  };

  await test.step('beide Teile geladen, alle Texte übersetzt', async () => {
    await page.keyboard.press('?');
    await expect(dlg).toBeVisible();
    // Abschnitt aus dem nachgeladenen Teil.
    const bookEditorTitle = await page.evaluate(() => window.__app.t('shortcuts.section.bookEditor'));
    await expect(dlg.locator('.card-section-title', { hasText: bookEditorTitle })).toBeVisible();
    const texts = await dlg.locator('.card-section-title, .shortcuts-desc, kbd').allInnerTexts();
    expect(texts.filter(t => /^shortcuts\.[a-zA-Z.]+$/.test(t.trim()))).toEqual([]);
    expect(texts.filter(t => !t.trim())).toEqual([]);
  });
  await reset();

  await test.step('Tastennamen folgen der Plattform (Mac ⌘/⌥, sonst Strg/Alt)', async () => {
    await page.keyboard.press('?');
    await expect(dlg).toBeVisible();
    const label = (k) => page.evaluate((key) => window.__app.t(key), k);
    const ctrl = await label('shortcuts.key.ctrl');
    const alt = await label('shortcuts.key.alt');
    const ins = await label('shortcuts.key.ins');
    const kbds = () => dlg.locator('kbd').allInnerTexts();

    await page.evaluate(() => { window.Alpine.store('shell').isMac = false; });
    await expect.poll(kbds).toContain(ctrl);
    let texts = await kbds();
    expect(texts).toContain(alt);
    expect(texts).toContain(ins);
    expect(texts).not.toContain('⌘');
    expect(texts).not.toContain('⌥');

    await page.evaluate(() => { window.Alpine.store('shell').isMac = true; });
    await expect.poll(kbds).toContain('⌘');
    texts = await kbds();
    expect(texts).toContain('⌥');
    expect(texts).toContain('⇧');
    expect(texts).not.toContain(ctrl);
    expect(texts).not.toContain(alt);
    // Einfg gibt es auf dem Mac nicht — die Alternative ist ausgeblendet.
    await expect(dlg.locator('kbd', { hasText: ins })).toBeHidden();
  });
  await reset();

  await test.step('{kbd:…} in Texten folgt der Plattform, auch in Beschreibungen des Overlays', async () => {
    const undo = () => page.evaluate(() => window.__app.t('plot.history.undoTip'));
    await page.evaluate(() => { window.Alpine.store('shell').isMac = true; });
    expect(await undo()).toContain('⌘Z');
    await page.evaluate(() => { window.Alpine.store('shell').isMac = false; });
    const ctrl = await page.evaluate(() => window.__app.t('shortcuts.key.ctrl'));
    expect(await undo()).toContain(`${ctrl}+Z`);
    expect(await undo()).not.toContain('{kbd:');

    // Gerenderter Text im Overlay wechselt reaktiv mit.
    await page.keyboard.press('?');
    const row = page.locator('#shortcuts-dialog .shortcuts-desc')
      .filter({ hasText: await page.evaluate(() => window.__app.t('shortcuts.item.linkInsert').split('(')[0].trim()) });
    await expect(row).toContainText(`${ctrl}+K`);
    await page.evaluate(() => { window.Alpine.store('shell').isMac = true; });
    await expect(row).toContainText('⌘K');
  });
});

test.describe('frischer Start', () => {
  test.use({ freshApp: true }); // die Karte muss unberührt sein
  test('Ctrl+Shift+F öffnet die Volltextsuche mit Fokus im Suchfeld', async ({ page }) => {
    await bootApp(page);
    await selectSeededBook(page);
    await page.keyboard.press('Control+Shift+F');
    await expect.poll(() => page.evaluate(() => !!window.__app.showSearchCard)).toBe(true);
    await expect(page.locator('.search-q')).toBeFocused();
    // Zweiter Druck lässt die Karte offen (kein Toggle).
    await page.locator('.search-q').evaluate(el => el.blur());
    await page.keyboard.press('Control+Shift+F');
    await expect(page.locator('.search-q')).toBeFocused();
    expect(await page.evaluate(() => window.__app.showSearchCard)).toBe(true);
  });
});

test('Ctrl+Shift+F im Notebook-Editor: weder Suche noch Finder', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[0]); });
  await page.waitForFunction(() => window.__app.showEditorCard === true, null, { timeout: 15000 });
  await page.evaluate(() => window.__app.startEdit());
  await page.waitForSelector('#editor-card .page-content-view--editing', { timeout: 15000 });
  await page.locator('#editor-card .page-content-view--editing').click();
  await page.keyboard.press('Control+Shift+F');
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.__app.showSearchCard)).toBe(false);
  expect(await page.evaluate(() => window.__app.editMode)).toBe(true);
  const findOpen = () => page.evaluate(() => {
    const el = document.querySelector('[x-data="editorFindCard"]');
    return !!(el && window.Alpine.$data(el).findOpen);
  });
  expect(await findOpen()).toBe(false);
  // Ctrl+F ohne Shift öffnet den Finder weiterhin.
  await page.keyboard.press('Control+F');
  await expect.poll(findOpen).toBe(true);
});

test('Ctrl+Enter in der Fassungsansicht: wiederherstellen, kein Lektorat', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[0]); });
  await page.waitForFunction(() => window.__app.showEditorCard === true, null, { timeout: 15000 });
  await page.waitForSelector('.page-revisions-bar', { state: 'attached', timeout: 15000 });
  await page.evaluate(() => {
    window.__restored = 0;
    window.__ranCheck = 0;
    window.__app.runCheck = () => { window.__ranCheck++; };
    const comp = window.Alpine.$data(document.querySelector('.page-revisions-bar'));
    comp.restore = async () => { window.__restored++; };
    const rev = { id: 1, created_at: new Date().toISOString() };
    // Ohne Revisionen ist die Leiste (und damit der Dialog darin) ausgeblendet.
    comp.revisions = [rev];
    comp.viewerRev = rev;
    comp.viewerOpen = true;
    comp.$refs.viewerDialog.showModal();
  });
  await expect(page.locator('dialog.revision-viewer')).toBeVisible();
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => page.evaluate(() => window.__restored)).toBe(1);
  expect(await page.evaluate(() => window.__ranCheck)).toBe(0);

  // Gegenprobe: Ansicht zu → Ctrl+Enter startet wieder das Lektorat.
  await page.evaluate(() => window.Alpine.$data(document.querySelector('.page-revisions-bar')).$refs.viewerDialog.close());
  await expect(page.locator('dialog.revision-viewer')).toBeHidden();
  // `close()` blendet sofort aus, das `close`-Event (→ dismissViewer →
  // viewerOpen=false) kommt erst einen Task später. Bis dahin fängt der
  // Restore-Griff der Ansicht Ctrl+Enter noch ab.
  await expect.poll(() => page.evaluate(() =>
    window.Alpine.$data(document.querySelector('.page-revisions-bar')).viewerOpen)).toBe(false);
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => page.evaluate(() => window.__ranCheck)).toBe(1);
  expect(await page.evaluate(() => window.__restored)).toBe(1);
});
