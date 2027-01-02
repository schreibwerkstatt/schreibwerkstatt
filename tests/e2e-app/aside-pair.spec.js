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

test('Die zuletzt geöffnete Leiste steht oben, beide im Fenster; Griff teilt die Höhe', async ({ page }) => {
  await openSection(page);
  await page.evaluate(async () => { await window.__app.toggleChatCard(); await window.__app.toggleIdeenCard(); });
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

  // Chat zu und wieder auf: er kommt nach oben und behält seine Höhe, der Griff folgt dem Zeiger.
  await page.locator('#chat-card .btn-card-close').click();
  await expect(page.locator('#chat-card')).toBeHidden();
  await page.evaluate(() => window.__app.toggleChatCard());
  await expect(page.locator('#chat-card')).toBeVisible();
  await expect.poll(async () => (await box(page, '#ideen-card')).top - (await box(page, '#chat-card')).bottom).toBeGreaterThan(0);
  const chatTop = await box(page, '#chat-card');
  expect(Math.abs(chatTop.height - chat.height)).toBeLessThan(2);
  expect((await box(page, '#ideen-card')).bottom).toBeLessThanOrEqual(800);
  await handle.focus();
  await page.keyboard.press('Shift+ArrowUp');
  const moved = chatTop.bottom - (await box(page, '#chat-card')).bottom;
  expect(moved).toBeGreaterThan(40);
  expect(moved).toBeLessThan(100);
  await handle.dblclick();

  await page.locator('#ideen-card .btn-card-close').click();
  await expect(page.locator('#ideen-card')).toBeHidden();
  await expect(page.locator('#chat-card')).toBeVisible();
  expect((await box(page, '#chat-card')).height).toBeGreaterThan(chatTop.height);
  // Was stehen bleibt, bekommt die ganze Höhe, auch mit wenig Inhalt (--sticky-bottom: 24).
  const full = (sel) => expect.poll(async () => Math.abs((await box(page, sel)).bottom - (800 - 24)), `${sel} allein in voller Höhe`).toBeLessThanOrEqual(1);
  await full('#chat-card');

  await page.evaluate(() => window.__app.toggleIdeenCard());
  await expect(page.locator('#ideen-card')).toBeVisible();
  await page.locator('#chat-card .btn-card-close').click();
  await expect(page.locator('#chat-card')).toBeHidden();
  await full('#ideen-card');
  await page.evaluate(async () => { await window.__app.toggleChatCard(); await window.__app.closeAside('ideen'); await window.__app.toggleIdeenCard(); });
  await expect(page.locator('#chat-card')).toBeVisible();
  await expect(page.locator('#ideen-card')).toBeVisible();
  await page.setViewportSize({ width: 1500, height: 650 });
  await expect(page.locator('#chat-card')).toBeHidden();
  await expect(page.locator('#ideen-card')).toBeVisible();
});

test('Höhe der beiden Leisten in drei Stufen: Kürzel aus dem Eingabefeld, Menü im Kopf, nach dem Neuladen', async ({ page }) => {
  await openSection(page);
  await page.evaluate(async () => { await window.__app.toggleIdeenCard(); await window.__app.toggleChatCard(); });
  const input = page.locator('#chat-card .chat-input');
  await expect(input).toBeFocused();
  // Chat steht oben.
  const ratio = async () => { const c = await box(page, '#chat-card'); const i = await box(page, '#ideen-card'); return Math.round(100 * c.height / (c.height + i.height)); };
  const seen = [];
  for (let n = 0; n < 3; n++) { await page.keyboard.press(`${MOD}+F6`); seen.push(await ratio()); }
  expect(seen).toEqual([50, 33, 67]);
  await expect(input).toBeFocused();

  await page.locator('#ideen-card .aside-picker [aria-haspopup]').click();
  const level = async (k) => page.locator('#ideen-card .aside-picker').getByRole('menuitemradio', { name: await page.evaluate(key => window.__app.t(key), k) });
  await expect(await level('aside.split.top')).toHaveAttribute('aria-checked', 'true');
  if (process.env.ASIDE_SHOT) await page.screenshot({ path: `${process.env.ASIDE_SHOT}/split.png` });
  await (await level('aside.split.equal')).click();
  expect(await ratio()).toBe(50);
  await page.reload();
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--aside-stack-top'))).toMatch(/^4\d/);
});

test('Menü im Kopf wählt, was in einer Hälfte steht, per Maus und Tastatur', async ({ page }) => {
  await openSection(page);
  await page.evaluate(() => window.__app.toggleIdeenCard());
  const menuOf = (card) => page.locator(`${card} .aside-picker .context-menu`);
  const pick = async (card, name) => {
    await page.locator(`${card} .aside-picker [aria-haspopup]`).click();
    await expect(menuOf(card)).toBeVisible();
    // Direkt vor dem ×, gleich gross, auf derselben Linie.
    const [b, x] = [await box(page, `${card} .aside-picker [aria-haspopup]`), await box(page, `${card} .card-header > .btn-card-close`)];
    expect(x.left - b.right).toBeGreaterThanOrEqual(0);
    expect(x.left - b.right).toBeLessThanOrEqual(8);
    expect(Math.abs(b.top - x.top)).toBeLessThanOrEqual(1);
    expect(Math.abs(b.height - x.height)).toBeLessThanOrEqual(1);
    // Kein Eintrag bricht um.
    const heights = await menuOf(card).locator('.context-menu-item').evaluateAll(els => els.map(el => Math.round(el.getBoundingClientRect().height)));
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(2);
    // Ganz in der Leiste: sie scrollt und schnitte ein überstehendes Menü an.
    const [m, c] = [await box(page, `${card} .aside-picker .context-menu`), await box(page, card)];
    expect(m.left).toBeGreaterThanOrEqual(c.left);
    expect(m.right).toBeLessThanOrEqual(c.right);
    if (process.env.ASIDE_SHOT) await page.screenshot({ path: `${process.env.ASIDE_SHOT}/menu-${card.slice(1)}.png` });
    if (name) await menuOf(card).getByText(name, { exact: true }).last().click();
  };
  const t = (k) => page.evaluate((key) => window.__app.t(key), k);
  await expect(page.locator('#ideen-card')).toBeVisible();
  // Kurz gross und wieder wie vorher.
  const width = async () => { const b = await box(page, '#ideen-card'); return Math.round(b.right - b.left); };
  const before = await width();
  await pick('#ideen-card', await t('aside.zoom'));
  await expect.poll(width).toBeGreaterThan(before + 100);
  await pick('#ideen-card', await t('aside.zoom'));
  await expect.poll(width).toBe(before);
  // Allein: dazu öffnen.
  await pick('#ideen-card', await t('reference.title'));
  await expect(page.locator('#reference-card')).toBeVisible();
  await expect(page.locator('#ideen-card')).toBeVisible();
  expect((await box(page, '#ideen-card')).top).toBeGreaterThan((await box(page, '#reference-card')).bottom);
  // Unten wechseln, oben bleibt.
  await pick('#ideen-card', await t('chat.title'));
  await expect(page.locator('#chat-card')).toBeVisible();
  await expect(page.locator('#ideen-card')).toBeHidden();
  expect((await box(page, '#chat-card')).top).toBeGreaterThan((await box(page, '#reference-card')).bottom);
  // Tauschen per Tastatur: der letzte Eintrag.
  await page.locator('#chat-card .aside-picker [aria-haspopup]').focus();
  await page.keyboard.press('Enter');
  await expect(menuOf('#chat-card').getByRole('menuitemradio').first()).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await box(page, '#reference-card')).top - (await box(page, '#chat-card')).bottom).toBeGreaterThan(0);
  // Ablage statt der Referenz; der Fokus folgt der Tastatur.
  await page.locator('#reference-card .aside-picker [aria-haspopup]').focus();
  await page.keyboard.press('Enter');
  await menuOf('#reference-card').getByRole('menuitemradio', { name: await t('ablage.title') }).press('Enter');
  await expect(page.locator('#ablage-panel')).toBeVisible();
  await expect(page.locator('#reference-card')).toBeHidden();
  await expect(page.locator('#ablage-panel .ablage-scroll')).toBeFocused();
  await expect.poll(async () => (await box(page, '#ablage-panel')).top - (await box(page, '#chat-card')).bottom).toBeGreaterThan(0);
  await pick('#ablage-panel', null);
});

// aside-drop.js: ganz oben beginnt die Leiste unter dem App-Kopf und ist um diesen Weg kürzer.
test('Ganz oben auf der Seite endet jede Leiste im Fenster, geklebt nutzt sie die volle Höhe', async ({ page }) => {
  await openSection(page, { width: 1440, height: 800 });
  await page.evaluate(() => { document.getElementById('editor-card').style.minHeight = '2000px'; });
  await page.evaluate(async () => { await window.__app.toggleChatCard(); await window.__app.toggleIdeenCard(); });
  await expect(page.locator('#ideen-card')).toBeVisible();
  const scrollTo = (y) => page.evaluate((v) => window.scrollTo(0, v), y);
  for (const height of [800, 720]) {
    await page.setViewportSize({ width: 1440, height });
    await scrollTo(0);
    await expect.poll(async () => (await box(page, '#chat-card')).bottom).toBeLessThanOrEqual(height);
    const card = await box(page, '#chat-card');
    expect((await box(page, '#chat-card .chat-input')).bottom, `Eingabefeld sichtbar bei ${height}`).toBeLessThanOrEqual(card.bottom);
  }
  await scrollTo(600);
  await expect.poll(async () => { const [i, c] = [await box(page, '#ideen-card'), await box(page, '#chat-card')]; return Math.round(c.bottom - i.top); }).toBe(720 - 48);
  // Allein mit langem Gespräch: derselbe Deckel.
  await page.evaluate(() => window.__app.closeAside('ideen'));
  await page.evaluate(() => { const d = document.createElement('div'); d.id = 'lang'; d.style.height = '3000px'; document.getElementById('chat-messages').append(d); });
  await scrollTo(0);
  await expect.poll(async () => (await box(page, '#chat-card')).bottom).toBeLessThanOrEqual(720);
  await page.evaluate(() => { document.getElementById('lang')?.remove(); document.getElementById('editor-card').style.minHeight = ''; });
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

test('Seitenbaum aus: mehr Platz, überlebt das Neuladen, ein Klick holt ihn als Spalte zurück', async ({ page }) => {
  await openSection(page);
  const before = await box(page, '#editor-card');
  await page.keyboard.press(`${MOD}+Shift+Comma`);
  await expect(page.locator('#layout-sidebar')).toBeHidden();
  expect((await box(page, '#editor-card')).left).toBeLessThan(before.left - 150);
  await page.reload();
  await page.waitForFunction(() => window.Alpine?.store('shell')?.appReady);
  await expect(page.locator('#layout-sidebar')).toBeHidden();
  const column = async () => {
    await expect(page.locator('#layout-sidebar')).toBeVisible();
    await expect(page.locator('.layout')).not.toHaveClass(/layout--sidebar-drawer/);
    await expect(page.locator('.sidebar-edge')).toBeHidden();
  };
  await expect(page.locator('.sidebar-drawer-toggle')).toBeHidden();
  // Aus und ein liegen auf derselben Höhe, oben auf der Seite wie gescrollt.
  const mid = async (sel) => { const b = await box(page, sel); return (b.top + b.bottom) / 2; };
  const show = await mid('.sidebar-edge .icon');
  await page.locator('.sidebar-edge').click({ position: { x: 4, y: 200 } });
  await column();
  await expect.poll(async () => Math.abs(show - await mid('.sidebar-hide-btn'))).toBeLessThanOrEqual(4);

  // Gescrollt bleibt der Streifen am Fensterrand, und der Cursor im Text.
  await page.evaluate(() => window.__app.startEdit());
  const edit = page.locator('#editor-card .page-content-view--editing');
  await edit.focus();
  await page.keyboard.press(`${MOD}+Shift+Comma`);
  // Der Baum gleitet noch hinaus und liegt so lange über dem Rand.
  await expect(page.locator('#layout-sidebar')).toBeHidden();
  await page.evaluate(() => { document.querySelector('.layout').style.minHeight = '3000px'; window.scrollTo(0, 900); });
  await expect(page.locator('.sidebar-edge .icon')).toBeInViewport({ ratio: 1 });
  const stuck = await mid('.sidebar-edge .icon');
  await page.mouse.click(2, 450);
  await column();
  await expect.poll(async () => Math.abs(stuck - await mid('.sidebar-hide-btn'))).toBeLessThanOrEqual(4);
  await expect(edit).toBeFocused();
  await page.evaluate(() => { document.querySelector('.layout').style.minHeight = ''; });

  await page.locator('.sidebar-resize-handle').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#layout-sidebar')).toBeHidden();
  await expect(page.locator('.sidebar-edge')).toBeFocused();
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
  for (const want of ['ideen', 'baum', 'main-content', 'chat', 'ideen']) {
    await page.keyboard.press('F6');
    expect(await where()).toBe(want);
  }
  await page.keyboard.press('Shift+F6');
  expect(await where()).toBe('chat');
  await page.keyboard.press(`${MOD}+Shift+Digit7`);
  await expect.poll(where).toBe('ideen');
  // Neben der Ablage springt dasselbe Kürzel zwischen Leiste und Ablage, beide bleiben.
  await page.evaluate(async () => { window.__app.closeAside('ideen'); await window.__app.openAblageAnywhere(); });
  const inAblage = () => page.evaluate(() => !!document.activeElement.closest('#ablage-panel'));
  await expect.poll(inAblage).toBe(true);
  await page.keyboard.press(`${MOD}+Shift+Digit7`);
  await expect.poll(where).toBe('chat');
  await page.keyboard.press(`${MOD}+Shift+Digit7`);
  await expect.poll(inAblage).toBe(true);
  expect(await page.evaluate(() => [window.__app.asideAt('top'), window.__app.asideAt('bottom')])).toEqual(['ablage', 'chat']);
  // Protokolliert als eine Folge, nicht je Druck.
  expect(seen.filter(e => e.meta?.action === 'pane-cycle').length).toBe(1);
});

test('Der Fokus geht nie verloren: × und «kurz gross» per Tastatur, Baum zurück, F6 an die letzte Textstelle', async ({ page }) => {
  await openSection(page);
  const active = () => page.evaluate(() => {
    const a = document.activeElement;
    return a.id || a.closest('.aside-split-aside')?.id || (a.closest('.layout-sidebar') ? 'baum' : a.className || a.tagName);
  });
  const closeX = async (sel) => { await page.locator(`${sel} .btn-card-close`).focus(); await page.keyboard.press('Enter'); await expect(page.locator(sel)).toBeHidden(); };
  // Leseansicht, auch aus dem Paar.
  await page.evaluate(async () => { await window.__app.toggleIdeenCard(); await window.__app.toggleChatCard(); });
  await expect(page.locator('#chat-card .chat-input')).toBeFocused();
  await closeX('#ideen-card');
  await expect.poll(active).toBe('main-content');
  await page.locator('.main-aside-split.aside-split--beside > .aside-split-handle').focus();
  await page.keyboard.press(`${MOD}+Shift+Period`);
  await expect.poll(active).toBe('chat-card');
  await page.keyboard.press(`${MOD}+Shift+Period`);
  await closeX('#chat-card');
  await page.keyboard.press(`${MOD}+Shift+Digit8`);
  await expect(page.locator('#ablage-panel')).toBeVisible();
  await closeX('#ablage-panel');
  await expect.poll(active).toBe('main-content');

  await page.locator('.sidebar-resize-handle').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.sidebar-edge')).toBeFocused();
  await page.keyboard.press(`${MOD}+Shift+Comma`);
  await expect.poll(active).toBe('baum');

  // Bearbeiten: Kürzel an Stelle 2, weitergeschrieben an Stelle 7.
  await page.evaluate(() => window.__app.startEdit());
  const edit = page.locator('#editor-card .page-content-view--editing');
  await expect(edit).toBeVisible();
  const caret = (n) => edit.evaluate((el, at) => {
    el.focus();
    const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: t => (t.data.trim().length > 20 ? 1 : 3) }).nextNode();
    getSelection().collapse(node, at);
    return new Promise(r => requestAnimationFrame(() => r()));
  }, n);
  const offset = () => page.evaluate(() => getSelection().anchorOffset);
  await caret(2);
  await page.keyboard.press(`${MOD}+Shift+Digit2`);
  const input = page.locator('#ideen-card .ideen-input-row .ideen-input');
  await expect(input).toBeFocused();
  for (const [at, back] of [[7, ['Shift+F6']], [9, ['Escape']]]) {
    await caret(at);
    await input.focus();
    for (const k of back) await page.keyboard.press(k);
    await expect(edit).toBeFocused();
    expect(await offset(), back[0]).toBe(at);
  }
  await closeX('#ideen-card');
  await expect(edit).toBeFocused();
  expect(await offset()).toBe(9);

  // Hinter einem Dialog bewegt sich nichts.
  await page.evaluate(() => { window.__app.appConfirm({ message: 'Probe' }); });
  await expect(page.locator('dialog[open]')).toBeVisible();
  for (const c of ['Digit2', 'Digit8', 'Digit9', 'Period']) await page.keyboard.press(`${MOD}+Shift+${c}`);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => [window.__app.asideSlot, window.__app.ablagePanelOpen])).toEqual([null, false]);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);

  // Aus der Schublade: sie schliesst, und ihre Fokusfalle holt den Fokus nicht zurück.
  await page.setViewportSize({ width: 900, height: 800 });
  const drawer = page.locator('html.sidebar-drawer-open');
  for (const [key, target] of [['F6', edit], [`${MOD}+Shift+Digit2`, input]]) {
    await page.evaluate(() => window.__app.toggleSidebarDrawer());
    await expect.poll(active).toBe('baum');
    await page.keyboard.press(key);
    await expect(drawer).toHaveCount(0);
    await page.waitForTimeout(200);
    await expect(target).toBeFocused();
  }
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
  // Dieselben Operationen über die Palette.
  const palette = async (key) => {
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('palette:open')));
    await page.locator('.palette-input').fill(await page.evaluate((k) => window.__app.t(k), key));
    await expect(page.locator('.palette-item').first()).toContainText(await page.evaluate((k) => window.__app.t(k), key));
    await page.keyboard.press('Enter');
  };
  await palette('palette.action.asideZoom');
  await expect(page.locator('#plot-split')).toHaveClass(/aside-split--zoom/);
  await palette('palette.action.asideClose');
  await expect(page.locator('#plot-chat-card')).toBeHidden();
  await expect(page.locator('#plot-split')).not.toHaveClass(/aside-split--(zoom|beside)/);
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('main-content');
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
  expect(seen.find(e => e.meta?.panel === 'pair').meta.combo).toBe('chat.ideen');
  // Kürzel, Klick, Chat neben einer Werkstatt.
  await page.keyboard.press(`${MOD}+Shift+Digit2`);
  await page.evaluate(() => window.__app.togglePlotCard());
  await page.locator('#plot-split').waitFor();
  await page.keyboard.press(`${MOD}+Shift+Digit1`);
  const last = (panel) => seen.filter(e => e.event === 'panel.open' && e.meta.panel === panel).at(-1)?.meta;
  await expect.poll(() => last('plot-chat')).toEqual({ panel: 'plot-chat', via: 'shortcut' });
  expect(last('ideen').via).toBe('shortcut');
});

// app/layout-move.js
test('Leisten und Baum bewegen sich, und der Text nimmt dabei schon Klicks an', async ({ page }) => {
  await openSection(page);
  // Das Überblenden des Kartenwechsels davor zu Ende lassen.
  await expect.poll(() => page.evaluate(() => document.getAnimations().some(a => a.effect?.pseudoElement?.startsWith('::view-transition')))).toBe(false);
  const step = (act) => page.evaluate(async (a) => {
    const app = window.__app;
    await ({ auf: () => app.toggleIdeenCard(), baum: () => app.toggleSidebar() })[a]();
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const runs = (sel) => document.querySelector(sel).getAnimations().filter(x => !x.animationName && !x.transitionProperty).length;
    const p = [...document.querySelectorAll('#editor-card .page-content-view p')].find(e => e.getClientRects().length);
    const b = p.getBoundingClientRect();
    const hit = document.elementFromPoint(b.left + 40, b.top + 10);
    const r = { karte: runs('#editor-card'), leiste: runs('#ideen-card'), baum: runs('#layout-sidebar'),
      treffer: p.contains(hit) || hit?.className || hit?.tagName,
      // Bewegtes `clip-path` zeichnet die Karte je Bild neu.
      clip: document.getAnimations().some(x => x.effect.getKeyframes().some(k => 'clipPath' in k)) };
    await new Promise(x => setTimeout(x, 400));
    return r;
  }, act);
  expect(await step('auf')).toEqual({ karte: 1, leiste: 1, baum: 0, treffer: true, clip: false });
  // Zugehen: die Leiste blendet an ihrer alten Stelle aus und ist danach weg.
  const leave = (sel, act, arg) => page.evaluate(async ([s, a, x]) => {
    const el = document.querySelector(s);
    const at = () => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); };
    const inner = el.querySelector('.card-header, .card') || el;
    const was = at(), innerWas = Math.round(inner.getBoundingClientRect().top);
    window.__app[a](x);
    // In Microtasks warten: ein Timer verpasst die 150 ms auf einer belasteten Maschine.
    const going = () => el.hasAttribute('data-leaving') || el.hasAttribute('data-parking');
    for (let i = 0; i < 50 && !going(); i++) await null;
    const left = going();
    for (const x of el.getAnimations()) { x.pause(); x.currentTime = 0; }
    const now = at(), innerNow = Math.round(inner.getBoundingClientRect().top);
    for (const x of el.getAnimations()) x.play();
    await new Promise(r => setTimeout(r, 400));
    return { left, gleich: String(was) === String(now) && innerWas === innerNow || { was, now, innerWas, innerNow }, weg: (el.getClientRects().length === 0 || el.getBoundingClientRect().right <= 0) && !going() };
  }, [sel, act, arg]);
  const gone = { left: true, gleich: true, weg: true };
  expect(await leave('#ideen-card', 'closeAside', 'ideen')).toEqual(gone);
  expect(await leave('#layout-sidebar', 'toggleSidebar')).toEqual(gone);
  expect(await step('baum')).toEqual({ karte: 1, leiste: 0, baum: 1, treffer: true, clip: false });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await step('auf')).toEqual({ karte: 0, leiste: 0, baum: 0, treffer: true, clip: false });
  await page.emulateMedia({ reducedMotion: null });
  await page.evaluate(() => localStorage.removeItem('sidebar-hidden'));
});

// Jede dieser Eigenschaften hält die Bewegung an: `position`/`visibility` am Baum rechnet alle
// Zeilen neu, `clip-path` an der Karte zeichnet sie je Bild neu, ein Sprung ruckelt ohnehin.
test('Seitenbaum aus und ein: Karte gleitet in jeder Ansicht, Kopf steht, Baum bleibt Spalte', async ({ page }) => {
  await openSection(page);
  await expect.poll(() => page.evaluate(() => document.getAnimations().some(a => a.effect?.pseudoElement?.startsWith('::view-transition')))).toBe(false);
  const toggle = (sel) => page.evaluate(async (s) => {
    const q = (x) => document.querySelector(x);
    const card = q(s), side = q('#layout-sidebar'), inner = q('#partial-sidebar');
    const text = [...document.querySelectorAll('#editor-card .page-content-view')].find(e => e.getClientRects().length);
    const at = (e) => Math.round(e.getBoundingClientRect().left);
    const was = at(text || card), hero = at(q('.palette-hero'));
    window.__app.toggleSidebar();
    for (let i = 0; i < 50; i++) await null;
    const run = card.getAnimations().filter(a => !a.animationName && !a.transitionProperty);
    run.forEach(a => { a.pause(); a.currentTime = 0; });
    const out = { laeufe: run.length, sprung: Math.abs(at(text || card) - was) > 1, kopf: at(q('.palette-hero')) - hero,
      clip: run.some(a => a.effect.getKeyframes().some(k => 'clipPath' in k)), position: getComputedStyle(side).position, innen: getComputedStyle(inner).visibility };
    run.forEach(a => a.play());
    await Promise.all(run.map(a => a.finished));
    await new Promise(r => setTimeout(r, 50));
    out.rest = q('.layout').hasAttribute('data-moving') || side.hasAttribute('data-parking');
    return out;
  }, sel);
  const smooth = { laeufe: 1, sprung: false, kopf: 0, clip: false, position: 'sticky', innen: 'visible', rest: false };
  const both = async (sel) => {
    expect(await toggle(sel)).toEqual(smooth);
    // Geparkt ist er weder zu sehen noch per Tab erreichbar.
    expect(await page.evaluate(() => { const a = document.querySelector('.layout-sidebar .page-item'); a.focus(); return document.activeElement === a; })).toBe(false);
    expect(await toggle(sel)).toEqual(smooth);
    await expect(page.locator('.layout-sidebar .page-item').first()).toBeVisible();
  };
  await both('#editor-card');
  await page.evaluate(() => window.__app.toggleChatCard());
  await expect(page.locator('#chat-card')).toBeVisible();
  await both('#editor-card');
  // Ohne Leiste daneben, schon ab 960 px.
  await page.evaluate(() => window.__app.closeAside('chat'));
  await page.evaluate(() => window.__app.toggleBookOverviewCard());
  await expect(page.locator('.card--bookoverview')).toBeVisible();
  await page.waitForTimeout(400);
  await both('.card--bookoverview');
  await page.setViewportSize({ width: 1100, height: 900 });
  await both('.card--bookoverview');
  // Ein laufendes Buch-Lektorat öffnet auch den ausgeblendeten Baum, dann als Schublade.
  await toggle('.card--bookoverview');
  await page.evaluate(() => window.__app._setSidebarDrawer(true));
  await expect(page.locator('.layout-sidebar .page-item').first()).toBeInViewport();
  await page.evaluate(() => window.__app.closeSidebarDrawer());
  await expect(page.locator('#layout-sidebar')).toBeHidden();
});

test('Langsam ladender Chat nimmt der danach gewählten Leiste den Fokus nicht', async ({ page }) => {
  await openSection(page);
  let slow = 0;
  await page.route(/\/chat\/session/, async (route) => { slow++; await new Promise(r => setTimeout(r, 900)); await route.continue(); });
  await page.keyboard.press(`${MOD}+Shift+Digit1`);
  await expect(page.locator('#chat-card .chat-input')).toBeFocused();
  await page.keyboard.press(`${MOD}+Shift+Digit2`);
  const ideen = page.locator('#ideen-card .ideen-input-row .ideen-input');
  await expect(ideen).toBeFocused();
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  expect(slow).toBeGreaterThan(0);
  await expect(ideen).toBeFocused({ timeout: 1000 });
});

test('Chat lädt langsamer als die danach gewählten Ideen: beide stehen, der Fokus bleibt in den Ideen', async ({ page }) => {
  await openSection(page);
  // Partial-Abruf des Chats aufhalten, bis die Ideen stehen.
  await page.evaluate(() => {
    const app = window.__app, load = app._ensurePartial;
    app._ensurePartial = async function (name) {
      if (name === 'chat') await new Promise(r => { window.__chatReady = r; });
      return load.call(this, name);
    };
  });
  await page.keyboard.press(`${MOD}+Shift+Digit1`);
  await page.keyboard.press(`${MOD}+Shift+Digit2`);
  const ideen = page.locator('#ideen-card .ideen-input-row .ideen-input');
  await expect(ideen).toBeFocused();
  await page.evaluate(() => window.__chatReady());
  await expect(page.locator('#chat-card')).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(await page.evaluate(() => [window.__app.asideTop, window.__app.asideSecond])).toEqual(['ideen', 'chat']);
  await expect(ideen).toBeFocused({ timeout: 1000 });
});
