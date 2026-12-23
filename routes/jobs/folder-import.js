'use strict';

// Folder-Import-Job. Empfaengt ein ZIP-Archiv (Struktur YYYY/Monat/Tagesdatei),
// entpackt es, erkennt Datumsformate via Regel-Heuristik (+AI-Fallback wenn
// Confidence < Threshold), parst .docx via mammoth und .odt via eigenem Mini-
// Parser, und legt Kapitel pro Jahr + Seiten pro Tag via Content-Store an.
//
// ZIP-Buffer landet beim POST in `importBuffers`-Map und wird vom Worker konsumiert.

const express = require('express');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError,
  aiCall, SHORT_ANSWER_MAX_TOKENS, getPrompts, jobs, createJob, enqueueJob, findActiveJobId, isJobActive, throwIfCancelled,
  applyTierAiOverrides,
} = require('./shared');
const contentStore = require('../../lib/content-store');
const { detectDate, detectDateInText, firstLineFromHtml, extractTitle, scoreSample, isValidIsoDate } = require('../../lib/import-parsers/date-detect');
const { parseDiaryPath, dateFromMtime, spreadSample, monthFromChapterName, monthNames } = require('../../lib/import-parsers/diary-path');
const { parseImportFile, extOf, SUPPORTED_EXTS } = require('../../lib/import-parsers/dispatch');
const { toIntId } = require('../../lib/validate');
const { setContext } = require('../../lib/log-context');
const { resolveProvider } = require('../../lib/ai');
const { guardBook, sessionEmail } = require('../../lib/acl');
const { getBookLocale, getBookSettings, setBookBuchtyp } = require('../../db/schema');
const { BUCHTYP_TAGEBUCH } = require('../../lib/buchtyp');
const { createOwnedBook, discardImportedBook, bookNameError, BOOK_NAME_MAX } = require('../../lib/book-create');
const { openCappedZip, ZipLimitError } = require('../../lib/zip-limits');
const { ImportBufferStore, contentHash } = require('../../lib/import-buffers');
const { makeImportRollback } = require('../../lib/import-rollback');
const { makeImportAudit } = require('../../lib/import-audit');
const { seedImportBaseline } = require('../../lib/import-baseline');

const router = express.Router();

const MAX_ZIP_BYTES = 200 * 1024 * 1024;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
// Entpackt-Deckel fuers ganze Archiv (lib/zip-limits.js). Einzeldateien
// deckelt MAX_FILE_BYTES beim Lesen (zu gross → uebersprungen); die Summe
// deckelt die CPU-/Zeitkosten eines Archivs voller grosser Dateien.
const FOLDER_ZIP_LIMITS = Object.freeze({
  maxEntries: 20000,
  maxEntryBytes: 1024 * 1024 * 1024,
  maxTotalBytes: 1024 * 1024 * 1024,
});
const CONFIDENCE_THRESHOLD = 0.8;
const SCORE_SAMPLE_SIZE = 20;
const BUFFER_TTL_MS = 30 * 60 * 1000;

// Kapitel-Gruppierung pro Import (Query-Param `grouping`): Jahr+Monat (Default),
// nur Jahr, oder flach (keine Kapitel). Unbekannte Werte fallen auf 'year-month'.
const GROUPINGS = new Set(['year-month', 'year', 'flat']);
// Abschnitt mit gleichem Namen steht schon im Zielbuch (nur merge):
// 'skip' = Datei auslassen (Default), 'keep' = mit "(2)" daneben anlegen.
const DUPLICATE_MODES = new Set(['skip', 'keep']);

// jobId -> { buffer, userEmail, mode, bookName, bookId }. Deckel: lib/import-buffers.js.
const importBuffers = new ImportBufferStore({
  ttlMs: BUFFER_TTL_MS,
  maxPerUser: 1,
  maxTotalBytes: 2 * MAX_ZIP_BYTES,
  isLive: isJobActive,
});

// Bis zu so viele unklare Dateien bekommt die KI je Aufruf; mehr Pakete,
// bis MAX_AI_FILES erreicht ist. Jede Datei bekommt so ein eigenes Datum, nicht
// nur die ersten eines Archivs.
const AI_BATCH_SIZE = 40;
const MAX_AI_FILES = 2000;

/** KI-Datumserkennung fuer die Dateien in `pending` (Paketweise). Liefert
 *  Map fullPath → ISO; nur echte Kalendertage. Ein gescheitertes Paket beendet
 *  die KI-Runde: der Rest faellt auf mtime/Monat/Jahr zurueck. */
async function _aiDates(jobId, pending, userEmail, audit, log) {
  const map = new Map();
  const todo = pending.slice(0, MAX_AI_FILES);
  if (pending.length > todo.length) audit('warn', 'importLog.aiCapped', { n: todo.length, total: pending.length });
  const { buildDateDetectPrompt, buildDateDetectSystem, SCHEMA_DATE_DETECT } = await getPrompts(userEmail);
  const tok = { in: 0, out: 0, ms: 0 };
  const batches = Math.ceil(todo.length / AI_BATCH_SIZE);
  for (let b = 0; b < batches; b += 1) {
    throwIfCancelled(jobId);
    const batch = todo.slice(b * AI_BATCH_SIZE, (b + 1) * AI_BATCH_SIZE)
      .map(f => ({ path: f.fullPath, year: f.year, month: f.month }));
    const from = 40 + Math.round(10 * (b / batches));
    const to = 40 + Math.round(10 * ((b + 1) / batches));
    try {
      const result = await aiCall(
        jobId, tok,
        buildDateDetectPrompt(batch),
        buildDateDetectSystem(),
        from, to, 80 * batch.length, 0.2, SHORT_ANSWER_MAX_TOKENS, undefined, SCHEMA_DATE_DETECT,
      );
      if (!Array.isArray(result?.dateien)) throw new Error('Pflichtfeld «dateien» fehlt');
      for (const d of result.dateien) {
        if (d && typeof d.path === 'string' && isValidIsoDate(d.iso)) map.set(d.path, d.iso);
      }
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      log.warn(`AI date-detect (Paket ${b + 1}/${batches}) failed: ${e.message}`);
      audit('warn', 'importLog.aiFailed');
      break;
    }
  }
  audit('info', 'importLog.aiResolved', { n: map.size, total: pending.length });
  return map;
}

async function runFolderImportJob(jobId, { userEmail, mode, bookName, bookId, grouping = 'year-month', duplicates = 'skip', zipLimits = FOLDER_ZIP_LIMITS }) {
  const log = makeJobLogger(jobId);
  // Stufe «leicht» (shared/model-tier.js).
  applyTierAiOverrides(jobId, 'folder-import', resolveProvider({ userEmail }), log);
  // Import-Log (lib/import-audit.js): i18n-Key + Params, Result-JSON liefert
  // es ans Frontend (Collapsible "Import-Log").
  const { entries: auditLog, audit } = makeImportAudit(log);
  const skipped = [];
  const recordSkip = (path, reason) => {
    skipped.push({ path, reason });
    audit('warn', 'importLog.skipped', { path, reason });
  };
  const sessionCtx = { session: { user: { email: userEmail } } };
  let createdBookId = null;   // nur new-book: Rueckbau bei Abbruch/Fehler
  const rollback = makeImportRollback(userEmail, log);   // nur merge
  try {
    const entry = importBuffers.get(jobId);
    if (!entry) throw i18nError('job.error.importBufferMissing');
    const { buffer } = entry;

    updateJob(jobId, { progress: 5, statusText: 'job.folder-import.unpacking' });
    const reader = await openCappedZip(buffer, zipLimits);
    const { zip } = reader;

    const files = [];
    zip.forEach((relativePath, file) => {
      if (file.dir) return;
      const parsed = parseDiaryPath(relativePath);
      if (!parsed) {
        recordSkip(relativePath, 'BAD_PATH');
        return;
      }
      const ext = extOf(parsed.file);
      if (!SUPPORTED_EXTS.has(ext)) {
        recordSkip(relativePath, 'UNSUPPORTED_EXT');
        return;
      }
      files.push({ relativePath, zipEntry: file, ...parsed });
    });

    if (!files.length) {
      throw i18nError('job.error.emptyArchive');
    }
    audit('info', 'importLog.filesFound', { n: files.length, skipped: skipped.length });

    updateJob(jobId, { progress: 10, statusText: 'job.folder-import.detectingDates' });

    // Stichprobe fuer das Muster-Scoring, ueber das ganze Archiv verteilt.
    const score = scoreSample(spreadSample(files, SCORE_SAMPLE_SIZE)
      .map(f => ({ filename: f.file, year: f.year, month: f.month })));
    audit('info', 'importLog.dateScore', { pct: Math.round(score.confidence * 100) });

    // Pass 1: jede Datei lesen + parsen, Datum aus Dateiname, sonst aus der
    // ersten Dokumentzeile. Parse passiert HIER, damit die erste Zeile als
    // Quelle da ist und die KI nur fuer Dateien bemueht wird, die beides nicht
    // hergeben. HTML wird mitgespeichert, damit createPage nicht erneut parst.
    const enriched = [];
    const warningsCollected = [];
    let parseCount = 0;
    for (const f of files) {
      throwIfCancelled(jobId);
      parseCount += 1;
      updateJob(jobId, {
        progress: 12 + Math.round(28 * (parseCount / files.length)),
        statusText: 'job.folder-import.parsing',
        statusParams: { file: f.relativePath, current: parseCount, total: files.length },
      });
      const ctx = { year: f.year, month: f.month };
      let isoDate = null;
      let dateSource = null;

      const ruleResult = detectDate(f.file, ctx);
      if (ruleResult) { isoDate = ruleResult.iso; dateSource = 'filename'; }

      // Gedeckelt WAEHREND des Entpackens: eine zu grosse Datei wird
      // uebersprungen, bevor sie ganz im Speicher liegt. Reisst das Archiv
      // den Gesamtdeckel, bricht der Job ab.
      let buf;
      try {
        buf = await reader.read(f.zipEntry, 'nodebuffer', { maxBytes: MAX_FILE_BYTES });
      } catch (e) {
        if (e instanceof ZipLimitError && e.reason === 'total') throw e;
        recordSkip(f.relativePath, e instanceof ZipLimitError ? 'FILE_TOO_LARGE' : 'ZIP_READ_FAILED');
        continue;
      }
      let parsed;
      try {
        parsed = await parseImportFile(f.file, buf);
      } catch (e) {
        log.warn(`Parse fail ${f.relativePath}: ${e.message}`);
        recordSkip(f.relativePath, e instanceof ZipLimitError ? 'FILE_TOO_LARGE' : 'PARSE_FAILED');
        continue;
      }
      if (!parsed) {
        recordSkip(f.relativePath, 'UNSUPPORTED_EXT');
        continue;
      }

      if (!isoDate) {
        const textResult = detectDateInText(firstLineFromHtml(parsed.html), ctx);
        if (textResult) { isoDate = textResult.iso; dateSource = 'first-line'; }
      }

      if (parsed.warnings?.length) {
        warningsCollected.push({ path: f.relativePath, items: parsed.warnings });
      }
      enriched.push({ ...f, isoDate, dateSource, html: parsed.html });
    }

    // Pass 2: KI nur, wenn die Dateinamen des Archivs mehrheitlich kein
    // bekanntes Muster tragen — dann fuer JEDE noch offene Datei, paketweise.
    const pending = enriched.filter(f => !f.isoDate);
    if (score.confidence < CONFIDENCE_THRESHOLD && pending.length) {
      audit('info', 'importLog.aiFallback', { pct: CONFIDENCE_THRESHOLD * 100 });
      updateJob(jobId, { progress: 40, statusText: 'job.folder-import.aiDateDetect' });
      const aiDateMap = await _aiDates(jobId, pending, userEmail, audit, log);
      for (const f of pending) {
        const aiIso = aiDateMap.get(f.fullPath);
        if (aiIso) { f.isoDate = aiIso; f.dateSource = 'ai'; }
      }
    }

    // Pass 3: Rueckfaelle ohne echtes Datum. Aenderungsdatum (lib/import-
    // parsers/diary-path.js#dateFromMtime), dann synthetisch YYYY-MM-15 (nur
    // Jahr+Monat aus dem Pfad) bzw. YYYY-06-15 (nur Jahr); der Abschnittsname
    // zeigt dann, dass kein echter Tag vorlag.
    for (const f of enriched) {
      if (f.isoDate) continue;
      const mt = dateFromMtime(f.zipEntry?.date, f.year, f.month);
      if (mt) { f.isoDate = mt; f.dateSource = 'mtime'; continue; }
      if (Number.isFinite(f.month)) {
        f.isoDate = `${f.year}-${String(f.month).padStart(2, '0')}-15`;
        f.dateSource = 'month-only';
        continue;
      }
      f.isoDate = `${f.year}-06-15`;
      f.dateSource = 'year-only';
    }

    if (!enriched.length) {
      throw i18nError('job.error.noDatesFound');
    }

    // Kapitel folgen dem erkannten Datum, nicht dem Ordner: «2019-03-05.docx»
    // im Ordner 2020 gehoert ins Jahr 2019, sonst stuende ein Abschnitt vom
    // 5. Maerz 2019 im Kapitel 2020 unter «2020 Maerz».
    for (const f of enriched) {
      f.chapterYear = parseInt(f.isoDate.slice(0, 4), 10);
      if (f.chapterYear !== f.year) audit('info', 'importLog.yearFromDate', { path: f.relativePath, date: f.isoDate });
    }

    const bySource = (src) => enriched.filter(e => e.dateSource === src).length;
    audit('info', 'importLog.dateSources', {
      filename: bySource('filename'), firstLine: bySource('first-line'), ai: bySource('ai'),
      mtime: bySource('mtime'), monthOnly: bySource('month-only'), yearOnly: bySource('year-only'),
    });

    // Sortieren chronologisch
    enriched.sort((a, b) => a.isoDate.localeCompare(b.isoDate));

    // Kollisions-Resolve fuer echte Datums-Quellen: zwei Files auf gleichen Tag
    // wuerden sonst beide den nackten ISO-Namen tragen (mit "(2)"-Suffix). Wir
    // versuchen: (A) Thema aus jedem File extrahieren und `YYYY-MM-DD <Thema>`
    // setzen. (B) wo kein Thema ableitbar ist, HTML in den ersten Tageseintrag
    // mergen — Tagebuch-Semantik: ein Tag = ein Eintrag, kein Datenverlust.
    const REAL_DATE_SOURCES = new Set(['filename', 'first-line', 'ai', 'mtime']);
    const mergedAway = new Set();
    const byDate = new Map();
    for (const f of enriched) {
      if (!REAL_DATE_SOURCES.has(f.dateSource)) continue;
      if (!byDate.has(f.isoDate)) byDate.set(f.isoDate, []);
      byDate.get(f.isoDate).push(f);
    }
    for (const [iso, group] of byDate) {
      if (group.length < 2) continue;
      const annotated = group.map(f => ({ f, thema: extractTitle(f.html, f.file) }));
      const themaful = annotated.filter(x => x.thema);
      const themaless = annotated.filter(x => !x.thema);
      if (themaless.length === group.length) {
        // Alle ohne Thema → in ersten Eintrag mergen
        const [first, ...rest] = group;
        const parts = [first.html, ...rest.map(r => r.html)];
        first.html = parts.join('\n<hr class="day-merge">\n');
        for (const r of rest) mergedAway.add(r);
        audit('info', 'importLog.dayMerged', { date: iso, n: rest.length + 1 });
      } else if (themaless.length === 0) {
        // Alle mit Thema → jeden umbenennen
        for (const { f, thema } of annotated) f._resolvedName = `${iso} ${thema}`;
      } else {
        // Mixed: themaful umbenennen, themaless ins erste themaful-Target mergen
        const target = themaful[0].f;
        for (const { f, thema } of themaful) f._resolvedName = `${iso} ${thema}`;
        for (const { f } of themaless) {
          target.html = `${target.html}\n<hr class="day-merge">\n${f.html}`;
          mergedAway.add(f);
        }
        audit('info', 'importLog.dayMergedInto', { date: iso, n: themaless.length, name: target._resolvedName });
      }
    }
    const resolved = enriched.filter(f => !mergedAway.has(f));

    // Buch sicherstellen
    let effBookId = bookId;
    if (mode === 'new-book') {
      updateJob(jobId, { progress: 48, statusText: 'job.folder-import.creatingBook' });
      const created = await createOwnedBook({ name: bookName }, userEmail, sessionCtx, { via: 'folder-import' });
      effBookId = created.id;
      createdBookId = created.id;
      audit('info', 'importLog.bookCreated', { name: bookName });
    }
    if (!effBookId) throw i18nError('job.error.bookMissing');
    setContext({ book: effBookId });
    // Ohne Buchtyp fehlen Kalender, Eintrag-Navigation und Rückblick. Ein neues
    // Buch wird darum zum Tagebuch; ein bestehendes nur, wenn es noch keinen Typ
    // hat — ein bewusst gewählter Typ (z.B. Memoiren) bleibt stehen.
    if (mode === 'new-book' || !getBookSettings(effBookId, userEmail).buchtyp) {
      setBookBuchtyp(effBookId, BUCHTYP_TAGEBUCH, userEmail);
    }

    // Kapitel-Cache: pro Jahr ein Top-Level-Chapter, pro Jahr+Monat ein
    // Sub-Chapter (parent_chapter_id = Jahr-Chapter-ID).
    const chapterByYear = new Map();        // year (Number) -> chapter_id
    const chapterByYearMonth = new Map();   // "YYYY-MM" -> chapter_id
    // Buch-Locale steuert die Monatsnamen der Sub-Chapter. Fuer neue Buecher
    // greift getBookSettings auf die default_language des Users zurueck.
    const MONTH_NAMES = monthNames(getBookLocale(effBookId, userEmail));
    // Namen der Abschnitte, die schon im Buch stehen (nur merge): ein zweiter
    // Lauf desselben Archivs legte sonst jeden Tag doppelt an.
    const existingNames = new Set();
    if (mode === 'merge') {
      for (const pg of await contentStore.listPages(effBookId, sessionCtx)) existingNames.add(pg.name);
    }
    if (mode === 'merge' && grouping !== 'flat') {
      const existing = await contentStore.listChapters(effBookId, sessionCtx);
      // Erst Top-Level (Jahre) cachen, dann Sub-Chapter (Monate) den Parents zuordnen.
      for (const ch of existing) {
        if (ch.parent_chapter_id) continue;
        const y = parseInt(ch.name, 10);
        if (Number.isFinite(y) && /^\d{4}$/.test(String(ch.name).trim())) {
          chapterByYear.set(y, ch.id);
        }
      }
      for (const ch of existing) {
        if (!ch.parent_chapter_id) continue;
        // Jahr ueber das Eltern-Kapitel, Monat ueber den NAMEN ("2020 März",
        // "2020 March", auch nur "März"). Nicht ueber chapters.position: die
        // materialisiert book_order buchweit depth-first, 1–12 ist dort kein Monat.
        const parentYear = [...chapterByYear.entries()].find(([, id]) => id === ch.parent_chapter_id)?.[0];
        if (!Number.isFinite(parentYear)) continue;
        const monthNum = monthFromChapterName(ch.name, parentYear);
        if (!monthNum) continue;
        const key = `${parentYear}-${String(monthNum).padStart(2, '0')}`;
        if (!chapterByYearMonth.has(key)) chapterByYearMonth.set(key, ch.id);
      }
    }
    const yearChaptersBefore = chapterByYear.size;
    const monthChaptersBefore = chapterByYearMonth.size;

    // Pages anlegen (HTML stammt aus Enrichment-Pass)
    const total = resolved.length;
    let current = 0;
    const nameSeen = new Map(); // Basisname -> Anzahl (fuer Duplikat-Suffix)
    let pagesCreated = 0;
    let duplicatesSkipped = 0;
    // Freier Name: "(2)", "(3)" … ueber diesen Lauf UND die schon vorhandenen
    // Abschnitte des Buchs hinweg.
    const freeName = (base) => {
      let n = nameSeen.get(base) || 0;
      let name = n ? `${base} (${n + 1})` : base;
      while (existingNames.has(name)) { n += 1; name = `${base} (${n + 1})`; }
      nameSeen.set(base, n + 1);
      existingNames.add(name);
      return name;
    };

    for (const f of resolved) {
      throwIfCancelled(jobId);
      current += 1;
      updateJob(jobId, {
        progress: 50 + Math.round(45 * (current / total)),
        statusText: 'job.folder-import.creating',
        statusParams: { file: f.relativePath, current, total },
      });

      // Page-Name: ISO-Date bei echtem Datum, sonst "YYYY-MM <Thema>" fuer
      // month-only-Eintraege. Thema wird via extractTitle aus Heading/
      // Filename/erster Zeile geholt (siehe lib/import-parsers/date-detect).
      // _resolvedName setzt der Kollisions-Resolve oben fuer echte Datums-
      // Quellen mit Kollision (z.B. "2024-03-05 Persoenliches").
      let baseName;
      if (f._resolvedName) {
        baseName = f._resolvedName;
      } else if (f.dateSource === 'month-only') {
        const ym = f.isoDate.slice(0, 7);
        const thema = extractTitle(f.html, f.file);
        baseName = thema ? `${ym} ${thema}` : ym;
      } else if (f.dateSource === 'year-only') {
        const thema = extractTitle(f.html, f.file);
        baseName = thema ? `${f.year} ${thema}` : String(f.year);
      } else {
        baseName = f.isoDate;
      }
      // Gleichnamiger Abschnitt stand schon VOR diesem Lauf im Buch: je nach
      // Wahl ueberspringen (Default — ein Tag ist ein Eintrag) oder mit Suffix
      // daneben anlegen.
      if (duplicates === 'skip' && existingNames.has(baseName) && !nameSeen.has(baseName)) {
        duplicatesSkipped += 1;
        recordSkip(f.relativePath, 'DUPLICATE');
        continue;
      }

      // Kapitel-Zuordnung je nach Gruppierungs-Modus:
      //   'flat'       → keine Kapitel, Seite haengt direkt am Buch (chapter_id null)
      //   'year'       → nur Jahr-Top-Level-Chapter
      //   'year-month' → Jahr-Chapter + Monats-Sub-Chapter (Default)
      let chapterId = null;
      if (grouping !== 'flat') {
        const year = f.chapterYear;
        let yearChapterId = chapterByYear.get(year);
        if (!yearChapterId) {
          const ch = await contentStore.createChapter(
            { book_id: effBookId, name: String(year), position: year },
            sessionCtx,
          );
          yearChapterId = ch.id;
          rollback.chapter(ch.id);
          chapterByYear.set(year, yearChapterId);
          audit('info', 'importLog.yearChapter', { year });
        }
        chapterId = yearChapterId;

        // Month-Sub-Chapter nur im 'year-month'-Modus (parent = year-chapter).
        // Wenn Monat unbekannt (year-only-Fallback), bleibt die Seite am
        // Year-Chapter. Name-Format: "YYYY Monatsname" (z.B. "2020 November").
        const isoMonth = f.isoDate.slice(5, 7);
        const monthNum = parseInt(isoMonth, 10);
        if (grouping === 'year-month' && monthNum >= 1 && monthNum <= 12 && f.dateSource !== 'year-only') {
          const ymKey = `${year}-${isoMonth}`;
          let subId = chapterByYearMonth.get(ymKey);
          if (!subId) {
            const subName = `${year} ${MONTH_NAMES[monthNum - 1]}`;
            const sub = await contentStore.createChapter(
              { book_id: effBookId, name: subName, parent_chapter_id: yearChapterId, position: monthNum },
              sessionCtx,
            );
            subId = sub.id;
            rollback.chapter(sub.id);
            chapterByYearMonth.set(ymKey, subId);
            audit('info', 'importLog.monthChapter', { name: subName });
          }
          chapterId = subId;
        }
      }

      const pageName = freeName(baseName);
      try {
        const pg = await contentStore.createPage(
          {
            book_id: effBookId,
            chapter_id: chapterId,
            name: pageName,
            html: f.html,
          },
          sessionCtx,
        );
        rollback.page(pg?.id);
        pagesCreated += 1;
      } catch (e) {
        log.warn(`createPage fail ${f.relativePath}: ${e.message}`);
        recordSkip(f.relativePath, 'CREATE_FAILED');
      }
    }

    // Jahres-/Monatskapitel chronologisch: ein Merge, der ein frueheres Jahr
    // oder einen frueheren Monat nachliefert, haengte sie sonst ans Ende.
    if (grouping !== 'flat') {
      const keyById = new Map();
      for (const [y, id] of chapterByYear) keyById.set(id, y);
      for (const [ym, id] of chapterByYearMonth) keyById.set(id, parseInt(ym.slice(5, 7), 10));
      try { contentStore.sortChapterSlots(effBookId, keyById); }
      catch (e) { log.warn(`Kapitel-Sortierung fehlgeschlagen: ${e.message}`); }
    }
    createdBookId = null;   // Buch steht vollstaendig — kein Rueckbau mehr
    rollback.commit();

    const yearChaptersCreated = chapterByYear.size - yearChaptersBefore;
    const monthSubChaptersCreated = chapterByYearMonth.size - monthChaptersBefore;
    audit('info', 'importLog.doneFolder', {
      pages: pagesCreated, years: yearChaptersCreated, months: monthSubChaptersCreated, skipped: skipped.length,
    });

    if (pagesCreated > 0) {
      await seedImportBaseline(effBookId, userEmail,
        log, 'Ordner-Import');
    }

    completeJob(jobId, {
      bookId: effBookId,
      pagesCreated,
      chaptersCreated: yearChaptersCreated + monthSubChaptersCreated,
      yearChaptersCreated,
      monthSubChaptersCreated,
      duplicatesSkipped,
      skipped,
      warnings: warningsCollected,
      auditLog,
    });
  } catch (e) {
    if (e?.name !== 'AbortError') log.error(`folder-import job ${jobId}: ${e.message}`, { stack: e.stack });
    if (createdBookId) await discardImportedBook(createdBookId, userEmail);
    else await rollback.undo();
    failJob(jobId, e);
  } finally {
    importBuffers.delete(jobId);
  }
}

const rawZipBody = express.raw({
  type: ['application/zip', 'application/octet-stream', 'application/x-zip-compressed'],
  limit: MAX_ZIP_BYTES + 1,
});

router.post('/folder-import', rawZipBody, async (req, res) => {
  const userEmail = sessionEmail(req);
  if (!userEmail) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });

  const mode = (req.query?.mode === 'merge') ? 'merge' : 'new-book';
  const bookName = String(req.query?.book_name || '').trim();
  const bookId = mode === 'merge' ? toIntId(req.query?.book_id) : null;
  const grouping = GROUPINGS.has(req.query?.grouping) ? req.query.grouping : 'year-month';
  const duplicates = DUPLICATE_MODES.has(req.query?.duplicates) ? req.query.duplicates : 'skip';

  if (mode === 'new-book' && !bookName) {
    return res.status(400).json({ error_code: 'BOOK_NAME_REQUIRED' });
  }
  if (mode === 'new-book' && bookNameError(bookName)) {
    return res.status(400).json({ error_code: 'NAME_TOO_LONG', params: { max: BOOK_NAME_MAX } });
  }
  if (mode === 'merge' && !bookId) {
    return res.status(400).json({ error_code: 'BOOK_ID_REQUIRED' });
  }

  if (!req.body || !Buffer.isBuffer(req.body) || req.body.length === 0) {
    return res.status(400).json({ error_code: 'EMPTY_BODY' });
  }
  if (req.body.length > MAX_ZIP_BYTES) {
    return res.status(413).json({ error_code: 'ZIP_TOO_LARGE' });
  }

  if (mode === 'merge') {
    if (!guardBook(req, res, bookId, 'editor')) return;
  }

  // Doppel-Klick-Schutz ueber den INHALT: ein anderes Archiv mit gleichem
  // Buchnamen bzw. Zielbuch ist ein eigener Import, nicht derselbe.
  const hash = contentHash(req.body);
  const dedupKey = mode === 'merge' ? `merge:${bookId}:${hash}` : `new:${bookName}:${hash}`;
  const existing = findActiveJobId('folder-import', dedupKey, userEmail);
  if (existing) return res.json({ jobId: existing, deduplicated: true });

  const admission = importBuffers.admissionError(userEmail, req.body.length);
  if (admission) return res.status(429).json({ error_code: admission });

  const jobId = createJob(
    'folder-import',
    bookId || 0,
    userEmail,
    'job.label.folderImportBook',
    { name: bookName || `Book #${bookId}` },
    dedupKey,
  );
  importBuffers.put(jobId, { buffer: req.body, userEmail, mode, bookName, bookId });

  enqueueJob(jobId, () => runFolderImportJob(jobId, { userEmail, mode, bookName, bookId, grouping, duplicates }));
  res.status(202).json({ jobId });
});

module.exports = { folderImportRouter: router, runFolderImportJob, importBuffers, FOLDER_ZIP_LIMITS };
