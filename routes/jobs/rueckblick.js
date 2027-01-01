'use strict';
// Tagebuch-Rückblick: rückwärtsgewandte KI-Verdichtung datierter Einträge eines
// Zeitraums (Monat 'YYYY-MM' oder Jahr 'YYYY'). Liest nur, schreibt NIE in den
// Buchtext (App-Philosophie). Single-Pass über alle Einträge; Map-Reduce über
// Monate, wenn der Zeitraum das Input-Budget sprengt. Endergebnis-Cache pro
// (Buch, User, Zeitraum, Provider), dazu je Monat ein Teilergebnis
// (`<YYYY-MM>#part`), das ein Jahresrückblick statt eines neuen Map-Calls
// übernimmt. Vorlage: routes/jobs/review.js.
const express = require('express');
const {
  db,
  loadRueckblickCache, saveRueckblickCache, insertRueckblick, latestRueckblickJson,
  touchRueckblick,
} = require('../../db/schema');
const { previousRueckblick } = require('../../db/rueckblick');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError, contentHttpError,
  aiCall, getPrompts, getBookPrompts,
  loadOrderedBookContents, loadPageContents,
  chunkLimitsFor, BATCH_SIZE, tps, getFiguren, applyTierAiOverrides,
  jsonBody,
  startBookJob,
  bookTextOpts, jobAbortSignal } = require('./shared');
const { applyEffortSetting } = require('./shared/model');
const { mergeRueckblickFacets, clusterThemen, overlongLabels, THEMEN_LABEL_MAX_WORDS } = require('./rueckblick-facets');
const {
  parseZeitraum: _parseZeitraum, entryDate: _entryDate, matchesZeitraum: _matchesZeitraum,
  previousZeitraum: _previousZeitraum, verifyRueckblickBelege,
} = require('./rueckblick-dates');
const crypto = require('crypto');
const { toIntId } = require('../../lib/validate');
const { sessionEmail } = require('../../lib/acl');
const { isTagebuchBook } = require('../../lib/buchtyp');
const { throwIfAborted } = require('../../lib/abort.js');

const rueckblickRouter = express.Router();

// Inhalts-Signatur der Einträge: id + Hash aus Name und Text. Der Name gehört
// dazu, weil er den Eintrag datiert: nach einem Umdatieren zeigten die Belege des
// alten Ergebnisses ins Leere und fielen der Belegprüfung zum Opfer. Bewusst nicht
// updated_at — ein Speichern ohne Änderung soll keinen neuen KI-Call auslösen.
function _contentSig(entries) {
  return entries
    .map(e => `${e.id}:${crypto.createHash('sha1').update(`${e.titel || ''}\n${e.text || ''}`).digest('hex').slice(0, 16)}`)
    .sort().join('|');
}

// Cache-Schlüssel des Monats-Teilergebnisses (gleiche Tabelle, eigener Zeitraum-
// Schlüssel). Ohne Vor-Rückblick in der Signatur: ein Teilergebnis gilt, solange
// Einträge, Modell und Prompt gleich sind.
const _partKey = (monthKey) => `${monthKey}#part`;
const MONTH_KEY_RE = /^\d{4}-\d{2}$/;
const _partSig = (entries, cacheVersion) => `${_contentSig(entries)}||part||${cacheVersion}`;

// Teilt die (nach Datum sortierten) Einträge in Map-Gruppen für den Reduce-Pass.
// Deckt ein Jahres-Zeitraum mehrere Monate ab, ist jede Gruppe ein Monat; Einträge,
// die nur aufs Jahr datiert sind, bilden eine Rest-Gruppe mit dem Jahr als Label. Fällt
// alles in einen Monat (Monats-Zeitraum oder Jahr mit nur einem belegten Monat),
// werden die Einträge größenbasiert gechunkt — so bleibt auch ein einzelner
// überlanger Monat unter dem Per-Chunk-Budget (byMonth.size == 1 → kein Split).
// `month` kennzeichnet einen ganzen Monat (Teilergebnis im Cache). Am Label wäre er
// nicht zu erkennen: ein Stück aus nur einem aufs Monat datierten Eintrag trägt
// dasselbe «2006-12».
// Ein für sich zu großer Einzeleintrag bildet notfalls eine eigene Gruppe.
function _chunkGroups(entries, z, perChunkLimit) {
  const byMonth = new Map();
  for (const e of entries) {
    const key = e.monthKey || String(z.year);
    if (!byMonth.has(key)) byMonth.set(key, []);
    byMonth.get(key).push(e);
  }
  if (byMonth.size > 1) {
    return [...byMonth.keys()].sort().map(key => ({
      label: key, entries: byMonth.get(key), month: MONTH_KEY_RE.test(key),
    }));
  }
  return _sizeChunks(entries, perChunkLimit);
}

const _chars = (entries) => entries.reduce((s, e) => s + e.text.length, 0);

// Größenbasierte Gruppen in Datumsreihenfolge, je höchstens `perChunkLimit` Zeichen.
function _sizeChunks(entries, perChunkLimit) {
  const groups = [];
  let cur = [], curChars = 0;
  for (const e of entries) {
    const len = e.text.length;
    if (cur.length && curChars + len > perChunkLimit) { groups.push(cur); cur = []; curChars = 0; }
    cur.push(e); curChars += len;
  }
  if (cur.length) groups.push(cur);
  return groups.map(es => ({
    label: es.length === 1 ? es[0].datum : `${es[0].datum}…${es[es.length - 1].datum}`,
    entries: es,
  }));
}

// ── Job: Tagebuch-Rückblick ─────────────────────────────────────────────────────
async function runRueckblickJob(jobId, bookId, userEmail, zeitraum) {
  const logger = makeJobLogger(jobId);
  const z = _parseZeitraum(zeitraum);
  const bookIdInt = parseInt(bookId);
  const email = userEmail || '';
  try {
    if (!z) throw i18nError('job.error.rueckblickZeitraum');
    const prompts = await getPrompts(userEmail);
    const {
      buildRueckblickPrompt, buildRueckblickReducePrompt,
      SCHEMA_RUECKBLICK, SCHEMA_RUECKBLICK_SYNTH, RUECKBLICK_PROMPT_REV, PROMPTS_VERSION,
    } = prompts;
    const { SYSTEM_RUECKBLICK_BLOCKS: SYSTEM_RUECKBLICK } = await getBookPrompts(bookId, userEmail);

    const { resolveProvider } = require('../../lib/ai');
    const effectiveProvider = resolveProvider({ userEmail });
    // Stufe «standard» (shared/model-tier.js) — vor chunkLimitsFor, die liest das Bag-Modell.
    const model = applyTierAiOverrides(jobId, 'rueckblick', effectiveProvider, logger);
    const effortSig = applyEffortSetting('ai.claude.effort.rueckblick', effectiveProvider, logger, 'Rückblick');
    const { singlePass: SINGLE_PASS_LIMIT, perChunk: PER_CHUNK_LIMIT } = chunkLimitsFor(effectiveProvider);
    const cacheVersion = `${model}${effortSig}:${PROMPTS_VERSION || ''}:r${RUECKBLICK_PROMPT_REV}`;

    // Optionaler Entitäts-Kontext (verbessert Personen-/Orts-Verknüpfung, kein Muss).
    // Pro Entität Name + kompakte Info (Rolle/Beruf/Alias bzw. Typ/Land) — hilft
    // dem Modell, Erwähnungen korrekt der kanonischen Schreibweise zuzuordnen.
    const ENTITY_CAP = 80;
    let figuren = [], orte = [];
    try {
      const allFig = (getFiguren(bookIdInt, email) || []).filter(f => f.name);
      const allOrt = db.prepare('SELECT name, typ, land FROM locations WHERE book_id = ? AND user_email = ?')
        .all(bookIdInt, email).filter(r => r.name);
      if (allFig.length > ENTITY_CAP) logger.info(`Entitäts-Kontext: ${allFig.length - ENTITY_CAP} von ${allFig.length} Figuren abgeschnitten (Cap ${ENTITY_CAP}).`);
      if (allOrt.length > ENTITY_CAP) logger.info(`Entitäts-Kontext: ${allOrt.length - ENTITY_CAP} von ${allOrt.length} Orten abgeschnitten (Cap ${ENTITY_CAP}).`);
      figuren = allFig.slice(0, ENTITY_CAP).map(f => {
        const info = [f.typ, f.beruf, (f.kurzname && f.kurzname !== f.name) ? `auch: ${f.kurzname}` : null]
          .filter(Boolean).join(', ');
        return { name: f.name, info };
      });
      orte = allOrt.slice(0, ENTITY_CAP).map(r => ({ name: r.name, info: [r.typ, r.land].filter(Boolean).join(', ') }));
    } catch (e) { logger.warn(`Entitäts-Kontext übersprungen: ${e.message}`); }

    // Vorangegangener Rückblick: der letzte vorhandene derselben Körnung (Monat
    // bzw. Jahr), auch über eine Lücke — ein Tagebuch mit Pausen hätte sonst fast
    // nie einen Vorgänger, und die Themen-Labels liefen nie über Monate weiter.
    // `luecke`: dazwischen liegen Zeiträume ohne Rückblick (der Prompt nennt das).
    // Nur verdichtet (ohne Belege), keine Faktenübernahme (Constraint im Prompt).
    let vorblick = null, vorblickSig = '';
    try {
      const prev = previousRueckblick(bookIdInt, email, zeitraum);
      if (prev?.result_json) {
        vorblick = {
          zeitraum: prev.zeitraum,
          result: JSON.parse(prev.result_json),
          luecke: prev.zeitraum !== _previousZeitraum(zeitraum),
        };
        vorblickSig = `${prev.zeitraum}:${crypto.createHash('sha1').update(prev.result_json).digest('hex').slice(0, 12)}`;
      }
    } catch (e) { logger.warn(`Vorblick-Kontext übersprungen: ${e.message}`); }

    updateJob(jobId, { statusText: 'job.phase.loadingPages', progress: 0 });
    // Stand des Rückblicks: ab hier werden die Einträge gelesen. Eine Änderung
    // während des Laufs liegt danach und markiert den Rückblick als veraltet.
    const readAt = new Date().toISOString();
    // Ganzer Kapitelbaum, auch vom Export ausgeschlossene Kapitel: die Coverage
    // (Kalender, Eintragszahl, Aktualität) zählt sie ebenfalls.
    const { chMap, pages } = await loadOrderedBookContents(bookId, { includeExcluded: true })
      .catch(e => { throw contentHttpError(e); });

    // Vorfilter auf den Zeitraum anhand des Seitennamens (Datum) — spart das Laden
    // des ganzen Buchs. Nur datierte Seiten im gewählten Zeitraum werden geladen.
    const datedPages = pages.filter(p => _matchesZeitraum(_entryDate(p.name), z));
    if (!datedPages.length) { completeJob(jobId, { empty: true, zeitraum }); return; }

    const tok = { in: 0, out: 0, ms: 0 };
    logger.info(`Start Rückblick «${zeitraum}»: ${datedPages.length} datierte Einträge`);
    const pageContents = await loadPageContents(datedPages, chMap, 1, (i, total) => {
      updateJob(jobId, {
        progress: Math.round((i / total) * 50),
        statusText: 'job.phase.readingPages',
        statusParams: { from: i + 1, to: Math.min(i + BATCH_SIZE, total), total },
      });
    }, jobAbortSignal(jobId), bookTextOpts(bookId, userEmail));

    if (!pageContents.length) { completeJob(jobId, { empty: true, zeitraum }); return; }

    // Einträge mit normalisiertem Datum + nach Datum sortiert.
    const entries = pageContents
      .map(p => {
        const ed = _entryDate(p.title);
        return { datum: ed?.iso || p.title, titel: p.title, text: p.text, monthKey: ed?.monthKey || null, id: p.id, updated_at: p.updated_at };
      })
      .sort((a, b) => a.datum.localeCompare(b.datum));

    // vorblickSig fliesst in den Cache-Key: wird der Vor-Zeitraum neu generiert,
    // ändert sich dieser Rückblick (Entwicklungs-Kontext) → Cache-Miss erzwingen.
    const pagesSig = `${_contentSig(entries)}||${zeitraum}||${cacheVersion}||${vorblickSig}`;
    let r = loadRueckblickCache(bookIdInt, email, zeitraum, pagesSig, effectiveProvider);
    const fromCache = !!r;

    if (fromCache) {
      logger.info('Rückblick – Cache-HIT (pages_sig match) – spart KI-Call.');
      updateJob(jobId, { progress: 97, statusText: 'job.phase.checkpointLoaded' });
    } else {
      const totalChars = _chars(entries);
      // Jahresrückblick: liegen für ALLE Monate gültige Teilergebnisse vor, genügt
      // der Synthese-Call — auch wenn der Text in einen Single-Pass passte.
      // Eine Rest-Gruppe (Einträge nur mit Jahr) hat kein Teilergebnis und wird
      // gerechnet; sie verwirft die Teilergebnisse der Monate nicht.
      const groups = _chunkGroups(entries, z, PER_CHUNK_LIMIT);
      const isMonthGroup = (g) => g.month === true;
      const byMonth = z.month == null && groups.length > 1 && groups.some(isMonthGroup);
      const cachedParts = byMonth
        ? groups.map(g => (isMonthGroup(g)
          ? loadRueckblickCache(bookIdInt, email, _partKey(g.label), _partSig(g.entries, cacheVersion), effectiveProvider)
          : null))
        : [];
      const allCached = byMonth && groups.every((g, i) => !isMonthGroup(g) || cachedParts[i]);

      if (totalChars <= SINGLE_PASS_LIMIT && !allCached) {
        updateJob(jobId, { progress: 55, statusText: 'job.phase.rueckblickConsolidating' });
        r = await aiCall(jobId, tok,
          buildRueckblickPrompt(entries, { zeitraum, figuren, orte, vorblick }),
          SYSTEM_RUECKBLICK, 55, 97, 3000, 0.25, null, effectiveProvider, SCHEMA_RUECKBLICK,
        );
      } else {
        // Über Budget (oder alle Monate vorhanden) → Map-Reduce. Bevorzugt an
        // Monatsgrenzen (Jahres-Zeitraum); bei einem einzelnen überlangen Monat
        // greift Größen-Chunking, damit der Call nie das Input-Budget sprengt.
        // Ein Monat über dem Budget je Teil (Jahreslauf ohne Teilergebnis) wird
        // zusätzlich nach Größe geteilt — sonst sprengt sein Call das Kontextfenster.
        // Seine Stücke sind kein Monats-Teilergebnis und landen nicht im Cache.
        const work = groups.flatMap((g, i) => {
          if (cachedParts[i]) return [{ g, cached: cachedParts[i] }];
          if (groups.length > 1 && _chars(g.entries) > PER_CHUNK_LIMIT) {
            return _sizeChunks(g.entries, PER_CHUNK_LIMIT).map(sg => ({ g: sg, split: true }));
          }
          return [{ g }];
        });
        logger.info(`Rückblick «${zeitraum}»: ${totalChars} Zeichen → Map-Reduce über ${work.length} Gruppe(n)${byMonth ? `, ${cachedParts.filter(Boolean).length} Monat(e) aus dem Cache` : ''}.`);
        const partResults = [];
        for (let gi = 0; gi < work.length; gi++) {
          throwIfAborted(jobAbortSignal(jobId));
          const { g, cached, split } = work[gi];
          if (cached) { partResults.push({ ...cached, monat: g.label }); continue; }
          const fromPct = 55 + Math.round((gi / work.length) * 30);
          const toPct = 55 + Math.round(((gi + 1) / work.length) * 30);
          updateJob(jobId, {
            progress: fromPct, statusText: 'job.phase.rueckblickAnalyzingMonth',
            statusParams: { monat: g.label, current: gi + 1, total: work.length },
          });
          // Vorblick bewusst NICHT an die Teil-Calls — der Entwicklungs-Kontext
          // gehört in den Reduce, sonst bläht er jeden Teil-Call auf.
          const mr = await aiCall(jobId, tok,
            buildRueckblickPrompt(g.entries, { zeitraum: g.label, figuren, orte }),
            SYSTEM_RUECKBLICK, fromPct, toPct, 2000, 0.25, null, effectiveProvider, SCHEMA_RUECKBLICK,
          );
          const part = (await verifyRueckblickBelege(mr, g.entries)).result;
          if (byMonth && !split && isMonthGroup(g)) saveRueckblickCache(bookIdInt, email, _partKey(g.label), _partSig(g.entries, cacheVersion), part, effectiveProvider);
          partResults.push({ ...part, monat: g.label });
        }
        updateJob(jobId, { progress: 88, statusText: 'job.phase.rueckblickConsolidating' });
        // Facetten deterministisch mergen (kein KI-Zählen). Der Synthese-Call liefert
        // bemerkenswerteTage + zusammenfassung und ordnet die Themen-Labels der
        // Teile zu Themen des Zeitraums (ohne Zuordnung entstünden aus zwölf
        // Monaten bis zu 96 Labels, die nur bei exakt gleichem Wortlaut verschmelzen).
        const merged = mergeRueckblickFacets(partResults);
        const synth = await aiCall(jobId, tok,
          buildRueckblickReducePrompt(partResults, { zeitraum, vorblick, merged, anzahl: entries.length, zeichen: totalChars }),
          SYSTEM_RUECKBLICK, 88, 97, 3000, 0.25, null, effectiveProvider, SCHEMA_RUECKBLICK_SYNTH,
        );
        r = {
          ...merged,
          themen: clusterThemen(merged.themen, synth?.themen),
          bemerkenswerteTage: Array.isArray(synth?.bemerkenswerteTage) ? synth.bemerkenswerteTage : [],
          zusammenfassung: typeof synth?.zusammenfassung === 'string' ? synth.zusammenfassung : '',
        };
      }

      if (!r || typeof r.zusammenfassung !== 'string' || !r.zusammenfassung.trim()) {
        throw i18nError('job.error.rueckblickNoSummary');
      }
    }

    // Belege gegen die vorgelegten Eintragsdaten prüfen — auch bei Cache-HIT,
    // damit ältere, ungeprüft gecachte Ergebnisse nachgezogen werden.
    const verified = await verifyRueckblickBelege(r, entries);
    if (verified.dropped) logger.info(`Rückblick «${zeitraum}»: ${verified.dropped} unbelegte Angabe(n) verworfen.`);
    const zuLang = overlongLabels(verified.result.themen);
    if (zuLang.length) logger.info(`Rückblick «${zeitraum}»: ${zuLang.length} Themen-Label(s) über ${THEMEN_LABEL_MAX_WORDS} Wörter: ${zuLang.map(l => `«${l}»`).join(', ')}`);
    const changedByCheck = JSON.stringify(verified.result) !== JSON.stringify(r);
    r = verified.result;
    if (!fromCache || changedByCheck) saveRueckblickCache(bookIdInt, email, zeitraum, pagesSig, r, effectiveProvider);
    // Monats-Ergebnis zugleich als Teilergebnis für einen späteren Jahresrückblick.
    if (z.month != null) {
      const partSig = _partSig(entries, cacheVersion);
      if (!loadRueckblickCache(bookIdInt, email, _partKey(zeitraum), partSig, effectiveProvider)) {
        saveRueckblickCache(bookIdInt, email, _partKey(zeitraum), partSig, r, effectiveProvider);
      }
    }

    // History-Zeile nur bei inhaltlich neuem Ergebnis → re-öffenbar. Identische
    // Re-Runs / Cache-HITs (gleicher Zeitraum, gleiches result_json) erzeugen
    // keine Duplikat-Zeile — sie bestätigen die jüngste Zeile als aktuell
    // (entry_count-Snapshot + checked_at), sonst bliebe der Aktualitäts-Hinweis
    // nach einem Speichern ohne Textänderung dauerhaft auf «veraltet».
    // Snapshot = Zahl der datierten Abschnitte des Zeitraums, wie die Coverage sie
    // zählt — auch leere, die im Prompt fehlen. Sonst wiche ein leer angelegter
    // Tag dauerhaft ab und der Zeitraum bliebe trotz Neu-Erstellen «veraltet».
    const snapshotCount = datedPages.length;
    if (JSON.stringify(r) !== latestRueckblickJson(bookIdInt, email, zeitraum)) {
      insertRueckblick(bookIdInt, email, zeitraum, r, model, snapshotCount, readAt);
    } else {
      touchRueckblick(bookIdInt, email, zeitraum, snapshotCount, readAt);
    }

    completeJob(jobId, { rueckblick: r, zeitraum, entryCount: snapshotCount, fromCache, tokensIn: tok.in, tokensOut: tok.out },
      fromCache ? null : tps(tok), `«${zeitraum}» ${snapshotCount} Einträge${fromCache ? ' (Cache)' : ''}`);
  } catch (e) {
    if (e.name !== 'AbortError') logger.error(`Fehler: ${e.message}`, { stack: e.stack });
    failJob(jobId, e);
  }
}

// ── Route ─────────────────────────────────────────────────────────────────────
rueckblickRouter.post('/rueckblick', jsonBody, (req, res) => {
  const zeitraum = String(req.body?.zeitraum || '').trim();
  if (!toIntId(req.body?.book_id)) return res.status(400).json({ error_code: 'BOOK_ID_REQUIRED' });
  if (!_parseZeitraum(zeitraum)) return res.status(400).json({ error_code: 'ZEITRAUM_REQUIRED' });
  startBookJob(req, res, {
    type: 'rueckblick', minRole: 'editor', label: 'job.label.rueckblick', labelParams: { zeitraum },
    // dedupId mischt den Zeitraum ein, damit Monat ≠ Jahr nicht gegeneinander dedupen.
    dedupId: (bookId) => `${bookId}:${zeitraum}`,
    // Autoritatives Typ-Gate: die Karte ist nur im Frontend über die Registry
    // (requiresBuchtyp) auf Tagebücher beschränkt.
    precheck: (bookId) => (isTagebuchBook(bookId, sessionEmail(req)) ? null : 'NOT_DIARY_BOOK'),
    run: (jobId, { bookId, userEmail }) => runRueckblickJob(jobId, bookId, userEmail, zeitraum),
  });
});

module.exports = { rueckblickRouter, runRueckblickJob };
