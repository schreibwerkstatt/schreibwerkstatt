// Unit: KI-Phasen des Finetune-Exports teilen einen Token-Zähler und zählen
// Fehlschläge (routes/jobs/finetune-export/lib/augment-util.js#aiTry).
// aiCall schreibt die Token-Summe absolut in den Job und das Kosten-Ledger bucht
// eine Zeile pro Job: legt eine Phase ihren eigenen Zähler an, bucht der Job nur
// die letzte Phase. Fehlschläge dürfen den Export nicht still lückenhaft lassen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { aiTry, assertAiHealthy, AI_FAIL_MIN_CALLS } = require('../../routes/jobs/finetune-export/lib/augment-util.js');

const quiet = { warn() {}, error() {} };

test('aiTry zählt Erfolg und Fehlschlag je Phase, liefert null bei Fehler', async () => {
  const ctx = { logger: quiet, aiCalls: {} };
  assert.deepEqual(await aiTry(ctx, 'p', 'x', async () => ({ ok: 1 })), { ok: 1 });
  assert.equal(await aiTry(ctx, 'p', 'y', async () => { throw new Error('429'); }), null);
  assert.deepEqual(ctx.aiCalls.p, { ok: 1, failed: 1 });
});

test('aiTry reicht AbortError durch', async () => {
  const ctx = { logger: quiet, aiCalls: {} };
  const e = new Error('abort'); e.name = 'AbortError';
  await assert.rejects(aiTry(ctx, 'p', 'x', async () => { throw e; }), /abort/);
});

test('aiTry zählt über Sub-Kontexte (Spread) in denselben Zähler', async () => {
  const ctx = { logger: quiet, aiCalls: {} };
  const sub = { ...ctx, prompts: {} };
  await aiTry(sub, 'p', 'x', async () => 1);
  assert.equal(ctx.aiCalls.p.ok, 1);
});

test('assertAiHealthy wirft erst ab Mindestzahl und mehr als der Hälfte Fehlschlägen', () => {
  const n = AI_FAIL_MIN_CALLS;
  assert.doesNotThrow(() => assertAiHealthy({ logger: quiet, aiCalls: { p: { ok: 0, failed: n - 1 } } }));
  assert.doesNotThrow(() => assertAiHealthy({ logger: quiet, aiCalls: { p: { ok: n / 2, failed: n / 2 } } }));
  assert.throws(() => assertAiHealthy({ logger: quiet, aiCalls: { p: { ok: 1, failed: n } } }),
    e => e.message === 'finetune.error.aiPhaseFailed' && e.i18nParams.failed === n);
});

test('keine KI-Phase legt einen eigenen Token-Zähler an', () => {
  for (const f of ['samples/ai-augment.js', 'samples/reader/ai.js', 'samples/core-facts/ai-paraphrase.js']) {
    const src = readFileSync(new URL('../../routes/jobs/finetune-export/' + f, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /tok\s*[:=]\s*\{\s*in:\s*0/, f);
  }
  const idx = readFileSync(new URL('../../routes/jobs/finetune-export/index.js', import.meta.url), 'utf8');
  assert.match(idx, /tok:\s*\{\s*in:\s*0/);
});

test('aiTry schneidet JSON-Reste aus den Textfeldern und nennt Phase und Eintrag im Log', async () => {
  const warns = [];
  const ctx = { logger: { warn: (m) => warns.push(m) }, aiCalls: {} };
  const r = await aiTry(ctx, 'voice-rewrite', 'ort:21', async () => ({ antwort: "Er blieb in der FDP.»}.</antwort>I'm sorry, but I can't continue.{" }));
  assert.deepEqual(r, { antwort: 'Er blieb in der FDP.' });
  assert.equal(warns.length, 1);
  assert.match(warns[0], /voice-rewrite: ort:21/);
  assert.equal(ctx.aiCalls['voice-rewrite'].ok, 1);
});

test('aiTry: Feld ohne brauchbaren Text → ein zweiter Versuch, danach Fehlschlag statt leerer Antwort im Cache', async () => {
  const ctx = { logger: quiet, aiCalls: {} };
  const replies = [{ antwort: 'Er blieb in der»}' }, { antwort: 'Er blieb in der FDP.' }];
  assert.deepEqual(await aiTry(ctx, 'p', 'x', async () => replies.shift()), { antwort: 'Er blieb in der FDP.' });
  assert.deepEqual(ctx.aiCalls.p, { ok: 1, failed: 0 });
  let n = 0;
  assert.equal(await aiTry(ctx, 'p', 'y', async () => { n++; return { antwort: 'Er blieb in der»}' }; }), null);
  assert.equal(n, 2);
  assert.deepEqual(ctx.aiCalls.p, { ok: 1, failed: 1 });
});

test('aiTry: Klammern, die schon im Stoff stehen, sind kein JSON-Rest', async () => {
  const ctx = { logger: quiet, aiCalls: {} };
  const r = { antwort: 'Erkläre greet() { return 1 }.' };
  assert.deepEqual(await aiTry(ctx, 'p', 'x', async () => r, 'function greet() { return 1 }'), r);
});

test('jeder aiTry-Aufruf des Exports nennt seinen Stoff', () => {
  for (const [f, sources] of [
    ['samples/ai-augment.js', ['passage', 'ent.json', '[t.text, styleSamples]']],
    ['samples/core-facts/ai-paraphrase.js', ['[question, answer]', '[probe, answer]']],
    ['samples/reader/ai.js', ['source']],
  ]) {
    const src = readFileSync(new URL(`../../routes/jobs/finetune-export/${f}`, import.meta.url), 'utf8');
    assert.equal((src.match(/await aiTry\(/g) || []).length, sources.length, f);
    for (const s of sources) assert.ok(src.includes(`), ${s});`), `${f}: ${s}`);
  }
});
