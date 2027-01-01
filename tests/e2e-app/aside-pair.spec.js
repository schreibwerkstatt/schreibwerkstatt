// Chat und Ideen übereinander, Chat über den Abschnittswechsel hinweg, Seitenbaum
// ausblenden und F6 in der echten App (app/app-view/aside.js, app/pane-hotkeys.js,
// layout/aside-split.css).
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

async function openSection(page, { width = 1500, height = 900 } = {}) {
  await page.setViewportSize({ width, height });
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => {
    const p = window.Alpine.store('nav').pages;
    await window.__app.selectPage(p[0]);
  });
  await expect(page.locator('#editor-card')).toBeVisible();
}
// Endlage: laufende Bewegungen (app/layout-move.js) zuerst zu Ende.
const box = (page, sel) => page.locator(sel).evaluate(el => { for (const a of document.getAnimations()) if (!a.animationName && !a.transitionProperty) a.finish(); const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }; });

function usageEvents(page) {
  const seen = [];
  page.on('request', r => {
    if (new URL(r.url()).pathname === '/usage/event') seen.push(JSON.parse(r.postData() || '{}'));
  });
  return seen;
}

test('Ideen oben, Chat unten, zusammen im Fenster; Griff teilt die Höhe', async ({ page }) => {
  await openSection(page);
  await page.evaluate(async () => { await window.__app.toggleIdeenCard(); await window.__app.toggleChatCard(); });
  await expect(page.locator('#chat-card')).toBeVisible();
  await expect(page.locator('#ideen-card')).toBeVisible();
  // Ganz oben beginnt jede Leiste unter dem App-Kopf; gemessen wird, sobald sie klebt.
  await page.setViewportSize({ width: 1500, height: 800 });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(async () => (await box(page, '#ideen-card')).top).toBeLessThan(40);
  const editor = await box(page, '#editor-card');
  const ideen = await box(page, '#ideen-card');
  const chat = await box(page, '#chat-card');
  expect(ideen.left).toBeGreaterThan(editor.right);
  expect(chat.left).toBe(ideen.left);
  expect(chat.top).toBeGreaterThan(ideen.bottom);
  expect(chat.bottom).toBeLessThanOrEqual(800);
  const input = await box(page, '#chat-card .chat-input');
  expect(input.bottom, 'Eingabefeld ohne Scrollen sichtbar').toBeLessThanOrEqual(chat.bottom);
  const msgs = await box(page, '#chat-messages');
  expect(msgs.height, 'dem Gespräch bleibt Platz').toBeGreaterThanOrEqual(150);

  const handle = page.locator('.aside-stack-handle:visible');
  await handle.focus();
  await page.keyboard.press('Shift+ArrowDown');
  expect((await box(page, '#ideen-card')).height).toBeGreaterThan(ideen.height + 40);
  await handle.dblclick();
  expect(Math.round((await box(page, '#ideen-card')).height)).toBe(Math.round(ideen.height));

  await page.locator('#ideen-card .btn-card-close').click();
  await expect(page.locator('#ideen-card')).toBeHidden();
  await expect(page.locator('#chat-card')).toBeVisible();
  expect((await box(page, '#chat-card')).top).toBeLessThan(chat.top);

  await page.evaluate(() => window.__app.toggleIdeenCard());
  await expect(page.locator('#ideen-card')).toBeVisible();
  await page.setViewportSize({ width: 1500, height: 650 });
  await expect(page.locator('#chat-card')).toBeHidden();
  await expect(page.locator('#ideen-card')).toBeVisible();
});

test('Chat bleibt beim Abschnittswechsel offen, behält den Entwurf und legt kein Gespräch an', async ({ page }) => {
  await openSection(page);
  await page.evaluate(() => window.__app.toggleChatCard());
  const input = page.locator('#chat-card .chat-input');
  await expect(input).toBeFocused();
  await input.fill('halber Gedanke');
  const posts = [];
  const lists = [];
  page.on('request', r => {
    if (r.method() === 'POST' && /\/chat\/session$/.test(r.url())) posts.push(r.url());
    if (r.method() === 'GET' && /\/chat\/sessions\//.test(r.url())) lists.push(r.url());
  });
  const target = await page.evaluate(async () => {
    const nav = window.Alpine.store('nav');
    const next = nav.pages.find(p => p.id !== window.__app.currentPage.id);
    await window.__app.selectPage(next);
    return { id: next.id, empty: window.__app.currentPageEmpty };
  });
  expect(target.empty).toBe(false);
  await expect(page.locator('#chat-card')).toBeVisible();
  await expect.poll(() => lists.some(u => u.includes(String(target.id)))).toBe(true);
  await expect(input).toHaveValue('halber Gedanke');
  expect(posts).toEqual([]);
  // Ohne Gespräch gesendet, entsteht es für den neuen Abschnitt.
  await page.route('**/jobs/chat', r => r.abort()); // kein KI-Aufruf aus dem Test
  const made = page.waitForRequest(r => r.method() === 'POST' && /\/chat\/session$/.test(r.url()));
  await input.press('Enter');
  expect(JSON.parse((await made).postData()).page_id).toBe(target.id);
});

test('Seitenbaum aus: mehr Platz, Schublade auf Knopfdruck, überlebt das Neuladen', async ({ page }) => {
  await openSection(page);
  const before = await box(page, '#editor-card');
  await page.keyboard.press(`${MOD}+Shift+Comma`);
  await expect(page.locator('#layout-sidebar')).toBeHidden();
  expect((await box(page, '#editor-card')).left).toBeLessThan(before.left - 150);
  await page.reload();
  await page.waitForFunction(() => window.Alpine?.store('shell')?.appReady);
  await expect(page.locator('#layout-sidebar')).toBeHidden();
  await page.locator('.sidebar-drawer-toggle').click();
  await expect(page.locator('#layout-sidebar')).toBeVisible();
  await page.locator('#layout-sidebar [data-hotkey="sidebarToggle"]').click();
  await expect(page.locator('.sidebar-drawer-toggle')).toBeHidden();
  await expect(page.locator('#layout-sidebar')).toBeVisible();
  await page.locator('.sidebar-resize-handle').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#layout-sidebar')).toBeHidden();
  await expect(page.locator('.sidebar-drawer-toggle')).toBeFocused();
  await page.evaluate(() => localStorage.removeItem('sidebar-hidden'));
});

test('F6 läuft durch Baum, Hauptbereich und beide Leisten', async ({ page }) => {
  const seen = usageEvents(page);
  await openSection(page);
  await page.evaluate(async () => { await window.__app.toggleIdeenCard(); await window.__app.toggleChatCard(); });
  await expect(page.locator('#chat-card .chat-input')).toBeFocused();
  const where = () => page.evaluate(() => {
    const a = document.activeElement;
    return a.closest('.layout-sidebar') ? 'baum' : a.closest('#chat-card') ? 'chat' : a.closest('#ideen-card') ? 'ideen' : a.id;
  });
  for (const want of ['baum', 'main-content', 'ideen', 'chat']) {
    await page.keyboard.press('F6');
    expect(await where()).toBe(want);
  }
  await page.keyboard.press('Shift+F6');
  expect(await where()).toBe('ideen');
  await page.keyboard.press(`${MOD}+Shift+Digit7`);
  await expect.poll(where).toBe('chat');
  // Protokolliert als eine Folge, nicht je Druck.
  expect(seen.filter(e => e.meta?.action === 'pane-cycle').length).toBe(1);
});

test('«Kurz gross» neben dem Plot-Board: geht gross auf, zurück, endet mit dem Zuklappen', async ({ page }) => {
  await openSection(page);
  await page.evaluate(() => window.__app.togglePlotCard());
  await expect(page.locator('#plot-split')).toBeVisible();
  await page.keyboard.press(`${MOD}+Shift+Period`);
  await expect(page.locator('#plot-chat-card')).toBeVisible();
  await expect(page.locator('#plot-split')).toHaveClass(/aside-split--zoom/);
  const wide = await box(page, '#plot-chat-card');
  await page.keyboard.press(`${MOD}+Shift+Period`);
  const normal = await box(page, '#plot-chat-card');
  expect(wide.right - wide.left).toBeGreaterThan(normal.right - normal.left + 100);
});

test('Fensteraufteilung wird protokolliert: Paar, Baum, kurz gross, mitgehender Chat', async ({ page }) => {
  const seen = usageEvents(page);
  await openSection(page);
  await page.evaluate(async () => { await window.__app.toggleIdeenCard(); await window.__app.toggleChatCard(); });
  await expect(page.locator('#chat-card .chat-input')).toBeFocused();
  await page.keyboard.press(`${MOD}+Shift+Period`);
  await page.keyboard.press(`${MOD}+Shift+Period`);
  await page.keyboard.press(`${MOD}+Shift+Comma`);
  await page.keyboard.press(`${MOD}+Shift+Comma`);
  await page.evaluate(async () => {
    const nav = window.Alpine.store('nav');
    await window.__app.selectPage(nav.pages.find(p => p.id !== window.__app.currentPage.id));
  });
  const actions = () => seen.filter(e => e.event === 'layout.action').map(e => e.meta.action);
  await expect.poll(actions).toEqual(['zoom', 'tree-hide', 'tree-show', 'chat-follow']);
  await page.locator('#ideen-card .btn-card-close').click();
  const pair = () => seen.filter(e => e.meta?.panel === 'pair').map(e => e.event);
  await expect.poll(pair).toEqual(['panel.open', 'panel.close']);
});

// app/layout-move.js
test('Leisten und Baum bewegen sich, und der Text nimmt dabei schon Klicks an', async ({ page }) => {
  await openSection(page);
  // Das Überblenden des Kartenwechsels davor zu Ende lassen.
  await expect.poll(() => page.evaluate(() => document.getAnimations().some(a => a.effect?.pseudoElement?.startsWith('::view-transition')))).toBe(false);
  const step = (act) => page.evaluate(async (a) => {
    const app = window.__app;
    await ({ auf: () => app.toggleIdeenCard(), zu: () => app.closeAside(), baum: () => app.toggleSidebar() })[a]();
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const runs = (sel) => document.querySelector(sel).getAnimations().filter(x => !x.animationName && !x.transitionProperty).length;
    const p = [...document.querySelectorAll('#editor-card .page-content-view p')].find(e => e.getClientRects().length);
    const b = p.getBoundingClientRect();
    const hit = document.elementFromPoint(b.left + 40, b.top + 10);
    const r = { karte: runs('#editor-card'), leiste: runs('#ideen-card'), baum: runs('#layout-sidebar'),
      treffer: p.contains(hit) || hit?.className || hit?.tagName };
    await new Promise(x => setTimeout(x, 400));
    return r;
  }, act);
  expect(await step('auf')).toEqual({ karte: 1, leiste: 1, baum: 0, treffer: true });
  expect(await step('zu')).toEqual({ karte: 1, leiste: 0, baum: 0, treffer: true });
  expect((await step('baum')).karte).toBe(1);
  expect(await step('baum')).toEqual({ karte: 1, leiste: 0, baum: 1, treffer: true });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await step('auf')).toEqual({ karte: 0, leiste: 0, baum: 0, treffer: true });
  await page.emulateMedia({ reducedMotion: null });
  await page.evaluate(() => localStorage.removeItem('sidebar-hidden'));
});
