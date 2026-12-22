'use strict';
// Quellen-Erkennung: die KI liest den Buchtext und meldet WERKE, die darin lose
// erwaehnt werden, ohne dass ein Quellennachweis gesetzt waere. Der Autor
// uebernimmt die Funde einzeln in seine Bibliothek (→ POST /sources).
//
// ZWEI SCHICHTEN, BEWUSST GETRENNT:
//   1. Das Modell EXTRAHIERT, was im Text steht (Titel, Person, Jahr). Es
//      bekommt kein Schema-Feld fuer Verlag, ISBN oder DOI — siehe Modulkopf
//      von public/js/prompts/sources.js.
//   2. Der Register-Lookup (lib/source-lookup.js#searchWork) BESTAETIGT den Fund
//      und liefert die kanonischen Felder. Kein Treffer heisst nicht „verwerfen",
//      sondern „unbestaetigt" — der Entwurf bleibt, der Autor entscheidet.
//
// KEIN SCHREIBZUGRIFF AUF DEN BUCHTEXT, auch keine Quellen-Marker: wo belegt
// wird, entscheidet allein der Autor im Editor. Der Job liefert stattdessen zu
// jedem Fund die Fundstelle (Seite + woertlicher Satz), damit der Sprung dorthin
// ein Klick ist.

const express = require('express');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError,
  createJob, enqueueJob, findActiveJobId, jsonBody, jobAbortControllers,
  aiCall, SHORT_ANSWER_MAX_TOKENS, getPrompts, getBookPrompts,
  loadOrderedBookContents, loadPageContents,
  groupByChapter, splitGroupsIntoChunks, buildSinglePassBookText,
  chunkLimitsFor, tps, applyTierAiOverrides,
  bookTextOpts,
} = require('./shared');
const { resolveProvider } = require('../../lib/ai');
const {
  listPoolSources, listSources,
  insertDetectRun, listDetectRuns, getDetectRun, deleteDetectRun,
} = require('../../db/sources');
const { getBookSettings } = require('../../db/schema');
const { normalizeModelWerk } = require('../../lib/source-werk');
const { sleep } = require('../../lib/http-util');
const { abortError } = require('../../lib/abort');
const { searchWork } = require('../../lib/source-lookup');
const { toIntId } = require('../../lib/validate');
const { guardBook, sessionEmail } = require('../../lib/acl');
const { resolveChapterBookId } = require('../../lib/content-ownership');

// Obergrenze fuer die Register-Abfragen eines Laufs. Zwei oeffentliche, kostenlose
// Dienste (Crossref/OpenLibrary) mit bis zu zwei Requests pro Kandidat — ein
// Lauf ueber ein Buch mit hunderten Erwaehnungen darf daraus keinen Sturm machen.
// Was darueber liegt, bleibt unbestaetigt statt ungemeldet (kein stiller Cap:
// die Zahl geht als `lookupSkipped` ans Frontend).
const MAX_LOOKUPS = 40;
// Pause zwischen zwei Register-Abfragen — Hoeflichkeit gegenueber Fremd-Diensten.
const LOOKUP_GAP_MS = 120;
// Laenge des Snippets, mit dem die Fundstelle gesucht wird. Kurz genug, dass
// kleine Abweichungen des Modells nicht schaden, lang genug fuer Eindeutigkeit.
const LOCATE_PROBE_CHARS = 48;

/** Vergleichsform fuer Titel-Dedup und Fundstellensuche. */
const { textKey: _norm } = require('../../lib/esm-bridge').textKeyUtil();

/** Ein Modell-Fund → Kandidat (lib/source-werk.js) samt wörtlicher Erwähnung. */
function _normalizeWerk(v, typeMap) {
  const werk = normalizeModelWerk(v, typeMap);
  if (!werk) return null;
  return {
    ...werk,
    erwaehnung: typeof v.erwaehnung === 'string'
      ? v.erwaehnung.replace(/\s+/g, ' ').trim().slice(0, 300) : '',
  };
}

/** Dedup-Schluessel: Titel + Jahr, ersatzweise Nachname + Jahr (Funde ohne Titel). */
function _dedupKey(c) {
  if (c.title) return `t:${_norm(c.title)}|${c.year || ''}`;
  const fam = c.authors.map(a => _norm(a.family || a.literal)).sort().join('+');
  return `a:${fam}|${c.year || ''}`;
}

/** Fundstelle bestimmen: die Seite, deren Text den woertlichen Satz enthaelt.
 *  Rein deterministisch — das Modell nennt keine Seiten-ID, es zitiert nur, und
 *  ein Zitat laesst sich nachschlagen. Kein Treffer → null (die Erwaehnung wird
 *  trotzdem angezeigt, nur ohne Sprungziel). */
function _locatePage(snippet, pageContents) {
  const probe = _norm(snippet).slice(0, LOCATE_PROBE_CHARS);
  if (probe.length < 12) return null;
  for (const p of pageContents) {
    if (_norm(p.text).includes(probe)) {
      return { page_id: p.id, page_name: p.title || null, chapter_name: p.chapter || null };
    }
  }
  return null;
}

/** Bibliothek des Users + die Zuordnungen DIESES Buchs, in Nachschlage-Form. */
function _libraryIndex(userEmail, bookId) {
  const pool = listPoolSources(userEmail, { includeArchived: true });
  const byTitle = new Map();
  for (const s of pool) if (s.title) byTitle.set(`t:${_norm(s.title)}`, s);
  return {
    pool,
    byTitle,
    // Erfasst heisst nicht zugeordnet: liegt das Werk in einer anderen Arbeit
    // des Users, fehlt hier nur die Bruecke — dann ist die richtige Handlung
    // „zuordnen", nicht „neu anlegen" (das gaebe eine Dublette im Pool).
    linkedIds: new Set(listSources(bookId, { includeArchived: true }).map(s => s.id)),
  };
}

/** Bibliotheks-Status an die Funde schreiben. Ein Treffer wird markiert, nicht
 *  verworfen — die Aussage „diese Stelle waere belegbar" ist der eigentliche
 *  Wert des Fundes.
 *
 *  WIRD BEI JEDEM LESEN NEU GERECHNET, auch beim Oeffnen eines historisierten
 *  Laufs: der Status altert (uebernommen, geloescht, zugeordnet), waehrend der
 *  Fund selbst stehen bleibt. Persistiert waere er beim zweiten Blick falsch —
 *  darum stehen `existing_source_id`/`existing_linked` in keiner Spalte. */
function annotateExisting(items, userEmail, bookId) {
  const { byTitle, linkedIds } = _libraryIndex(userEmail, bookId);
  return (Array.isArray(items) ? items : []).map((v) => {
    const existing = v?.title ? byTitle.get(`t:${_norm(v.title)}`) : null;
    return {
      ...v,
      existing_source_id: existing ? existing.id : null,
      existing_linked: existing ? linkedIds.has(existing.id) : false,
    };
  });
}

async function runSourceDetectJob(jobId, bookId, userEmail, { chapterId = null } = {}) {
  const logger = makeJobLogger(jobId);
  const prompts = await getPrompts(userEmail);
  const {
    buildSourceDetectSystemPrompt, buildSourceDetectPrompt,
    SCHEMA_SOURCE_DETECT, SOURCE_DETECT_TYPES,
  } = prompts;
  // Chunk-Grenzen aus dem Kontextfenster des EFFEKTIVEN Providers (per-User-Override
  // eingeschlossen). Die boot-eingefrorenen Konstanten leiten sich aus den
  // ai.claude.*-Settings ab und passen bei lokalen Modellen nicht ins Fenster.
  const effectiveProvider = resolveProvider({ userEmail });
  // Stufe «standard» (shared/model-tier.js) — vor chunkLimitsFor, die liest das Bag-Modell.
  const model = applyTierAiOverrides(jobId, 'source-detect', effectiveProvider, logger);
  const { singlePass: SINGLE_PASS_LIMIT, perChunk: PER_CHUNK_LIMIT } = chunkLimitsFor(effectiveProvider);
  try {
    const signal = () => jobAbortControllers.get(jobId)?.signal;

    updateJob(jobId, { statusText: 'job.phase.sourceDetectCollect', progress: 5 });
    const { chMap, chaptersFlat, pages } = await loadOrderedBookContents(bookId);

    // Kapitel-Scope schliesst Unterkapitel ein — dieselbe Lesart wie beim
    // Kapitel-Review; ein Kapitel ohne seine Unterkapitel ist kein Kapitel.
    let scopePages = pages;
    if (chapterId != null) {
      const wanted = new Set([chapterId]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const c of chaptersFlat) {
          if (!wanted.has(c.id) && c.parent_id != null && wanted.has(c.parent_id)) { wanted.add(c.id); grew = true; }
        }
      }
      scopePages = pages.filter(p => p.chapter_id != null && wanted.has(p.chapter_id));
      if (!scopePages.length) throw i18nError('job.error.sourceDetectNoChapterText');
    }

    const pageContents = await loadPageContents(scopePages, chMap, 1, null, signal(), bookTextOpts(bookId, userEmail));
    if (!pageContents.some(p => p.text)) throw i18nError('job.error.sourceDetectNoText');

    // Bibliothek des Users: liefert die „nicht erneut melden"-Liste fuer den
    // Prompt UND den Abgleich danach. Der Pool, nicht die Buchliste — eine
    // Quelle, die in einer anderen Arbeit liegt, ist trotzdem schon erfasst;
    // sie muss dann nur noch diesem Buch zugeordnet werden.
    const lib = _libraryIndex(userEmail, bookId);
    const bekannteTitel = lib.pool.map(s => s.title).filter(Boolean);

    const settings = getBookSettings(bookId, userEmail);
    const { BUCH_KONTEXT } = await getBookPrompts(bookId, userEmail);
    const systemPrompt = buildSourceDetectSystemPrompt();

    const tok = { in: 0, out: 0, ms: 0 };
    const kandidaten = [];
    // Nur Dedup INNERHALB des Laufs (dasselbe Werk in mehreren Kapiteln). Gegen
    // die Bibliothek wird NICHT vorgefiltert: ein bereits erfasstes Werk wird
    // markiert und angezeigt (_matchExisting) statt geschluckt — die Aussage
    // „diese Stelle waere belegbar" ist der eigentliche Wert des Fundes.
    const seen = new Set();

    function consume(werke) {
      for (const w of Array.isArray(werke) ? werke : []) {
        const c = _normalizeWerk(w, SOURCE_DETECT_TYPES);
        if (!c) continue;
        const key = _dedupKey(c);
        if (seen.has(key)) continue;
        seen.add(key);
        kandidaten.push(c);
      }
    }

    async function detectChunk(text, from, to) {
      const result = await aiCall(jobId, tok,
        buildSourceDetectPrompt(text, bekannteTitel, BUCH_KONTEXT, settings?.buchtyp || null),
        systemPrompt, from, to, 2000, 0.15, SHORT_ANSWER_MAX_TOKENS, undefined, SCHEMA_SOURCE_DETECT,
      );
      // Pflichtfeld: fehlt `werke`, hat der Provider nicht geantwortet wie
      // verlangt — das ist ein Fehler, kein leeres Ergebnis. Ein leeres ARRAY
      // dagegen ist gueltig (Text ohne Werkerwaehnungen).
      if (!Array.isArray(result?.werke)) throw i18nError('job.error.sourceDetectMissing');
      consume(result.werke);
    }

    const totalChars = pageContents.reduce((s, p) => s + (p.text ? p.text.length : 0), 0);
    const { groupOrder, groups } = groupByChapter(pageContents);
    const AI_TO = 85;

    async function multiPass(limit, fromPct) {
      const { chunkOrder, chunks } = splitGroupsIntoChunks(groups, groupOrder, limit);
      logger.info(`Quellen-Erkennung Multi-Pass: book=${bookId} text=${totalChars} Zeichen, ${chunkOrder.length} Chunks`);
      for (let i = 0; i < chunkOrder.length; i++) {
        if (signal()?.aborted) break;
        const key = chunkOrder[i];
        const from = fromPct + Math.floor((i / chunkOrder.length) * (AI_TO - fromPct));
        const to = fromPct + Math.floor(((i + 1) / chunkOrder.length) * (AI_TO - fromPct));
        updateJob(jobId, {
          statusText: 'job.phase.sourceDetectChunk',
          statusParams: { done: i + 1, total: chunkOrder.length },
          progress: from,
        });
        await detectChunk(buildSinglePassBookText(new Map([[key, chunks.get(key)]]), [key]), from, to);
      }
    }

    if (totalChars <= SINGLE_PASS_LIMIT) {
      logger.info(`Quellen-Erkennung Single-Pass: book=${bookId} text=${totalChars} Zeichen, Bibliothek=${lib.pool.length}`);
      updateJob(jobId, { statusText: 'job.phase.sourceDetectScan', progress: 12 });
      try {
        await detectChunk(buildSinglePassBookText(groups, groupOrder), 12, AI_TO);
      } catch (e) {
        // Das Eingabefenster reicht, die Ausgabe nicht: ein Buch mit sehr vielen
        // erwaehnten Werken sprengt SHORT_ANSWER_MAX_TOKENS. Statt den Lauf zu
        // verlieren, in kleineren Stuecken neu: je Kapitel, ein Text aus nur
        // einem Kapitel in zwei Haelften. Die Funde des abgeschnittenen Calls
        // sind nicht gezaehlt (`consume` lief nicht). Reisst auch ein Stueck,
        // scheitert der Lauf wie bisher.
        if (e?.message !== 'job.error.aiTruncated') throw e;
        logger.warn(`Quellen-Erkennung Single-Pass abgeschnitten book=${bookId} — weiter als Multi-Pass`);
        const limit = groupOrder.length > 1 ? PER_CHUNK_LIMIT : Math.max(1, Math.ceil(totalChars / 2));
        await multiPass(limit, 12);
      }
    } else {
      await multiPass(PER_CHUNK_LIMIT, 12);
    }

    // ── Anreicherung: Fundstelle + Register ──────────────────────────────────
    let verified = 0, lookupSkipped = 0, lookupsDone = 0;
    const vorschlaege = [];
    for (let i = 0; i < kandidaten.length; i++) {
      if (signal()?.aborted) break;
      const c = kandidaten[i];
      const existing = c.title ? lib.byTitle.get(`t:${_norm(c.title)}`) : null;
      const item = {
        ...c,
        ...( _locatePage(c.erwaehnung, pageContents) || { page_id: null, page_name: null, chapter_name: null }),
        publisher: null, place: null, edition: null, volume: null, issue: null, pages: null,
        doi: null, isbn: null, issn: null, url: null,
        verified: false, register: null,
      };

      // Bereits erfasste Werke brauchen keinen Register-Request — sie werden
      // nicht uebernommen, sondern nur gemeldet.
      if (!existing) {
        if (lookupsDone >= MAX_LOOKUPS) {
          lookupSkipped++;
        } else {
          lookupsDone++;
          updateJob(jobId, {
            statusText: 'job.phase.sourceDetectLookup',
            statusParams: { done: i + 1, total: kandidaten.length },
            progress: AI_TO + Math.floor(((i + 1) / Math.max(1, kandidaten.length)) * (98 - AI_TO)),
          });
          try {
            const hit = await searchWork(c, { signal: signal() });
            if (hit) {
              // Registerdaten gewinnen ueber die Textlesart — aber nur, wo sie
              // etwas liefern: ein leeres Registerfeld darf die Angabe aus dem
              // Text nicht loeschen.
              for (const [k, v] of Object.entries(hit.draft)) {
                if (v != null && !(Array.isArray(v) && !v.length)) item[k] = v;
              }
              item.verified = true;
              item.register = hit.register;
              verified++;
            }
          } catch (e) {
            if (e?.name === 'AbortError') throw e;
            // Register nicht erreichbar → unbestaetigt weiterreichen. Non-fatal,
            // dieselbe Haltung wie beim Geocoding und bei veraPDF.
            logger.warn(`Register-Lookup fehlgeschlagen (${c.title || '?'}): ${e.message}`);
          }
          await sleep(LOOKUP_GAP_MS);
        }
      }
      vorschlaege.push(item);
    }

    // Abgebrochen: kein Lauf in die Historie und kein Ergebnis — eine halbe
    // Fundliste sahe dort aus wie ein vollstaendiger Lauf. failJob setzt den
    // Status bei AbortError auf 'cancelled'.
    if (signal()?.aborted) throw abortError('Quellen-Erkennung abgebrochen');

    const scopeName = chapterId != null ? (chMap[chapterId] || null) : null;

    // Lauf historisieren — best-effort: ein DB-Fehler darf das Ergebnis nicht
    // verschlucken, der Client hat es im Job-Payload ohnehin. Gespeichert wird
    // OHNE Bibliotheks-Status; der wird bei jedem Lesen frisch gerechnet.
    // Leere Laeufe sind nichts zum Wiederoeffnen.
    let runId = null;
    if (vorschlaege.length) {
      try {
        runId = insertDetectRun({
          bookId, userEmail,
          scope: chapterId != null ? 'chapter' : 'book',
          scopeChapterId: chapterId,
          foundCount: vorschlaege.length,
          verifiedCount: verified,
          result: { vorschlaege },
          model,
        });
      } catch (e) { logger.warn(`Lauf-Historisierung fehlgeschlagen book=${bookId}: ${e.message}`); }
    }

    // Erst jetzt der Bibliotheks-Abgleich — derselbe Aufruf wie beim Oeffnen
    // eines alten Laufs, damit es dafuer nur eine Implementierung gibt.
    const annotated = annotateExisting(vorschlaege, userEmail, bookId);

    logger.info(
      `Quellen-Erkennung fertig: book=${bookId}${scopeName ? ` kapitel="${scopeName}"` : ''} `
      + `funde=${annotated.length} bestaetigt=${verified} `
      + `bekannt=${annotated.filter(v => v.existing_source_id).length} lookupSkipped=${lookupSkipped} run=${runId ?? '-'}`,
    );

    completeJob(jobId, {
      vorschlaege: annotated, verified, lookupSkipped, scopeName, runId,
      tokensIn: tok.in, tokensOut: tok.out,
    }, tps(tok), `${annotated.length} Funde`);
  } catch (e) {
    if (e.name !== 'AbortError') logger.error(`Quellen-Erkennung Fehler book=${bookId}: ${e.message}`, { stack: e.cause?.stack || e.stack });
    failJob(jobId, e);
  }
}

/** Dedup-Schluessel eines Laufs: Buch + Umfang (Kapitel-ID bzw. ganzes Buch). */
function sourceDetectDedupId(bookId, chapterId) {
  return chapterId != null ? `${bookId}:c${chapterId}` : `${bookId}:book`;
}

const sourceDetectRouter = express.Router();

sourceDetectRouter.post('/source-detect', jsonBody, (req, res) => {
  const book_id = toIntId(req.body?.book_id);
  if (!book_id) return res.status(400).json({ error_code: 'BOOK_ID_REQUIRED' });
  // 'editor' statt 'lektor': das Ergebnis fuehrt zu Schreibzugriffen auf die
  // Buch-Quellenzuordnung (POST /sources), und genau die verlangt /sources auch.
  if (!guardBook(req, res, book_id, 'editor')) return;
  const userEmail = sessionEmail(req);

  const chapterId = req.body?.chapter_id == null || req.body.chapter_id === ''
    ? null : toIntId(req.body.chapter_id);
  if (req.body?.chapter_id && !chapterId) return res.status(400).json({ error_code: 'INVALID_ID' });
  if (chapterId && resolveChapterBookId(chapterId) !== book_id) {
    return res.status(400).json({ error_code: 'CHAPTER_NOT_IN_BOOK' });
  }

  // Dedup je Umfang: ein Kapitel-Lauf ist nicht der laufende Buch-Lauf (und
  // umgekehrt) — sonst bekaeme der Kapitel-Wunsch das Ergebnis des ganzen Buchs.
  const dedupId = sourceDetectDedupId(book_id, chapterId);
  const existing = findActiveJobId('source-detect', dedupId, userEmail);
  if (existing) return res.json({ jobId: existing, existing: true });

  const jobId = createJob('source-detect', book_id, userEmail, 'job.label.sourceDetect', null, dedupId);
  enqueueJob(jobId, () => runSourceDetectJob(jobId, book_id, userEmail, { chapterId }));
  res.json({ jobId });
});

// ── Lauf-Historie ────────────────────────────────────────────────────────────
// Zweisegmentig (/source-detect/runs[/:id]) — kollidiert weder mit dem
// einsegmentigen POST /source-detect noch mit dem GET /jobs/:id des
// sharedRouter, der ohnehin spaeter gemountet ist.
//
// Ein Lauf gehoert seinem Ausloeser (`user_email`): die Funde stammen aus SEINER
// Bibliothek-Perspektive („was fehlt MIR noch"), und in einem geteilten Buch
// waere die Liste eines Co-Autors fuer die anderen nur Rauschen.

// Login-Check VOR dem Guard, weil der Besitz über die E-Mail geprüft wird —
// ohne ihn erschiene „nicht angemeldet" als 404. Gleicher Code wie der Guard.
function _runGuard(req, res) {
  const userEmail = sessionEmail(req);
  if (!userEmail) { res.status(401).json({ error_code: 'NOT_LOGGED_IN' }); return null; }
  const id = toIntId(req.params.id);
  if (!id) { res.status(400).json({ error_code: 'INVALID_ID' }); return null; }
  const run = getDetectRun(id);
  // Fremder Lauf → 404 statt 403: die Existenz einer fremden Historie ist
  // nichts, was preisgegeben werden muesste.
  if (!run || run.user_email !== userEmail) { res.status(404).json({ error_code: 'RUN_NOT_FOUND' }); return null; }
  if (!guardBook(req, res, run.book_id, 'editor')) return null;
  return { run, userEmail };
}

sourceDetectRouter.get('/source-detect/runs', (req, res) => {
  const bookId = toIntId(req.query.book_id);
  if (!bookId) return res.status(400).json({ error_code: 'INVALID_ID' });
  if (!guardBook(req, res, bookId, 'editor')) return;
  const userEmail = sessionEmail(req);
  res.json(listDetectRuns(bookId, userEmail));
});

sourceDetectRouter.get('/source-detect/runs/:id', (req, res) => {
  const ok = _runGuard(req, res);
  if (!ok) return;
  const { run, userEmail } = ok;
  // Bibliotheks-Status frisch: seit dem Lauf koennen Funde uebernommen,
  // Quellen geloescht oder dem Buch zugeordnet worden sein.
  const vorschlaege = annotateExisting(run.result?.vorschlaege || [], userEmail, run.book_id);
  res.json({ ...run, result: { ...(run.result || {}), vorschlaege } });
});

sourceDetectRouter.delete('/source-detect/runs/:id', (req, res) => {
  const ok = _runGuard(req, res);
  if (!ok) return;
  deleteDetectRun(ok.run.id, ok.userEmail);
  res.json({ ok: true });
});

module.exports = { sourceDetectRouter, runSourceDetectJob, annotateExisting, sourceDetectDedupId };
