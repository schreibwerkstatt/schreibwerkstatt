'use strict';

// Gemeinsame Werkzeuge der KI-Phasen des Finetune-Exports (samples/ai-augment.js,
// samples/reader/ai.js): Cache-Signatur, Bereinigung generierter Fragen und ein
// kleiner Pool, damit grosse Bücher den Provider nicht überrennen.

const crypto = require('crypto');
const { resolveProvider } = require('../../../../lib/ai');
const { cutResultLeaks } = require('../../../../lib/ai/schema-leak');
const { _modelName } = require('../../shared/model');
const { i18nError } = require('../../shared/jobs');

const AUGMENT_CONCURRENCY = 4;
// Haiku hat Rate-Limits und Preis für mehr parallele Calls; die schweren Modelle
// bleiben beim kleinen Pool. `model` ist das effektiv laufende (`ctx.aiModel`).
const AUGMENT_CONCURRENCY_HAIKU = 12;

function augmentConcurrency(model) {
  return /claude-haiku/.test(String(model || '')) ? AUGMENT_CONCURRENCY_HAIKU : AUGMENT_CONCURRENCY;
}

// Output-Deckel eines Augment-Calls aus der erwarteten Antwortlänge. Haiku 5+ denkt
// adaptiv, und das Denken zählt gegen dasselbe `max_tokens` wie das JSON — ein fester
// Deckel von 1500 truncierte lange Texte (Entwicklungsbogen einer Hauptfigur, Orte).
// Bezahlt wird nur, was erzeugt wird; der Deckel fängt nur Ausreisser ab.
const AUGMENT_THINK_RESERVE = 3000;
const AUGMENT_MAX_TOKENS_CAP = 16000;

function augmentMaxTokens(expectedChars) {
  return Math.min(AUGMENT_MAX_TOKENS_CAP, AUGMENT_THINK_RESERVE + Math.ceil(Math.max(0, expectedChars || 0) / 2.5));
}

function sha1(s) {
  return crypto.createHash('sha1').update(typeof s === 'string' ? s : JSON.stringify(s)).digest('hex');
}

function trimInstr(s) {
  return String(s || '').trim().replace(/^["“”„«»‹›']+|["“”„«»‹›']+$/g, '').trim();
}

async function pmap(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const idx = i++;
      if (idx >= items.length) return;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}

// Cache-Tag der Augment-Calls (finetune_ai_cache): das laufende Modell (`ctx.aiModel`,
// beim Job-Start aus der Stufe des effektiven Providers gebunden), sonst das Modell
// aus dem Provider DES USERS (KI-Profil > global) — nie der globale ai.provider,
// sonst teilten sich zwei Modelle einen Cache-Eintrag.
function augmentVersionTag(ctx, prompts) {
  const opts = { userEmail: ctx.userEmail };
  const model = ctx.aiModel || _modelName(resolveProvider(opts), opts);
  return `${model}:${prompts.PROMPTS_VERSION || ''}`;
}

// Ein JSON-Rest in einem Textfeld fällt weg, bevor die Antwort in den Cache oder ein
// Sample geht. Bleibt ein Feld ohne Text, läuft der Call einmal neu; danach gilt er als
// gescheitert — eine geleerte Antwort im Cache fehlte sonst in jedem weiteren Export.
async function cleanCall(ctx, phase, label, fn, source) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    let emptied = false;
    const r = cutResultLeaks(await fn(), source, (leak, kept) => {
      if (!kept) emptied = true;
      ctx.logger?.warn(`${phase}: ${label} mit JSON-Rest in der Antwort (${leak.length} Zeichen: ${JSON.stringify(leak.slice(0, 80))}) — ${kept ? 'abgeschnitten' : `kein ganzer Satz davor, Versuch ${attempt}/2`}.`);
    });
    if (!emptied) return r;
  }
  throw new Error('JSON-Rest ohne brauchbaren Text, auch im zweiten Versuch');
}

// Ein KI-Call einer Export-Phase: zählt Versuche und Fehlschläge je Phase in
// `ctx.aiCalls` (geht in `stats.aiCalls`, die Karte warnt bei Fehlschlägen) und
// liefert bei Fehler `null`, damit ein einzelner Call den Export nicht abbricht.
// AbortError (Job abgebrochen) wird immer weitergeworfen. `source` = Stoff des Calls,
// Massstab für den JSON-Rest (lib/ai/schema-leak.js).
async function aiTry(ctx, phase, label, fn, source = '') {
  const calls = ctx.aiCalls || (ctx.aiCalls = {});
  const c = calls[phase] || (calls[phase] = { ok: 0, failed: 0 });
  try {
    const r = await cleanCall(ctx, phase, label, fn, source);
    c.ok++;
    return r;
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    c.failed++;
    ctx.logger?.warn(`${phase}: ${label} fehlgeschlagen: ${err.message}`);
    return null;
  }
}

// Bricht den Export ab, wenn eine Phase überwiegend scheitert (Provider-Ausfall,
// 429-Sturm): sonst meldet der Job «fertig» mit fehlenden KI-Samples. Ab 10
// Versuchen und mehr als der Hälfte Fehlschlägen.
const AI_FAIL_MIN_CALLS = 10;
function assertAiHealthy(ctx) {
  for (const [phase, c] of Object.entries(ctx.aiCalls || {})) {
    const total = c.ok + c.failed;
    if (total >= AI_FAIL_MIN_CALLS && c.failed * 2 > total) {
      ctx.logger?.error(`KI-Phase ${phase}: ${c.failed}/${total} Calls fehlgeschlagen — Export abgebrochen.`);
      throw i18nError('finetune.error.aiPhaseFailed', { phase, failed: c.failed, total });
    }
  }
}

module.exports = { aiTry, assertAiHealthy, AI_FAIL_MIN_CALLS, augmentVersionTag, AUGMENT_CONCURRENCY, AUGMENT_CONCURRENCY_HAIKU, augmentConcurrency, augmentMaxTokens, sha1, trimInstr, pmap };
