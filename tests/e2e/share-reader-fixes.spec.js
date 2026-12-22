const { test, expect } = require('./_helpers/fixtures');

// Share-Reader-Client (Kommentare): Absende-Schutz, Live-Poll, Verankerung,
// Reihenfolge, Fokus, Identität, Touch. Treibt das echte share-reader.js gegen
// den Fetch-Stub des Harness (tests/fixtures/share-reader-harness.html).
const URL = '/tests/fixtures/share-reader-harness.html';

const ROOT = { id: 1, parent_id: null, body: 'Toller Absatz, gefällt mir.', created_at: '2026-06-20T10:00:00Z',
  name: 'Lena Muster', mine: false, is_author: false, resolved: false,
  anchor: { bid: 'b1', quote: 'anchored passage', start: 0, end: 0 } };

async function gotoDismissed(page, init) {
  await page.addInitScript(() => { try { sessionStorage.setItem('sw_share_name_dismissed', '1'); } catch {} });
  if (init) await page.addInitScript(init.fn, init.arg);
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
}
const commentPosts = (page) => page.evaluate(() => window.__calls.filter(c => c.method === 'POST' && c.url.endsWith('/comment')));
const setThreads = (page, comments) => page.evaluate((c) => { window.__mockThreads = { comments: c }; }, comments);

test('Strg+Enter zweimal während des Sendens → nur ein Beitrag', async ({ page }) => {
  await gotoDismissed(page, { fn: () => { window.__postDelayMs = 400; } });
  const thread = page.locator('.share-comments__list .comment-rail__thread');
  await expect(thread).toHaveCount(1);
  await thread.locator('.share-thread__reply-toggle').click();
  const ta = thread.locator('.comment-rail__textarea');
  await ta.fill('Antwort');
  await ta.press('Control+Enter');
  await ta.press('Control+Enter');
  await ta.press('Control+Enter');
  await page.waitForTimeout(700);
  expect((await commentPosts(page)).length).toBe(1);
});

test('Entscheid über einen eigenen Vorschlag erscheint mit dem nächsten Poll', async ({ page }) => {
  await page.clock.install();
  const own = { ...ROOT, mine: true, suggestion: { text: 'neue Stelle', state: 'open' } };
  await gotoDismissed(page, { fn: (c) => { window.__mockThreads = { comments: [c] }; }, arg: own });
  const thread = page.locator('.share-comments__list .comment-rail__thread');
  await expect(thread).toHaveCount(1);
  await expect(thread.locator('.comment-suggestion__state')).toHaveCount(0);
  await setThreads(page, [{ ...own, suggestion: { text: 'neue Stelle', state: 'rejected' } }]);
  await page.clock.runFor(11000);
  await expect(thread.locator('.comment-suggestion__state--rejected')).toHaveText('suggestion_rejected');
});

test('charOffset: Auswahl-Punkt in einem Inline-Element zählt den Text davor', async ({ page }) => {
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  const res = await page.evaluate(async () => {
    const { charOffset } = await import('/public/js/share-anchor.js');
    const p = document.createElement('p');
    p.innerHTML = 'ab<em>cd</em>ef<br>gh';
    document.body.appendChild(p);
    const em = p.querySelector('em');
    return [charOffset(p, em, 0), charOffset(p, em, 1), charOffset(p, p, 2), charOffset(p, p, 4), charOffset(p, em.firstChild, 1)];
  });
  expect(res).toEqual([2, 4, 4, 6, 3]);
});

test('Dreifachklick-Auswahl (Ende am Anfang des Folgeblocks) gilt nicht als abgeschnitten', async ({ page }) => {
  await gotoDismissed(page);
  await expect(page.locator('.share-comments__list .comment-rail__thread')).toHaveCount(1);
  await page.evaluate(() => {
    const b1 = document.querySelector('[data-bid="b1"]');
    const b2 = document.createElement('p');
    b2.setAttribute('data-bid', 'b2');
    b2.textContent = 'Zweiter Absatz.';
    b1.after(b2);
    const r = document.createRange();
    r.setStart(b1.firstChild, 0);
    r.setEnd(b2.firstChild, 0);
    const sel = window.getSelection();
    sel.removeAllRanges(); sel.addRange(r);
  });
  await page.locator('.share-sel-btn').click();
  await expect(page.locator('#share-composer')).toBeVisible();
  await expect(page.locator('#share-composer .share-composer__hint')).toHaveCount(0);
  await expect(page.locator('#share-composer .share-composer__quote')).toContainText('anchored passage');
});

test('Verankerte Anmerkungen stehen in Textreihenfolge, nicht nach Erstellzeit', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  const later = { ...ROOT, id: 10, created_at: '2026-06-22T10:00:00Z', anchor: { bid: 'b1', quote: 'Dies ist', start: 0, end: 8 } };
  const earlier = { ...ROOT, id: 11, created_at: '2026-06-20T10:00:00Z', anchor: { bid: 'b1', quote: 'noch etwas', start: 0, end: 0 } };
  await gotoDismissed(page, { fn: (c) => { window.__mockThreads = { comments: c }; }, arg: [earlier, later] });
  const ids = page.locator('.share-comments__list .share-thread');
  await expect(ids).toHaveCount(2);
  expect(await ids.evaluateAll(els => els.map(e => e.dataset.commentId))).toEqual(['10', '11']);
});

test('Fokus bleibt nach einem Re-Render auf demselben Knopf derselben Karte', async ({ page }) => {
  await page.clock.install();
  await gotoDismissed(page);
  const toggle = page.locator('.share-comments__list .share-thread[data-comment-id="1"] .share-thread__reply-toggle');
  await expect(toggle).toHaveCount(1);
  await toggle.focus();
  await setThreads(page, [ROOT, { id: 5, parent_id: 1, body: 'Neue Antwort', created_at: '2026-06-23T10:00:00Z',
    name: null, mine: false, is_author: true, resolved: false }]);
  await page.clock.runFor(11000);
  await expect(page.locator('.share-comments__list .comment-rail__comment--reply')).toHaveCount(1);
  await expect(toggle).toBeFocused();
});

test('Offene Bearbeitung überlebt ein Re-Render durch eine Aktion an einer anderen Karte', async ({ page }) => {
  const a = { ...ROOT, id: 7, mine: true, body: 'Mein Text', anchor: null };
  const b = { ...ROOT, id: 8, mine: true, body: 'Zweiter', anchor: null, created_at: '2026-06-21T10:00:00Z' };
  await gotoDismissed(page, { fn: (c) => { window.__mockThreads = { comments: c }; }, arg: [a, b] });
  const cardA = page.locator('.share-general__list .share-thread[data-comment-id="7"]');
  const cardB = page.locator('.share-general__list .share-thread[data-comment-id="8"]');
  await cardA.hover();
  await cardA.locator('.share-thread__action', { hasText: /^edit$/ }).click();
  await cardA.locator('.share-thread__edit textarea').fill('Halb bearbeitet');
  // Aktion an Karte B → reload() → neuer Stand (B erledigt) → Re-Render.
  await setThreads(page, [a, { ...b, resolved: true }]);
  await cardB.hover();
  await cardB.locator('.share-thread__action', { hasText: /^mark_done$/ }).click();
  await expect(cardB).toHaveClass(/comment-rail__thread--resolved/);
  await expect(cardA.locator('.share-thread__edit textarea')).toHaveValue('Halb bearbeitet');
});

test('Fehlgeschlagener Namenswechsel wird gemeldet', async ({ page }) => {
  await gotoDismissed(page, { fn: () => { window.__identityStatus = 500; } });
  await page.locator('.share-menu__trigger').click();
  await page.locator('.share-identity-bar__btn').click();
  await page.locator('#share-name-modal input[type="text"]').fill('Neuer Name');
  await page.locator('#share-name-modal .share-composer__submit').click();
  await page.locator('.share-menu__trigger').click();
  await expect(page.locator('.share-identity-bar__error')).toHaveText('identity_sync_failed');
});

test.describe('Touch', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 800 } });
  test('Kommentieren-Knopf liegt unter der Auswahl (native Leiste liegt darüber)', async ({ page }) => {
    await gotoDismissed(page);
    await expect(page.locator('.share-comments__list .comment-rail__thread')).toHaveCount(1);
    const selBottom = await page.evaluate(() => {
      const tn = document.querySelector('[data-bid="b1"]').firstChild;
      const i = tn.textContent.indexOf('im Text');
      const r = document.createRange();
      r.setStart(tn, i); r.setEnd(tn, i + 'im Text'.length);
      const sel = window.getSelection();
      sel.removeAllRanges(); sel.addRange(r);
      return r.getBoundingClientRect().bottom;
    });
    const btn = page.locator('.share-sel-btn');
    await expect(btn).toBeVisible();
    const top = await btn.evaluate(b => b.getBoundingClientRect().top);
    expect(top).toBeGreaterThanOrEqual(selBottom);
    await btn.tap();
    await expect(page.locator('#share-composer')).toBeVisible();
  });
});
