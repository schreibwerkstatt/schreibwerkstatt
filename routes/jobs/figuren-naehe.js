'use strict';
// Nähe-Einschätzung (Job `figuren-naehe`, docs/graph.md «Nähe»): schätzt für die
// bestehenden Beziehungen eines Buchs die emotionale Nähe (−2 … +2) aus Typ,
// Beschreibung und Rollen der beiden Figuren — ohne Buchtext, ohne neuen
// Komplettlauf. Die Komplettanalyse liefert denselben Wert mit; der Job füllt
// ältere Analysen und lokale Provider nach (dort fehlt das Feld im Schema).
//
// Scope: standardmässig nur Beziehungen ohne Nähe; `alle: true` schätzt alle neu.
// SCHREIBT NUR `figure_relations.naehe` (db/figures/naehe.js).

const express = require('express');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError, jsonBody, jobAbortControllers,
  aiCall, getPrompts, getBookPrompts, tps, startBookJob,
  applyTierAiOverrides, komplettRunningPrecheck,
} = require('./shared');
const { askInBundles } = require('./shared/figure-bundles');
const { resolveProvider } = require('../../lib/ai');
const { listRelationsForNaehe, setRelationNaehe } = require('../../db/figures/naehe');
const { normNaehe } = require('../../lib/relation-naehe');
const { throwIfAborted: throwIfSignalAborted } = require('../../lib/abort.js');

// Beziehungen pro Call: ~200 Zeichen Eingabe und ~15 Ausgabe-Tokens je Zeile.
const BATCH = 80;
const MAX_OUT_TOKENS = 4000;

async function runFigurenNaeheJob(jobId, bookId, userEmail, { alle = false } = {}) {
  const logger = makeJobLogger(jobId);
  // Stufe «leicht» (shared/model-tier.js).
  applyTierAiOverrides(jobId, 'figuren-naehe', resolveProvider({ userEmail }), logger);
  try {
    const { buildNaeheSystemPrompt, buildNaehePrompt, buildNaeheSchema } = await getPrompts(userEmail);
    const signal = () => jobAbortControllers.get(jobId)?.signal;
    const throwIfAborted = () => {
      throwIfSignalAborted(signal());
    };

    updateJob(jobId, { statusText: 'job.phase.naeheCollect', progress: 3 });
    const rels = listRelationsForNaehe(bookId, userEmail, { nurOffen: !alle });
    if (!rels.length) throw i18nError(alle ? 'job.error.naeheNoRelations' : 'job.error.naeheNothingOpen');
    const { BUCH_KONTEXT } = await getBookPrompts(bookId, userEmail);
    const system = buildNaeheSystemPrompt();
    const schema = buildNaeheSchema();

    const queue = [];
    for (let i = 0; i < rels.length; i += BATCH) queue.push(rels.slice(i, i + BATCH));
    const tok = { in: 0, out: 0, ms: 0 };
    const ergebnis = [];
    let fehlend = 0;
    logger.info(`Nähe-Einschätzung Start: book=${bookId} beziehungen=${rels.length} alle=${alle} buendel=${queue.length}`);

    // Bündel-Schleife (Teilen am Output-Cap): shared/figure-bundles.js#askInBundles.
    // Kurzer, bündel-lokaler Schlüssel statt der DB-ID: das Modell schreibt ihn ab.
    const keyed = (batch) => new Map(batch.map((r, i) => [`r${i + 1}`, r]));
    await askInBundles(queue, {
      jobId, statusText: 'job.phase.naeheAsk', logLabel: 'Nähe-Einschätzung', logger, throwIfAborted,
      aiFrom: 8, aiTo: 95,
      ask: (batch, from, to) => aiCall(jobId, tok,
        buildNaehePrompt({
          buchKontext: BUCH_KONTEXT,
          beziehungen: [...keyed(batch)].map(([key, r]) => ({
            key, typ: r.typ, beschreibung: r.beschreibung || '',
            von: r.from_name, vonRolle: r.from_rolle || '', zu: r.to_name, zuRolle: r.to_rolle || '',
          })),
        }),
        system, from, to, batch.length * 25, 0.2, MAX_OUT_TOKENS, undefined, schema,
      ),
      consume: (result, batch) => {
        if (!Array.isArray(result?.bewertungen)) throw i18nError('job.error.naeheMissing');
        const byKey = keyed(batch);
        const gesehen = new Set();
        for (const b of result.bewertungen) {
          const r = byKey.get(String(b?.key || '').trim());
          const v = normNaehe(b?.naehe);
          if (!r || v == null || gesehen.has(r.id)) continue;
          gesehen.add(r.id);
          ergebnis.push({ id: r.id, naehe: v });
        }
        fehlend += batch.length - gesehen.size;
      },
    });

    throwIfAborted();
    const geschrieben = setRelationNaehe(bookId, userEmail, ergebnis);
    const verteilung = { '-2': 0, '-1': 0, '0': 0, '1': 0, '2': 0 };
    for (const e of ergebnis) verteilung[String(e.naehe)]++;
    logger.info(`Nähe-Einschätzung fertig: book=${bookId} geschrieben=${geschrieben}/${rels.length} fehlend=${fehlend} verteilung=${JSON.stringify(verteilung)}`);
    completeJob(jobId, {
      beziehungen: rels.length, geschrieben, fehlend, verteilung,
      tokensIn: tok.in, tokensOut: tok.out,
    }, tps(tok), `${geschrieben}/${rels.length}`);
  } catch (e) {
    if (e.name !== 'AbortError') logger.error(`Nähe-Einschätzung Fehler book=${bookId}: ${e.message}`, { stack: e.cause?.stack || e.stack });
    failJob(jobId, e);
  }
}

const figurenNaeheRouter = express.Router();

// 'editor': der Lauf schreibt an den Beziehungen. Ein Lauf pro Buch und User.
// Läuft eine Komplettanalyse → 409 (shared/start-job.js#komplettRunningPrecheck):
// sie ersetzt die Beziehungen, eine parallel geschätzte Nähe ginge verloren.
figurenNaeheRouter.post('/figuren-naehe', jsonBody, (req, res) => startBookJob(req, res, {
  type: 'figuren-naehe', minRole: 'editor', label: 'job.label.figurenNaehe',
  precheck: komplettRunningPrecheck,
  run: (jobId, { bookId, userEmail }) => runFigurenNaeheJob(jobId, bookId, userEmail, { alle: req.body?.alle === true }),
}));

module.exports = { figurenNaeheRouter, runFigurenNaeheJob };
