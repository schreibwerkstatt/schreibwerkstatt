// Chat-Abgleich mit anderen Tabs/Geräten (chat-live.js, alle fünf Chats):
// Folgefrage und Antwort von anderswo erscheinen im offenen Gespräch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeChatMethods } from '../../public/js/chat/chat-base.js';

const bus = new EventTarget();
globalThis.window = {
  __app: { t: (k) => k, showXCard: true },
  addEventListener: (...a) => bus.addEventListener(...a),
  dispatchEvent: (e) => bus.dispatchEvent(e),
};
globalThis.document = { getElementById: () => null };
globalThis.setInterval = () => 1;
globalThis.clearInterval = () => {};

let messages, activeJob, calls;
globalThis.fetch = async (url) => {
  calls.push(String(url));
  const body = url.startsWith('/chat/sessions') ? [{ id: 5 }]
    : url.startsWith('/jobs/active') ? { jobId: activeJob }
    : url.startsWith('/chat/session/') ? { id: 5, messages: messages.map(m => ({ ...m })) } : {};
  return { ok: true, status: 200, json: async () => body, clone: () => ({ json: async () => body }) };
};

const OLD = [{ id: 1, role: 'user', content: 'a' }, { id: 2, role: 'assistant', content: 'b' }];
const NEW = [...OLD, { id: 3, role: 'user', content: 'c' }, { id: 4, role: 'assistant', content: 'd' }];

function setup(t) {
  calls = []; activeJob = null; messages = NEW;
  window.__app.showXCard = true;
  const abort = new AbortController();
  t.after(() => abort.abort());
  const c = {
    sess: [], msgs: OLD.map(m => ({ ...m })), sid: 5, input: 'Entwurf', load: false, run: null, status: '', timer: null,
    $nextTick: (fn) => fn(),
    ...makeChatMethods({
      label: 'BookChat', cardFlag: 'showXCard', activeJobType: 'book-chat', scrollElId: 'x',
      props: { sessions: 'sess', messages: 'msgs', sessionId: 'sid', input: 'input', loading: 'load', runningSessionId: 'run', status: 'status', pollTimer: 'timer' },
      canOpen: () => true, sessionsUrl: () => '/chat/sessions/book/7',
    }),
  };
  c._bindBookChatLive(abort.signal);
  return c;
}
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(r => setImmediate(r)); };
const fire = async (type, detail) => { window.dispatchEvent(new CustomEvent(type, { detail })); await settle(); };
const meta = () => fire('book-meta:changed', { bookId: 7, kinds: ['chat'] });
const ids = (c) => c.msgs.map(m => m.id);

test('Folgefrage und Antwort von anderswo erscheinen, der Entwurf bleibt', async (t) => {
  const c = setup(t);
  await meta();
  assert.deepEqual(ids(c), [1, 2, 3, 4]);
  assert.equal(c.input, 'Entwurf');
});

test('Lauf von anderswo wird verfolgt', async (t) => {
  const c = setup(t);
  messages = NEW.slice(0, 3); activeJob = 'j1';
  await meta();
  assert.deepEqual(ids(c), [1, 2, 3]);
  assert.equal(c.isBookChatSessionRunning(5), true);
});

test('Job-Ende dieser Session lädt nach; anderer Chat-Typ nicht', async (t) => {
  const c = setup(t);
  await fire('job:finished', { type: 'plot-chat', dedupId: 5 });
  assert.equal(calls.length, 0);
  await fire('job:finished', { type: 'book-chat', dedupId: '5' });
  assert.deepEqual(ids(c), [1, 2, 3, 4]);
});

test('unveränderter Stand: Nachrichten nicht neu zugewiesen', async (t) => {
  const c = setup(t);
  messages = OLD;
  const before = c.msgs;
  await meta();
  assert.equal(c.msgs, before);
});

test('nicht gesendete Nachricht und laufendes Senden bleiben unberührt', async (t) => {
  const c = setup(t);
  c.msgs.push({ id: null, role: 'user', content: 'x', sendError: true });
  await meta();
  assert.equal(c.msgs.length, 3);
  c.msgs.pop();
  c.load = true;
  await meta();
  assert.equal(c.msgs.length, 2);
});

test('anderer Bereich oder unsichtbare Karte: kein Request', async (t) => {
  setup(t);
  await fire('book-meta:changed', { kinds: ['ideen'] });
  window.__app.showXCard = false;
  await meta();
  assert.equal(calls.length, 0);
});

test('erneutes Öffnen gleicht das gemerkte Gespräch ab', async (t) => {
  const c = setup(t);
  await c._onVisibleBookChat();
  assert.deepEqual(ids(c), [1, 2, 3, 4]);
});

test('alle fünf Chats sind angebunden', () => {
  const src = (p) => readFileSync(new URL(`../../public/js/${p}`, import.meta.url), 'utf8');
  for (const [chat, card, label] of [
    ['chat', 'chat', 'Chat'], ['book-chat', 'book-chat', 'BookChat'], ['research-chat', 'recherche', 'ResearchChat'],
    ['plot-chat', 'plot', 'PlotChat'], ['ideen-chat', 'ideen-board', 'IdeenChat'],
  ]) {
    assert.match(src(`chat/${chat}.js`), /cardFlag: 'show\w+Card'/, chat);
    assert.ok(src(`cards/${card}-card.js`).includes(`_bind${label}Live(this._lifecycle.signal)`), card);
  }
});
