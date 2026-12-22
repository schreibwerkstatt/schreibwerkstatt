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

// Text `sub` im Absatz b1 markieren (erstes Vorkommen ab `from`).
const selectInB1 = (page, sub, from = 0) => page.evaluate(([s, f]) => {
  const tn = document.querySelector('[data-bid="b1"]').firstChild;
  const i = tn.textContent.indexOf(s, f);
  const r = document.createRange();
  r.setStart(tn, i); r.setEnd(tn, i + s.length);
  const sel = window.getSelection();
  sel.removeAllRanges(); sel.addRange(r);
}, [sub, from]);
// Mitte eines Worts im Absatz b1 (Viewport-Koordinaten) für einen echten Klick.
const pointInB1 = (page, sub) => page.evaluate((s) => {
  const tn = document.querySelector('[data-bid="b1"]').firstChild;
  const i = tn.textContent.indexOf(s);
  const r = document.createRange();
  r.setStart(tn, i); r.setEnd(tn, i + s.length);
  const b = r.getBoundingClientRect();
  return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
}, sub);

test('Klick auf die Stelle eines erledigten Threads wählt ihn nicht (keine Markierung)', async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 900 });
  const done = { ...ROOT, resolved: true };
  await gotoDismissed(page, { fn: (c) => { window.__mockThreads = { comments: [c] }; }, arg: done });
  await expect(page.locator('.share-comments__list .share-thread')).toHaveCount(1);
  const pt = await pointInB1(page, 'passage');
  await page.mouse.click(pt.x, pt.y);
  await page.waitForTimeout(100);
  await expect(page.locator('.share-comments__list .comment-rail__thread--selected')).toHaveCount(0);
});

test('Überlappende Stellen: Klick wählt den offenen Thread, nicht den erledigten davor', async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 900 });
  const done = { ...ROOT, id: 20, resolved: true, anchor: { bid: 'b1', quote: 'die anchored passage im Text', start: 0, end: 0 } };
  const open = { ...ROOT, id: 21, created_at: '2026-06-21T10:00:00Z', anchor: { bid: 'b1', quote: 'passage', start: 0, end: 0 } };
  await gotoDismissed(page, { fn: (c) => { window.__mockThreads = { comments: c }; }, arg: [done, open] });
  await expect(page.locator('.share-comments__list .share-thread')).toHaveCount(2);
  const pt = await pointInB1(page, 'passage');
  await page.mouse.click(pt.x, pt.y);
  await expect(page.locator('.share-comments__list .share-thread[data-comment-id="21"]')).toHaveClass(/comment-rail__thread--selected/);
  await expect(page.locator('.share-comments__list .share-thread[data-comment-id="20"]')).not.toHaveClass(/comment-rail__thread--selected/);
});

test('locateRange: Offsets veraltet → Vorkommen nahe der alten Position, nicht das erste', async ({ page }) => {
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  const start = await page.evaluate(async () => {
    const { locateRange, textOffsetOf } = await import('/public/js/share-anchor.js');
    const root = document.createElement('div');
    root.innerHTML = '<p data-bid="x">Er sagte ja. Sie sagte ja. Dann sagten alle ja.</p>';
    document.body.appendChild(root);
    // Gespeichert an Offset 22 ("ja" im zweiten Satz); davor kam ein Zeichen dazu.
    const r = locateRange(root, { bid: 'x', quote: 'ja', start: 22, end: 24 });
    return textOffsetOf(root.firstChild, r.startContainer) + r.startOffset;
  });
  expect(start).toBe(23);
});

test('Live-Poll läuft weiter, wenn eine offene Bearbeitung nicht fokussiert ist', async ({ page }) => {
  await page.clock.install();
  const own = { ...ROOT, id: 7, mine: true, body: 'Mein Text', anchor: null };
  await gotoDismissed(page, { fn: (c) => { window.__mockThreads = { comments: [c] }; }, arg: own });
  const card = page.locator('.share-general__list .share-thread[data-comment-id="7"]');
  await card.hover();
  await card.locator('.share-thread__action', { hasText: /^edit$/ }).click();
  await expect(card.locator('.share-thread__edit textarea')).toBeFocused();
  await page.evaluate(() => document.activeElement.blur());
  await setThreads(page, [own, { id: 8, parent_id: 7, body: 'Autor antwortet', created_at: '2026-06-23T10:00:00Z',
    name: null, mine: false, is_author: true, resolved: false }]);
  await page.clock.runFor(11000);
  await expect(card.locator('.comment-rail__comment--reply')).toHaveCount(1);
  // Die Bearbeitung hat das Re-Render überlebt.
  await expect(card.locator('.share-thread__edit textarea')).toHaveValue('Mein Text');
});

test('Fokus bleibt nach Erledigen auf dem Knopf, obwohl seine Beschriftung kippt', async ({ page }) => {
  const own = { ...ROOT, id: 7, mine: true, anchor: null };
  await gotoDismissed(page, { fn: (c) => { window.__mockThreads = { comments: [c] }; }, arg: own });
  const card = page.locator('.share-general__list .share-thread[data-comment-id="7"]');
  const toggle = card.locator('[data-role="resolve"]');
  await expect(toggle).toHaveText('mark_done');
  await setThreads(page, [{ ...own, resolved: true }]);
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveText('reopen');
  await expect(toggle).toBeFocused();
});

test('Dialog holt den Fokus zurück, wenn er ausserhalb landet', async ({ page }) => {
  await gotoDismissed(page);
  await expect(page.locator('.share-comments__list .share-thread')).toHaveCount(1);
  await selectInB1(page, 'im Text');
  await page.locator('.share-sel-btn').click();
  await expect(page.locator('#share-composer textarea')).toBeFocused();
  await page.evaluate(() => document.querySelector('.share-menu__trigger').focus());
  const inside = await page.evaluate(() => !!document.activeElement.closest('#share-composer'));
  expect(inside).toBe(true);
});

test('410 beim Senden blendet das Kommentieren sofort aus, ohne auf den Poll zu warten', async ({ page }) => {
  await page.clock.install();
  await gotoDismissed(page, { fn: () => { window.__postResponse = { status: 410, body: { error_code: 'GONE' } }; } });
  const thread = page.locator('.share-comments__list .comment-rail__thread');
  await thread.locator('.share-thread__reply-toggle').click();
  await thread.locator('.comment-rail__textarea').fill('Antwort');
  await thread.locator('.comment-rail__reply button[type="submit"]').click();
  await expect(page.locator('body')).toHaveClass(/share-link-gone/);
  await expect(page.locator('.share-gone-banner')).toHaveCount(1);
});

test('Composer: Entwürfe je Stelle, auch nach dem Neuladen', async ({ page }) => {
  await gotoDismissed(page);
  await expect(page.locator('.share-comments__list .share-thread')).toHaveCount(1);
  const ta = page.locator('#share-composer textarea');
  await selectInB1(page, 'im Text');
  await page.locator('.share-sel-btn').click();
  await ta.fill('Zu «im Text»');
  await page.keyboard.press('Escape');
  await selectInB1(page, 'noch etwas');
  await page.locator('.share-sel-btn').click();
  await ta.fill('Zu «noch etwas»');
  await page.keyboard.press('Escape');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('.share-comments__list .share-thread')).toHaveCount(1);
  await selectInB1(page, 'im Text');
  await page.locator('.share-sel-btn').click();
  await expect(ta).toHaveValue('Zu «im Text»');
  await page.locator('#share-composer .share-composer__submit').click();
  await expect(page.locator('#share-composer')).toHaveCount(0);
  await selectInB1(page, 'noch etwas');
  await page.locator('.share-sel-btn').click();
  await expect(ta).toHaveValue('Zu «noch etwas»');
  // Gesendet → Entwurf weg, der andere bleibt.
  const stored = await page.evaluate(() => JSON.parse(sessionStorage.getItem('sw_share_drafts_composer_TESTTOKEN')));
  expect(stored.map(([k]) => k)).toEqual([expect.stringMatching(/^b1:/)]);
  expect(stored[0][1].text).toBe('Zu «noch etwas»');
});

test('Antwort-Entwurf überlebt das Neuladen, Senden löscht ihn', async ({ page }) => {
  await gotoDismissed(page);
  const thread = page.locator('.share-comments__list .comment-rail__thread');
  await thread.locator('.share-thread__reply-toggle').click();
  await thread.locator('.comment-rail__textarea').fill('Halbe Antwort');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(thread.locator('.comment-rail__textarea')).toHaveValue('Halbe Antwort');
  await thread.locator('.comment-rail__reply button[type="submit"]').click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('sw_share_drafts_reply_TESTTOKEN'))).toBe(null);
});

test('Name mit $-Mustern erscheint wörtlich im Identitäts-Chip', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('sw_share_reader_name', "A$&B$'C");
    // i18n mit Platzhalter einsetzen, bevor das (deferred) Modul die Config liest.
    new MutationObserver((_, obs) => {
      const cfg = document.getElementById('share-config');
      if (!cfg) return;
      cfg.textContent = JSON.stringify({ token: 'TESTTOKEN', i18n: { comment_as: 'Als {name}' } });
      obs.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.locator('.share-menu__trigger').click();
  await expect(page.locator('.share-identity-bar__as')).toHaveText("Als A$&B$'C");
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
