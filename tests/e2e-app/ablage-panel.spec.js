// Ablage von jeder Karte aus (docs/ablage.md «Überall: Knopf im App-Kopf»).
// Warum E2E: Fokus (der Klick ins Panel nimmt ihn dem Chat-Feld), x-model-Bindung
// des Felds und der Platz in der Leiste gibt es nur in der echten App.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const list = (page) => page.evaluate(async () => (await (await fetch(`/stash/${window.Alpine.store('nav').selectedBookId}`)).json()).entries);

async function openResearchChat(page) {
  await page.setViewportSize({ width: 1600, height: 900 });
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await page.evaluate(async (bid) => {
    window.__app.ablagePanelOpen = false;
    window.Alpine.store('config').researchChatEnabled = true;
    await fetch(`/stash/${bid}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ html: '<p>Panelpassage</p>' }) });
    location.hash = `#book/${bid}/recherche`;
  }, bookId);
  await expect(page.locator('#recherche-card')).toBeVisible();
  if (!await page.locator('#research-chat-card').isVisible()) {
    await page.locator('#recherche-card .card-header-aside button[aria-pressed]').first().click();
  }
  await expect(page.locator('.research-chat-input')).toBeFocused();
}

test.afterEach(async ({ page }) => {
  await page.evaluate(async () => {
    window.__app.ablagePanelOpen = false;
    const bid = window.Alpine.store('nav').selectedBookId;
    const { entries } = await (await fetch(`/stash/${bid}`)).json();
    for (const e of entries) await fetch(`/stash/${bid}/${e.id}`, { method: 'DELETE' });
  }).catch(() => {});
});

// Endlage: Bewegungen der Spalten (app/layout-move.js) zu Ende bringen. Erst wenn
// mehrere Frames lang keine mehr beginnt: unter Last startet sie Frames nach dem Klick.
const settled = (page) => page.evaluate(async () => {
  for (let quiet = 0; quiet < 4; quiet++) {
    await new Promise((r) => requestAnimationFrame(r));
    const moves = document.getAnimations().filter((a) => !a.animationName && !a.transitionProperty);
    if (moves.length) quiet = -1;
    for (const a of moves) a.finish();
  }
});

test('Recherche-Chat: Knopf im Kopf öffnet die Ablage über dem Chat, Einfügen landet im Eingabefeld', async ({ page }) => {
  await openResearchChat(page);
  const input = page.locator('.research-chat-input');
  await input.fill('Prüfe: ');
  await page.locator('.header-ablage-btn').click();
  const panel = page.locator('#ablage-panel');
  const item = panel.locator('.ablage-item').filter({ hasText: 'Panelpassage' });
  await expect(item).toBeVisible();
  const rect = (sel) => page.locator(sel).evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, pos: getComputedStyle(el).position }; });
  await settled(page);
  const [a, c, b] = [await rect('#ablage-panel'), await rect('#research-chat-card'), await rect('#recherche-card')];
  expect(a.left, 'rechts neben der Karte').toBeGreaterThan(b.right);
  expect(a.left).toBe(c.left);
  expect(c.top, 'Chat darunter, nichts überlappt').toBeGreaterThan(a.bottom);
  expect(a.pos).not.toBe('fixed');
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-recherche.png` });

  // Ablegen: kopierter Text, Fokus im Panel, einfügen.
  await input.selectText();
  await page.keyboard.press(`${mod}+c`);
  await panel.locator('.ablage-scroll').focus();
  await page.keyboard.press(`${mod}+v`);
  await expect(panel.locator('.ablage-item')).toHaveCount(2);
  await expect(page.locator('.header-ablage-wrap .icon-btn-badge'), 'Anzahl am Kopf-Knopf folgt').toHaveText('2');

  // Menü der Passage liegt ausserhalb des Panels und schliesst mit Esc nur sich selbst.
  await item.locator('.ablage-item-menu').click();
  await page.locator('.context-menu:visible .context-menu-header').click();
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');

  // Auch mit dem Fokus im Panel (Suche): das Feld davor bleibt das Ziel.
  await input.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
  await panel.locator('.filter-search-input').click();
  await item.locator('.ablage-item-insert').click();
  await expect(input).toHaveValue('Prüfe: Panelpassage');
  await expect(input).toBeFocused();
  expect(await page.evaluate(() => window.Alpine.$data(document.querySelector('.research-chat-input')).researchChatInput)).toBe('Prüfe: Panelpassage');
  expect((await list(page)).every((e) => !e.inserted_at)).toBe(true);
  await expect(panel, 'eingerastet: bleibt nach dem Einfügen').toBeVisible();
});

test('Die Ablage schliesst per Esc, Kürzel und Kartenwechsel, nicht beim Klick daneben', async ({ page }) => {
  await openResearchChat(page);
  const panel = page.locator('#ablage-panel');
  const open = async () => {
    await page.keyboard.press(`${mod}+Shift+Digit8`);
    await expect(panel).toBeVisible();
    await expect(panel.locator('.ablage-scroll')).toBeFocused();
  };
  await open();
  await page.keyboard.press(`${mod}+Shift+Digit8`);
  await expect(panel).toBeHidden();
  await open();
  // Im gefüllten Suchfeld leert Esc zuerst die Suche.
  const search = panel.locator('.filter-search-input');
  await search.fill('regen');
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(search).toBeFocused();
  await expect(panel).toBeVisible();
  await search.press('Escape');
  await expect(panel).toBeHidden();
  await open();
  await page.locator('.research-chat-input').click();
  await expect(page.locator('.research-chat-input')).toBeFocused();
  await expect(panel).toBeVisible();
  await page.evaluate(() => window.__app.toggleFiguresCard());
  await expect(page.locator('#recherche-card')).toBeHidden();
  await expect(panel).toBeHidden();
  expect(await page.evaluate(() => window.__app.ablagePanelOpen)).toBe(false);
});

const settle = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
const shot = (page, n) => process.env.SHOT && page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SHOT}-${n}.png` }));

test('Ohne offene Leiste hängt sie oben rechts: keine eigene Spalte, bleibt beim Klick daneben', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await bootApp(page);
  await selectSeededBook(page);
  const panel = page.locator('#ablage-panel');
  for (const [name, flag] of [['BookReview', 'showBookReviewCard'], ['BookSettings', 'showBookSettingsCard'], ['Recherche', 'showRechercheCard']]) {
    await page.evaluate((n) => window.__app[`toggle${n}Card`](), name);
    await expect.poll(() => page.evaluate((f) => window.__app[f], flag)).toBe(true);
    const chat = page.locator('#research-chat-card');
    if (await chat.isVisible()) await chat.locator('.btn-card-close').click();
    const main = page.locator('#main-content');
    const before = await main.boundingBox();
    await page.locator('.header-ablage-btn').click();
    await expect(panel).toBeVisible();
    // Gleiche Höhe wie die Fenster der Kopf-Knöpfe, auch nach dem Scrollen.
    const topOf = (sel) => page.locator(sel).evaluate((el) => el.getBoundingClientRect().top);
    await page.evaluate(() => { window.scrollTo(0, 0); window.Alpine.store('progress').popoverOpen = true; });
    await expect(page.locator('.today-ring-popover')).toBeVisible();
    const ringTop = await topOf('.today-ring-popover');
    await page.evaluate(() => { window.Alpine.store('progress').popoverOpen = false; });
    expect(Math.abs(await topOf('#ablage-panel') - ringTop), `${name}: so hoch wie der Heute-Ring`).toBeLessThan(2);
    await page.evaluate(() => { document.body.style.minHeight = '3000px'; window.scrollTo(0, 600); });
    await settle(page);
    expect(Math.abs(await topOf('#ablage-panel') - ringTop), `${name}: bleibt beim Scrollen stehen`).toBeLessThan(2);
    await page.evaluate(() => { document.body.style.minHeight = ''; window.scrollTo(0, 0); });
    for (const width of [1600, 1100, 500]) {
      await page.setViewportSize({ width, height: 900 });
      await settle(page);
      const p = await panel.boundingBox();
      expect(width - (p.x + p.width), `${name} ${width}: am rechten Rand`).toBeLessThan(80);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name} ${width}: kein Querscrollen`).toBeLessThanOrEqual(0);
      await shot(page, `${name}-${width}`);
    }
    await page.setViewportSize({ width: 1600, height: 900 });
    await settle(page);
    expect((await main.boundingBox()).width, `${name}: nimmt keine Breite`).toBe(before.width);
    await page.mouse.click(400, 850);
    await expect(panel, `${name}: Klick daneben`).toBeVisible();
    await panel.locator('[data-hotkey="pageAblage"]').click();
    await expect(panel).toBeHidden();
  }
});

test('Niedriges Fenster: neben dem Chat ist kein Platz für zwei, sie hängt oben rechts', async ({ page }) => {
  await openResearchChat(page);
  await page.locator('.header-ablage-btn').click();
  const host = () => page.evaluate(() => document.getElementById('ablage-panel')?.parentElement.dataset.ablageDock);
  await expect.poll(host).toBe('recherche');
  await page.setViewportSize({ width: 1600, height: 650 });
  await expect.poll(host).toBe('top');
  await expect(page.locator('#research-chat-card')).toBeVisible();
  await page.setViewportSize({ width: 1600, height: 900 });
  await expect.poll(host).toBe('recherche');
});

test('Notebook: allein in der Spalte, unter dem danach geöffneten Chat, bei Ideen und Chat an der Stelle der Ideen, bleibt beim Abschnittswechsel; der Chat behält den Entwurf', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(() => window.__app.selectPage(window.Alpine.store('nav').pages.find((p) => p.id)));
  await page.waitForFunction(() => window.__app.canOpenPageAside('chat'));
  const panel = page.locator('#ablage-panel');
  const host = () => page.evaluate(() => document.getElementById('ablage-panel').parentElement.dataset.ablageDock);
  const editor = page.locator('#editor-card');
  const wide = (await editor.boundingBox()).width;
  await page.locator('.header-ablage-btn').click();
  await expect(panel).toBeVisible();
  await expect.poll(host).toBe('notebook');
  await settled(page);
  const [e, p] = [await editor.boundingBox(), await panel.boundingBox()];
  expect(e.width, 'der Text rückt zusammen').toBeLessThan(wide - 200);
  expect(p.x, 'daneben, nicht darüber').toBeGreaterThanOrEqual(e.x + e.width);
  expect(Math.abs(p.y - e.y), 'oben bündig').toBeLessThan(2);
  await shot(page, 'notebook-allein');
  // Am Seitenende ragt die Textkarte über den Rand hinaus: sichtbar beginnt sie
  // trotzdem auf der Höhe der Leiste (Streifen in layout/twocolumn.css).
  const edgeAtEnd = () => page.evaluate(() => {
    const card = document.getElementById('editor-card');
    card.style.minHeight = '1500px';
    window.scrollTo(0, document.documentElement.scrollHeight);
    const c = card.getBoundingClientRect();
    const top = document.getElementById('ablage-panel').getBoundingClientRect().top;
    const inCard = (y) => card.contains(document.elementFromPoint(c.left + c.width / 2, y));
    return { cardTop: c.top, above: inCard(top - 2), below: inCard(top + 2) };
  });
  for (const hidden of [true, false]) {
    await page.evaluate((h) => { window.Alpine.store('shell').sidebarHidden = h; return window.Alpine.nextTick(); }, hidden);
    await settled(page);
    const edge = await edgeAtEnd();
    expect(edge.cardTop, 'die Karte ragt oben hinaus').toBeLessThan(0);
    expect(edge.above, `über der Leistenkante ist nichts von der Karte zu sehen (Baum aus: ${hidden})`).toBe(false);
    expect(edge.below, 'ab der Leistenkante die Karte').toBe(true);
  }
  await shot(page, 'notebook-ende');
  await page.evaluate(() => { document.getElementById('editor-card').style.minHeight = ''; window.scrollTo(0, 0); });
  // Schmaler: weiter Spalte, der Seitenbaum weicht; Schliessen holt ihn zurück.
  await page.setViewportSize({ width: 1100, height: 900 });
  const tree = page.locator('.layout-sidebar');
  await expect(tree).toBeHidden();
  await expect.poll(host).toBe('notebook');
  const [ne, np] = [await editor.boundingBox(), await panel.boundingBox()];
  expect(np.x, '1100: daneben, nicht darüber').toBeGreaterThanOrEqual(ne.x + ne.width);
  expect(Math.abs(np.y - ne.y), '1100: oben bündig').toBeLessThan(2);
  expect(ne.width, '1100: der Text bleibt lesbar breit').toBeGreaterThan(600);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  const grip = page.locator('.main-aside-split.aside-split--solo > .aside-split-handle');
  const g = await grip.boundingBox();
  expect(g.x, 'Griff in der Lücke').toBeGreaterThanOrEqual(ne.x + ne.width - 1);
  expect(g.x + g.width).toBeLessThanOrEqual(np.x + 1);
  await shot(page, 'notebook-1100');
  await page.evaluate(() => window.__app.closeAblage());
  await expect(tree).toBeVisible();
  await page.locator('.header-ablage-btn').click();
  await expect(tree).toBeHidden();
  await page.setViewportSize({ width: 1000, height: 900 });
  await expect.poll(host).toBe('top');
  await expect(tree).toBeVisible();
  await page.setViewportSize({ width: 1600, height: 900 });
  await expect.poll(host).toBe('notebook');
  await expect(tree).toBeVisible();
  await panel.locator('[data-hotkey="pageAblage"]').click();
  await expect(panel).toBeHidden();
  await settled(page);
  expect((await editor.boundingBox()).width, 'zu: wieder volle Breite').toBe(wide);
  await page.locator('.header-ablage-btn').click();
  await expect(panel).toBeVisible();

  const label = await page.evaluate(() => window.__app.t('editor.btn.chat'));
  await page.locator('.page-actions__wide:visible').first().waitFor();
  await page.locator('#editor-card').getByRole('button', { name: label, exact: true }).first().click({ timeout: 3000 });
  const chat = page.locator('#chat-card');
  await chat.locator('.chat-input').fill('Angefangene Frage');
  await expect.poll(host).toBe('notebook');
  await settled(page);
  expect((await panel.boundingBox()).y, 'das zuletzt Geöffnete oben').toBeGreaterThan((await chat.boundingBox()).y + 50);
  await shot(page, 'notebook-chat');

  // Ideen dazu: sie lösen die Ablage ab; wieder geöffnet, steht sie an deren Stelle.
  const ideen = page.locator('#ideen-card');
  await page.evaluate(() => window.__app.toggleIdeenCard());
  await expect(ideen).toBeVisible();
  await expect(panel).toBeHidden();
  await ideen.locator('.ideen-input-row .ideen-input').fill('Halbe Idee');
  await settled(page);
  // Ein Klick davor kann die Seite gescrollt haben; der nächste holt den Kopf zurück.
  // Verglichen wird der Platz in der Leiste, also beide Male ganz oben.
  const toTop = () => page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await toTop();
  const slot = await ideen.boundingBox();
  await page.locator('.header-ablage-btn').click();
  await expect(panel).toBeVisible();
  await expect(ideen).toBeHidden();
  await expect(chat).toBeVisible();
  expect(await host()).toBe('notebook');
  await settled(page);
  await toTop();
  const there = await panel.boundingBox();
  for (const k of ['x', 'y', 'width', 'height']) expect(Math.abs(there[k] - slot[k]), k).toBeLessThan(2);
  await expect.poll(() => page.evaluate(() => !!document.activeElement.closest('#ablage-panel')), 'Fokus nicht verloren').toBe(true);
  await shot(page, 'notebook-statt-ideen');
  await panel.locator('.btn-card-close').click();
  await expect(ideen).toBeVisible();
  await expect(ideen.locator('.ideen-input-row .ideen-input')).toHaveValue('Halbe Idee');
  await page.locator('.header-ablage-btn').click();
  await expect(ideen).toBeHidden();
  await page.keyboard.press(`${mod}+Shift+Digit2`);
  await expect(ideen.locator('.ideen-input-row .ideen-input')).toBeFocused();
  await expect(panel).toBeHidden();
  await expect(chat.locator('.chat-input')).toHaveValue('Angefangene Frage');
  await ideen.locator('.ideen-input-row .ideen-input').fill('');
  await page.locator('.header-ablage-btn').click();
  await page.evaluate(() => window.__app.toggleChatCard());
  await expect(ideen).toBeVisible();
  await expect(panel).toBeVisible();
  await settled(page);
  expect((await ideen.boundingBox()).y, 'nach den Ideen geöffnet: über ihnen').toBeGreaterThan((await panel.boundingBox()).y + 50);
  await shot(page, 'notebook-ideen');

  const next = await page.evaluate(() => { const a = window.__app; const p = window.Alpine.store('nav').pages.find((x) => x.id !== a.currentPage.id); return a.selectPage(p).then(() => p.id); });
  expect(await page.evaluate(() => window.__app.currentPage.id)).toBe(next);
  await expect(panel).toBeVisible();
});

test('Kapitelbewertung: über den Kapitel-Ideen', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(() => window.__app.openIdeenForChapter(window.Alpine.store('nav').pages.find((p) => p.chapter_id).chapter_id));
  const ideen = page.locator('#ideen-card');
  await expect(ideen).toBeVisible();
  await page.locator('.header-ablage-btn').click();
  const panel = page.locator('#ablage-panel');
  await expect.poll(() => page.evaluate(() => document.getElementById('ablage-panel')?.parentElement.dataset.ablageDock)).toBe('kapitel');
  await settled(page);
  const [a, i] = [await panel.boundingBox(), await ideen.boundingBox()];
  expect(i.y).toBeGreaterThanOrEqual(a.y + a.height);
  expect(a.x).toBe(i.x);
  expect(i.y + i.height - a.y, 'zusammen höchstens fensterhoch').toBeLessThanOrEqual(900);
  await shot(page, 'kapitel');
  const width = async () => (await page.locator('#ablage-panel').boundingBox()).width;
  const before = await width();
  await page.keyboard.press(`${mod}+Shift+Period`);
  await expect.poll(width, '«kurz gross» auch hier').toBeGreaterThan(before + 100);
  await page.keyboard.press(`${mod}+Shift+Period`);
  await expect.poll(async () => Math.abs(await width() - before)).toBeLessThan(2);
  const y = async (sel) => (await page.locator(sel).boundingBox()).y;
  const ablageFirst = await y('#ablage-panel') < await y('#ideen-card');
  await page.evaluate(() => window.__app.swapAsides());
  await expect.poll(async () => await y('#ablage-panel') < await y('#ideen-card'), 'getauscht').toBe(!ablageFirst);
});
