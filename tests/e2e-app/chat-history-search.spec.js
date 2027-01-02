// Suche im Verlauf (docs/chats.md#suche-im-verlauf) gegen die ECHTE App: Fragment-
// Include `chat-history-search` in beiden Chat-Karten, verschachtelte Komponente
// `chatHistorySearch` (ruft die Lade-Methode der Karte über den Scope-Merge),
// Sprung zur Treffer-Nachricht + Hervorhebung (chat-base.js `_hitMsgId`).
//
// Die Treffer kommen aus Gesprächen, die hier nicht erzeugbar sind (KI-Jobs): die
// Leserouten (Sessions-Liste, Session, Suche) sind abgefangen; Karte, Templates und
// Methoden laufen echt. Server-Seite der Suche: tests/unit/chat-search.test.js +
// tests/integration/chat-search-route.test.js.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook, jsonResponse } = require('./_helpers/app');

const NOW = new Date().toISOString();

// Langes Gespräch, damit der Sprung zur Treffer-Nachricht messbar ist.
function longSession(sid, hitId) {
  const messages = [];
  for (let i = 0; i < 30; i++) {
    const id = hitId - 20 + i;
    messages.push({ id, role: i % 2 ? 'assistant' : 'user', content: id === hitId ? 'Der Leuchtturm steht im Kapitel 3.' : `Nachricht ${i} `.repeat(12), created_at: NOW });
  }
  return { id: sid, kind: 'book', messages };
}

test('Buch-Chat: Suche zeigt Treffer statt Liste, Klick springt zur Nachricht', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const NEWEST = 880001; const OLD = 880002; const HIT = 990050;

  await page.route(`**/chat/sessions/book/${bookId}`, (route) => route.fulfill(jsonResponse([
    { id: NEWEST, title: 'Neuestes', last_message_at: NOW },
    { id: OLD, title: 'Altes Gespräch', last_message_at: NOW },
  ])));
  await page.route(`**/chat/session/${NEWEST}`, (route) => route.fulfill(jsonResponse({ id: NEWEST, kind: 'book', messages: [] })));
  await page.route(`**/chat/session/${OLD}`, (route) => route.fulfill(jsonResponse(longSession(OLD, HIT))));
  await page.route('**/jobs/active?type=book-chat*', (route) => route.fulfill(jsonResponse({ jobId: null })));
  const searches = [];
  await page.route(`**/chat/search/${bookId}?*`, (route) => {
    searches.push(new URL(route.request().url()).searchParams);
    return route.fulfill(jsonResponse({
      semantic: true, semanticError: false, pending: 3, indexing: true,
      hits: [{ message_id: HIT, round_id: HIT + 1, session_id: OLD, kind: 'book', page_id: null, page_name: null,
        title: 'Altes Gespräch', created_at: NOW, snippet: 'Der <mark>Leuchtturm</mark> steht &lt;b&gt;', match: 'both' }],
    }));
  });

  await page.evaluate(() => window.__app.toggleBookChatCard());
  const card = page.locator('#book-chat-card');
  await expect(card).toBeVisible();
  await expect(card.locator('.chat-session-item:not(.chat-hist-hit)')).toHaveCount(2);
  await expect(card.locator('.chat-hist-search .tabs')).toBeHidden(); // Umschalter nur im Abschnitts-Chat

  await card.locator('.chat-hist-search input').fill('Leuchtturm');
  const hit = card.locator('.chat-hist-hit');
  await expect(hit).toHaveCount(1);
  expect(searches[0].get('kind')).toBe('book');
  expect(searches[0].has('page_id')).toBe(false);
  await expect(hit.locator('mark')).toHaveText('Leuchtturm');
  await expect(hit.locator('.chat-hist-hit-snippet')).toContainText('<b>'); // escaped, kein Markup
  await expect(hit.locator('.chat-hist-match--both')).toHaveCount(1);
  await expect(card.locator('.chat-hist-results .card-hint')).toBeVisible(); // Index läuft noch
  await expect(card.locator('.chat-session-item:not(.chat-hist-hit)').first()).toBeHidden();

  await hit.click();
  const target = card.locator(`.chat-msg[data-msg-id="${HIT}"]`);
  await expect(target).toHaveClass(/chat-msg--hit/);
  await expect(card.locator('.chat-msg--hit')).toHaveCount(1);
  // Die Treffer-Nachricht liegt im sichtbaren Bereich des Verlaufs, nicht am Ende.
  const inView = await page.evaluate((id) => {
    const box = document.getElementById('book-chat-messages');
    const el = box.querySelector(`[data-msg-id="${id}"]`);
    const b = box.getBoundingClientRect(); const r = el.getBoundingClientRect();
    return r.bottom > b.top && r.top < b.bottom && box.scrollTop + box.clientHeight < box.scrollHeight - 5;
  }, HIT);
  expect(inView).toBe(true);

  // Esc leert die Suche, die Liste ist wieder da.
  await card.locator('.chat-hist-search input').press('Escape');
  await expect(card.locator('.chat-session-item:not(.chat-hist-hit)')).toHaveCount(2);
});

test('Abschnitts-Chat: Umschalter Abschnitt/Buch steuert page_id', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const pageId = await page.evaluate(async () => {
    const p = window.Alpine.store('nav').pages[0];
    await window.__app.selectPage(p);
    return p.id;
  });
  await page.route(`**/chat/sessions/${pageId}`, (route) => route.fulfill(jsonResponse([{ id: 880101, title: 'Hier', last_message_at: NOW }])));
  await page.route('**/chat/session/880101', (route) => route.fulfill(jsonResponse({ id: 880101, kind: 'page', page_id: pageId, messages: [] })));
  await page.route('**/jobs/active?type=chat*', (route) => route.fulfill(jsonResponse({ jobId: null })));
  const searches = [];
  await page.route(`**/chat/search/${bookId}?*`, (route) => {
    searches.push(new URL(route.request().url()).searchParams);
    return route.fulfill(jsonResponse({ semantic: false, semanticError: false, pending: 0, indexing: false, hits: [] }));
  });

  await page.evaluate(() => window.__app.toggleChatCard());
  const card = page.locator('#chat-card');
  await expect(card).toBeVisible();
  // Erst tippen, wenn die Liste steht: davor ist das Suchfeld noch nicht an Alpine gebunden.
  await expect(card.locator('.chat-session-item:not(.chat-hist-hit)')).toHaveCount(1);
  await card.locator('.chat-hist-search input').fill('Lena');
  await expect(card.locator('.chat-hist-results .muted-msg')).toBeVisible();
  expect(searches.at(-1).get('kind')).toBe('page');
  expect(searches.at(-1).get('page_id')).toBe(String(pageId));

  await card.locator('.chat-hist-search .tabs .tabs-btn').nth(1).click();
  await expect.poll(() => searches.length).toBe(2);
  expect(searches.at(-1).has('page_id')).toBe(false);
});

// ── Ruhiges Layout während der Suche ─────────────────────────────────────────
// Langsame Suche (Bedeutungssuche), lange URL im Treffer, je Bild gemessen.
const LONG_URL = 'https://www.example.org/' + 'pfad-ohne-umbruch'.repeat(12);
const rows = (n) => Array.from({ length: n }, (_, i) => ({ id: 880200 + i, title: `Gespräch ${i}`, last_message_at: NOW }));

async function routeSlowSearch(page, bookId, kind, sessions, hits) {
  await page.route(`**/chat/sessions/${kind}/${bookId}`, (route) => route.fulfill(jsonResponse(rows(sessions))));
  await page.route('**/chat/session/8802*', (route) => route.fulfill(jsonResponse({ id: 880200, kind, messages: [] })));
  await page.route('**/jobs/active?type=*', (route) => route.fulfill(jsonResponse({ jobId: null })));
  await page.route(`**/chat/search/${bookId}?*`, async (route) => {
    await new Promise((r) => setTimeout(r, 700));
    await route.fulfill(jsonResponse({ semantic: true, semanticError: false, pending: 0, indexing: false,
      hits: Array.from({ length: hits }, (_, i) => ({ message_id: 990200 + i, round_id: i, session_id: 880200 + i, kind, page_id: null,
        title: `Treffer ${i}`, created_at: NOW, snippet: `Die <mark>Trennung</mark> ${LONG_URL}`, match: 'both' })) })).catch(() => {});
  });
}

// Je Bild: Überlauf und Höhe der Sektion, Oberkante des Suchfelds, Scroll der Seite.
async function recordFrames(section) {
  await section.evaluate((sec) => {
    const input = sec.querySelector('.chat-hist-search input');
    window.__histFrames = [];
    const tick = () => {
      if (!window.__histFrames) return;
      window.__histFrames.push({ overX: sec.scrollWidth - sec.clientWidth, h: sec.offsetHeight, top: Math.round(input.getBoundingClientRect().top), y: Math.round(window.scrollY),
        skeleton: !!sec.querySelector('.entity-skeleton')?.offsetHeight });
      requestAnimationFrame(tick);
    };
    tick();
  });
}
const takeFrames = (page) => page.evaluate(() => { const f = window.__histFrames; window.__histFrames = null; return f; });
const distinct = (frames, key) => [...new Set(frames.map((f) => f[key]))];

test('Recherche-Chat (Leiste): Suche flackert nicht und verschiebt das Suchfeld nicht', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1100 });
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await routeSlowSearch(page, bookId, 'research', 30, 12);
  await page.evaluate((id) => { window.Alpine.store('config').researchChatEnabled = true; location.hash = `#book/${id}/recherche`; }, bookId);
  await page.locator('#recherche-card .card-header-aside button[aria-pressed]').first().click();
  const section = page.locator('#research-chat-card .chat-history');
  await expect(section.locator('.chat-session-item:not(.chat-hist-hit)')).toHaveCount(5);
  // Einblenden der Karte (cardFadeIn verschiebt sie) abwarten, sonst misst der Test das mit.
  await page.locator('#research-chat-card').evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));

  await recordFrames(section);
  await section.locator('.chat-hist-search input').pressSequentially('trennung', { delay: 30 });
  await expect(section.locator('.chat-hist-hit')).toHaveCount(12);
  const frames = await takeFrames(page);
  expect(distinct(frames, 'overX')).toEqual([0]);
  expect(distinct(frames, 'h')).toHaveLength(1);
  expect(distinct(frames, 'top')).toHaveLength(1);
  expect(distinct(frames, 'skeleton')).toEqual([false, true]); // stand bis zu den Treffern
  await expect(section.locator('.entity-skeleton')).toBeHidden();

  // Verfeinern: die alten Treffer bleiben stehen, bis die neuen da sind.
  await section.locator('.chat-hist-search input').pressSequentially('en');
  await expect(section.locator('.chat-hist-results--stale .chat-hist-hit')).toHaveCount(12);
  await expect(section.locator('.entity-skeleton')).toBeHidden();
  await expect(section.locator('.chat-hist-results--stale')).toHaveCount(0);

  // Leeren: Liste zurück, gehaltene Höhe gelöst.
  await section.locator('.chat-hist-search input').press('Escape');
  await expect(section.locator('.chat-session-item:not(.chat-hist-hit)').first()).toBeVisible();
  await expect(section).not.toHaveClass(/chat-hist-active/);
});

test('Buch-Chat (ohne Leiste): Seite scrollt beim Suchen nicht hoch, erster Treffer ist im Bild', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  await routeSlowSearch(page, bookId, 'book', 30, 12);
  await page.evaluate(() => window.__app.toggleBookChatCard());
  const section = page.locator('#book-chat-card .chat-history');
  await expect(section.locator('.chat-session-item:not(.chat-hist-hit)')).toHaveCount(5);
  // Bis die Karte fertig eingeblendet ist, ist die Seite evtl. noch nicht scrollbar.
  await expect.poll(() => section.evaluate((el) => {
    window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 200);
    return window.scrollY;
  })).toBeGreaterThan(0);
  const before = await page.evaluate(() => Math.round(window.scrollY));

  await recordFrames(section);
  await section.locator('.chat-hist-search input').pressSequentially('trennung', { delay: 30 });
  await expect(section.locator('.chat-hist-hit')).toHaveCount(12);
  await expect(section.locator('.chat-hist-hit').first()).toBeInViewport({ ratio: 1 });
  const frames = await takeFrames(page);
  expect(distinct(frames, 'y')).toEqual([before]);
  expect(Math.max(...distinct(frames, 'overX'))).toBe(0);
});

test('Leistenpaar mit vielen Gesprächen: Gespräch und Eingabe im Bild, Liste darunter in Schritten', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await bootApp(page);
  await selectSeededBook(page);
  const pageId = await page.evaluate(async () => {
    const p = window.Alpine.store('nav').pages[0];
    await window.__app.selectPage(p);
    return p.id;
  });
  await page.route(`**/chat/sessions/${pageId}`, (route) => route.fulfill(jsonResponse(rows(12))));
  await page.route('**/chat/session/8802*', (route) => route.fulfill(jsonResponse({ ...longSession(880200, 990050), kind: 'page', page_id: pageId })));
  await page.route('**/jobs/active?type=chat*', (route) => route.fulfill(jsonResponse({ jobId: null })));
  await page.evaluate(async () => { await window.__app.toggleIdeenCard(); await window.__app.toggleChatCard(); });
  const card = page.locator('#chat-card');
  const items = card.locator('.chat-session-item');
  await expect(items).toHaveCount(5);
  await expect(card.locator('.chat-msg')).toHaveCount(30);
  const geo = () => card.evaluate((c) => {
    for (const a of document.getAnimations()) if (!a.animationName && !a.transitionProperty) a.finish();
    const r = (s) => c.querySelector(s).getBoundingClientRect();
    return { msgs: r('#chat-messages').height, input: r('.chat-input').bottom, title: r('.chat-history-title').bottom, card: c.getBoundingClientRect().bottom, top: c.scrollTop };
  });
  const before = await geo();
  expect(before.msgs, 'Gespräch lesbar').toBeGreaterThanOrEqual(110);
  expect(before.input, 'Eingabe im Bild').toBeLessThanOrEqual(before.card);
  expect(before.title, 'Überschrift der Liste lugt hervor').toBeLessThanOrEqual(before.card);

  const more = card.locator('.list-window-more');
  await expect(more).toContainText('5');
  await more.click();
  await expect(items).toHaveCount(10);
  await expect(more).toContainText('2');
  await more.click();
  await expect(items).toHaveCount(12);
  await expect(more).toBeHidden();
  expect((await geo()).msgs, 'die längere Liste drückt das Gespräch nicht').toBe(before.msgs);

  // Gewählt: die Leiste zeigt wieder das Gespräch.
  await items.last().click();
  await expect.poll(async () => (await geo()).top).toBe(0);
});
