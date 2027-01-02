// ⌘/Strg+Shift+1/2/9 gegen die ECHTE App: Leiste neben dem Notebook-Editor per
// Tastatur (public/js/editor/aside-hotkeys.js, docs/notebook-editor.md).
//
// Warum hier und nicht nur Unit: der Weg hängt an der Verdrahtung am
// `@keydown.window` der Shell, am Lazy-Partial der Karten (das Zitat muss die
// Karte erreichen, die beim Druck noch nicht gemountet ist) und an echter
// Selection/Fokus-Logik zwischen contenteditable und Textarea.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');
const { discardEdit } = require('./_helpers/notebook');

// Geteilte App: Ungespeichertes verwerfen, sonst bekommt es der naechste Test.
test.afterEach(async ({ page }) => { await discardEdit(page); });

const EDIT_SEL = '#editor-card .page-content-view--editing';
const IDEEN_INPUT = '#ideen-card .ideen-input-row .ideen-input';
const CHAT_INPUT = '#partial-chat .chat-input';

async function openFirstPageInEdit(page) {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => {
    const pages = window.Alpine.store('nav').pages;
    await window.__app.selectPage(pages[0]);
  });
  await page.waitForFunction(() => window.__app.showEditorCard === true, null, { timeout: 15000 });
  await page.keyboard.press('Control+e');
  await expect(page.locator(EDIT_SEL)).toBeVisible({ timeout: 15000 });
}

// Markiert die ersten `n` Zeichen des ersten Textknotens im Editor.
async function selectStart(page, n) {
  return page.evaluate(({ sel, n }) => {
    const root = document.querySelector(sel);
    root.focus();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (t) => (t.data.trim().length >= n ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
    });
    const node = walker.nextNode();
    const r = document.createRange();
    r.setStart(node, 0);
    r.setEnd(node, n);
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
    return s.toString();
  }, { sel: EDIT_SEL, n });
}

test('⌘/Strg+Shift+2: Markierung als Zitat in die Ideen, Esc zurück an dieselbe Stelle', async ({ page }) => {
  await openFirstPageInEdit(page);
  const picked = await selectStart(page, 12);
  expect(picked.length).toBe(12);

  await page.keyboard.press('Control+Shift+Digit2');
  const input = page.locator(IDEEN_INPUT);
  await expect(input).toBeFocused({ timeout: 15000 });
  const quoted = picked.replace(/\s+/g, ' ').trim();
  await expect(input).toHaveValue(`„${quoted}“\n`);

  await page.keyboard.press('Escape');
  await expect(page.locator(EDIT_SEL)).toBeFocused();
  expect(await page.evaluate(() => window.getSelection().toString())).toBe(picked);
  // Leiste bleibt offen, Entwurf bleibt stehen (nichts gespeichert).
  expect(await page.evaluate(() => window.__app.showIdeenCard)).toBe(true);
  await expect(input).toHaveValue(`„${quoted}“\n`);

  // Zweiter Druck aus dem Text: zurück ins Feld; dritter aus dem Feld: zu.
  await page.keyboard.press('Control+Shift+Digit2');
  await expect(input).toBeFocused();
  await page.keyboard.press('Control+Shift+Digit2');
  await expect.poll(() => page.evaluate(() => window.__app.showIdeenCard)).toBe(false);
  await expect(page.locator(EDIT_SEL)).toBeFocused();
});

test('Glühbirne in der Bubble: Markierung als Zitat in die Ideen', async ({ page }) => {
  await openFirstPageInEdit(page);
  const picked = await selectStart(page, 12);
  await page.locator('.edit-bubble-btn--idee').click();
  const input = page.locator(IDEEN_INPUT);
  await expect(input).toBeFocused({ timeout: 15000 });
  await expect(input).toHaveValue(`„${picked.replace(/\s+/g, ' ').trim()}“\n`);
  await page.keyboard.press('Control+Shift+Digit2');
  await expect.poll(() => page.evaluate(() => window.__app.showIdeenCard)).toBe(false);
});

test('⌘/Strg+Shift+1: Abschnitts-Chat auf und zu, ohne Markierung kein Zitat', async ({ page }) => {
  await openFirstPageInEdit(page);
  const canChat = await page.evaluate(() => window.__app.canOpenPageAside('chat'));
  test.skip(!canChat, 'Seed-Abschnitt erlaubt keinen Abschnitts-Chat');
  await page.evaluate((sel) => {
    const root = document.querySelector(sel);
    root.focus();
    const s = window.getSelection();
    s.collapse(root.firstElementChild || root, 0);
  }, EDIT_SEL);

  await page.keyboard.press('Control+Shift+Digit1');
  const input = page.locator(CHAT_INPUT).first();
  await expect(input).toBeFocused({ timeout: 15000 });
  await expect(input).toHaveValue('');

  await page.keyboard.press('Control+Shift+Digit1');
  await expect.poll(() => page.evaluate(() => window.__app.showChatCard)).toBe(false);
  await expect(page.locator(EDIT_SEL)).toBeFocused();
});

test('⌘/Strg+Shift+9: Referenz-Panel auf, Reiter per Pfeil, Esc zurück in den Text, Druck im Panel schliesst', async ({ page }) => {
  await openFirstPageInEdit(page);
  const picked = await selectStart(page, 12);
  const shown = () => page.evaluate(() => window.__app.showReferenceCard);
  const activeTab = page.locator('#reference-card .tabs-btn[aria-selected="true"]');

  await page.keyboard.press('Control+Shift+Digit9');
  await expect(activeTab).toBeFocused({ timeout: 15000 });
  const before = await activeTab.getAttribute('data-tab');
  await page.keyboard.press('ArrowRight');
  await expect(activeTab).not.toHaveAttribute('data-tab', before);
  await expect(activeTab).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(page.locator(EDIT_SEL)).toBeFocused();
  expect(await page.evaluate(() => window.getSelection().toString())).toBe(picked);
  expect(await shown()).toBe(true);

  await page.keyboard.press('Control+Shift+Digit9');
  await expect(activeTab).toBeFocused();
  // Auch von einem anderen Knopf im Panel aus schliesst das Kürzel.
  await page.locator('#reference-card .card-actions button').focus();
  await page.keyboard.press('Control+Shift+Digit9');
  await expect.poll(shown).toBe(false);
  await expect(page.locator(EDIT_SEL)).toBeFocused();
});

test('Palette: «Ideen zum Abschnitt» öffnet die Leiste, nur mit offenem Abschnitt gelistet', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  const listed = () => page.evaluate(() => {
    const el = document.querySelector('[x-data="paletteCard"]');
    const data = el && window.Alpine.$data(el);
    return (data?.paletteSections() || []).flatMap(s => s.items).some(i => i.feature?.key === 'action.pageIdeen');
  });

  await page.keyboard.press('Control+k');
  await page.keyboard.type('>Ideen zum');
  await expect.poll(listed).toBe(false);
  await page.keyboard.press('Escape');

  await page.evaluate(async () => { await window.__app.selectPage(window.Alpine.store('nav').pages[0]); });
  await page.waitForFunction(() => window.__app.showEditorCard === true, null, { timeout: 15000 });
  await page.keyboard.press('Control+k');
  await page.keyboard.type('>Ideen zum');
  await expect.poll(listed).toBe(true);
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__app.showIdeenCard)).toBe(true);
  await expect(page.locator(IDEEN_INPUT)).toBeFocused({ timeout: 15000 });
});

test('Kapitelbewertung: ⌘/Strg+Shift+2 öffnet die Kapitel-Ideen und schliesst sie aus dem Feld, der Klick nennt das Kürzel', async ({ page }) => {
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => {
    const a = window.__app;
    a.kapitelReviewChapterId = String(window.Alpine.store('nav').pages.find(p => p.chapter_id).chapter_id);
    if (!a.showKapitelReviewCard) await a.toggleKapitelReviewCard();
  });
  const input = page.locator('#kapitel-ideen-slot .ideen-input-row .ideen-input');
  await page.keyboard.press('Control+Shift+Digit2');
  await expect(input).toBeFocused({ timeout: 15000 });
  await page.keyboard.press('Escape');
  await expect(input).not.toBeFocused();
  await page.keyboard.press('Control+Shift+Digit2');
  await expect(input).toBeFocused();
  await page.keyboard.press('Control+Shift+Digit2');
  await expect(input).toBeHidden();

  // Mit der Maus: Hinweis aufs Kürzel.
  await page.locator('.card--kapitel .card-actions .action-overflow [aria-haspopup="menu"]').first().click();
  await page.locator('.card--kapitel [data-hotkey="pageIdeen"]').click();
  await expect(page.locator('.shortcut-hint kbd')).toContainText('2');
  await expect(input).toBeVisible();

  // Ohne Menü geöffnet (Plakette im Seitenbaum): Cursor im Feld.
  await page.evaluate(() => window.__app.closeAside('ideen-chapter'));
  await expect(input).toBeHidden();
  await page.evaluate(() => window.__app.openIdeenForChapter(window.__app.kapitelReviewChapterId));
  await expect(input).toBeFocused();
});
