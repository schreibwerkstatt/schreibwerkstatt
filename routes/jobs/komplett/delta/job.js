'use strict';
// Delta-Lauf der Komplettanalyse («Nur Änderungen»): liest nur die Abschnitte, deren Text
// sich seit der letzten Analyse geändert hat, und gleicht sie mit dem Katalog ab
// (docs/komplett.md «Delta-Lauf»). Eigener Job-Typ `komplett-delta`: in Statistik, Kosten
// und Vergleichsbasis darf er nie als Volllauf zählen.
//
// Jeder Block speichert für sich und rückt dabei seinen Textstand vor. Abbruch oder Fehler
// verlieren darum nur, was noch nicht gelesen war; der nächste Delta-Lauf holt genau das nach.
const {
  updateJob, i18nErrText, contentHttpError, getPrompts, getBookPrompts, BATCH_SIZE, throwIfCancelled,
} = require('../../shared');
const { KOMPLETT_DELTA_PHASES, normalizeDeltaScope } = require('../../../../lib/komplett-scope');
const { startLauf, setSpelling, failLauf } = require('../lauf-start');
const { finishLauf, katalogBereiche } = require('../lauf-abschluss');
const { buildDeltaPlan } = require('./plan');
const { contentIdMaps, saveDeltaBlock, seedTextState, retireRemovedSections } = require('./save');
const { retireVanishedSongs } = require('./songs');
const { runZeitstrahlPhase } = require('../phases/beziehungen-zeitstrahl');
const { timelineOpen, timelineDue, openCatalogSteps, seedTimelineState } = require('../../../../db/komplett-zeitstrahl-stand');
const { komplettMaxTokens } = require('../phases/tokens');
const { COST_LABEL, costTier } = require('../cost-labels');
const { isJudgeEnabled, askPairs } = require('../paar-urteil');

// Ein Delta-Lauf gleicht immer alle Bereiche des Katalogs ab.
const ALLE_BEREICHE = { orte: true, szenen: true, ereignisse: true, songs: true };

const END = Object.fromEntries(KOMPLETT_DELTA_PHASES.map(p => [p.key, p.end]));

// Fehler EINER Antwort: der Block fällt aus, die übrigen laufen weiter. Alles andere
// (Netz, Kontingent, DB) träfe auch den nächsten Block und beendet den Lauf.
const SOFT_BLOCK_ERRORS = new Set(['job.error.aiTruncated', 'job.error.aiRefusal', 'job.error.aiEmpty', 'job.error.parseFailed', 'job.error.komplettDeltaMissing']);

const _sum = (stats, key) => Object.values(stats).reduce((n, s) => n + (s?.[key] || 0), 0);

/** Alle Blöcke nacheinander: Prompt bauen, fragen, speichern. Eine abgeschnittene Antwort
 *  halbiert ihren Block, solange er mehrere Abschnitte trägt.
 *  `stand` trägt, was gespeichert ist — er gilt auch, wenn der Lauf hier mit einem Fehler endet. */
async function _runBlocks({ jobId, bookIdInt, email, bookName, plan, call, tok, sys, prompts, provider, signal, log, warnings, stand }) {
  const { changes, prepare } = plan;
  const queue = [...plan.blocks];
  const { total, failed } = stand;
  let done = 0, lastError = null;
  const pct = (n) => Math.round(END.loadPages + (END.deltaBlocks - END.loadPages) * n / (done + queue.length || 1));
  const judge = isJudgeEnabled(provider)
    ? (paare) => askPairs({ call, jobId, tok, sys, prompts, provider }, prompts.buildDeltaDublettenPrompt(bookName, paare)) : null;
  while (queue.length) {
    throwIfCancelled(jobId);
    const from = pct(done), to = pct(done + 1);
    updateJob(jobId, { progress: from, statusText: 'job.phase.deltaBlock', statusParams: { current: done + 1, total: done + queue.length } });
    const pages = queue.shift();
    const block = prepare(pages);
    try {
      const raw = await call(jobId, tok, block.prompt, sys.SYSTEM_KOMPLETT_DELTA_BLOCKS, from, to,
        undefined, 0.2, komplettMaxTokens(provider), prompts.SCHEMA_KOMPLETT_DELTA, costTier(COST_LABEL.delta));
      const { stats, songsGesehen: ids } = await saveDeltaBlock({ bookId: bookIdInt, userEmail: email, raw, block, changes, log, signal, judge, warnings });
      for (const p of pages) stand.gespeichert.add(p.id);
      for (const k of Object.keys(total)) total[k] += _sum(stats, k);
      stand.songsGesehen = ids && stand.songsGesehen && new Set([...stand.songsGesehen, ...ids]);
    } catch (e) {
      if (!SOFT_BLOCK_ERRORS.has(e.message)) throw e;
      if (e.message === 'job.error.aiTruncated' && pages.length > 1) {
        const half = Math.ceil(pages.length / 2);
        queue.unshift(pages.slice(0, half), pages.slice(half));
        log.warn(`Delta-Block mit ${pages.length} Abschnitten abgeschnitten – in zwei Hälften neu.`);
        continue;
      }
      lastError = e;
      failed.push(...pages);
      log.warn(`Delta-Block mit ${pages.length} Abschnitten ausgefallen (${i18nErrText(e)}) – Bestand bleibt, gilt weiter als geändert.`);
    }
    done++;
  }
  if (lastError && failed.length === changes.changed.length) throw lastError;
}

/** @param {object} opts.scope  Prüfungen danach (lib/komplett-scope.js#normalizeDeltaScope) */
async function runKomplettDeltaJob(jobId, bookId, bookName, userEmail, opts = {}) {
  const bookIdInt = parseInt(bookId);
  const email = userEmail || null;
  const scope = normalizeDeltaScope(opts.scope);
  const lauf = startLauf({ jobId, userEmail, name: 'Delta-Lauf' });
  const { log, pt, provider, call, tok, signal } = lauf;
  try {
    const prompts = await getPrompts(userEmail);
    const sys = await getBookPrompts(bookId, email);
    updateJob(jobId, { statusText: 'job.phase.loadingPages', progress: 0 });
    const plan = await buildDeltaPlan({
      bookId: bookIdInt, userEmail: email, bookName, prompts, signal,
      onProgress: (i, total) => updateJob(jobId, {
        progress: Math.round((i / total) * END.loadPages), statusText: 'job.phase.readingPages',
        statusParams: { from: i + 1, to: Math.min(i + BATCH_SIZE, total), total },
      }),
    }).catch(e => { throw contentHttpError(e); });
    const { changes, blocks } = plan;
    log.info(`Delta-Lauf: ${changes.changed.length} von ${changes.contents.length} Abschnitten geändert `
      + `(${Math.round(changes.changedRatio * 100)} % des Texts, Basis «${changes.basis}»${changes.sicher ? '' : ', geschätzt'}), `
      + `${changes.removedIds.length} ohne Text, ${blocks.length} Blöcke.`);
    // Schritte, die der letzte Volllauf nicht schaffte: ihr Bereich hinkt nach, und ein Lauf
    // über das Geänderte holt sie nicht nach. Den Zeitstrahl baut er selbst.
    const offen = openCatalogSteps(bookIdInt, email).map(key => ({ key }));
    const nichtsGeaendert = !changes.changed.length && !changes.removedIds.length;
    if (nichtsGeaendert && timelineOpen(bookIdInt, email)) {
      log.info('Kein Abschnitt geändert, aber der Zeitstrahl passt nicht zu den Ereignissen – er wird nachgeholt.');
    } else if (nichtsGeaendert) {
      await finishLauf(lauf, {
        jobId, bookId: bookIdInt, bookName, email, scope, warnings: [],
        result: { empty: true, delta: { abschnitte: 0, neu: 0, geaendert: 0, weg: 0 } }, summary: 'nichts geändert',
        stand: { bereiche: katalogBereiche(ALLE_BEREICHE, null, offen), ohneKi: true },
      });
      return;
    }
    setSpelling(lauf, bookIdInt, email, changes.contents.map(p => p.text).join('\n'));
    pt.mark('Laden');

    const warnings = [];
    seedTextState(changes, email);
    seedTimelineState(bookIdInt, email);
    const retired = retireRemovedSections({ bookId: bookIdInt, userEmail: email, pageIds: changes.removedIds, log });
    // `songsGesehen`: null, sobald ein Block dazu nichts sagt.
    const stand = { total: { neu: 0, geaendert: 0, weg: 0 }, failed: [], gespeichert: new Set(), songsGesehen: new Set() };
    const { total, failed } = stand;
    // Verglichen wird nur, was gespeichert ist: alles andere gilt weiter als geändert.
    const songsWeg = async () => (stand.songsGesehen ? retireVanishedSongs({
      bookId: bookIdInt, userEmail: email, changes, gesehen: stand.songsGesehen, log,
      skipIds: new Set(changes.changed.filter(p => !stand.gespeichert.has(p.id)).map(p => p.id)),
    }) : 0);
    try {
      await _runBlocks({ jobId, bookIdInt, email, bookName, plan, call, tok, sys, prompts, provider, signal, log, warnings, stand });
    } catch (e) {
      // Gespeicherte Abschnitte gelten als gelesen, der nächste Lauf vergleicht sie nicht
      // mehr: ihre gestrichenen Songs fallen jetzt oder nie.
      await songsWeg().catch(err => log.warn(`Gestrichene Songs nach dem Abbruch nicht entfernt: ${err.message}`));
      throw e;
    }
    total.weg += retired.szenen.length + retired.ereignisse + retired.fakten;
    total.weg += await songsWeg();
    pt.mark('Abgleich');

    if (failed.length) {
      warnings.push({ key: 'job.warn.deltaBlocksFailed', params: { n: failed.length, titel: failed.slice(0, 5).map(p => p.title).join(', ') + (failed.length > 5 ? ' …' : '') } });
    }
    throwIfCancelled(jobId);
    if (timelineDue(bookIdInt, email)) {
      await runZeitstrahlPhase({
        jobId, bookIdInt, email, call, tok, log, prompts, sys, warnings,
        idMaps: contentIdMaps(changes.contents), effectiveProvider: provider,
      });
    } else log.info('Zeitstrahl: Ereignisse unverändert – kein neuer Aufbau.');
    pt.mark('Zeitstrahl');

    const delta = { abschnitte: changes.changed.length - failed.length + changes.removedIds.length, ...total };
    await finishLauf(lauf, {
      jobId, bookId: bookIdInt, bookName, email, scope, warnings, result: { delta },
      stand: { bereiche: katalogBereiche(ALLE_BEREICHE, { teilweise: failed.length > 0 }, [...offen.filter(w => w.key !== 'job.warn.timelineFailed'), ...warnings]), delta: true },
      summary: `delta abschnitte=${delta.abschnitte} neu=${delta.neu} geaendert=${delta.geaendert} weg=${delta.weg}`,
    });
  } catch (e) { failLauf(jobId, log, e); }
}

module.exports = { runKomplettDeltaJob };
