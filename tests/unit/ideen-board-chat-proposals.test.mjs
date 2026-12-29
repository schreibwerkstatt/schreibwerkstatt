// Ideen-Board, Bereich «Aus Chats» (ideen-board/chat-proposals.js) und der Sprung
// ins Gespräch (chat/chat-jump.js + chat-live.js#_take<L>Jump).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeChatMethods } from '../../public/js/chat/chat-base.js';

const bus = new EventTarget();
let calls, respond;
const app = {
  t: (k) => k, formatDate: (d) => d, canEdit: () => true, tokEsts: {}, ideenCounts: {},
};
globalThis.window = {
  __app: app,
  addEventListener: (...a) => bus.addEventListener(...a),
  dispatchEvent: (e) => bus.dispatchEvent(e),
};
globalThis.document = { getElementById: () => null };
globalThis.setInterval = () => 1;
globalThis.clearInterval = () => {};
globalThis.Alpine = window.Alpine = { store: (n) => (n === 'nav' ? { selectedBookId: '7' } : { researchChatEnabled: false }) };
globalThis.fetch = async (url, opts = {}) => {
  calls.push({ url: String(url), method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null });
  const body = respond(String(url), opts);
  return { ok: true, status: 200, json: async () => body, clone: () => ({ json: async () => body }) };
};

const { ideenBoardChatProposals } = await import('../../public/js/book/ideen-board/chat-proposals.js');
const { openChatMessage } = await import('../../public/js/chat/chat-jump.js');

const row = (over) => ({
  message_id: 10, index: 0, session_id: 5, kind: 'book', session_page_id: null, created_at: '2026-12-20',
  recent: true, content: 'Datum prüfen', begruendung: '', page_id: null, chapter_id: null, ...over,
});
const board = (items) => {
  calls = [];
  respond = (url, o) => (url.startsWith('/ideen/chat-proposals/open') ? { recent_days: 30, items }
    : url === '/ideen' ? { id: 99, page_id: null, chapter_id: null }
    : { ok: true, proposal: { ...(o.body ? JSON.parse(o.body) : {}) } });
  return { chatProposals: [], chatProposalsOlder: false, ideenChatMessages: [], reloads: 0,
    ...ideenBoardChatProposals, async loadBoard() { this.reloads++; } };
};

test('Ältere erst auf Wunsch, Zähler nur jüngste', async () => {
  const b = board([row({}), row({ message_id: 9, recent: false })]);
  await b.loadChatProposals();
  assert.equal(b.shownChatProposals().length, 1);
  assert.equal(b.olderChatProposalCount(), 1);
  b.chatProposalsOlder = true;
  assert.equal(b.shownChatProposals().length, 2);
});

test('Festhalten legt die Idee am Ort an, mit Herkunft und echtem Index', async () => {
  const b = board([row({ index: 2, chapter_id: 3 })]);
  await b.loadChatProposals();
  await b.captureChatProposal(b.chatProposals[0]);
  const post = calls.find(c => c.url === '/ideen');
  assert.deepEqual(post.body, { book_id: 7, content: 'Datum prüfen', chapter_id: 3, source: { kind: 'chat_book', ref: 'msg:10:2' } });
  const patch = calls.find(c => c.url === '/ideen/chat-proposal');
  assert.equal(patch.body.message_id, 10);
  assert.equal(patch.body.index, 2);
});

test('Im Ideen-Chat daneben erledigt: Zeile fällt weg', async () => {
  const b = board([row({ kind: 'ideen' })]);
  await b.loadChatProposals();
  assert.equal(b.openChatProposals().length, 1);
  b.ideenChatMessages = [{ id: 10, context_info: { proposals: [{ type: 'idee_create', fields: {}, status: 'discarded' }] } }];
  assert.equal(b.openChatProposals().length, 0);
});

test('Recherche-Gespräch nur öffnen, wenn der Chat verfügbar ist', () => {
  const b = board([]);
  assert.equal(b.canOpenChatProposal({ row: { kind: 'research' } }), false);
  assert.equal(b.canOpenChatProposal({ row: { kind: 'book' } }), true);
});

// ── Sprung ────────────────────────────────────────────────────────────────
function chat(t) {
  calls = [];
  respond = (url) => (url.startsWith('/chat/sessions') ? [{ id: 8 }, { id: 5 }]
    : url.startsWith('/jobs/active') ? { jobId: null }
    : url.startsWith('/chat/session/') ? { id: Number(url.split('/').pop()), messages: [{ id: 10, role: 'assistant', content: 'x' }] } : {});
  const abort = new AbortController();
  t.after(() => abort.abort());
  const c = {
    sess: [], msgs: [], sid: null, input: '', load: false, run: null, status: '', timer: null, $nextTick: (fn) => fn(),
    ...makeChatMethods({
      label: 'BookChat', cardFlag: 'showBookChatCard', activeJobType: 'book-chat', scrollElId: 'x',
      props: { sessions: 'sess', messages: 'msgs', sessionId: 'sid', input: 'input', loading: 'load', runningSessionId: 'run', status: 'status', pollTimer: 'timer' },
      canOpen: () => true, sessionsUrl: () => '/chat/sessions/book/7',
    }),
  };
  c._bindBookChatLive(abort.signal);
  return c;
}
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(r => setImmediate(r)); };

test('Sprung: Karte zu — Öffnen und Event laden zusammen genau das eine Gespräch', async (t) => {
  const c = chat(t);
  app.showBookChatCard = false;
  app.toggleBookChatCard = async () => { app.showBookChatCard = true; c._onVisibleBookChat(); };
  assert.equal(await openChatMessage({ kind: 'book', sessionId: 5, messageId: 10 }), true);
  await settle();
  assert.equal(c.sid, 5);
  assert.equal(c._hitMsgId, 10);
  assert.deepEqual(calls.filter(x => x.url.startsWith('/chat/session/')).map(x => x.url), ['/chat/session/5']);
});

test('Sprung: Karte schon offen', async (t) => {
  const c = chat(t);
  app.showBookChatCard = true;
  await openChatMessage({ kind: 'book', sessionId: 5, messageId: 10 });
  await settle();
  assert.equal(c.sid, 5);
});

test('Sprung: Öffnen abgelehnt — der Wunsch zündet später nicht', async (t) => {
  const c = chat(t);
  app.showBookChatCard = false;
  app.toggleBookChatCard = async () => {};
  assert.equal(await openChatMessage({ kind: 'book', sessionId: 5, messageId: 10 }), false);
  await c._onVisibleBookChat();
  assert.equal(c.sid, 8);
});

test('Sprung: Abschnitt nicht erreichbar — nichts öffnen', async () => {
  let toggled = false;
  Object.assign(app, { currentPage: null, gotoPageById: async () => {}, toggleChatCard: async () => { toggled = true; } });
  assert.equal(await openChatMessage({ kind: 'page', sessionId: 5, messageId: 10, pageId: 1 }), false);
  assert.equal(toggled, false);
});
