// Session-Lifecycle des Notebook-Diktats (editor/notebook/stt/recorder.js +
// transport.js + insert.js) ohne Browser: MediaRecorder, getUserMedia und
// AudioContext sind gemockt, der Root-Scope steckt hinter einem reaktiven Proxy
// nach Alpine-Art (Lesen liefert einen Proxy, Schreiben legt das Rohobjekt ab).
// Genau diese Hülle macht Identitätsvergleiche zwischen `this._sttRt`/
// `this._sttDraining` und dem rohen `rt` aus der onstop-Closure falsch.

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const { sttDictationMethods } = await import('../../public/js/editor/notebook/stt-dictation.js');

// ── Reaktiver Proxy wie Alpine.reactive (@vue/reactivity) ─────────────────
const RAW = Symbol('raw');
const proxies = new WeakMap();
function reactive(o) {
  if (o === null || typeof o !== 'object') return o;
  if (Object.prototype.toString.call(o) !== '[object Object]') return o;
  if (o[RAW]) return o;
  if (proxies.has(o)) return proxies.get(o);
  const p = new Proxy(o, {
    get(t, k, r) { return k === RAW ? t : reactive(Reflect.get(t, k, r)); },
    set(t, k, v) { t[k] = (v && v[RAW]) || v; return true; },
  });
  proxies.set(o, p);
  return p;
}

// ── Browser-Mocks ─────────────────────────────────────────────────────────
let level = 128; // 128 = Stille, 220 = Sprache
const recs = [];
const audioCtxs = [];
const tracks = [];
class MockRecorder {
  constructor() { this.state = 'inactive'; this.mimeType = 'audio/webm'; recs.push(this); }
  start() { this.state = 'recording'; }
  stop() {
    if (this.state !== 'recording') return;
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['x'], { type: this.mimeType }) });
    this.onstop?.();
  }
}
MockRecorder.isTypeSupported = () => true;
class MockAudioContext {
  constructor() { this.state = 'suspended'; this.resumed = 0; audioCtxs.push(this); }
  resume() { this.resumed++; this.state = 'running'; return Promise.resolve(); }
  createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
  createAnalyser() { return { fftSize: 1024, getByteTimeDomainData(b) { b.fill(level); } }; }
  close() { return Promise.resolve(); }
}
globalThis.window ??= globalThis;
globalThis.MediaRecorder = MockRecorder;
globalThis.AudioContext = MockAudioContext;
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });
Object.defineProperty(globalThis.navigator, 'mediaDevices', {
  configurable: true,
  value: {
    getUserMedia: async () => {
      const track = { listeners: {}, stop() {}, addEventListener(type, fn) { this.listeners[type] = fn; } };
      tracks.push(track);
      return { getTracks: () => [track], getAudioTracks: () => [track] };
    },
  },
});

const contexts = [];
function makeCtx(extra = {}) {
  const ctx = reactive({
    ...sttDictationMethods,
    $store: {
      nav: { selectedBookId: 1 },
      stt: {
        enabled: true, vad: { silenceMs: 150, threshold: 0.02, maxSegmentS: 30 },
        recording: false, pending: false, transcribing: 0, busy: false, caretUserSet: false,
      },
    },
    editMode: true,
    focusActive: false,
    currentPage: { id: 1 },
    _sttRt: null,
    _sttDraining: null,
    _sttLastNode: null,
    _sttUserRange: null,
    _sttInsertChain: Promise.resolve(),
    toasts: [],
    inserted: [],
    t: (k) => k,
    _showJobToast(o) { this.toasts.push(o); },
    _sttInsertText(text) { this.inserted.push(text); },
    ...extra,
  });
  contexts.push(ctx);
  return ctx;
}

// Transkript-Antwort von aussen steuerbar machen.
function deferredFetch(ctx) {
  const pending = [];
  ctx._sttFetchTranscript = () => new Promise((resolve) => pending.push(resolve));
  return pending;
}

const flush = async (ctx) => {
  for (let i = 0; i < 5; i++) { await ctx._sttInsertChain; await new Promise((r) => setImmediate(r)); }
};

afterEach(() => {
  for (const ctx of contexts.splice(0)) {
    if (ctx._sttRt?.vadTimer) clearInterval(ctx._sttRt.vadTimer);
    if (ctx._sttBusyTimer) clearTimeout(ctx._sttBusyTimer);
  }
  level = 128;
});

// ── 1. Auslaufende Session wird nach dem letzten Insert freigegeben ───────

test('Mic-Klick-Stopp: _sttDraining wird nach den Inserts geraeumt (reaktiver Proxy)', async () => {
  const ctx = makeCtx();
  await ctx._sttStart();
  assert.equal(ctx.$store.stt.recording, true);
  await ctx.toggleSttDictation(); // beendend: onstop -> _sttClearDrainingAfterInserts(rohes rt)
  await flush(ctx);
  assert.equal(ctx._sttDraining, null);
});

test('_sttClearDrainingAfterInserts raeumt keine spaetere Session ab', async () => {
  const ctx = makeCtx();
  ctx._sttDraining = { seq: 2 };
  ctx._sttClearDrainingAfterInserts({ seq: 1 });
  await flush(ctx);
  assert.equal(ctx._sttDraining?.seq, 2);
});

// ── 2. Mikrofon weg: gesendete Segmente kommen noch in den Text ───────────

for (const [name, lose] of [
  ['Track ended', () => tracks.at(-1).listeners.ended()],
  ['Recorder-Fehler', () => recs.at(-1).onerror()],
]) {
  test(`Mikrofon verloren (${name}): schon gesendetes Segment wird noch eingefuegt`, async () => {
    const ctx = makeCtx();
    const pending = deferredFetch(ctx);
    await ctx._sttStart();
    ctx._sttSendSegment(ctx._sttRt, new Blob(['x']), 'audio/webm', 'none');
    lose();
    assert.equal(ctx.$store.stt.recording, false);
    assert.ok(ctx.toasts.some((o) => o.message === 'stt.error.unavailable'));
    pending[0]({ text: 'Hallo Welt', uncertain: null });
    await flush(ctx);
    assert.deepEqual(ctx.inserted, ['Hallo Welt']);
  });
}

// ── 3. VAD-Tick zwischen rec.stop() und onstop ────────────────────────────

test('VAD-Tick bei ausstehendem onstop zaehlt nicht ins geschnittene Segment', () => {
  const ctx = makeCtx();
  ctx.$store.stt.recording = true;
  const now = sttDictationMethods._sttNow();
  ctx._sttRt = {
    seq: 1, analyser: { getByteTimeDomainData(b) { b.fill(220); } }, timeDomain: new Uint8Array(1024),
    threshold: 0.02, startedAt: now, micAlive: true, silentWarned: false, calibrating: false,
    segmentStart: now - 7000, voiceStart: null, lastVoiceTs: now - 7000, hasVoice: false, voicedMs: 0,
    onstopPending: true, rec: { state: 'inactive' }, silenceCutAt: now - 50, boundaryKindForNext: 'sentence',
  };
  ctx._sttVadTick();
  assert.equal(ctx._sttRt.hasVoice, false);
  assert.equal(ctx._sttRt.voicedMs, 0);
  assert.equal(ctx._sttRt.boundaryKindForNext, 'sentence');
});

// ── 4. AudioContext startet nach dem Berechtigungs-Prompt ─────────────────

test('_sttStart weckt einen suspendierten AudioContext', async () => {
  const ctx = makeCtx();
  await ctx._sttStart();
  assert.equal(audioCtxs.at(-1).resumed, 1);
  ctx._sttStop();
});

// ── 6. Diktat-Tracking nur bei echter Einfuegung ──────────────────────────

test('_sttInsertText bucht keine Zeichen, wenn nichts eingefuegt wird', () => {
  let counted = 0;
  const ctx = makeCtx({
    _getEditEl: () => null,
    _trackSttChars: (n) => { counted += n; },
    _sttInsertText: sttDictationMethods._sttInsertText, // echte Methode statt Stub
  });
  ctx._sttInsertText('Hallo Welt', 'sentence');
  ctx._sttInsertText('Neuer Absatz', 'paragraph');
  assert.equal(counted, 0);
});

// ── 7. Verworfene Transkripte nach Kontextwechsel ─────────────────────────

test('Transkript nach Abschnittswechsel verworfen: einmal Info-Toast je Session', async () => {
  const ctx = makeCtx();
  const pending = deferredFetch(ctx);
  await ctx._sttStart();
  const rt = ctx._sttRt;
  ctx._sttSendSegment(rt, new Blob(['x']), 'audio/webm', 'none');
  ctx._sttSendSegment(rt, new Blob(['x']), 'audio/webm', 'none');
  await ctx.toggleSttDictation();
  ctx.currentPage = { id: 2 }; // Sperre in transport.js greift (ohne Stopp)
  pending[0]({ text: 'Eins', uncertain: null });
  pending[1]({ text: 'Zwei', uncertain: null });
  await flush(ctx);
  assert.deepEqual(ctx.inserted, []);
  assert.equal(ctx.toasts.filter((o) => o.message === 'stt.info.dropped').length, 1);
});

test('Kontext-Stopp verwirft ausstehende Transkripte einer beendeten Session: Info-Toast', async () => {
  const ctx = makeCtx();
  deferredFetch(ctx);
  await ctx._sttStart();
  ctx._sttSendSegment(ctx._sttRt, new Blob(['x']), 'audio/webm', 'none');
  await ctx.toggleSttDictation(); // beendend, Transkript steht noch aus
  ctx._sttStopForContext(); // Abschnittswechsel / Edit-Modus verlassen
  assert.equal(ctx.toasts.filter((o) => o.message === 'stt.info.dropped').length, 1);
  assert.equal(ctx._sttDraining, null);
});

test('Kontext-Stopp ohne ausstehende Transkripte: kein Info-Toast', async () => {
  const ctx = makeCtx();
  await ctx._sttStart();
  ctx._sttStopForContext();
  assert.equal(ctx.toasts.filter((o) => o.message === 'stt.info.dropped').length, 0);
  assert.equal(ctx.$store.stt.recording, false);
});
