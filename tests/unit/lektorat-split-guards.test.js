'use strict';
// Lektorat-Pipeline (routes/jobs/lektorat-split.js): Pflichtfelder jedes Passes,
// Stücke nur, wenn wirklich zerlegt wird, Wiederholung bei abgerissener
// Übertragung, Abbruch der übrigen Calls eines Abschnitts, wenn einer scheitert.
// docs/lektorat.md «Pipeline (Server)».

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('lektorat-split-guards');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
require('../../db/migrations');

const ROOT = path.resolve(__dirname, '..', '..');
const appSettings = require('../../lib/app-settings');

// aiCall vor dem Laden von lektorat-split ersetzen (das Modul destrukturiert beim Laden).
// Je Test setzt `handler` die Antwort; Argument 14 ist das Abbruch-Signal des Calls.
const shared = require('../../routes/jobs/shared');
let handler = null;
const calls = [];
shared.aiCall = async (...args) => {
  const [, , rawPrompt, , , , , , , , schema, , onStart, label, signal] = args;
  const prompt = Array.isArray(rawPrompt) ? rawPrompt.map(b => b.text).join('') : rawPrompt;
  const call = { prompt, schema, label, signal, kind: _kind(prompt, schema) };
  calls.push(call);
  onStart?.();
  return handler(call);
};
function _kind(prompt, schema) {
  const props = schema?.properties || {};
  if (!props.fehler) return 'bewertung';
  if (/STILISTISCHE Schwächen/.test(prompt)) return 'stil';
  return /Rechtschreibfehler, Grammatikfehler/.test(prompt) ? 'kombi' : 'objektiv';
}
const { lektoratAnalyze } = require('../../routes/jobs/lektorat-split');
const { chunksFor, chunkText } = require('../../lib/lektorat-chunks');
const { makeSemaphore } = require('../../lib/ai/shared');
const { _runSig, stylisticCapForText, effectiveStylisticCap } = require('../../routes/jobs/lektorat-filter');

let promptsPromise;
function prompts() {
  promptsPromise ||= import(pathToFileURL(path.join(ROOT, 'public', 'js', 'prompts.js')).href).then(p => {
    p.configurePrompts(JSON.parse(fs.readFileSync(path.join(ROOT, 'prompt-config.json'), 'utf8')), 'claude');
    return p;
  });
  return promptsPromise;
}

const longText = (n, len = 1000) => Array.from({ length: n }, (_, i) =>
  `Absatz${i} beginnt hier. ` + 'Ein Satz, der den Absatz füllt. '.repeat(Math.ceil(len / 32)).trim()).join('\n\n');
const GIANT = 'Ein langer Satz ohne Absatz. '.repeat(600).trim(); // ~17K Zeichen, ein Absatz

const BEWERTUNG = { szenen: [{ titel: 'T', wertung: 'stark', kommentar: 'k' }], stilanalyse: 'S', fazit: 'F' };
const ok = (call) => (call.kind === 'bewertung' ? BEWERTUNG : { fehler: [] });

async function analyze(text, extra = {}) {
  const p = await prompts();
  return lektoratAnalyze({
    jobId: null, tok: {}, text, local: false, prompts: p, system: 'SYS', buchtyp: 'roman',
    fromPct: null, toPct: null, promptOpts: { langCode: 'de', locale: 'de-CH', figuren: [], orte: [] },
    ...extra,
  });
}

test.beforeEach(() => {
  appSettings.set('ai.lektorat_split', true);
  appSettings.set('ai.lektorat_chunk_chars', 10000);
  calls.length = 0;
  handler = ok;
});

// ── Pflichtfelder ────────────────────────────────────────────────────────────

test('Objektiv-Pass ohne fehler-Array wirft, am Stück', async () => {
  handler = (c) => (c.kind === 'objektiv' ? {} : { fehler: [], ...BEWERTUNG });
  await assert.rejects(analyze(longText(3)), /job\.error\.fehlerArrayMissing/);
});

test('Objektiv-Pass ohne fehler-Array wirft, in Stücken', async () => {
  handler = (c) => (c.kind === 'objektiv' ? { irgendwas: [] } : ok(c));
  await assert.rejects(analyze(longText(30)), /job\.error\.fehlerArrayMissing/);
});

test('Bewertungs-Pass ohne Pflichtfelder wirft (Split in Stücken)', async () => {
  handler = (c) => (c.kind === 'bewertung' ? {} : ok(c));
  await assert.rejects(analyze(longText(30)), /job\.error\.bewertungMissing/);
});

test('Bewertungs-Pass ohne Pflichtfelder wirft (Kombi in Stücken, openai-compat)', async () => {
  handler = (c) => (c.kind === 'bewertung' ? { szenen: 'kaputt', stilanalyse: 'S', fazit: 'F' } : ok(c));
  await assert.rejects(analyze(longText(30), { provider: 'openai-compat' }), /job\.error\.bewertungMissing/);
});

test('Bewertungs-Pass mit allen Pflichtfeldern geht durch', async () => {
  const r = await analyze(longText(30));
  assert.deepEqual(r.szenen, BEWERTUNG.szenen);
  assert.equal(r.fazit, 'F');
});

// ── Ein Stück ist kein Zerlegen ──────────────────────────────────────────────

test('chunksFor: ein Riesenabsatz über der Schwelle wird nicht zerlegt', () => {
  assert.equal(chunkText(GIANT).length, 1);
  assert.equal(chunksFor(GIANT, { split: true }), null, 'ein Stück = am Stück');
  assert.ok(chunksFor(longText(30), { split: true }).length >= 2);
  assert.equal(chunksFor(longText(30), { split: true, local: true }), null);
});

test('Riesenabsatz im Split: zwei Calls am Stück, kein Bewertungs-Pass', async () => {
  handler = (c) => (c.kind === 'objektiv' ? { fehler: [] } : { fehler: [], ...BEWERTUNG });
  const r = await analyze(GIANT);
  assert.deepEqual(calls.map(c => c.kind).sort(), ['objektiv', 'stil']);
  assert.deepEqual(r.szenen, BEWERTUNG.szenen);
});

test('Riesenabsatz: Signatur und Stil-Obergrenze wie am Stück', () => {
  const sig = _runSig(false, GIANT, 'claude');
  assert.equal(sig.ck, undefined, 'kein ck für einen nicht zerlegten Abschnitt');
  assert.equal(stylisticCapForText(GIANT), effectiveStylisticCap(GIANT.length));
});

test('Signatur eines zerlegten Abschnitts trägt die Grösse des Lesekontexts', () => {
  const { CHUNK_CONTEXT_CHARS } = require('../../lib/lektorat-chunks');
  const sig = _runSig(false, longText(30), 'claude');
  assert.ok(sig.ck && sig.ck.split('/').includes(String(CHUNK_CONTEXT_CHARS)), `ck: ${sig.ck}`);
});

// ── Wiederholung und Abbruch ─────────────────────────────────────────────────

test('abgerissene Übertragung: der Teil-Call wird einmal wiederholt', async () => {
  let failed = false;
  handler = (c) => {
    if (c.kind === 'objektiv' && !failed) {
      failed = true;
      const e = new Error('job.error.aiStreamInterrupted');
      e.code = 'AI_STREAM_INTERRUPTED';
      throw e;
    }
    return c.kind === 'objektiv' ? { fehler: [] } : { fehler: [], ...BEWERTUNG };
  };
  const r = await analyze(longText(3));
  assert.ok(Array.isArray(r.fehler));
  assert.equal(calls.filter(c => c.kind === 'objektiv').length, 2);
});

test('scheitert ein Teil-Call, werden die übrigen Calls des Abschnitts abgebrochen', async () => {
  handler = (c) => new Promise((resolve, reject) => {
    if (c.kind === 'objektiv' && calls.filter(x => x.kind === 'objektiv').length === 1) {
      setTimeout(() => reject(new Error('kaputt')), 5);
      return;
    }
    const t = setTimeout(() => resolve(ok(c)), 200);
    c.signal?.addEventListener('abort', () => {
      clearTimeout(t);
      const e = new Error('abgebrochen'); e.name = 'AbortError'; reject(e);
    }, { once: true });
  });
  await assert.rejects(analyze(longText(30)), /kaputt/);
  const failedCall = calls.find(c => c.kind === 'objektiv');
  const others = calls.filter(c => c !== failedCall);
  assert.ok(others.length > 0);
  assert.ok(others.every(c => c.signal?.aborted), 'alle übrigen Calls tragen ein abgebrochenes Signal');
});

test('nach dem Scheitern starten wartende Calls der Semaphore nicht mehr', async () => {
  handler = (c) => new Promise((resolve, reject) => {
    if (c.kind === 'objektiv') { setTimeout(() => reject(new Error('kaputt')), 5); return; }
    const t = setTimeout(() => resolve(ok(c)), 100);
    c.signal?.addEventListener('abort', () => {
      clearTimeout(t);
      const e = new Error('abgebrochen'); e.name = 'AbortError'; reject(e);
    }, { once: true });
  });
  await assert.rejects(analyze(longText(30), { callLimit: makeSemaphore(() => 2) }), /kaputt/);
  await new Promise(r => setTimeout(r, 150));
  assert.equal(calls.length, 2, `gestartet: ${calls.map(c => c.kind).join(', ')}`);
});
