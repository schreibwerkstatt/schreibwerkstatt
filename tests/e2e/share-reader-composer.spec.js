const { test, expect } = require('./_helpers/fixtures');

// Share-Reader-Client: Composer (Senden, Auswahl, Entwürfe, Fokus), Identität
// ohne Speicher, Klick-Mapping und allgemeine Kommentar-Form. Echtes
// share-reader.js gegen die Fetch-Stubs der Harnesse.
const fs = require('fs');
const path = require('path');
const URL = '/tests/fixtures/share-reader-harness.html';
const REVIEW_URL = '/tests/fixtures/share-review-harness.html';
const HTML = fs.readFileSync(path.join(__dirname, '../fixtures/share-reader-harness.html'), 'utf8');
const ARTICLE_RE = /<article[\s\S]*?<\/article>/;
const ROOT = { id: 1, parent_id: null, body: 'Kommentar', created_at: '2026-06-20T10:00:00Z', name: 'Lena',
  mine: false, is_author: false, resolved: false, anchor: { bid: 'b1', quote: 'anchored passage', start: 0, end: 0 } };
const REVIEW_ME = {
  reviewers: [{ id: 1, name: 'Anna', claimed: true, mine: true, done: false }],
  me: { id: 1, name: 'Anna', done: false },
};

async function open(page, { url = URL, article = null, html = null, init, arg, dismissed = true } = {}) {
  if (dismissed) await page.addInitScript(() => { try { sessionStorage.setItem('sw_share_name_dismissed', '1'); } catch {} });
  if (init) await page.addInitScript(init, arg);
  if (article || html) {
    let body = html || HTML;
    if (article) body = body.replace(ARTICLE_RE, `<article class="share-content" id="share-article">${article}</article>`);
    await page.route('**' + url, (r) => r.fulfill({ contentType: 'text/html', body }));
  }
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('.share-sel-btn') && window.__calls.some(c => c.url.includes('/threads')));
}
const posts = (page) => page.evaluate(() => window.__calls.filter(c => c.method === 'POST' && c.url.endsWith('/comment')).map(c => c.body));
// Auswahl von Block a (Offset i) bis Block b (Offset j); -1 = Blockende.
const select = (page, a, i, b, j) => page.evaluate(([a, i, b, j]) => {
  const A = document.querySelector(`[data-bid="${a}"]`).firstChild;
  const B = document.querySelector(`[data-bid="${b}"]`).firstChild;
  const r = document.createRange();
  r.setStart(A, i < 0 ? A.length : i);
  r.setEnd(B, j < 0 ? B.length : j);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
}, [a, i, b, j]);
const para = (i) => `<p data-bid="p${i}">Absatz ${i}. ${'Der Wind strich über die Felder und niemand sprach. '.repeat(6)}</p>`;
const composerText = (page) => page.locator('#share-composer textarea:not(.share-composer__suggestion)');

test('Esc während des Sendens: ein Beitrag, das Fenster bleibt bis zur Antwort', async ({ page }) => {
  await open(page, { init: () => { window.__postDelayMs = 500; } });
  await select(page, 'b1', 0, 'b1', 4);
  await page.locator('.share-sel-btn').click();
  await composerText(page).fill('Einmal');
  await page.locator('#share-composer .share-composer__submit').click();
  await expect.poll(async () => (await posts(page)).length).toBe(1);
  await page.keyboard.press('Escape');
  await page.locator('#share-composer').dispatchEvent('mousedown');
  await expect(page.locator('#share-composer')).toHaveCount(1);
  await expect(page.locator('#share-composer .share-composer__cancel')).toBeDisabled();
  await expect(page.locator('#share-composer')).toHaveCount(0, { timeout: 3000 });
  // Nichts als Entwurf zurückgeblieben: dieselbe Stelle öffnet leer.
  await select(page, 'b1', 0, 'b1', 4);
  await page.locator('.share-sel-btn').click();
  await expect(composerText(page)).toHaveValue('');
  expect((await posts(page)).length).toBe(1);
});

test('Scheitert das Senden, ist der Composer wieder bedienbar und sagt es', async ({ page }) => {
  await open(page, { init: () => { window.__postDelayMs = 200; window.__postResponse = { status: 500, body: {} }; } });
  await select(page, 'b1', 0, 'b1', 4);
  await page.locator('.share-sel-btn').click();
  await composerText(page).fill('Text');
  await page.locator('#share-composer .share-composer__submit').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#share-composer .share-comments__status')).toHaveText('form_error');
  await expect(composerText(page)).toBeEditable();
  await page.keyboard.press('Escape');
  await expect(page.locator('#share-composer')).toHaveCount(0);
});

test('Antwort im Sheet: Schliessen während des Sendens verdoppelt sie nicht', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 800 });
  await open(page, { init: () => { window.__postDelayMs = 600; } });
  const card = page.locator('.share-comments__list .share-thread');
  await card.locator('.share-thread__reply-toggle').click();
  await card.locator('.comment-rail__textarea').fill('Antwort');
  await card.locator('.comment-rail__reply button[type="submit"]').click();
  await expect.poll(async () => (await posts(page)).length).toBe(1);
  // Re-Render mitten im Senden (Stelle im Text antippen öffnet das Sheet).
  const pt = await page.evaluate(() => {
    const n = document.querySelector('[data-bid="b1"]').firstChild;
    const r = document.createRange(); r.setStart(n, 15); r.setEnd(n, 20);
    const b = r.getBoundingClientRect(); return { x: b.left + 4, y: b.top + b.height / 2 };
  });
  await page.mouse.click(pt.x, pt.y);
  const sheet = page.locator('#share-sheet');
  await expect(sheet).toBeVisible();
  await sheet.locator('form.comment-rail__reply').dispatchEvent('submit');
  await page.waitForTimeout(900);
  expect((await posts(page)).length).toBe(1);
});

test('«Anonym bleiben» sendet den gespeicherten Namen nicht mehr', async ({ page }) => {
  await open(page, { init: () => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('sw_share_reader_name', 'Max'); localStorage.setItem('sw_share_reader_email', 'max@example.ch'); } } });
  await page.locator('.share-menu__trigger').click();
  await page.locator('.share-identity-bar__btn').click();
  await page.locator('#share-name-modal .share-composer__cancel').click();
  await select(page, 'b1', 0, 'b1', 4);
  await page.locator('.share-sel-btn').click();
  await composerText(page).fill('anonym');
  await page.locator('#share-composer .share-composer__submit').click();
  await expect.poll(async () => (await posts(page)).length).toBe(1);
  const [p] = await posts(page);
  expect(p.reader_name).toBe('');
  expect(p.reader_email).toBe('');
});

test('Gesperrter Speicher: Reviewer-Kommentar trägt denselben Reader-Token wie der Anspruch', async ({ page }) => {
  await open(page, { url: REVIEW_URL, dismissed: false,
    init: () => { for (const k of ['getItem', 'setItem', 'removeItem']) Storage.prototype[k] = () => { throw new Error('gesperrt'); }; } });
  await page.locator('#share-feedback .share-review__pick').first().click();
  await expect(page.locator('#share-feedback .share-feedback__submit')).toBeVisible();
  await select(page, 'b1', 0, 'b1', 4);
  await page.locator('.share-sel-btn').click();
  await composerText(page).fill('A');
  await page.locator('#share-composer .share-composer__submit').click();
  await expect.poll(async () => (await posts(page)).length).toBe(1);
  const claim = await page.evaluate(() => window.__calls.find(c => c.url.endsWith('/review/claim')).body.reader_token);
  const [p] = await posts(page);
  expect(p.reader_token).toBe(claim);
  expect(p.reader_name).toBe('Anna');
});

test('Auswahl ab dem Ende des Vorabsatzes verankert im ersten Absatz mit echtem Text', async ({ page }) => {
  await open(page, { article: `<h2 id="t">Titel</h2>${para(1)}${para(2)}` });
  await select(page, 'p1', -1, 'p2', 9);
  await expect(page.locator('.share-sel-btn')).toBeVisible();
  await page.locator('.share-sel-btn').click();
  await expect(page.locator('.share-composer__quote')).toHaveText('Absatz 2.');
  await expect(page.locator('.share-composer__hint')).toHaveCount(0);
  await page.keyboard.press('Escape');
  // Start in einer Überschrift ohne data-bid: der Absatz danach zählt, der Leser erfährt den Schnitt.
  await page.evaluate(() => {
    const r = document.createRange();
    r.setStart(document.getElementById('t').firstChild, 0);
    r.setEnd(document.querySelector('[data-bid="p1"]').firstChild, 9);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  });
  await page.locator('.share-sel-btn').click();
  await expect(page.locator('.share-composer__quote')).toHaveText('Absatz 1.');
  await expect(page.locator('.share-composer__hint')).toHaveText('anchor_truncated');
});

test('Vorschlags-Entwurf kommt im Vorschlags-Modus zurück', async ({ page }) => {
  await open(page, { url: REVIEW_URL, init: (s) => { window.__reviewState = s; }, arg: REVIEW_ME });
  const reopen = async () => { await select(page, 'b1', 0, 'b1', 8); await page.locator('.share-sel-btn').click(); };
  await reopen();
  await page.locator('.share-composer__mode').nth(1).click();
  await page.locator('.share-composer__suggestion').fill('Das war');
  await page.keyboard.press('Escape');
  await reopen();
  const sugg = page.locator('.share-composer__suggestion');
  await expect(sugg).toBeVisible();
  await expect(sugg).toHaveValue('Das war');
  await page.waitForTimeout(80);
  await expect(sugg).toBeFocused();
  // Zurück auf «Kommentar» geschaltet: der Entwurf merkt sich auch das.
  await page.locator('.share-composer__mode').nth(0).click();
  await composerText(page).fill('Doch nur ein Kommentar');
  await page.keyboard.press('Escape');
  await reopen();
  await expect(sugg).toBeHidden();
  await expect(composerText(page)).toHaveValue('Doch nur ein Kommentar');
});

test('Kommentieren-Knopf bleibt bei langer Auswahl im Fenster und folgt dem Scrollen', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  await open(page, { article: Array.from({ length: 60 }, (_, i) => para(i)).join('') });
  await page.evaluate(() => window.scrollTo(0, document.querySelector('[data-bid="p14"]').offsetTop - 400));
  await select(page, 'p2', 0, 'p13', 30);
  const inWindow = () => page.evaluate(() => {
    const b = document.querySelector('.share-sel-btn').getBoundingClientRect();
    const h = document.querySelector('.share-header').getBoundingClientRect().bottom;
    return b.top >= h && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth;
  });
  await expect.poll(inWindow).toBe(true);
  await page.evaluate(() => window.scrollBy(0, -500));
  await expect.poll(inWindow).toBe(true);
});

test('Text im Dialog markieren reisst den Fokus nicht ins erste Feld', async ({ page }) => {
  await open(page);
  await select(page, 'b1', 0, 'b1', 50);
  await page.locator('.share-sel-btn').click();
  await expect(composerText(page)).toBeFocused();
  const q = await page.locator('.share-composer__quote').boundingBox();
  await page.mouse.move(q.x + 20, q.y + 15);
  await page.mouse.down();
  await page.mouse.move(q.x + 150, q.y + 15, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(80);
  expect(await page.evaluate(() => getSelection().toString().length)).toBeGreaterThan(3);
  expect(await page.evaluate(() => document.activeElement.classList.contains('share-composer__card'))).toBe(true);
  // Von der Karte aus bleibt Umschalt+Tab im Dialog.
  await page.keyboard.press('Shift+Tab');
  expect(await page.evaluate(() => !!document.activeElement.closest('#share-composer'))).toBe(true);
});

test('Ziehen über eine Markierung öffnet deren Kommentar nicht', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await open(page);
  const at = (s) => page.evaluate((s) => {
    const n = document.querySelector('[data-bid="b1"]').firstChild;
    const i = n.textContent.indexOf(s);
    const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1);
    const q = r.getBoundingClientRect(); return [q.left, q.top + q.height / 2];
  }, s);
  await page.mouse.move(...await at('Dies'));
  await page.mouse.down();
  await page.mouse.move(...await at('passage'), { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(100);
  await expect(page.locator('#share-sheet')).toHaveCount(0);
  await expect(page.locator('.share-sel-btn')).toBeVisible();
});

test('Zweiter Klick auf «Bearbeiten» behält den getippten Text', async ({ page }) => {
  await page.clock.install();
  const own = { ...ROOT, id: 7, mine: true, body: 'Original', anchor: null };
  await open(page, { init: (c) => { window.__mockThreads = { comments: [c] }; }, arg: own });
  const edit = page.locator('.share-general__list [data-role="edit"]');
  const ta = page.locator('.share-general__list .share-thread__edit textarea');
  await edit.click();
  await ta.fill('Neu getippt');
  await edit.click();
  await expect(ta).toBeFocused();
  await page.evaluate((c) => {
    window.__mockThreads = { comments: [c, { id: 8, parent_id: 7, body: 'A', created_at: '2026-06-21T10:00:00Z', name: null, mine: false, is_author: true, resolved: false }] };
    document.activeElement.blur();
  }, own);
  await page.clock.runFor(11000);
  await expect(page.locator('.share-general__list .comment-rail__comment--reply')).toHaveCount(1);
  await expect(ta).toHaveValue('Neu getippt');
});

test.describe('Allgemeine Form', () => {
  const FORM = `<form id="share-comment-form" data-empty-msg="leer" data-success-msg="danke">
    <textarea name="body"></textarea><input name="_hp" hidden><button type="submit">Senden</button>
    <span id="share-comment-status"></span></form>`;
  const html = HTML.replace('<ol class="share-general__list"></ol>', `<ol class="share-general__list"></ol>${FORM}`);

  test('Entwurf überlebt das Neuladen, Senden löscht ihn', async ({ page }) => {
    await open(page, { html });
    const ta = page.locator('#share-comment-form textarea');
    await ta.fill('Halber Gesamteindruck');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(ta).toHaveValue('Halber Gesamteindruck');
    await page.locator('#share-comment-form button').click();
    await expect(page.locator('#share-comment-status')).toHaveText('danke');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('.share-sel-btn')).toHaveCount(1);
    await expect(ta).toHaveValue('');
  });
});

test('Überlappende offene Stellen: der Klick wählt die kürzeste', async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 900 });
  const long = { ...ROOT, id: 20, anchor: { bid: 'b1', quote: 'die anchored passage im Text', start: 0, end: 0 } };
  const short = { ...ROOT, id: 21, created_at: '2026-06-21T10:00:00Z', anchor: { bid: 'b1', quote: 'passage', start: 0, end: 0 } };
  await open(page, { init: (c) => { window.__mockThreads = { comments: c }; }, arg: [long, short] });
  await expect(page.locator('.share-comments__list .share-thread')).toHaveCount(2);
  const pt = await page.evaluate(() => {
    const n = document.querySelector('[data-bid="b1"]').firstChild;
    const i = n.textContent.indexOf('passage');
    const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 7);
    const b = r.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  });
  await page.mouse.click(pt.x, pt.y);
  await expect(page.locator('.share-thread[data-comment-id="21"]')).toHaveClass(/comment-rail__thread--selected/);
});

test('Antwort auf einen inzwischen gelöschten Kommentar wird erklärt', async ({ page }) => {
  await open(page, { init: () => { window.__postResponse = { status: 400, body: { error_code: 'INVALID_PARENT' } }; } });
  const card = page.locator('.share-comments__list .share-thread');
  await card.locator('.share-thread__reply-toggle').click();
  await card.locator('.comment-rail__textarea').fill('Antwort');
  await card.locator('.comment-rail__reply button[type="submit"]').click();
  await expect(card.locator('.comment-rail__reply .share-comments__status')).toHaveText('reply_parent_gone');
});
