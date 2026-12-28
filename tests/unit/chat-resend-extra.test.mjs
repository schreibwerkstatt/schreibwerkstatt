// chat-base.js#send<L>Message: scheitert ein Senden mit einmaligen Zusatzfeldern
// («Logik prüfen» → mode, Buch-Chat «ganzer Buchtext» → mode/supersedes), trägt der
// erneute Versuch mit demselben Text sie wieder — sonst liefe er als normale Frage.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis.window || {};
Object.assign(globalThis.window, {
  addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
  __app: { t: (k) => `T(${k})`, tRaw: (k) => k, tn: (k, n) => `${k}:${n}`, currentPage: { id: 5 } },
});
globalThis.Alpine = { store: () => ({ jobQueueItems: [], selectedBookId: 1 }) };
const { chatMethods } = await import('../../public/js/chat/chat.js');
const { bookChatMethods } = await import('../../public/js/chat/book-chat.js');

const bodies = [];
let fail = null;
globalThis.fetch = async (url, opts = {}) => {
  const json = (status, body) => ({ clone() { return this; }, ok: status < 400, status, headers: { get: () => 'application/json' }, json: async () => body, text: async () => JSON.stringify(body) });
  if (opts.method === 'POST') {
    bodies.push(JSON.parse(opts.body));
    if (fail === 'net') throw new TypeError('Failed to fetch');
    if (fail === 409) return json(409, { error_code: 'CHAT_JOB_RUNNING' });
    return json(200, { jobId: null });
  }
  if (/\/chat\/session\/\d+/.test(String(url))) return json(200, { id: 7, messages: [] });
  return json(200, []);
};
const card = (methods, props) => ({ ...methods, $app: globalThis.window.__app, $nextTick() {}, $refs: {}, $el: null, ...props });
const pageCard = () => card(chatMethods, { chatSessionId: 7, chatMessages: [], chatSessions: [], chatInput: '', chatLoading: false, chatStatus: '' });
test.beforeEach(() => { bodies.length = 0; fail = null; console.error = () => {}; });

for (const grund of ['net', 409]) {
  test(`Logik prüfen scheitert (${grund}): der zweite Versuch prüft wieder`, async () => {
    const c = pageCard();
    fail = grund;
    await c.askChatQuick('chat.quick.logik', 'logik');
    assert.equal(bodies[0].mode, 'logik');
    assert.equal(c.chatInput, 'T(chat.quick.logik)');
    fail = null;
    await c.sendChatMessage();
    assert.equal(bodies.at(-1).mode, 'logik');
    // Danach ist der Modus verbraucht.
    c.chatInput = 'T(chat.quick.logik)';
    await c.sendChatMessage();
    assert.equal(bodies.at(-1).mode, undefined);
  });
}

test('anderer Text nach dem Fehlschlag ist eine normale Frage', async () => {
  const c = pageCard();
  fail = 'net';
  await c.askChatQuick('chat.quick.logik', 'logik');
  fail = null;
  c.chatInput = 'Etwas anderes';
  await c.sendChatMessage();
  assert.equal(bodies.at(-1).mode, undefined);
});

test('Buch-Chat: erneut fragen mit ganzem Buchtext behält Modus und abgelöste Antwort', async () => {
  const c = card(bookChatMethods, {
    bookChatSessionId: 7, bookChatSessions: [], bookChatInput: '', bookChatLoading: false, bookChatStatus: '',
    bookChatMessages: [{ id: 1, role: 'user', content: 'Wer?' }, { id: 2, role: 'assistant', content: 'X' }],
  });
  fail = 'net';
  await c.retryBookChatQuestion(1, { full: true });
  assert.equal(bodies[0].mode, 'full');
  fail = null;
  await c.sendBookChatMessage();
  assert.equal(bodies.at(-1).mode, 'full');
  assert.equal(bodies.at(-1).supersedes, 2);
});
