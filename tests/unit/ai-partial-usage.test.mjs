// Verbrauch abgebrochener Claude-Calls (Timeout, Abbruch, Stream-Fehler): Anthropic
// berechnet Input, Cache und den bis dahin erzeugten Output, die genaue Output-Zahl
// steht aber erst im letzten Event. Der Provider hängt den Stand an den Fehler
// (lib/ai/partial-usage.js), die Aufrufer buchen ihn.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

const require = createRequire(import.meta.url);
useTmpDb('ai-partial-usage');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test';
require('../../db/migrations');
const { db } = require('../../db/connection');
const { runWithContext } = require('../../lib/log-context');
const { _callClaudeWithTools } = require('../../lib/ai/claude');
const { createJob, startJobRun, jobs, jobAbortControllers, aiCall, failJob } = (() => {
  const s = require('../../routes/jobs/shared');
  return { ...s, ...require('../../db/job-runs'), ...require('../../routes/jobs/shared/state') };
})();
const { blockStart, textDelta } = require('./_helpers/claude-sse');

const MODEL = 'claude-opus-5-5';
const START = (read) => ({
  type: 'message_start',
  message: { model: MODEL, usage: { input_tokens: 100, cache_read_input_tokens: read, cache_creation_input_tokens: 500, cache_creation: { ephemeral_1h_input_tokens: 200 } } },
});

// Stream, der nach `events` offen bleibt und erst mit dem Signal endet (wie undici: der
// Reader wirft den Abbruch-Grund). `error`-Events beenden ihn vorher über den Consumer.
function hangingFetch(eventsFor) {
  let n = 0;
  return async (_url, { signal }) => {
    const events = eventsFor(n++);
    const enc = new TextEncoder();
    const body = new ReadableStream({
      start(c) {
        for (const ev of events) c.enqueue(enc.encode(`data: ${JSON.stringify(ev)}\n\n`));
        signal.addEventListener('abort', () => c.error(signal.reason), { once: true });
      },
    });
    return new Response(body, { status: 200 });
  };
}
async function withFetch(impl, aiJob, fn) {
  const real = globalThis.fetch;
  globalThis.fetch = impl;
  try { return await runWithContext({ aiJob: { provider: 'claude', model: MODEL, ...aiJob } }, fn); }
  finally { globalThis.fetch = real; }
}
function startJob() {
  const id = createJob('review', 0, null, 'x');
  jobs.get(id).status = 'running';
  startJobRun(id);
  db.prepare('UPDATE job_runs SET provider = ?, model = ? WHERE job_id = ?').run('claude', MODEL, id);
  return id;
}
const ledger = (id) => db.prepare('SELECT * FROM ai_cost_ledger WHERE source_ref = ?').get(`job:${id}`);
const newTok = () => ({ in: 0, out: 0, ms: 0 });
const call = (id, tok) => aiCall(id, tok, 'p', 's', null, null, 1000, 0.2, 500, 'claude', null, { model: MODEL, label: 'x' });

test('Timeout: Input samt Cache-Aufteilung und sichtbarer Output landen im Ledger', async () => {
  const id = startJob(); const tok = newTok();
  await withFetch(hangingFetch(() => [START(9000), blockStart(0, { type: 'text', text: '' }), textDelta(0, 'x'.repeat(2100))]),
    { timeoutMs: 80 }, () => assert.rejects(call(id, tok), { code: 'AI_TIMEOUT' }));
  failJob(id, new Error('job.error.aiTimeout'));
  const r = ledger(id);
  assert.equal(r.tokens_in, 9600);
  assert.equal(r.cache_read_in, 9000);
  assert.equal(r.cache_creation_in, 500);
  assert.equal(r.cache_creation_1h_in, 200);
  assert.ok(r.tokens_out >= 900 && r.tokens_out <= 1100, `tokens_out ${r.tokens_out}`);
  assert.equal(tok.byPhase.x.calls, 1);
});

test('Timeout mitten im Denken: unsichtbarer Output wird über die Zeit geschätzt, ein verstummter Stream nicht weiter', async () => {
  const { estimateTokensOut } = require('../../lib/ai/partial-usage');
  // 180 s Denken ohne sichtbaren Text (gemessen am 11.12.2026: 18 252 berechnet).
  const est = estimateTokensOut({ model: 'claude-fable-5-2', chars: 0, ms: 180000 });
  assert.ok(est > 14000 && est < 23000, String(est));
  assert.equal(estimateTokensOut({ model: MODEL, chars: 0, ms: 0 }), 0);
  const id = startJob();
  await withFetch(hangingFetch(() => [START(0), blockStart(0, { type: 'thinking', thinking: '' })]),
    { timeoutMs: 400 }, () => assert.rejects(call(id, newTok())));
  failJob(id, new Error('x'));
  assert.ok(ledger(id).tokens_out <= 5, 'ohne weitere Events zählt die Wartezeit nicht');
});

test('Abbruch durch den User: parallele Calls mit demselben Signal buchen je ihren eigenen Stand', async () => {
  const id = startJob(); const tok = newTok();
  await withFetch(hangingFetch((n) => [START(n === 0 ? 1000 : 7000)]), {}, async () => {
    const both = Promise.all([call(id, tok), call(id, tok)]);
    const done = assert.rejects(both, { name: 'AbortError' }).then(() => failJob(id, Object.assign(new Error('a'), { name: 'AbortError' })));
    setTimeout(() => jobAbortControllers.get(id).abort(), 40);
    await done;
  });
  const r = ledger(id);
  assert.equal(jobs.get(id).status, 'cancelled');
  assert.equal(r.tokens_in, 1600 + 7600);
  assert.equal(r.cache_read_in, 8000);
});

test('Fehler vor message_start: nichts zu buchen', async () => {
  const id = startJob(); const tok = newTok();
  await withFetch(hangingFetch(() => []), { timeoutMs: 40 }, () => assert.rejects(call(id, tok), { code: 'AI_TIMEOUT' }));
  assert.equal(tok.in, 0);
});

test('Werkzeug-Pfad: Stream-Fehler trägt Verbrauch und bezahlte Websuchen, einmal abholbar', async () => {
  const { takeAiUsage } = require('../../lib/ai/partial-usage');
  let err;
  await withFetch(hangingFetch(() => [START(50),
    blockStart(0, { type: 'server_tool_use', id: 's1', name: 'web_search', input: {} }),
    { type: 'error', error: { type: 'api_error', message: 'weg' } }]), {},
  () => _callClaudeWithTools([{ role: 'user', content: 'f' }], 's', [], null, null, null).catch(e => { err = e; }));
  const u = takeAiUsage(err);
  assert.equal(u.tokensIn, 650);
  assert.equal(u.provider, 'claude');
  assert.equal(u.aborted, true, 'der Loop schreibt für die Suche keine Verlaufszeile');
  assert.equal(u.model, MODEL);
  assert.equal(u.rawContentBlocks.filter(b => b.name === 'web_search').length, 1);
  assert.equal(takeAiUsage(err), null, 'zweites Abholen bucht nicht doppelt');
});

test('Faktencheck-Judge: geworfener Call wird gebucht', async () => {
  const { _judgeOneFact } = require('../../routes/jobs/komplett/pruefung/job-faktencheck');
  const tok = newTok();
  const fail = async () => { throw Object.assign(new Error('x'), { aiUsage: { tokensIn: 70, tokensOut: 7, rawContentBlocks: [{ type: 'server_tool_use', name: 'web_search' }] } }); };
  await assert.rejects(_judgeOneFact(tok, 'p', 's', null, fail));
  assert.equal(tok.in, 70);
  assert.equal(tok.webSearches, 1);
});
