'use strict';
const express = require('express');
const {
  getBookSettings,
  loadChapterMacroReviewCache, saveChapterMacroReviewCache,
  loadChapterReviewCache, saveChapterReviewCache,
  insertChapterReview,
} = require('../../db/schema');
const {
  makeJobLogger, updateJob, completeJob, failJob, contentHttpError, i18nError,
  normalizeGesamtnote, assertChapterAnalysis, sortEmpfehlungen,
  sigHash: _sigHash, buildChapterPagesSig, systemChars,
  aiCall, getPrompts, getBookPrompts,
  jobAbortControllers,
  htmlToText, splitGroupsIntoChunks, loadOrderedBookContents,
  _modelName, applyReviewAiOverrides, tps,
  jobs, runningJobs, createJob, enqueueJob, jobKey, findActiveJobId,
  jsonBody, chunkLimitsFor,
} = require('./shared');
const { formatAbschnitte, formatKapitel } = require('./shared/book-text-format');
const { readSections } = require('./shared/section-reader');
const contentStore = require('../../lib/content-store');
const { narrativeLabels } = require('./narrative-labels');
const { loadChapterReviewKomplettContext, loadStrukturContext, loadChapterPlanContext, loadChapterIdeenContext, werkstandFor } = require('./review-context');
const { applyQuoteVerification, belegHaystack } = require('../../lib/quote-verify');
const { useSwissSpelling, swissSpellingDeep } = require('../../lib/swiss-spelling');
const { toIntId } = require('../../lib/validate');
const appSettings = require('../../lib/app-settings');
const { resolveProvider } = require('../../lib/ai');
const { getDescendantChapterIds } = require('../../db/book-order');
const { guardBook, sessionEmail } = require('../../lib/acl');
const { setContext } = require('../../lib/log-context');

// Revision des Job-Aufbaus in der Cache-Signatur. Der Wortlaut der Prompt-
// Builder fliesst nicht in PROMPTS_VERSION (nur Schemas + Locale-Snapshot) —
// ändert sich Prompt-Aufbau oder Ergebnis-Form, hier hochzählen.
const CACHE_REV = 3;

const kapitelRouter = express.Router();

// ── Job: Kapitel-Review (Makrobewertung eines einzelnen Kapitels) ────────────
// Mindestlänge eines bewertbaren Abschnitts — wie die Buchbewertung
// (loadPageContents, 50 Zeichen): beide zählen so dieselben Abschnitte, und die
// Teil-Analysen sind zwischen den Jobs austauschbar (gleicher Chunk-Inhalt).
const MIN_PAGE_CHARS = 50;

// Folgt in `laterPages` (Buchreihenfolge) noch Text? Lädt der Reihe nach und
// hört beim ersten Abschnitt mit Text auf — im Normalfall ein einziger Load.
// Leere Hüllen werden übersprungen. Nach SCAN_MAX leeren Abschnitten ohne
// Befund: null (unbekannt) — dann wird nichts behauptet.
const FRONT_SCAN_MAX = 40;
async function _textFollows(laterPages, signal) {
  for (const p of laterPages.slice(0, FRONT_SCAN_MAX)) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const pd = await contentStore.loadPage(p.id).catch(e => { throw contentHttpError(e); });
    if (htmlToText(pd.html).trim().length >= MIN_PAGE_CHARS) return true;
  }
  return laterPages.length > FRONT_SCAN_MAX ? null : false;
}

async function runChapterReviewJob(jobId, bookId, chapterId, chapterName, bookName, userEmail, { includeSubchapters = false } = {}) {
  const logger = makeJobLogger(jobId);
  const prompts = await getPrompts(userEmail);
  const {
    buildChapterReviewPrompt, buildChapterReviewMultiPassPrompt,
    buildChapterAnalysisPrompt,
    buildChapterReviewSchema, buildChapterAnalysisSchema, reviewProfil,
    getBuchtypReviewSchwerpunkt,
    PROMPTS_VERSION,
  } = prompts;
  const { SYSTEM_KAPITELREVIEW_BLOCKS: SYSTEM_KAPITELREVIEW, SYSTEM_KAPITELANALYSE_BLOCKS: SYSTEM_KAPITELANALYSE } = await getBookPrompts(bookId, userEmail);
  const bookSettings = getBookSettings(bookId, userEmail);
  const narrative = narrativeLabels(bookSettings);
  const locale = `${bookSettings?.language || 'de'}-${bookSettings?.region || 'CH'}`;
  const reviewSchwerpunkt = getBuchtypReviewSchwerpunkt(locale, bookSettings?.buchtyp || null);
  // Achsen-Set, Notenanker und Schema hängen am Bewertungsprofil des Buchtyps.
  const buchtyp = narrative.buchtyp || null;
  const profil = reviewProfil(buchtyp);
  const SCHEMA_CHAPTER_REVIEW = buildChapterReviewSchema({ buchtyp });
  const SCHEMA_CHAPTER_ANALYSIS = buildChapterAnalysisSchema({ buchtyp });

  const bookIdInt = parseInt(bookId);
  const chapterIdInt = parseInt(chapterId);
  const email = userEmail || '';
  const effectiveProvider = resolveProvider({ userEmail });
  const { singlePass: SINGLE_PASS_LIMIT, perChunk: PER_CHUNK_LIMIT, inputBudget: INPUT_BUDGET } = chunkLimitsFor(effectiveProvider);
  const effortSuffix = applyReviewAiOverrides(effectiveProvider, logger);
  const cacheVersion = `${_modelName(effectiveProvider)}${effortSuffix}:${PROMPTS_VERSION || ''}`;
  try {
    updateJob(jobId, { statusText: 'job.phase.loadingPages', progress: 0 });
    // Bei includeSubchapters: rekursiv alle Sub-Kapitel-IDs ermitteln und
    // Seiten aller Tiefen einbeziehen. Sonst nur direkte Kapitel-Seiten.
    const chapterIds = includeSubchapters
      ? new Set(getDescendantChapterIds(chapterIdInt, { includeSelf: true }).map(String))
      : new Set([String(chapterIdInt)]);
    // Tree-Walk liefert Pages in echter Buchorganizer-Reihenfolge (depth-first)
    // mit Sub-Kapitel-Pfad in chMap. Filter behält Tree-Order.
    // includeExcluded: ausgeschlossene Kapitel sind direkt in der Kapitel-
    // bewertung bewertbar (anders als Buch-/Komplettanalyse) — der Filter unten
    // beschränkt ohnehin auf die angeforderten chapterIds.
    const { chMap, chaptersFlat, pages: allPages } = await loadOrderedBookContents(bookId, { includeExcluded: true })
      .catch(e => { throw contentHttpError(e); });
    const pages = allPages.filter(p => chapterIds.has(String(p.chapter_id || '')));

    if (!pages.length) { completeJob(jobId, { empty: true, chapterName }); return; }
    logger.info(`Start: «${chapterName}» chap=${chapterId}${includeSubchapters ? ' (+Sub-Kapitel)' : ''}, ${pages.length} Seiten`);

    // Buchwahrheit (Figuren/Beziehungen/Kontinuität/Zeitstrahl) auf die bewerteten
    // Kapitel gescopt: schärft die Achsen `figuren` und `kohaerenz` gegen die
    // Kartei, statt das Kapitel isoliert zu beurteilen.
    const komplettContext = loadChapterReviewKomplettContext(bookIdInt, email, {
      chapterIds: [...chapterIds],
    });

    // Ist-Befunde des Struktur-Checks, auf die Seiten dieses Kapitels gescopt
    // (nur journalistische Bücher; sonst null). Anders als in der Buchbewertung
    // wird hier jeder auffällige Beitrag einzeln gelistet — auf Kapitelebene ist
    // das die brauchbare Auflösung, und die Menge bleibt klein.
    const strukturContext = loadStrukturContext(bookIdInt, pages, { scope: 'chapter' });
    if (strukturContext) {
      logger.info(`Struktur-Befunde: ${strukturContext.geprueft}/${strukturContext.gesamt} Beiträge im Kapitel geprüft – fliessen in die Bewertung ein.`);
    }

    // Geplante Handlung (Plot-Werkstatt): Beats, die auf diese Kapitel zielen —
    // Autor-Absicht, gegen die die Dramaturgie-Achse das Kapitel lesen kann.
    // null ohne Plot-Planung für dieses Kapitel (Block entfällt).
    const planContext = loadChapterPlanContext(bookIdInt, email, [...chapterIds]);
    if (planContext) {
      logger.info(`Plot-Planung: ${planContext.gesamt} Beat(s) zielen auf das Kapitel – fliessen in die Bewertung ein.`);
    }

    // Offene Pendenzen des Autors an diesen Kapiteln (Ideen, user-privat): die
    // Bewertung soll Bekanntes nicht als neue Empfehlung wiederholen.
    const ideenContext = loadChapterIdeenContext(bookIdInt, email, [...chapterIds]);

    // Position in der Lesereihenfolge: erlaubt dem Modell, Dramaturgie/Pacing
    // relativ zur Funktion des Kapitels im Buch zu bewerten statt absolut.
    // Gezählt wird wie die Positions-Kachel der Karte (kdPosition): alle
    // Kapitel des Baums depth-first, Sub-Kapitel und leere eingeschlossen —
    // sonst lesen Modell und User zwei verschiedene „Kapitel X von Y".
    // Die Sub-Kapitel eines Kapitels stehen depth-first direkt dahinter; der
    // Nachfolger ist bei includeSubchapters das erste Kapitel hinter dem Teilbaum.
    const flatIdx = chaptersFlat.findIndex(c => String(c.id) === String(chapterIdInt));
    let position = null;
    if (flatIdx >= 0) {
      let nextIdx = flatIdx + 1;
      while (nextIdx < chaptersFlat.length && chapterIds.has(String(chaptersFlat[nextIdx].id))) nextIdx++;
      position = {
        index: flatIdx + 1,
        total: chaptersFlat.length,
        prevName: flatIdx > 0 ? chaptersFlat[flatIdx - 1].name : '',
        nextName: nextIdx < chaptersFlat.length ? chaptersFlat[nextIdx].name : '',
      };
    }
    // Werkstand: im unfertigen Buch ist das Kapitel, hinter dem kein Text mehr
    // folgt, die Schreibfront, kein Schlusskapitel. Ohne Zeichenzahl — siehe
    // werkstandFor. Die Folgekapitel sind dann angelegte, leere Hüllen.
    const werkstand = werkstandFor(bookSettings);
    if (werkstand && position) {
      const lastIdx = allPages.reduce((m, p, i) => (chapterIds.has(String(p.chapter_id || '')) ? i : m), -1);
      const follows = await _textFollows(allPages.slice(lastIdx + 1), jobAbortControllers.get(jobId)?.signal);
      if (follows === false) {
        const rest = chaptersFlat.slice(flatIdx + 1).filter(c => !chapterIds.has(String(c.id)));
        position.front = true;
        position.nextName = '';
        if (rest.length) position.ungeschrieben = { namen: rest.slice(0, 8).map(c => c.name), gesamt: rest.length };
      } else if (follows === true) {
        position.front = false;
      }
    }

    // Stilprofil fliesst in SYSTEM_KAPITELREVIEW (Referenz-Framing) → Cache-Bust bei Profil-Änderung.
    // Komplettanalyse-Kontext + Position ebenfalls in die Sig, damit ein neuer
    // Kartei-/Kontinuitätsstand bzw. eine Umgruppierung den Cache invalidiert.
    const optionsSig = _sigHash({
      rev: CACHE_REV, narrative, schwerpunkt: reviewSchwerpunkt, includeSubchapters,
      stilprofil: bookSettings?.stilprofil || '', komplettContext, position, strukturContext,
      // Nur wenn in Arbeit: abgeschlossene Bücher behalten ihre Signatur.
      ...(werkstand ? { werkstand } : {}),
      // Nur wenn vorhanden: ohne Plot-Planung bleibt die Signatur wortgleich, und
      // bestehende Cache-Einträge dieser Kapitel treffen weiter.
      ...(planContext ? { planContext } : {}),
      ...(ideenContext ? { ideenContext } : {}),
    });

    // pages_sig: jede Seite + ihr updated_at + Sub-Tree-Kapitelmenge inkl. deren
    // Pfade. Ändert sich eine Seite, ein Sub-Kapitel-Name/Pfad oder der Modus →
    // Cache-Miss. Sub-Pfad-Hash, damit Sub-Kapitel-Rename den Prompt-Text
    // invalidiert (sonst landet umbenanntes Sub-Kapitel im stale Cache-Result).
    const chaptersSig = [...chapterIds].sort().map(id => `${id}:${chMap[id] || ''}`).join(',');
    const pagesSig = pages.map(p => `${p.id}:${p.updated_at || ''}`).sort().join('|')
                     + `||${chapterName}||${bookName}||${optionsSig}||${chaptersSig}||${cacheVersion}`;
    const cached = loadChapterMacroReviewCache(bookIdInt, email, chapterIdInt, pagesSig, effectiveProvider);
    if (cached) {
      logger.info(`«${chapterName}» – Cache-HIT (pages_sig match) – spart Kapitel-Review-Call.`);
      // Auch ein Treffer läuft durch die Prüfung (wie review.js): Einträge aus der
      // Zeit vor der Normalisierung können eine ungültige Note tragen.
      normalizeGesamtnote(cached);
      sortEmpfehlungen(cached);
      updateJob(jobId, { progress: 97, statusText: 'job.phase.checkpointLoaded' });
      // Unverändertes Kapitel → identisches Ergebnis: keinen Doppel-Eintrag in
      // den auf zehn Läufe gedeckelten Verlauf schreiben.
      insertChapterReview({
        bookId: bookIdInt, chapterId: chapterIdInt, review: cached,
        model: _modelName(effectiveProvider), userEmail,
      }, { skipIfSameAsLatest: true });
      completeJob(jobId, {
        review: cached,
        chapterId: chapterIdInt,
        chapterName,
        // Seitenzahl aus dem Ergebnis (nur Seiten mit Text) — dieselbe Zahl wie
        // im frischen Lauf, nicht die Rohzahl inkl. leerer Seiten.
        pageCount: cached.pageCount ?? pages.length,
        tokensIn: 0,
        tokensOut: 0,
        cached: true,
      }, null, `«${chapterName}» Cache-HIT, Note ${cached.gesamtnote}`);
      return;
    }

    const tok = { in: 0, out: 0, ms: 0 };
    const signal = jobAbortControllers.get(jobId)?.signal;
    updateJob(jobId, {
      progress: 5,
      statusText: 'job.phase.readingPages',
      statusParams: { from: 1, to: pages.length, total: pages.length },
    });
    // Eine Seite, die nicht lädt, bricht den Lauf ab: die Bewertung eines
    // lückenhaften Kapitels landete sonst unter der Signatur des vollständigen
    // im Cache und käme bei jedem Folgelauf wieder.
    let read;
    try {
      read = await readSections(Number(bookId), { pageIds: pages.map(p => Number(p.id)), userEmail, signal });
    } catch (e) { throw contentHttpError(e); }
    const { sections, missing } = read;
    if (missing.length) {
      // Ladefehler mit HTTP-Status → Content-Store-Fehler; ohne Status steht der
      // Abschnitt nicht (mehr) in der Gliederung des Buchs.
      const m = missing.find(x => x.status) || missing[0];
      if (m.status) throw contentHttpError(Object.assign(new Error(m.error), { status: m.status, bodyText: m.error }));
      throw i18nError('job.error.chapterPageMissing', { page_id: m.page_id });
    }
    const metaById = new Map(pages.map(p => [p.id, p]));
    // id + updated_at tragen die Cache-Signatur der Teil-Analysen
    // (buildChapterPagesSig) — derselbe Stempel wie in der Buchbewertung.
    const contents = sections
      .filter(sec => sec.text.length >= MIN_PAGE_CHARS)
      .map(sec => {
        const p = metaById.get(sec.id);
        return { id: sec.id, updated_at: sec.updatedAt, title: p.name, text: sec.text, chapterId: p.chapter_id || null };
      });

    if (!contents.length) { completeJob(jobId, { empty: true, chapterName }); return; }

    const totalChars = contents.reduce((s, p) => s + p.text.length, 0);
    // Schweizer Buch ohne ß im Kapiteltext: die Modelle schreiben trotz Sprachnorm im
    // Prompt ß — jede KI-Antwort wird vor Zitatprüfung und Cache auf ss umgeschrieben.
    const swiss = useSwissSpelling({ language: bookSettings?.language, region: bookSettings?.region, text: contents.map(p => p.text).join('\n') });
    const spell = (res) => (swiss ? swissSpellingDeep(res) : res);
    // Bei includeSubchapters: Sub-Kapitel-Header zwischen Seiten verschiedener
    // chapter_ids einstreuen. Pfad relativ zum Top-Kapitel — Top-Pfad wegkürzen,
    // damit AI nicht den eh schon im Prompt benannten Kapitelnamen doppelt sieht.
    const topPath = chMap[chapterIdInt] || chapterName || '';
    function _relPath(chId) {
      const full = chMap[chId] || '';
      if (!full || full === topPath) return '';
      if (topPath && full.startsWith(topPath + ' › ')) return full.slice(topPath.length + 3);
      return full;
    }
    // Abschnitte des Top-Kapitels stehen ohne Hülle (der Prompt nennt das Kapitel),
    // jeder Lauf von Abschnitten eines Unterkapitels in `<kapitel pfad="rel">`.
    function _buildText(items) {
      const out = [];
      let run = [], runChId, runRel = '';
      const flush = () => {
        if (!run.length) return;
        out.push(runRel ? formatKapitel(runRel, run) : formatAbschnitte(run));
        run = [];
      };
      for (const p of items) {
        const rel = includeSubchapters ? _relPath(p.chapterId) : '';
        if (run.length && p.chapterId !== runChId) flush();
        runChId = p.chapterId;
        runRel = rel;
        run.push(p);
      }
      flush();
      return out.join('\n\n');
    }
    let r;
    // Grundlage der Note: Volltext des Kapitels oder verdichtete Teil-Analysen.
    let basis;
    const reviewOptions = { ...narrative, reviewSchwerpunkt, komplettContext, position, werkstand, strukturContext, planContext, ideenContext };

    // Single-Pass nur, wenn der FERTIGE Prompt ins Budget passt (wie review.js):
    // SINGLE_PASS_LIMIT misst nur den Kapiteltext, Kartei, Plot-Beats, Ideen,
    // Struktur und das Stilprofil im System-Prompt kommen obendrauf.
    let singlePrompt = null, chText = null;
    if (totalChars <= SINGLE_PASS_LIMIT) {
      chText = _buildText(contents);
      singlePrompt = buildChapterReviewPrompt(chapterName, bookName, contents.length, chText, reviewOptions);
      const promptChars = singlePrompt.length + systemChars(SYSTEM_KAPITELREVIEW);
      if (promptChars > INPUT_BUDGET) {
        logger.info(`Single-Pass-Prompt ${promptChars} Zeichen > Budget ${INPUT_BUDGET} – weiche auf Multi-Pass aus.`);
        singlePrompt = null;
      }
    }

    if (singlePrompt) {
      updateJob(jobId, { progress: 65, statusText: 'job.phase.aiChapterReview' });
      r = spell(await aiCall(jobId, tok,
        singlePrompt,
        SYSTEM_KAPITELREVIEW,
        65, 97, 5000, 0.2, null, undefined, SCHEMA_CHAPTER_REVIEW,
      ));
      const droppedQ = applyQuoteVerification(r, chText);
      if (droppedQ) logger.warn(`${droppedQ} Belegzitat(e) nicht im Kapiteltext gefunden – verworfen.`);
      basis = 'single';
    } else {
      // Kapitel sprengt Input-Budget → in Sub-Chunks zerlegen, je Analyse, dann synthetisieren.
      // Gruppenname und Chunk-Keys wie in der Buchbewertung (Kapitelpfad aus
      // chMap, Key = Kapitel-ID): ohne Unterkapitel sind die Teil-Analysen damit
      // dieselben wie dort und teilen sich den chapter_review_cache. Mit
      // Unterkapiteln trägt der Text Zwischenüberschriften — eigener Key (':incl').
      const groupKey = String(chapterIdInt);
      const groupName = includeSubchapters ? chapterName : (chMap[chapterIdInt] || chapterName);
      const baseGroups = new Map([[groupKey, { name: groupName, pages: contents }]]);
      const { chunkOrder, chunks } = splitGroupsIntoChunks(baseGroups, [groupKey], PER_CHUNK_LIMIT);
      logger.info(`Multi-Pass: ${chunkOrder.length} Teilabschnitte (${totalChars} chars)`);
      const narrativeSig = _sigHash(narrative);
      const systemSig = _sigHash(SYSTEM_KAPITELANALYSE);

      const subAnalyses = [];
      let cacheHits = 0;
      for (let i = 0; i < chunkOrder.length; i++) {
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const chunk = chunks.get(chunkOrder[i]);
        const fromPct = 65 + Math.round((i / chunkOrder.length) * 25);
        const toPct   = 65 + Math.round(((i + 1) / chunkOrder.length) * 25);
        updateJob(jobId, {
          progress: fromPct,
          statusText: 'job.phase.analyzing',
          statusParams: { current: i + 1, total: chunkOrder.length, name: chapterName },
        });
        const teil = chunkOrder.length > 1 ? { nr: i + 1, von: chunkOrder.length } : null;
        const cacheKey = includeSubchapters ? `${chunkOrder[i]}:incl` : chunkOrder[i];
        const chunkSig = buildChapterPagesSig(chunk, { bookName, teil, narrativeSig, systemSig, cacheVersion });
        const cachedCa = loadChapterReviewCache(bookIdInt, email, cacheKey, chunkSig, effectiveProvider);
        if (cachedCa) {
          cacheHits++;
          subAnalyses.push({ pageCount: chunk.pages.length, ...cachedCa });
          continue;
        }
        const chunkText = _buildText(chunk.pages);
        const ca = spell(await aiCall(jobId, tok,
          buildChapterAnalysisPrompt(chunk.name, bookName, chunk.pages.length, chunkText, { ...narrative, teil }),
          SYSTEM_KAPITELANALYSE,
          fromPct, toPct, 1500, 0.2, null, undefined, SCHEMA_CHAPTER_ANALYSIS,
        ));
        // Leere Teil-Analyse nicht still in die Synthese tragen (wie review.js).
        assertChapterAnalysis(ca, chunkOrder.length > 1 ? `${chapterName} (${i + 1}/${chunkOrder.length})` : chapterName);
        // Vor der Synthese verifizieren: die Belegzitate der Teil-Analysen sind
        // ab hier die einzige Zitatquelle der Kapitelbewertung.
        const droppedQ = applyQuoteVerification(ca, chunkText, 'zitate');
        if (droppedQ) logger.warn(`Abschnitt ${i + 1}: ${droppedQ} Belegzitat(e) nicht im Text gefunden – verworfen.`);
        saveChapterReviewCache(bookIdInt, email, cacheKey, chunkSig, ca, effectiveProvider);
        subAnalyses.push({ pageCount: chunk.pages.length, ...ca });
      }
      if (cacheHits > 0) logger.info(`Teil-Analysen: ${cacheHits}/${chunkOrder.length} aus Cache.`);

      updateJob(jobId, { progress: 90, statusText: 'job.phase.finalReview' });
      r = spell(await aiCall(jobId, tok,
        buildChapterReviewMultiPassPrompt(chapterName, bookName, subAnalyses, contents.length, reviewOptions),
        SYSTEM_KAPITELREVIEW,
        90, 97, 5000, 0.2, null, undefined, SCHEMA_CHAPTER_REVIEW,
      ));
      const droppedQ = applyQuoteVerification(r, belegHaystack(subAnalyses));
      if (droppedQ) logger.warn(`${droppedQ} Belegzitat(e) stammen nicht aus den Teil-Analysen – verworfen.`);
      basis = 'multi';
    }

    // Pflichtfeld prüfen UND normalisieren (Zahl 1–6), bevor das Ergebnis in den
    // Kapitel-Cache und den Verlauf geht — wie die Buchbewertung (review.js).
    normalizeGesamtnote(r);
    sortEmpfehlungen(r);
    // Grundlage + Achsen-Profil ins Ergebnis (siehe routes/jobs/review.js).
    r.basis = basis;
    r.profil = profil;
    // Umfang des Laufs: der Verlauf kennzeichnet ihn, und die Notenänderung
    // vergleicht nur Läufe mit gleichem Umfang.
    r.includeSubchapters = !!includeSubchapters;
    r.pageCount = contents.length;

    saveChapterMacroReviewCache(bookIdInt, email, chapterIdInt, pagesSig, r, effectiveProvider);

    insertChapterReview({
      bookId: bookIdInt, chapterId: chapterIdInt, review: r,
      model: _modelName(effectiveProvider), userEmail,
    });

    completeJob(jobId, {
      review: r,
      chapterId: chapterIdInt,
      chapterName,
      pageCount: contents.length,
      tokensIn: tok.in,
      tokensOut: tok.out,
    }, tps(tok), `«${chapterName}» ${contents.length} Seiten, Note ${r.gesamtnote}`);
  } catch (e) {
    if (e.name !== 'AbortError') logger.error(`Fehler (chap=${chapterId}): ${e.message}`, { stack: e.stack });
    failJob(jobId, e);
  }
}

// ── Route ─────────────────────────────────────────────────────────────────────
kapitelRouter.post('/chapter-review', jsonBody, async (req, res) => {
  const book_id = toIntId(req.body?.book_id);
  const chapter_id = toIntId(req.body?.chapter_id);
  const includeSubchapters = req.body?.include_subchapters === true;
  if (!book_id) return res.status(400).json({ error_code: 'BOOK_ID_REQUIRED' });
  if (!chapter_id) return res.status(400).json({ error_code: 'CHAPTER_ID_REQUIRED' });
  setContext({ book: book_id });
  if (!guardBook(req, res, book_id, 'editor')) return;
  // Kapitel- und Buchname kommen aus dem Content-Store, nicht vom Client: beide
  // gehen in Prompt und Cache-Signatur. Das Kapitel muss im geprüften Buch liegen.
  let chapterName = '';
  let bookName = '';
  try {
    const ch = await contentStore.loadChapter(chapter_id);
    if (ch.book_id !== book_id) return res.status(400).json({ error_code: 'CHAPTER_NOT_IN_BOOK' });
    chapterName = ch.name || '';
    bookName = (await contentStore.loadBook(book_id)).name || '';
  } catch (e) {
    if (e?.status === 404) return res.status(404).json({ error_code: 'NOT_FOUND' });
    throw e;
  }
  const userEmail = sessionEmail(req);
  // Dedup auf Kapitel-Ebene – parallele Reviews unterschiedlicher Kapitel sind ok.
  // Läuft schon ein Lauf mit ANDEREM Umfang (Sub-Kapitel an/aus), wäre ihn
  // still zurückzugeben falsch: der User bekäme ein Ergebnis, das er nicht
  // angefordert hat.
  const existing = findActiveJobId('chapter-review', chapter_id, userEmail);
  if (existing) {
    if (!!jobs.get(existing)?.includeSubchapters !== includeSubchapters) {
      return res.status(409).json({ error_code: 'CHAPTER_REVIEW_OTHER_SCOPE_RUNNING' });
    }
    return res.json({ jobId: existing, existing: true });
  }
  const label = chapterName ? 'job.label.chapterReviewChapter' : 'job.label.chapterReview';
  const labelParams = chapterName ? { name: chapterName } : null;
  const jobId = createJob('chapter-review', book_id, userEmail, label, labelParams, chapter_id);
  jobs.get(jobId).includeSubchapters = includeSubchapters;
  enqueueJob(jobId, () => runChapterReviewJob(
    jobId, book_id, chapter_id, chapterName, bookName, userEmail,
    { includeSubchapters },
  ));
  res.json({ jobId });
});

module.exports = { kapitelRouter, runChapterReviewJob };
