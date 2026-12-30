// Senden, bevor ein Gespräch offen ist (Verlauf lädt noch oder das Öffnen
// scheiterte): gesendet wird die gemeinte Frage, ins letzte Gespräch, einmal.
// Gilt für alle fünf Chats (chat/chat-base.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const posts = [];
let sessions = [];
let sessionsGate = null;
let newFails = false;
let sessionGate = null;
let activeJob = false;
let nextId = 100;
globalThis.window = globalThis;
window.addEventListener = () => {};
window.removeEventListener = () => {};
window.dispatchEvent = () => {};
globalThis.document = {
  getElementById: () => null, querySelector: () => null, addEventListener() {},
  createElement: () => ({ style: {}, classList: { add() {} }, append() {} }), documentElement: { style: {} }, body: {},
};
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
window.__app = { t: (k) => k, tn: (k) => k };
globalThis.Alpine = { store: (n) => (n === 'jobs' ? { jobQueueItems: [] } : { selectedBookId: 1 }) };
const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (u, o = {}) => {
  if ((o.method || 'GET') === 'POST') {
    posts.push([u, o.body && JSON.parse(o.body)]);
    if (u === '/new') return newFails ? json({ error_code: 'X' }, 500) : json({ id: ++nextId });
    return json({ jobId: 'j' });
  }
  if (u === '/list') { await sessionsGate; return json(sessions); }
  if (u.startsWith('/jobs/active')) return json(activeJob ? { jobId: 'lauf' } : {});
  if (u.startsWith('/chat/session/')) await sessionGate;
  if (u.startsWith('/chat/session/')) return json({ id: Number(u.split('/').pop()), messages: [{ role: 'user', content: 'alt' }] });
  return json({});
};

const { makeChatMethods } = await import('../../public/js/chat/chat-base.js');
const props = { sessions: 's', messages: 'm', sessionId: 'sid', input: 'inp', loading: 'load', status: 'st', pollTimer: 'pt', progress: 'pg', runningSessionId: 'rs' };
const mk = (inp, label = 'Chat') => Object.assign(
  { s: [], m: [], sid: null, inp, load: false, st: '', pt: null, pg: 0, rs: null, mode: null, $nextTick() {} },
  makeChatMethods({
    props, label, canOpen: () => true, sessionsUrl: () => '/list', newSessionUrl: '/new', newSessionBody: () => ({}),
    sendUrl: '/send', activeJobType: 'chat', scrollElId: 'x', starters: [], emptyText: () => ['a'],
    sendExtra: (c) => (c.mode ? { mode: c.mode } : {}),
  }),
);
const sent = () => posts.filter(([u]) => u === '/send').map(([, b]) => b);
test.beforeEach(() => { posts.length = 0; sessions = []; sessionsGate = null; newFails = false; sessionGate = null; activeJob = false; });

for (const draft of ['', 'mein Entwurf']) {
  test(`Beispielfrage ohne Gespräch (Feld «${draft}»): die Frage geht raus, der Entwurf bleibt`, async () => {
    const c = mk(draft);
    c.mode = 'logik';
    const run = c.sendChatText('Beispielfrage');
    c.mode = null; // wie askChatQuick: nach dem Aufruf geräumt
    await run;
    clearInterval(c.pt);
    assert.deepEqual(sent().map((b) => [b.message, b.mode]), [['Beispielfrage', 'logik']]);
    assert.equal(c.inp, draft);
  });
}

test('Verlauf lädt noch: die Frage geht ins letzte Gespräch, kein neues entsteht', async () => {
  sessions = [{ id: 7 }];
  let open;
  sessionsGate = new Promise((r) => { open = r; });
  const c = mk('Frage');
  const show = c._onVisibleChat();
  const run = c.sendChatMessage();
  open();
  await Promise.all([show, run]);
  clearInterval(c.pt);
  assert.deepEqual(sent().map((b) => b.session_id), [7]);
  assert.equal(posts.filter(([u]) => u === '/new').length, 0);
  assert.equal(c.inp, '');
});

test('Zweimal Enter während des Wartens sendet einmal', async () => {
  const c = mk('Frage');
  await Promise.all([c.sendChatMessage(), c.sendChatMessage()]);
  clearInterval(c.pt);
  assert.equal(sent().length, 1);
});

test('Kein Gespräch möglich: Meldung, die Frage steht im Feld', async () => {
  newFails = true;
  const c = mk('');
  await c.sendChatText('Beispielfrage');
  assert.equal(sent().length, 0);
  assert.equal(c.inp, 'Beispielfrage');
  assert.match(c.st, /draftNoSession/);
});

test('Enter während des Öffnens: gewartet wird auf dieses Öffnen, der Verlauf lädt einmal', async () => {
  sessions = [{ id: 7 }];
  const orig = globalThis.fetch;
  let lists = 0;
  // Die zweite Abfrage wäre schneller als die erste und überholte sie.
  globalThis.fetch = async (u, o) => {
    if (u === '/list') { lists += 1; await new Promise((r) => setTimeout(r, lists === 1 ? 40 : 5)); }
    if (u.startsWith('/chat/session/')) await new Promise((r) => setTimeout(r, 60));
    return orig(u, o);
  };
  const c = mk('Frage');
  try {
    const show = c._onVisibleChat();
    let atSend = 0;
    const run = c.sendChatMessage().then(() => { atSend = sent().length; });
    await Promise.all([show, run]);
    clearInterval(c.pt);
    assert.equal(atSend, 1);
    assert.deepEqual(sent().map((b) => b.session_id), [7]);
    assert.equal(lists, 2, 'Öffnen und Auffrischen nach dem Senden');
  } finally { globalThis.fetch = orig; }
});

test('Anderes Gespräch angeklickt, es lädt noch: die Frage geht dorthin', async () => {
  sessions = [{ id: 7 }, { id: 8 }];
  const c = mk('Frage');
  c.sid = 7;
  c.m = [{ role: 'user', content: 'x' }];
  let open;
  sessionGate = new Promise((r) => { open = r; });
  const load = c.loadChatSession(8);
  const run = c.sendChatMessage();
  open();
  await Promise.all([load, run]);
  clearInterval(c.pt);
  assert.deepEqual(sent().map((b) => [b.session_id, b.message]), [[8, 'Frage']]);
  assert.equal(c.inp, '');
});

test('Schnellfrage, im geladenen Gespräch läuft schon ein Lauf: Hinweis statt Stille', async () => {
  sessions = [{ id: 7 }];
  activeJob = true;
  const c = mk('mein Entwurf');
  await c.sendChatText('Beispielfrage');
  clearInterval(c.pt);
  assert.deepEqual(sent(), []);
  assert.equal(c.inp, 'mein Entwurf');
  assert.match(c.st, /CHAT_JOB_RUNNING/);
});

test('«Neu» im leeren Gespräch, während ein anderes lädt: das leere bleibt stehen', async () => {
  const c = mk('');
  c.sid = 7;
  let open;
  sessionGate = new Promise((r) => { open = r; });
  const load = c.loadChatSession(8);
  await c.startNewChatSession();
  open();
  await load;
  assert.equal(c.sid, 7);
});

test('Anderes Gespräch angeklickt, dann «Neu», dann Enter: die Frage geht ins neue', async () => {
  sessions = [{ id: 7 }, { id: 8 }];
  const c = mk('Frage');
  c.sid = 7;
  c.m = [{ role: 'user', content: 'x' }];
  let open;
  sessionGate = new Promise((r) => { open = r; });
  const load = c.loadChatSession(8);
  const neu = c.startNewChatSession();
  const run = c.sendChatMessage();
  await Promise.all([neu, run]);
  open();
  await load;
  clearInterval(c.pt);
  assert.deepEqual(sent().map((b) => [b.session_id, b.message]), [[nextId, 'Frage']]);
  assert.equal(c.inp, '');
});

test('«Neu» geklickt, sofort Enter: die Frage geht nicht mehr ins alte Gespräch', async () => {
  sessions = [{ id: 7 }];
  const c = mk('Frage');
  c.sid = 7;
  c.m = [{ role: 'user', content: 'x' }];
  const neu = c.startNewChatSession();
  await Promise.all([neu, c.sendChatMessage()]);
  clearInterval(c.pt);
  assert.deepEqual(sent().map((b) => b.session_id), [nextId]);
});

test('Neues Gespräch steht, die Liste lädt noch: Enter sendet hinein', async () => {
  sessions = [{ id: 7 }];
  const c = mk('');
  c.sid = 7;
  c.m = [{ role: 'user', content: 'x' }];
  let open;
  sessionsGate = new Promise((r) => { open = r; });
  const neu = c.startNewChatSession();
  while (c.sid === 7) await new Promise((r) => setTimeout(r, 1));
  c.inp = 'Frage';
  const run = c.sendChatMessage();
  open();
  await Promise.all([neu, run]);
  sessionsGate = null;
  clearInterval(c.pt);
  assert.deepEqual(sent().map((b) => b.session_id), [nextId]);
});

test('Frage wartet auf Gespräch 8, der User klickt 9: sie geht nicht in die 9', async () => {
  sessions = [{ id: 7 }, { id: 8 }, { id: 9 }];
  const c = mk('Frage an 8');
  c.sid = 7;
  c.m = [{ role: 'user', content: 'x' }];
  let open;
  sessionGate = new Promise((r) => { open = r; });
  const eight = c.loadChatSession(8);
  const run = c.sendChatMessage();
  const nine = c.loadChatSession(9);
  open();
  await Promise.all([eight, run, nine]);
  clearInterval(c.pt);
  assert.deepEqual(sent(), []);
  assert.equal(c.inp, 'Frage an 8');
});

// ── «Neu» während eine Antwort im alten Gespräch noch läuft ─────────────────
// Eine Karte fährt einen Job zur Zeit: der neue Lauf startet erst, wenn der alte
// fertig ist. Bis dahin darf die Frage weder ins alte Gespräch gehen noch ohne
// Hinweis verpuffen — Text bleibt im Feld, Statuszeile erklärt es.

for (const label of ['Chat', 'BookChat', 'ResearchChat', 'PlotChat', 'IdeenChat']) {
  test(`Lauf im alten Gespräch, «Neu», sofort Enter (${label}): Hinweis statt Stille, Frage geht nicht ins alte`, async () => {
    const orig = globalThis.fetch;
    let releaseNew;
    const newGate = new Promise((r) => { releaseNew = r; });
    globalThis.fetch = async (u, o = {}) => {
      if (u === '/new' && (o.method || 'GET') === 'POST') { await newGate; return json({ id: ++nextId }); }
      if ((o.method || 'GET') === 'POST') { posts.push([u, o.body && JSON.parse(o.body)]); return json({ jobId: 'j' }); }
      return orig(u, o);
    };
    try {
      const c = mk('Frage an das neue Gespräch', label);
      c.sid = 7; c.m = [{ role: 'user', content: 'alt' }]; c.load = true; c.rs = 7;
      const neu = c[`startNew${label}Session`]();
      await c[`send${label}Message`](); // sofortiges Enter, «Neu» legt noch an
      releaseNew();
      await neu;
      assert.notEqual(c.sid, 7, '«Neu» hat das neue Gespräch geöffnet');
      assert.deepEqual(sent(), [], 'weder ins alte noch als Parallel-Lauf gesendet');
      assert.equal(c.inp, 'Frage an das neue Gespräch', 'Text bleibt im Feld');
      assert.match(c.st, /chat\.notSentRunningElsewhere/, 'Hinweis steht auch nach Ende des Anlegens noch da');
    } finally { globalThis.fetch = orig; }
  });
}

test('Neues Gespräch schon offen, alter Lauf belegt die Karte noch: Enter zeigt Hinweis', async () => {
  const c = mk('Frage');
  c.sid = 101; c.m = []; c.load = true; c.rs = 7;
  await c.sendChatMessage();
  assert.deepEqual(sent(), []);
  assert.equal(c.inp, 'Frage');
  assert.match(c.st, /chat\.notSentRunningElsewhere/);
});

test('Enter beim «Neu»-Warten, alter Lauf hängt sich erst danach an: Hinweis nennt das andere Gespräch', async () => {
  const orig = globalThis.fetch;
  let releaseNew;
  const newGate = new Promise((r) => { releaseNew = r; });
  globalThis.fetch = async (u, o = {}) => {
    if (u === '/new' && (o.method || 'GET') === 'POST') { await newGate; return json({ id: ++nextId }); }
    if ((o.method || 'GET') === 'POST') { posts.push([u, o.body && JSON.parse(o.body)]); return json({ jobId: 'j' }); }
    return orig(u, o);
  };
  try {
    const c = mk('Frage');
    c.sid = 7; c.m = [{ role: 'user', content: 'alt' }];
    const neu = c.startNewChatSession();
    const run = c.sendChatMessage();
    c.load = true; c.rs = 7; // Lauf des alten Gesprächs hängt sich während des Wartens an
    releaseNew();
    await Promise.all([neu, run]);
    assert.deepEqual(sent(), []);
    assert.equal(c.inp, 'Frage');
    assert.match(c.st, /chat\.notSentRunningElsewhere/);
    assert.doesNotMatch(c.st, /CHAT_JOB_RUNNING/, 'nicht fälschlich «in DIESEM Gespräch läuft eine Antwort» behaupten');
  } finally { globalThis.fetch = orig; }
});

test('Hinweis überlebt den Fortschritt des alten Laufs, endet mit ihm — dann geht die Frage ins neue Gespräch', async () => {
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  let tickFn = null;
  globalThis.setInterval = (fn) => { tickFn = fn; return 1; };
  globalThis.clearInterval = () => { tickFn = null; };
  const orig = globalThis.fetch;
  let jobStatus = 'running';
  activeJob = true; // /jobs/active liefert jobId 'lauf' für Gespräch 7
  globalThis.fetch = async (u, o = {}) => {
    if (u === '/jobs/lauf') {
      return json(jobStatus === 'running'
        ? { id: 'lauf', status: 'running', progress: 40, statusText: 'job.phase.aiThinking', dedupId: 7, type: 'chat' }
        : { id: 'lauf', status: 'done', result: {} });
    }
    return orig(u, o);
  };
  try {
    const c = mk('Frage ans neue Gespräch');
    c.sid = 7; c.m = [{ role: 'user', content: 'alt' }];
    await c.loadChatSession(7);
    assert.equal(c.load, true, 'Karte pollt den laufenden Job');
    assert.equal(c.rs, 7);

    const neu = c.startNewChatSession();
    await c.sendChatMessage();
    await neu;
    assert.deepEqual(sent(), []);
    assert.match(c.st, /chat\.notSentRunningElsewhere/);

    const runTick = async () => { tickFn(); await new Promise((r) => setImmediate(r)); };
    assert.ok(tickFn, 'Poller-Tick vorhanden');
    await runTick();
    assert.match(c.st, /chat\.notSentRunningElsewhere/, 'Fortschritt des alten Jobs überschreibt den Hinweis nicht');

    jobStatus = 'done';
    await runTick();
    assert.equal(c.load, false);
    assert.equal(c.st, '', 'kein alter Sperrhinweis mehr, sobald gesendet werden kann');
    assert.equal(c.inp, 'Frage ans neue Gespräch', 'Text steht noch im Feld');
    assert.equal(c.chatSendButton().mode(), 'send');

    await c.sendChatMessage();
    assert.equal(sent().length, 1);
    assert.equal(sent()[0].session_id, c.sid);
    assert.notEqual(sent()[0].session_id, 7, 'nie ins alte Gespräch');
    assert.equal(sent()[0].message, 'Frage ans neue Gespräch');
  } finally {
    globalThis.setInterval = realSetInterval;
    globalThis.clearInterval = realClearInterval;
    globalThis.fetch = orig;
  }
});
