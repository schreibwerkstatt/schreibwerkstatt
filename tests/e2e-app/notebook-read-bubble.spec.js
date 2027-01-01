// Lese-Bubble: Aktionen an der Textmarkierung in der Leseansicht des Notebook-
// Editors (docs/notebook-editor.md, «Lese-Bubble»). Gegen die echte App: die
// Leiste hängt an Selektion, teleportiertem Markup und an Karten, die beim Klick
// noch nicht geladen sind (Chats, Ideen, Suche).
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const VIEW = '.page-view-wrap .page-content-view';
const BAR = '.read-bubble-toolbar:not(.read-bubble-toolbar--ai)';
const action = (page, name) => page.locator(`${BAR} [data-read-action="${name}"]`);

// Eigener Abschnitt: den geseedeten ändern andere Specs desselben Shards.
let created = null;
const HTML = '<p>Der alte Hafen lag still im Morgenlicht.</p><p>Niemand sah das Boot kommen.</p>';
async function openRead(page, html = HTML) {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  created = await page.evaluate(async ({ bid, html }) => {
    const repo = await window.__testContentRepo();
    const p = await repo.createPage({
      book_id: parseInt(bid, 10), name: 'Lese-Bubble', html,
    });
    await window.__app.loadPages();
    await window.__app.selectPage(window.Alpine.store('nav').pages.find((x) => x.id === p.id));
    return p.id;
  }, { bid: bookId, html });
  await page.waitForFunction((id) => window.__app.currentPage?.id === id && window.__app.showEditorCard
    && !window.__app.pageContentLoading && !!window.__app.renderedPageHtml, created, { timeout: 15000 });
  await expect(page.locator(VIEW)).toBeVisible();
}

test.afterEach(async ({ page }) => {
  if (created) await page.evaluate(async (id) => { await (await window.__testContentRepo()).deletePage(id); }, created).catch(() => {});
  created = null;
});

// Markiert Zeichen 0..n des ersten langen Textknotens; liefert den Text.
const mark = (page, n = 12) => page.evaluate(({ sel, n }) => {
  const w = document.createTreeWalker(document.querySelector(sel), NodeFilter.SHOW_TEXT);
  let node;
  while ((node = w.nextNode()) && node.data.trim().length < n);
  document.getSelection().setBaseAndExtent(node, 0, node, n);
  return document.getSelection().toString();
}, { sel: VIEW, n });

// Kasten der ersten 10 Zeichen desselben Textknotens, für echtes Markieren.
// Erst wenn die Zeile ruhig steht: der Lektorat-Tipp über dem Text erscheint
// nach dem Laden und schiebt ihn nach unten.
const textBox = (page) => page.evaluate(async (sel) => {
  const box = () => {
    const w = document.createTreeWalker(document.querySelector(sel), NodeFilter.SHOW_TEXT);
    let node;
    while ((node = w.nextNode()) && node.data.trim().length < 12);
    const r = document.createRange();
    r.setStart(node, 0); r.setEnd(node, 10);
    const b = r.getBoundingClientRect();
    return { l: b.left, r: b.right, y: b.top + b.height / 2 };
  };
  let last = box();
  for (let still = 0; still < 4;) {
    await new Promise((done) => setTimeout(done, 100));
    const now = box();
    still = now.y === last.y && now.l === last.l ? still + 1 : 0;
    last = now;
  }
  return last;
}, VIEW);

test('erscheint an der Markierung, Esc blendet sie für diese Markierung aus', async ({ page }) => {
  await openRead(page);
  await expect(page.locator(BAR)).toBeHidden();
  const picked = await mark(page);
  await expect(page.locator(BAR)).toBeVisible();
  const gap = () => page.evaluate((s) => {
    const b = document.querySelector(s).getBoundingClientRect();
    const r = document.getSelection().getRangeAt(0).getBoundingClientRect();
    return b.bottom <= r.top ? r.top - b.bottom : b.top - r.bottom;
  }, BAR);
  await expect.poll(gap).toBeLessThan(10);
  expect(await gap()).toBeGreaterThanOrEqual(0);

  await page.keyboard.press('Escape');
  await expect(page.locator(BAR)).toBeHidden();
  expect(await page.evaluate(() => document.getSelection().toString())).toBe(picked);
  await mark(page, 8);
  await expect(page.locator(BAR)).toBeVisible();

  await page.evaluate(() => document.getSelection().removeAllRanges());
  await expect(page.locator(BAR)).toBeHidden();
});

test('mit der Maus: erst nach dem Loslassen', async ({ page }) => {
  await openRead(page);
  const box = await textBox(page);
  await page.mouse.move(box.l + 1, box.y);
  await page.mouse.down();
  await page.mouse.move(box.r, box.y, { steps: 4 });
  await page.waitForTimeout(150);
  expect(await page.evaluate(() => document.getSelection().toString().length)).toBeGreaterThan(3);
  await expect(page.locator(BAR)).toBeHidden();
  await page.mouse.up();
  await expect(page.locator(BAR)).toBeVisible();
});

test('Alt+F10 und Pfeile führen durch die Leiste, Enter löst auf der Markierung aus', async ({ page }) => {
  await openRead(page);
  const picked = await mark(page);
  await expect(page.locator(BAR)).toBeVisible();
  const posted = page.waitForRequest((r) => r.method() === 'POST' && /\/stash\/\d+$/.test(r.url()));
  await page.route(/\/stash\/\d+$/, (r) => (r.request().method() === 'POST' ? r.fulfill({ json: { id: 1 } }) : r.continue()));
  await page.keyboard.press('Alt+F10');
  for (let i = 0; i < 8 && !(await action(page, 'stash').evaluate((b) => b === document.activeElement)); i++) await page.keyboard.press('ArrowRight');
  await expect(action(page, 'stash')).toBeFocused();
  await page.keyboard.press('Enter');
  const body = (await posted).postDataJSON();
  expect(body.html).toContain(picked.trim());
  expect(body.page_id ?? body.pageId).toBe(await page.evaluate(() => window.__app.currentPage.id));
});

test('Abschnitts-Chat, Ideen: Markierung als Zitat im Eingabefeld', async ({ page }) => {
  await openRead(page);
  const quote = `„${(await mark(page)).trim()}“\n`;
  await action(page, 'pageChat').click();
  await expect(page.locator('#partial-chat .chat-input').first()).toHaveValue(quote, { timeout: 15000 });
  await expect(page.locator(BAR)).toBeHidden();
  // Mit der Maus: sie nimmt dem Chat-Eingabefeld den Fokus.
  const box = await textBox(page);
  await page.mouse.dblclick(box.l + 4, box.y);
  const word = (await page.evaluate(() => document.getSelection().toString())).trim();
  expect(word).not.toBe('');
  await action(page, 'idee').click();
  await expect(page.locator('#ideen-card .ideen-input-row .ideen-input')).toHaveValue(`„${word}“\n`, { timeout: 15000 });
});

test('Buch-Chat: neues Gespräch mit Zitat und Abschnittsname', async ({ page }) => {
  await openRead(page);
  const name = await page.evaluate(() => window.__app.currentPage.name);
  const picked = (await mark(page)).trim();
  await action(page, 'bookChat').click();
  const input = page.locator('#book-chat-card .chat-input');
  await expect(input).toHaveValue(new RegExp(`„${picked.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}“\n$`), { timeout: 15000 });
  expect(await input.inputValue()).toContain(name);
  await expect(page.locator(BAR)).toBeHidden();
});

test('Suchen und Bearbeiten nehmen die Markierung mit', async ({ page }) => {
  await openRead(page);
  const picked = await mark(page);
  await action(page, 'edit').click();
  await expect(page.locator('#editor-card .page-content-view--editing')).toBeVisible({ timeout: 15000 });
  await expect(page.locator(BAR)).toBeHidden();
  await expect.poll(() => page.evaluate(() => document.getSelection().toString())).toBe(picked);
  await page.evaluate(() => window.__app.cancelEdit());
  await expect(page.locator(VIEW)).toBeVisible();

  const query = (await mark(page)).replace(/\s+/g, ' ').trim();
  const asked = page.waitForRequest((r) => /\/search/.test(r.url()) && decodeURIComponent(r.url() + (r.postData() || '')).replace(/\+/g, ' ').includes(query));
  await action(page, 'search').click();
  await asked;
  expect(await page.evaluate(() => window.__app.showSearchCard)).toBe(true);
});

test('Vorlesen ab hier: startet am markierten Satz und springt in laufender Session', async ({ page }) => {
  await openRead(page, Array.from({ length: 6 }, (_, i) => `<p>Das hier ist der lange Satz mit der Nummer ${i} zum Vorlesen im Test.</p>`).join(''));
  await page.route('**/telemetry/tts-log', (r) => r.fulfill({ status: 204, body: '' }));
  await page.route('**/tts/speak*', (r) => r.fulfill({ status: 200, contentType: 'audio/mpeg', body: Buffer.from([0x49, 0x44, 0x33, 0x04]) }));
  await page.evaluate(() => {
    window.__realAudio = window.Audio;
    window.Audio = class { constructor() { this.paused = true; this.playbackRate = 1; } addEventListener() {} removeEventListener() {} load() {} play() { this.paused = false; return Promise.resolve(); } pause() { this.paused = true; } };
    window.Alpine.store('tts').enabled = true;
  });
  const markPara = (i) => page.evaluate(({ sel, i }) => {
    const t = document.querySelectorAll(`${sel} p`)[i].firstChild;
    document.getSelection().setBaseAndExtent(t, 4, t, 12);
  }, { sel: VIEW, i });
  const heard = () => page.evaluate(() => [...(CSS.highlights.get('tts-sentence') || [])][0]?.toString().match(/Nummer (\d)/)?.[1]);
  try {
    await markPara(3);
    await action(page, 'listen').click();
    await expect.poll(heard).toBe('3');
    await expect(page.locator(BAR)).toBeHidden();
    await markPara(1);
    await action(page, 'listen').click();
    await expect.poll(heard).toBe('1');
  } finally {
    await page.evaluate(() => { window.__app.stopTtsProof(); window.Audio = window.__realAudio; });
  }
});
