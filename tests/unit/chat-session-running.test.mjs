// Tests für chat-base.js (makeChatMethods) — geteilte Basis von Seiten-,
// Buch- und Recherche-Chat.
//
// Gegenstand ist die Trennung „Lauf gehört einer Session, nicht der Karte":
//   - Senden trägt das Gespräch sofort in die Historie ein (der Server hat die
//     User-Nachricht bereits persistiert; die Liste führt nur Sessions MIT
//     Nachrichten, ohne Refresh fehlt der laufende Chat also ganz).
//   - is<L>SessionRunning ist wahr für genau die Session des laufenden Jobs.
//   - Wechselt der User während des Laufs in ein früheres Gespräch, zeigt dort
//     nichts mehr „wird bearbeitet", und das Job-Ende zieht ihn nicht zurück.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeChatMethods } from '../../public/js/chat/chat-base.js';

// ── Stubs ────────────────────────────────────────────────────────────────────
globalThis.window = globalThis.window || {};
globalThis.window.__app = { t: (k, p) => (p ? `${k}:${JSON.stringify(p)}` : k) };

const lsStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
  setItem: (k, v) => { lsStore.set(k, String(v)); },
  removeItem: (k) => { lsStore.delete(k); },
};

// setInterval/clearInterval so ersetzen, dass der Test den Poll-Tick selbst
// auslöst — echte Timer wären hier nur Wartezeit.
let tick = null;
globalThis.setInterval = (fn) => { tick = fn; return 1; };
globalThis.clearInterval = () => { tick = null; };

let routes = new Map();
let calls = [];
globalThis.fetch = async (url, opts) => {
  const key = String(url);
  calls.push({ url: key, method: opts?.method || 'GET', body: opts?.body });
  // Der Active-Job-Check läuft bei jedem Session-Load mit; ohne Stub wäre er
  // nur 404-Rauschen im Testlauf.
  // Methodenspezifische Route (`'DELETE /chat/session/55'`) vor der URL-Route;
  // `{ __status, __body }` simuliert eine Fehlerantwort, `{ __wait }` hält die
  // Antwort bis zum Auflösen des Promises zurück.
  const mkey = `${opts?.method || 'GET'} ${key}`;
  let body = routes.has(mkey) ? routes.get(mkey)
    : routes.has(key) ? routes.get(key)
    : key.startsWith('/jobs/active') ? { jobId: null }
    : null;
  if (body && body.__wait) { await body.__wait; body = body.__then; }
  if (body && body.__status) {
    const b = body.__body || {};
    return { ok: false, status: body.__status, clone: () => ({ json: async () => b }), json: async () => b };
  }
  if (body === null) return { ok: false, status: 404, clone: () => ({ json: async () => ({}) }), json: async () => ({}) };
  return { ok: true, status: 200, clone: () => ({ json: async () => body }), json: async () => body };
};

const SESSIONS_URL = '/chat/sessions/7';

function makeCard(extra = {}) {
  const methods = makeChatMethods({
    label: 'Chat',
    props: {
      sessions: 'chatSessions',
      messages: 'chatMessages',
      sessionId: 'chatSessionId',
      input: 'chatInput',
      loading: 'chatLoading',
      runningSessionId: 'chatRunningSessionId',
      status: 'chatStatus',
      progress: 'chatProgress',
      pollTimer: '_chatPollTimer',
    },
    scrollElId: 'chat-messages',
    activeJobType: 'chat',
    canOpen: () => true,
    sessionsUrl: () => SESSIONS_URL,
    newSessionUrl: '/chat/session',
    newSessionBody: () => ({}),
    sendUrl: '/jobs/chat',
    ...extra,
  });
  return {
    chatSessions: [],
    chatMessages: [],
    chatSessionId: null,
    chatInput: '',
    chatLoading: false,
    chatRunningSessionId: null,
    chatStatus: '',
    chatProgress: 0,
    _chatPollTimer: null,
    $nextTick: (fn) => fn(),
    ...methods,
  };
}

function reset() {
  calls = [];
  routes = new Map();
  tick = null;
  lsStore.clear();
  globalThis.document = { getElementById: () => null };
}

// Einen Poll-Tick fahren und die dadurch ausgelösten Promises abarbeiten.
async function pollTick() {
  const fn = tick;
  assert.ok(fn, 'Poller läuft nicht');
  await fn();
  await new Promise((r) => setImmediate(r));
}

test('Senden trägt das laufende Gespräch sofort in die Historie ein', async () => {
  reset();
  const c = makeCard();
  c.chatSessionId = 100;
  c.chatInput = 'Frage';
  routes.set('/jobs/chat', { jobId: 'job-1' });
  routes.set(SESSIONS_URL, [{ id: 100, preview: 'Frage', last_message_at: 'x' }]);

  await c.sendChatMessage();

  assert.equal(c.chatSessions.length, 1, 'Historie kennt das abgefeuerte Gespräch');
  assert.equal(c.chatSessions[0].id, 100);
  assert.ok(calls.some((x) => x.url === SESSIONS_URL), 'Sessions-Liste wurde neu geladen');
  assert.equal(c.chatRunningSessionId, 100);
  assert.equal(c.isChatSessionRunning(100), true);
  assert.equal(c.isChatSessionRunning(42), false);
});

test('isChatSessionRunning ist ohne Lauf für jede Session falsch', () => {
  reset();
  const c = makeCard();
  c.chatRunningSessionId = 100;
  c.chatLoading = false;
  assert.equal(c.isChatSessionRunning(100), false);
  c.chatLoading = true;
  assert.equal(c.isChatSessionRunning(100), true);
  assert.equal(c.isChatSessionRunning(null), false, 'null darf nie „läuft" heissen');
});

test('Wechsel in ein früheres Gespräch: keine Lauf-Anzeige, kein Zurückspringen', async () => {
  reset();
  const c = makeCard();
  c.chatSessionId = 100;
  c.chatInput = 'Frage';
  routes.set('/jobs/chat', { jobId: 'job-1' });
  routes.set(SESSIONS_URL, [
    { id: 100, preview: 'Frage', last_message_at: 'b' },
    { id: 55, preview: 'Alt', last_message_at: 'a' },
  ]);
  routes.set('/chat/session/55', { id: 55, messages: [{ role: 'user', content: 'Alt' }] });
  await c.sendChatMessage();

  // In die historische Session wechseln, während der Job läuft.
  await c.loadChatSession(55);
  assert.equal(c.chatSessionId, 55);
  assert.equal(c.isChatSessionRunning(55), false, 'die geöffnete Session wird NICHT bearbeitet');
  assert.equal(c.isChatSessionRunning(100), true, 'der Lauf hängt weiter an seiner Session');
  assert.ok(!calls.some((x) => x.url.startsWith('/jobs/active')),
    'kein zweiter Poller für die geöffnete Session');

  // Poll-Tick mit laufendem Job: Statuszeile erklärt den fremden Lauf,
  // statt den Fortschritt der offenen Session zuzuschreiben.
  routes.set('/jobs/job-1', { id: 'job-1', status: 'running', progress: 40, tokensOut: 20 });
  await pollTick();
  assert.match(c.chatStatus, /chat\.runningElsewhere/);

  // Job fertig: Historie wird aufgefrischt, die Ansicht bleibt stehen.
  routes.set('/jobs/job-1', { id: 'job-1', status: 'done', result: {} });
  routes.set('/chat/session/100', { id: 100, messages: [{ role: 'user', content: 'Frage' }] });
  calls = [];
  await pollTick();
  assert.equal(c.chatSessionId, 55, 'User bleibt im geöffneten Gespräch');
  assert.equal(c.chatLoading, false);
  assert.equal(c.chatRunningSessionId, null);
  assert.equal(c.chatStatus, '');
  assert.ok(!calls.some((x) => x.url === '/chat/session/100'),
    'die fertige Session wird nicht in die Ansicht gezogen');
  assert.ok(calls.some((x) => x.url === SESSIONS_URL), 'Historie wurde aufgefrischt');
});

test('Job-Ende im selben Gespräch lädt den Server-Stand nach', async () => {
  reset();
  const c = makeCard();
  c.chatSessionId = 100;
  c.chatInput = 'Frage';
  routes.set('/jobs/chat', { jobId: 'job-1' });
  routes.set(SESSIONS_URL, [{ id: 100, preview: 'Frage', last_message_at: 'b' }]);
  await c.sendChatMessage();

  routes.set('/jobs/job-1', { id: 'job-1', status: 'done', result: { sessionTitle: 'Titel' } });
  routes.set('/chat/session/100', {
    id: 100,
    messages: [{ role: 'user', content: 'Frage' }, { role: 'assistant', content: 'Antwort' }],
  });
  await pollTick();

  assert.equal(c.chatMessages.length, 2, 'Antwort ist da');
  assert.equal(c.chatSessions[0].title, 'Titel', 'KI-Titel landet in der Historie');
  assert.equal(c.isChatSessionRunning(100), false);
});

// Abschnitts-Chat: der Titel entsteht erst nach completeJob (`titlePending`). Die
// Historie lädt nach, bis die Session einen Titel trägt — und hört dann auf.
test('titlePending: Historie lädt nach, bis der Titel da ist', async () => {
  reset();
  const c = makeCard();
  c.chatSessionId = 100;
  c.chatInput = 'Frage';
  routes.set('/jobs/chat', { jobId: 'job-1' });
  routes.set(SESSIONS_URL, [{ id: 100, preview: 'Frage', last_message_at: 'b' }]);
  await c.sendChatMessage();

  const timers = [];
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  try {
    routes.set('/jobs/job-1', { id: 'job-1', status: 'done', result: { titlePending: true } });
    routes.set('/chat/session/100', {
      id: 100, messages: [{ role: 'user', content: 'Frage' }, { role: 'assistant', content: 'Antwort' }],
    });
    await pollTick();
    const pending = timers.filter((t) => t.ms >= 1000);
    assert.equal(pending.length, 1, 'Nachladen ist geplant');

    // Erster Versuch: noch kein Titel → nächster Versuch geplant.
    await pending[0].fn();
    const second = timers.filter((t) => t.ms >= 1000);
    assert.equal(second.length, 2, 'ohne Titel folgt ein weiterer Versuch');
    assert.ok(second[1].ms > second[0].ms, 'Abstand wächst');

    // Zweiter Versuch: Titel da → in der Historie, kein weiterer Versuch.
    routes.set(SESSIONS_URL, [{ id: 100, title: 'Lenas Alter', preview: 'Frage', last_message_at: 'b' }]);
    await second[1].fn();
    assert.equal(c.chatSessions[0].title, 'Lenas Alter');
    assert.equal(timers.filter((t) => t.ms >= 1000).length, 2, 'mit Titel endet das Nachladen');
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
});

test('Abgebrochener Lauf: neutraler Hinweis statt Fehlerzeile, Eingabe frei', async () => {
  reset();
  const c = makeCard();
  c.chatSessionId = 100;
  c.chatInput = 'Frage';
  routes.set('/jobs/chat', { jobId: 'job-1' });
  routes.set(SESSIONS_URL, [{ id: 100, preview: 'Frage', last_message_at: 'b' }]);
  await c.sendChatMessage();

  routes.set('/jobs/job-1', { id: 'job-1', status: 'cancelled', error: 'job.cancelled' });
  routes.set('/chat/session/100', { id: 100, messages: [{ role: 'user', content: 'Frage' }] });
  await pollTick();

  assert.match(c.chatStatus, /muted-msg/);
  assert.match(c.chatStatus, /job\.cancelled/);
  assert.doesNotMatch(c.chatStatus, /error-msg|common\.errorColon/);
  assert.equal(c.chatLoading, false);
  assert.equal(c.isChatSessionRunning(100), false);
});

// Agentische Chats tragen Grund + Teil-Verlauf an der Frage (`run_failed`): der Fehler
// steht dann nicht ein zweites Mal oben als Status (er schob «Erneut fragen» unter den
// Rand). Ohne `run_failed` (Abschnitts-Chat) bleibt die Fehlerzeile.
for (const withRunFailed of [true, false]) {
  test(`Fehlgeschlagener Lauf ${withRunFailed ? 'mit' : 'ohne'} run_failed an der Frage: Status-Fehlerzeile ${withRunFailed ? 'entfällt' : 'bleibt'}`, async () => {
    reset();
    const c = makeCard();
    c.chatSessionId = 100;
    c.chatInput = 'Frage';
    routes.set('/jobs/chat', { jobId: 'job-1' });
    routes.set(SESSIONS_URL, [{ id: 100, preview: 'Frage', last_message_at: 'b' }]);
    await c.sendChatMessage();
    const ci = withRunFailed ? { context_info: { run_failed: { cancelled: false, error: 'job.error.x' } } } : {};
    routes.set('/jobs/job-1', { id: 'job-1', status: 'error', error: 'job.error.x' });
    routes.set('/chat/session/100', { id: 100, messages: [{ id: 7, role: 'user', content: 'Frage', ...ci }] });
    await pollTick();
    if (withRunFailed) assert.equal(c.chatStatus, '');
    else assert.match(c.chatStatus, /common\.errorColon/);
    assert.equal(c.chatLoading, false);
  });
}

// ── Löschen ──────────────────────────────────────────────────────────────────

async function startRun(c) {
  c.chatSessionId = 100;
  c.chatInput = 'Frage';
  routes.set('/jobs/chat', { jobId: 'job-1' });
  routes.set(SESSIONS_URL, [
    { id: 100, preview: 'Frage', last_message_at: 'b' },
    { id: 55, preview: 'Alt', last_message_at: 'a' },
  ]);
  routes.set('/chat/session/55', { id: 55, messages: [] });
  await c.sendChatMessage();
  assert.ok(tick, 'Poller läuft');
}

test('Löschen der laufenden Session räumt den Lauf-State (Eingabe frei)', async () => {
  reset();
  const c = makeCard();
  await startRun(c);
  routes.set('DELETE /chat/session/100', { ok: true });
  routes.set(SESSIONS_URL, [{ id: 55, preview: 'Alt', last_message_at: 'a' }]);
  await c.deleteChatSession(100);
  assert.equal(tick, null, 'Poller gestoppt');
  assert.equal(c.chatLoading, false);
  assert.equal(c.chatRunningSessionId, null);
  assert.equal(c.chatSessionId, 55, 'nächstes Gespräch geladen');
});

test('Löschen einer anderen Session lässt den laufenden Poller stehen', async () => {
  reset();
  const c = makeCard();
  await startRun(c);
  routes.set('DELETE /chat/session/55', { ok: true });
  await c.deleteChatSession(55);
  assert.ok(tick, 'Poller der laufenden Session läuft weiter');
  assert.equal(c.chatLoading, true);
  assert.equal(c.chatRunningSessionId, 100);
  assert.deepEqual(c.chatSessions.map(s => s.id), [100]);
});

test('Fehlgeschlagenes Löschen (403) nimmt die Session nicht aus der Liste', async () => {
  reset();
  const c = makeCard();
  c.chatSessions = [{ id: 55 }];
  c.chatSessionId = 55;
  routes.set('DELETE /chat/session/55', { __status: 403, __body: { error_code: 'FORBIDDEN' } });
  await c.deleteChatSession(55);
  assert.deepEqual(c.chatSessions.map(s => s.id), [55]);
  assert.equal(c.chatSessionId, 55);
  assert.match(c.chatStatus, /error-msg/);
});

// ── Reset während laufender Requests ─────────────────────────────────────────

test('Reset während loadSessions: späte Antwort wird verworfen', async () => {
  reset();
  const c = makeCard();
  let release;
  const wait = new Promise((r) => { release = r; });
  routes.set(SESSIONS_URL, { __wait: wait, __then: [{ id: 1 }] });
  const pending = c.loadChatSessions();
  c.resetChat();
  release();
  await pending;
  assert.deepEqual(c.chatSessions, []);
});

test('Reset während des Sende-POST: kein Poller, keine Lauf-Anzeige', async () => {
  reset();
  const c = makeCard();
  c.chatSessionId = 100;
  c.chatInput = 'Frage';
  let release;
  const wait = new Promise((r) => { release = r; });
  routes.set('/jobs/chat', { __wait: wait, __then: { jobId: 'job-1' } });
  const pending = c.sendChatMessage();
  await new Promise((r) => setImmediate(r));
  c.resetChat();
  release();
  await pending;
  assert.equal(tick, null, 'kein Poller nach Reset');
  assert.equal(c.chatLoading, false);
  assert.equal(c.chatRunningSessionId, null);
});

test('Neu auf einem leeren offenen Gespräch legt kein zweites an', async () => {
  reset();
  const c = makeCard();
  routes.set('POST /chat/session', { id: 300 });
  routes.set(SESSIONS_URL, []);
  // Karte öffnen und gleich „Neu" klicken: beide teilen sich EIN Anlegen.
  await Promise.all([c._onVisibleChat(), c.startNewChatSession()]);
  assert.equal(calls.filter((x) => x.method === 'POST' && x.url === '/chat/session').length, 1);
  assert.equal(c.chatSessionId, 300);
  // Noch einmal „Neu", solange das Gespräch leer ist: es bleibt dasselbe.
  await c.startNewChatSession();
  assert.equal(calls.filter((x) => x.method === 'POST' && x.url === '/chat/session').length, 1);
  // Mit Nachrichten legt „Neu" wieder ein frisches an.
  c.chatMessages = [{ role: 'user', content: 'x' }];
  routes.set('POST /chat/session', { id: 301 });
  await c.startNewChatSession();
  assert.equal(c.chatSessionId, 301);
});

test('Zwei schnelle Session-Klicks: die zuletzt angeforderte gewinnt, auch wenn sie zuerst antwortet', async () => {
  reset();
  const c = makeCard();
  let release;
  routes.set('/chat/session/1', { __wait: new Promise((r) => { release = r; }), __then: { id: 1, messages: [{ role: 'user', content: 'Eins' }] } });
  routes.set('/chat/session/2', { id: 2, messages: [{ role: 'user', content: 'Zwei' }] });
  const slow = c.loadChatSession(1);
  await c.loadChatSession(2);
  release();
  await slow;
  assert.equal(c.chatSessionId, 2);
  assert.equal(c.chatMessages[0].content, 'Zwei');
});

test('Job-Ende während eines Session-Wechsels zieht nicht zurück', async () => {
  reset();
  const c = makeCard();
  c.chatSessionId = 100;
  c.chatInput = 'Frage';
  routes.set('/jobs/chat', { jobId: 'job-1' });
  routes.set(SESSIONS_URL, [{ id: 100, preview: 'Frage', last_message_at: 'b' }, { id: 55, preview: 'Alt', last_message_at: 'a' }]);
  await c.sendChatMessage();
  // Klick auf 55 — die Antwort steht noch aus, während der Job fertig wird.
  let release;
  routes.set('/chat/session/55', { __wait: new Promise((r) => { release = r; }), __then: { id: 55, messages: [{ role: 'user', content: 'Alt' }] } });
  routes.set('/chat/session/100', { id: 100, messages: [{ role: 'user', content: 'Frage' }, { role: 'assistant', content: 'A' }] });
  const switching = c.loadChatSession(55);
  routes.set('/jobs/job-1', { id: 'job-1', status: 'done', result: {} });
  calls = [];
  await pollTick();
  release();
  await switching;
  assert.equal(c.chatSessionId, 55, 'die angeklickte Session bleibt');
  assert.ok(!calls.some((x) => x.url === '/chat/session/100'), 'kein Nachladen der fertigen Session');
});

test('Fehler-Reload nach Reset schreibt keinen Fehler in die geleerte Karte', async () => {
  reset();
  const c = makeCard();
  c.chatSessionId = 100;
  c.chatInput = 'Frage';
  routes.set('/jobs/chat', { jobId: 'job-1' });
  routes.set(SESSIONS_URL, [{ id: 100, preview: 'Frage', last_message_at: 'b' }]);
  await c.sendChatMessage();
  let release;
  routes.set('/chat/session/100', { __wait: new Promise((r) => { release = r; }), __then: { id: 100, messages: [] } });
  routes.set('/jobs/job-1', { id: 'job-1', status: 'error', error: 'job.error.x' });
  const fn = tick;
  const ticking = fn();
  await new Promise((r) => setImmediate(r));
  c.resetChat();
  release();
  await ticking;
  await new Promise((r) => setImmediate(r));
  assert.equal(c.chatStatus, '', 'kein Fehler nach dem Reset');
});

test('isChatSessionActive: Lauf aus dem Job-Snapshot (fremder Tab) zählt, Senden dort gesperrt', async () => {
  reset();
  const store = { jobs: { jobQueueItems: [{ id: 'j9', type: 'chat', dedupId: '77', status: 'running' }] } };
  globalThis.Alpine = { store: (n) => store[n] };
  try {
    const c = makeCard();
    assert.equal(c.isChatSessionActive(77), true);
    assert.equal(c.isChatSessionActive(78), false);
    assert.equal(c.isChatSessionRunning(77), false, 'Fortschritt gehört nur dem gepollten Lauf');
    c.chatSessionId = 77;
    c.chatInput = 'Noch eine Frage';
    routes.set('/chat/session/77', { id: 77, messages: [] });
    calls = [];
    await c.sendChatMessage();
    assert.ok(!calls.some((x) => x.url === '/jobs/chat'), 'kein zweiter Lauf');
    assert.equal(c.chatInput, 'Noch eine Frage', 'Eingabe bleibt stehen');
  } finally {
    delete globalThis.Alpine;
  }
});

test('Neu auf einem leeren offenen Gespräch: onBeforeNewSession läuft nicht', async () => {
  reset();
  let before = 0;
  const c = makeCard({ onBeforeNewSession: async () => { before++; } });
  c.chatSessionId = 300;
  c.chatMessages = [];
  await c.startNewChatSession();
  assert.equal(before, 0, 'weiterbenutzte Session braucht keinen Vorlauf (z.B. Cache-Wurf)');
  assert.equal(calls.filter((x) => x.method === 'POST').length, 0);
  c.chatMessages = [{ role: 'user', content: 'x' }];
  routes.set('POST /chat/session', { id: 301 });
  await c.startNewChatSession();
  assert.equal(before, 1);
  assert.equal(c.chatSessionId, 301);
});

test('Lauf verschwunden (404 beim Poll): Verlauf nachgeladen, neutrale Statuszeile', async () => {
  reset();
  const c = makeCard();
  c.chatSessionId = 100;
  c.chatInput = 'Frage';
  routes.set('/jobs/chat', { jobId: 'job-1' });
  routes.set(SESSIONS_URL, [{ id: 100, preview: 'Frage', last_message_at: 'b' }]);
  await c.sendChatMessage();
  routes.set('/chat/session/100', { id: 100, messages: [{ role: 'user', content: 'Frage' }] });
  // /jobs/job-1 ohne Route → 404
  await pollTick();
  assert.equal(c.chatLoading, false);
  assert.equal(c.chatMessages.length, 1);
  assert.match(c.chatStatus, /muted-msg/);
  assert.match(c.chatStatus, /chat\.runLost/);
});

// ── Nachtrag während des Laufs ───────────────────────────────────────────────

test('Senden-Knopf: eigener Lauf mit leerem Feld = Stopp, mit Text = Nachtrag', async () => {
  reset();
  const c = makeCard();
  await startRun(c);
  const btn = c.chatSendButton();
  assert.equal(btn.mode(), 'stop');
  assert.equal(btn.labelKey(), 'chat.cancelRun');
  assert.equal(btn.inputDisabled(), false, 'Eingabefeld bleibt während des eigenen Laufs frei');
  c.chatInput = 'ich meinte Kapitel 2';
  assert.equal(btn.mode(), 'nachtrag');
  assert.equal(btn.disabled(), false);
  assert.equal(btn.tipKey(), 'chat.sendNachtragTip');
});

test('Nachtrag: POST mit nachtrag, neuer Lauf übernimmt, kein «abgebrochen» vom alten', async () => {
  reset();
  const c = makeCard();
  await startRun(c);
  c.chatInput = 'ich meinte Kapitel 2';
  routes.set('/jobs/chat', { jobId: 'job-2' });
  routes.set('/jobs/job-1', { id: 'job-1', status: 'cancelled', error: 'job.cancelled' });
  await c.chatSendButton().click();

  const post = calls.filter((x) => x.url === '/jobs/chat' && x.method === 'POST').at(-1);
  assert.equal(JSON.parse(post.body).nachtrag, true);
  assert.equal(c.chatInput, '');
  assert.equal(c.isChatSessionRunning(100), true);
  assert.equal(c.chatMessages.at(-1).content, 'ich meinte Kapitel 2');

  routes.set('/jobs/job-2', { id: 'job-2', status: 'done', result: {} });
  routes.set('/chat/session/100', { id: 100, messages: [
    { role: 'user', content: 'Frage' }, { role: 'user', content: 'ich meinte Kapitel 2' }, { role: 'assistant', content: 'Antwort' },
  ] });
  await pollTick();
  assert.ok(calls.some((x) => x.url === '/jobs/job-2'), 'der neue Lauf wird gepollt');
  assert.ok(!calls.some((x) => x.url === '/jobs/job-1'), 'der alte Poller ist abgehängt');
  assert.doesNotMatch(c.chatStatus, /job\.cancelled/);
  assert.equal(c.chatLoading, false);
});

test('Nachtrag abgelehnt (409): Text zurück ins Feld, Nachricht nicht stehen gelassen', async () => {
  reset();
  const c = makeCard();
  await startRun(c);
  const before = c.chatMessages.length;
  c.chatInput = 'Nachtrag';
  routes.set('/jobs/chat', { __status: 409, __body: { error_code: 'CHAT_JOB_RUNNING', jobId: 'job-1' } });
  routes.set('/chat/session/100', { id: 100, messages: [{ role: 'user', content: 'Frage' }] });
  await c.sendChatMessage();
  assert.equal(c.chatInput, 'Nachtrag');
  assert.equal(c.chatMessages.length <= before, true);
});

test('Wirft der Vorlauf (onBeforeSend), bleibt die Karte bedienbar und der Text erhalten', async () => {
  reset();
  const c = makeCard({ onBeforeSend: async () => { throw new Error('flush kaputt'); } });
  c.chatSessionId = 100;
  c.chatInput = 'Frage';
  routes.set('/jobs/chat', { jobId: 'job-1' });

  await c.sendChatMessage();

  assert.equal(c.chatLoading, false, 'Eingabe nicht gesperrt');
  assert.equal(c.chatInput, 'Frage', 'Text zurück im Eingabefeld');
  assert.equal(c.chatMessages.at(-1)?.sendError, true, 'Nachricht als nicht gesendet markiert');
  assert.ok(!calls.some((x) => x.url === '/jobs/chat'), 'nichts gesendet');
});

test('Senden scheitert nach Wechsel in ein anderes Gespräch: Text und Fehler bleiben beim eigenen', async () => {
  reset();
  const c = makeCard();
  c.chatSessionId = 100;
  c.chatMessages = [];
  c.chatInput = 'Frage an 100';
  let release;
  routes.set('/jobs/chat', { __wait: new Promise((r) => { release = r; }), __then: { __status: 500 } });
  routes.set('/chat/session/55', { id: 55, messages: [{ role: 'user', content: 'Alt' }] });
  routes.set('/chat/session/100', { id: 100, messages: [] });
  const pending = c.sendChatMessage();
  await new Promise((r) => setImmediate(r));
  await c.loadChatSession(55);
  release();
  await pending;

  assert.equal(c.chatSessionId, 55);
  assert.equal(c.chatInput, '', 'der Text steht nicht im fremden Gespräch');
  assert.doesNotMatch(c.chatStatus, /error-msg/, 'kein Fehler im fremden Gespräch');
  assert.equal(c.chatLoading, false, 'Eingabe frei');

  await c.loadChatSession(100);
  assert.equal(c.chatInput, 'Frage an 100', 'zurück im eigenen Gespräch ist der Text wieder da');
});

test('Reset während des Anlegens: das nächste Anlegen teilt das verworfene nicht', async () => {
  reset();
  let release;
  const c = makeCard();
  routes.set('POST /chat/session', { __wait: new Promise((r) => { release = r; }), __then: { id: 1 } });
  routes.set(SESSIONS_URL, []);
  const first = c.startNewChatSession();
  c.resetChat();
  routes.set('POST /chat/session', { id: 2 });
  const second = c.startNewChatSession();
  await second;
  assert.equal(c.chatSessionId, 2, 'die Karte hat nach dem Wechsel ein Gespräch');
  release();
  await first;
  assert.equal(c.chatSessionId, 2);
});

test('Senden ohne Gespräch: legt eines an; scheitert das, bleibt der Text und die Karte sagt es', async () => {
  reset();
  const c = makeCard();
  c.chatInput = 'Frage';
  routes.set('POST /chat/session', { __status: 500 });
  await c.sendChatMessage();
  assert.equal(c.chatInput, 'Frage');
  assert.match(c.chatStatus, /draftNoSession/);
  routes.set('POST /chat/session', { id: 9 });
  routes.set(SESSIONS_URL, []);
  routes.set('/jobs/chat', { jobId: 'j' });
  await c.sendChatMessage();
  assert.equal(JSON.parse(calls.find((x) => x.url === '/jobs/chat').body).session_id, 9);
});

test('«Erneut fragen» scheitert: die Frage steht einmal da, die Kennung des Versuchs bleibt', async () => {
  reset();
  const c = makeCard();
  c.chatSessionId = 100;
  c.chatMessages = [{ id: 5, role: 'user', content: 'Frage' }];
  routes.set('/jobs/chat', { __status: 500 });
  await c.retryOpenChatQuestion();
  assert.deepEqual(c.chatMessages.map((m) => [m.id, m.content]), [[5, 'Frage']]);
  const sent = () => calls.filter((x) => x.url === '/jobs/chat').map((x) => JSON.parse(x.body).client_msg_id);
  await c.retryOpenChatQuestion();
  assert.equal(sent().length, 2);
  assert.equal(sent()[0], sent()[1]);
});
