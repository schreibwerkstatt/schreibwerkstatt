'use strict';
// Motiv-Werkstatt: Brainstorm-Job. Die KI liest den Buchtext und schlägt
// wiederkehrende Motive + übergeordnete Themen vor, die noch NICHT katalogisiert
// sind. Rein planend/rückwärtsgewandt — findet Bestehendes im Text, schreibt NIE
// Prosa. Der Autor bestätigt Vorschläge im Frontend (→ POST /motifs[/themes]).

const express = require('express');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError, jsonBody, jobAbortControllers,
  aiCall, SHORT_ANSWER_MAX_TOKENS, getPrompts, getBookPrompts,
  loadOrderedBookContents, loadPageContents,
  groupByChapter, splitGroupsIntoChunks, pageSigSuffix, buildSinglePassBookText,
  chunkLimitsFor, tps, _modelName,
  startBookJob,
  bookTextOpts,
} = require('./shared');
const motifsDb = require('../../db/motifs');
const { getBookSettings } = require('../../db/schema');
const { resolveProvider } = require('../../lib/ai');
const { bookSettingsSigPart, buildBookPagesSig } = require('./komplett/utils');
const { throwIfAborted: throwIfSignalAborted } = require('../../lib/abort.js');

const searchIndex = require('../../lib/search');
const { _triggerQuery, SCAN_KINDS } = require('./motif-scan');

const VALID_TYP = new Set(['thema', 'motiv']);

// Vorschläge gegen den Text prüfen, ohne KI: jeder Trigger-Begriff läuft durch
// dieselbe Volltextsuche wie der Motiv-Scan. Begriffe ohne Treffer fallen weg
// (das Modell hat sie erfunden oder falsch gebeugt — übernommen ergäben sie 0
// Fundstellen), `textStellen` zählt die Orte (Abschnitt/Szene), an denen die
// übrigen Begriffe stehen — die Karte zeigt die Zahl vor dem Übernehmen.
// Themen tragen keine Trigger und bleiben ungeprüft. Schlägt die Suche fehl,
// bleibt der Vorschlag unverändert (kein Feld = ungeprüft, nicht «0 Stellen»).
function _verifyTriggers(v, bookId, userEmail, logger) {
  if (v.typ !== 'motiv' || !v.trigger_terms.length) return v;
  try {
    const places = new Set();
    const kept = [];
    for (const term of v.trigger_terms) {
      const q = _triggerQuery(term);
      if (!q) continue;
      const hits = searchIndex.query(q, { bookId, kinds: SCAN_KINDS, limit: 500, user: userEmail, strict: true }).hits || [];
      if (!hits.length) continue;
      kept.push(term);
      for (const h of hits) places.add(`${h.kind}:${h.entity_id}`);
    }
    return { ...v, trigger_terms: kept, textStellen: places.size };
  } catch (e) {
    logger.warn(`Motiv-Brainstorm: Trigger-Prüfung für «${v.name}» fehlgeschlagen: ${e.message}`);
    return v;
  }
}

// Vergleichsschlüssel für die Dublettenprüfung: Unicode-NFC, Kleinschreibung,
// ß ≡ ss (Schweizer Texte schreiben «Strasse», die KI gern «Straße»), Leerraum
// zusammengefasst. Sonst kämen «Straße» und «Strasse» als zwei Vorschläge.
function _nameKey(name) {
  return String(name || '').normalize('NFC').toLowerCase().replace(/ß/g, 'ss').replace(/\s+/g, ' ').trim();
}

// Ein KI-Vorschlag → Katalog-Eintrag normalisieren (Feld-Trim + Typ-Whitelist).
function _normalizeSuggestion(v) {
  return {
    typ: VALID_TYP.has(v.typ) ? v.typ : 'motiv',
    name: v.name.trim().slice(0, 200),
    beschreibung: typeof v.beschreibung === 'string' ? v.beschreibung.trim().slice(0, 2000) : '',
    trigger_terms: Array.isArray(v.trigger_terms)
      ? v.trigger_terms.filter(s => typeof s === 'string' && s.trim()).map(s => s.trim().slice(0, 80)).slice(0, 12)
      : [],
  };
}

async function runMotifBrainstormJob(jobId, bookId, userEmail, { force = false } = {}) {
  const logger = makeJobLogger(jobId);
  const prompts = await getPrompts(userEmail);
  const { buildMotivSystemPrompt, buildMotivBrainstormPrompt, SCHEMA_MOTIV_BRAINSTORM } = prompts;
  try {
    const signal = () => jobAbortControllers.get(jobId)?.signal;
    const provider = resolveProvider({ userEmail });
    // Chunk-Grenzen aus dem Kontextfenster dieses Providers — die boot-eingefrorenen
    // Konstanten rechnen mit ai.claude.context_window und sprengen lokale Fenster.
    const { singlePass: SINGLE_PASS_LIMIT, perChunk: PER_CHUNK_LIMIT } = chunkLimitsFor(provider);

    updateJob(jobId, { statusText: 'job.phase.motivBrainstormCollect', progress: 8 });
    const { chMap, pages } = await loadOrderedBookContents(bookId);
    const pageContents = await loadPageContents(pages, chMap, 1, null, signal(), bookTextOpts(bookId, userEmail));
    if (!pageContents.some(p => p.text)) throw i18nError('job.error.motivNoText');

    const { BUCH_KONTEXT } = await getBookPrompts(bookId, userEmail);
    // Bereits katalogisierte Namen + fortlaufend die schon vorgeschlagenen — sowohl
    // für die Dedup als auch als „NICHT wiederholen"-Kontext an die KI (chunk-übergreifend).
    const existingThemes = motifsDb.listThemes(bookId, userEmail).map(t => t.name);
    const existingMotifs = motifsDb.listMotifs(bookId, userEmail).map(m => m.name);
    const seen = new Set([...existingThemes, ...existingMotifs].map(_nameKey));

    // Cache-Signatur pro Chunk: Modell + Prompt-Schema-Version. Buchtyp/-Kontext
    // fliessen über bookSettingsSigPart in die pages_sig (wie die Komplettanalyse) —
    // ändert sich einer, invalidiert der Chunk. Provider steckt im Cache-PK.
    // Der Katalog (existingThemes/Motifs) ist BEWUSST NICHT Teil der Signatur:
    // sonst würde jedes übernommene Motiv den ganzen Cache busten (Sinn verfehlt).
    // Er fliesst nur als „NICHT wiederholen"-Kontext in den Prompt; die harte
    // Dedup gegen den aktuellen Katalog passiert ohnehin in consumeRaw().
    const cacheVersion = `${_modelName(provider)}:${prompts.PROMPTS_VERSION || ''}`;
    const bookSettings = getBookSettings(bookId, userEmail);
    const settingsSig = bookSettingsSigPart(bookSettings);

    const systemPrompt = buildMotivSystemPrompt();
    const tok = { in: 0, out: 0, ms: 0 };
    let hits = 0, misses = 0;
    const vorschlaege = [];

    // Kurze Bücher: ein Durchlauf. Lange: Kapitel-Chunks (wie die Komplettanalyse),
    // damit auch Motive in späteren Kapiteln erkannt werden statt beim Head-Slice zu entgehen.
    // Erst den Schnitt planen (Key, Signatur, Text je Chunk), dann entscheiden,
    // ob überhaupt ein KI-Call fällig ist.
    const totalChars = pageContents.reduce((s, p) => s + (p.text ? p.text.length : 0), 0);
    const { groupOrder, groups } = groupByChapter(pageContents);
    const plan = [];
    if (totalChars <= SINGLE_PASS_LIMIT) {
      logger.info(`Motiv-Brainstorm Single-Pass: book=${bookId} text=${totalChars} Zeichen, Katalog=${seen.size}`);
      plan.push({
        key: '__singlepass__',
        sig: buildBookPagesSig(pageContents, bookSettings, cacheVersion),
        text: () => buildSinglePassBookText(groups, groupOrder),
      });
    } else {
      const { chunkOrder, chunks } = splitGroupsIntoChunks(groups, groupOrder, PER_CHUNK_LIMIT);
      logger.info(`Motiv-Brainstorm Multi-Pass: book=${bookId} text=${totalChars} Zeichen, ${chunkOrder.length} Chunks, Katalog=${seen.size}`);
      for (const chunkKey of chunkOrder) {
        const group = chunks.get(chunkKey);
        // pages_sig identisch aufgebaut wie im chapter_extract_cache der Komplett-
        // analyse (page_id:updated_at | settings | ch:<name> | cacheVersion).
        plan.push({
          key: chunkKey,
          sig: group.pages.map(p => `${p.id}:${p.updated_at}${pageSigSuffix(p)}`).sort().join('|')
            + `||${settingsSig}||ch:${group.name || ''}||${cacheVersion}`,
          text: () => buildSinglePassBookText(new Map([[chunkKey, group]]), [chunkKey]),
        });
      }
    }
    const usedKeys = plan.map(c => c.key);

    // Frisch lesen, wenn verlangt (force) oder wenn sich seit dem letzten Lauf
    // nichts geändert hat: lauter Cache-Treffer lieferten nur den letzten Lauf
    // noch einmal, und den öffnet der Lauf-Verlauf ohnehin. So genügt ein Knopf —
    // geänderte Kapitel liest er als Delta, ein unverändertes Buch ganz neu.
    const allCached = plan.every(c =>
      Array.isArray(motifsDb.loadBrainstormCache(bookId, userEmail, c.key, c.sig, provider)?.vorschlaege));
    const fresh = force || allCached;
    if (fresh) motifsDb.deleteBrainstormCache(bookId, userEmail, provider);

    // Rohen Chunk-Output holen: erst Cache (pages_sig-Match), sonst AI-Call und
    // das ROHE Modell-Array cachen (VOR der seen-Dedup). Die Dedup läuft danach
    // jeden Lauf frisch über alle Chunks — so bleibt sie korrekt, egal welche
    // Chunks HIT waren (ein geänderter früher Chunk darf einen gecachten späteren
    // nicht falsch dedupliziert lassen).
    async function chunkRawSuggestions(chunk, progFrom, progTo) {
      const cached = fresh ? null : motifsDb.loadBrainstormCache(bookId, userEmail, chunk.key, chunk.sig, provider);
      if (Array.isArray(cached?.vorschlaege)) {
        hits++;
        updateJob(jobId, { progress: progTo });
        return cached.vorschlaege;
      }
      misses++;
      const result = await aiCall(jobId, tok,
        buildMotivBrainstormPrompt(chunk.text(), [...existingThemes], [...existingMotifs], BUCH_KONTEXT),
        systemPrompt, progFrom, progTo, 3000, 0.3, SHORT_ANSWER_MAX_TOKENS, undefined, SCHEMA_MOTIV_BRAINSTORM,
      );
      if (!Array.isArray(result?.vorschlaege)) throw i18nError('job.error.motivVorschlaegeMissing');
      motifsDb.saveBrainstormCache(bookId, userEmail, chunk.key, chunk.sig, { vorschlaege: result.vorschlaege }, provider);
      return result.vorschlaege;
    }

    // Rohes Chunk-Array in `vorschlaege` einspeisen: normalisieren, gegen `seen`
    // (Katalog + bereits vorgeschlagen) deduplizieren, neue Namen zurückspeisen.
    function consumeRaw(raw) {
      for (const item of raw) {
        if (!item || typeof item.name !== 'string' || !item.name.trim()) continue;
        const v = _normalizeSuggestion(item);
        const key = _nameKey(v.name);
        if (seen.has(key)) continue;
        seen.add(key);
        (v.typ === 'thema' ? existingThemes : existingMotifs).push(v.name);
        vorschlaege.push(_verifyTriggers(v, bookId, userEmail, logger));
      }
    }

    const throwIfAborted = () => {
      throwIfSignalAborted(signal());
    };
    if (plan.length === 1) {
      updateJob(jobId, { statusText: 'job.phase.motivBrainstorm', progress: 15 });
      consumeRaw(await chunkRawSuggestions(plan[0], 15, 95));
    } else {
      for (let i = 0; i < plan.length; i++) {
        // Abbruch = Abbruch: kein Teil-Ergebnis als fertiger Lauf in der Historie.
        throwIfAborted();
        const from = 15 + Math.floor((i / plan.length) * 80);
        const to = 15 + Math.floor(((i + 1) / plan.length) * 80);
        updateJob(jobId, {
          statusText: 'job.phase.motivBrainstormChunk',
          statusParams: { done: i + 1, total: plan.length },
          progress: from,
        });
        consumeRaw(await chunkRawSuggestions(plan[i], from, to));
      }
    }
    throwIfAborted();
    // Vollständiger Lauf: Chunk-Zeilen, die der aktuelle Schnitt nicht mehr
    // adressiert, wegräumen (best-effort).
    let pruned = 0;
    try { pruned = motifsDb.pruneBrainstormCache(bookId, userEmail, provider, usedKeys); }
    catch (e) { logger.warn(`Motiv-Brainstorm-Cache-Prune fehlgeschlagen book=${bookId}: ${e.message}`); }
    logger.info(`Motiv-Brainstorm Cache: book=${bookId} ${hits} HIT / ${misses} MISS${pruned ? `, ${pruned} verwaist entfernt` : ''}${force ? ' (force)' : allCached ? ' (unverändert → frisch)' : ''}`);

    // Lauf historisieren (best-effort — ein DB-Fehler darf das Ergebnis nicht
    // verschlucken). Nur echte Vorschläge persistieren; leere Läufe sind nicht
    // zum Wiederöffnen wert. runId geht in den Job-Payload → das Frontend markiert
    // den frischen Lauf sofort als ausgewählt, ohne Round-Trip.
    let runId = null;
    if (vorschlaege.length) {
      try {
        runId = motifsDb.insertBrainstormRun({
          bookId, userEmail, vorschlagCount: vorschlaege.length,
          result: { vorschlaege }, model: _modelName(provider),
        });
      } catch (e) { logger.warn(`Motiv-Brainstorm-Run-Insert fehlgeschlagen book=${bookId}: ${e.message}`); }
    }

    completeJob(jobId, { vorschlaege, runId, tokensIn: tok.in, tokensOut: tok.out },
      tps(tok), `${vorschlaege.length} Vorschläge`);
  } catch (e) {
    if (e.name !== 'AbortError') logger.error(`Motiv-Brainstorm Fehler book=${bookId}: ${e.message}`, { stack: e.cause?.stack || e.stack });
    failJob(jobId, e);
  }
}

const motifBrainstormRouter = express.Router();

motifBrainstormRouter.post('/motif-brainstorm', jsonBody, (req, res) => startBookJob(req, res, {
  type: 'motif-brainstorm', minRole: 'lektor', label: 'job.label.motivBrainstorm',
  run: (jobId, { bookId, userEmail }) => runMotifBrainstormJob(jobId, bookId, userEmail, { force: req.body?.force === true }),
}));

module.exports = { motifBrainstormRouter, runMotifBrainstormJob };
