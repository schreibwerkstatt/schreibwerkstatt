'use strict';

// Book-Import-Job. Empfaengt ein `.swbook`-Bundle (ZIP mit manifest.json +
// book.json, siehe lib/book-bundle.js), validiert das Manifest, legt ein NEUES
// Buch (Owner = importierender User) an und schreibt Kapitel + Seiten in
// Tree-Reihenfolge via Content-Store-Facade. Gegenstueck zum Sync-Export in
// routes/book-migration.js. Spiegelt das Buffer-Map-Pattern von folder-import.

const express = require('express');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError,
  jobs, createJob, enqueueJob, findActiveJobId, isJobActive, throwIfCancelled,
} = require('./shared');
const { validateManifest, validateBookJson, planFromNodes, normalizeIncludes } = require('../../lib/book-bundle');
const { restoreExtras } = require('../../db/book-migration-data');
const { restoreSources, markStashImageRefs } = require('../../db/book-migration-data/werk');
const { materializeOps, applyBundleSettings, remapPassageHtml } = require('../../lib/bundle-apply');
const { setContext } = require('../../lib/log-context');
const { cleanPageHtml } = require('../../lib/html-clean');
const { createOwnedBook, discardImportedBook, bookNameError, BOOK_NAME_MAX } = require('../../lib/book-create');
const { openCappedZip } = require('../../lib/zip-limits');
const { ImportBufferStore, contentHash } = require('../../lib/import-buffers');
const { sessionEmail } = require('../../lib/acl');
const { seedImportBaseline } = require('../../lib/import-baseline');
const learningDb = require('../../db/semantic-learning');
const { scheduleSemanticLearning } = require('./semantic-learning');
const { currentModelKey } = require('../../lib/semantic-learning/shared');
const logger = require('../../logger');

const router = express.Router();

const MB = 1024 * 1024;
const MAX_ZIP_BYTES = 200 * MB;
const BUFFER_TTL_MS = 30 * 60 * 1000;

// Entpackt-Deckel fuer ein .swbook (lib/zip-limits.js). book.json eines sehr
// grossen Buchs liegt im einstelligen MB-Bereich, Analyse-/Chat-Bloecke etwas
// darueber; 256 MB pro Eintrag bleiben unter der V8-String-Grenze.
const SWBOOK_ZIP_LIMITS = Object.freeze({
  maxEntries: 100,
  maxEntryBytes: 256 * MB,
  maxTotalBytes: 512 * MB,
});

// jobId -> { buffer, userEmail }. Ein offener Upload pro User, Summe gedeckelt.
const importBuffers = new ImportBufferStore({
  ttlMs: BUFFER_TTL_MS,
  maxPerUser: 1,
  maxTotalBytes: 2 * MAX_ZIP_BYTES,
  isLive: isJobActive,
});

// Ablage-Passagen (werk.json → book_stash) tragen dieselben ID-Verweise wie der
// Text; restoreWerk läuft synchron in einer Transaktion, das Umschlüsseln
// (ESM-Module, async) darum vorab. Das HTML stammt aus einer fremden Datei und
// läuft wie bei `POST /stash` zuerst durch den Sanitizer (lib/CLAUDE.md).
async function _remapStashHtml(werk, maps) {
  const rows = werk?.tables?.book_stash;
  if (!Array.isArray(rows)) return werk;
  for (const r of rows) {
    if (typeof r?.html !== 'string') continue;
    r.html = await remapPassageHtml(markStashImageRefs(String(cleanPageHtml(r.html) || ''), werk.stashImages), maps);
  }
  return werk;
}

async function _readJsonEntry(zip, name) {
  const text = await zip.read(name, 'string');
  if (text == null) return null;
  try { return JSON.parse(text); }
  catch { throw i18nError('job.error.badManifest'); }
}

/**
 * Kern des `.swbook`-Imports: entpackt, validiert, legt ein NEUES Buch fuer
 * `userEmail` an, schreibt Kapitel + Abschnitte und spielt die Extra-Bloecke
 * ein. Geteilt vom Import-Job (unten) und vom Demo-Seed (lib/demo-book.js),
 * damit es genau einen Weg gibt, ein Bundle einzuspielen.
 *
 * Scheitert der Import, bevor der Inhalt steht, wird das Buch zurueckgenommen
 * und der Fehler weitergeworfen. Fehler sind i18n-Keys (`job.error.*`).
 *
 * @param {Buffer} buffer  das .swbook-ZIP
 * @param {string} userEmail  kuenftiger Owner
 * @param {object} [opts]
 * @param {object} [opts.log]  Logger (Default: Winston-Root)
 * @param {(progress:number, statusText:string, statusParams?:object) => void} [opts.onProgress]
 * @param {() => void} [opts.checkCancelled]  wirft, wenn abgebrochen werden soll
 * @param {string} [opts.name]  Buchname statt des Namens im Bundle
 * @param {string} [opts.description]  Beschreibung statt der im Bundle
 * @param {'book-import'|'demo-seed'} [opts.via]  Weg fuer das Nutzungs-Event
 * @returns {Promise<{ bookId:number, bookName:string, pagesCreated:number,
 *   chaptersCreated:number, cappedChapters:number, extras:object|null,
 *   failed:number, pagesInBundle:number }>}
 */
async function importSwbookBuffer(buffer, userEmail, {
  zipLimits = SWBOOK_ZIP_LIMITS, log = logger, onProgress = () => {}, checkCancelled = () => {},
  name = null, description: descriptionOverride = null, via = 'book-import',
} = {}) {
  const ctx = { session: { user: { email: userEmail } } };
  let createdBookId = null;   // Rueckbau, solange der Inhalt nicht steht
  try {
    onProgress(5, 'job.book-import.unpacking');
    const zip = await openCappedZip(buffer, zipLimits);

    onProgress(10, 'job.book-import.validating');
    const manifest = await _readJsonEntry(zip, 'manifest.json');
    if (!manifest) throw i18nError('job.error.badManifest');
    try { validateManifest(manifest); }
    catch (e) {
      throw i18nError(e.code === 'UNSUPPORTED_VERSION' ? 'job.error.unsupportedVersion' : 'job.error.badManifest');
    }

    const bookJson = await _readJsonEntry(zip, 'book.json');
    try { validateBookJson(bookJson); }
    catch { throw i18nError('job.error.swbookEmpty'); }

    // Gleiche Namensregel wie die Buch-Karte (lib/book-create.js).
    const bookName = String(name ?? bookJson.book.name ?? '').trim();
    if (bookNameError(bookName)) throw i18nError('job.error.bookNameInvalid', { max: BOOK_NAME_MAX });
    const description = typeof descriptionOverride === 'string' ? descriptionOverride
      : typeof bookJson.book.description === 'string' ? bookJson.book.description : '';

    const { ops, cappedChapters } = planFromNodes(bookJson.tree);
    if (cappedChapters) log.warn(`book-import: ${cappedChapters} Kapitel jenseits Tiefe 3 gekappt`);

    // Buch + Owner-Grant als Einheit; scheitert der Grant, bricht der Import ab.
    onProgress(20, 'job.book-import.creatingBook');
    const created = await createOwnedBook({ name: bookName, description }, userEmail, ctx, { via });
    const bookId = created.id;
    createdBookId = bookId;
    setContext({ book: bookId });
    log.info(`book-import: Buch «${bookName}» angelegt (id=${bookId})`);

    // Buch-Konfig (authored). allow_lektor_book_chat bewusst auf 0 — ACL-relevant,
    // instanzspezifisch.
    try { applyBundleSettings(bookId, bookJson.book.settings, { allowLektorBookChat: 0 }); }
    catch (e) { log.warn(`book-import: Settings-Uebernahme fehlgeschlagen: ${e.message}`); }

    // Kapitel + Seiten anlegen (gemeinsamer Schreibpfad mit dem Fassungs-Restore):
    // Reihenfolge inkl. Interleaving, excluded-Flag, Kapitel-Querverweise auf die
    // neuen IDs. srcId -> neue ID fuellt die Remap-Maps fuer die Extra-Bloecke.
    // Quellen des Werk-Blocks VOR den Abschnitten: `data-src` im Text zeigt dann
    // beim Anlegen schon auf die Quellen in der Bibliothek des Importierenden.
    const includes = normalizeIncludes(manifest.includes);
    let werkData = null;
    let sourceIdMap = new Map();
    if (includes.werk) {
      try {
        werkData = await _readJsonEntry(zip, 'werk.json');
        sourceIdMap = restoreSources(werkData?.sources, userEmail);
      } catch (e) {
        log.warn(`book-import: Quellen des Werk-Blocks nicht übernommen: ${e.message}`);
      }
    }
    const applied = await materializeOps(bookId, ops, ctx, {
      replace: true,
      dropMissingImages: true,
      sourceIdMap,
      onProgress: (done, total) => {
        checkCancelled();
        if (done % 10 !== 0 && done !== total) return;
        onProgress(25 + Math.round(65 * (done / total)), 'job.book-import.creatingPages', { current: done, total });
      },
    });
    const pageIdMap = applied.pageIdBySrc;       // srcPageId    -> neue page_id
    const chapterIdMap = applied.chapterIdBySrc; // srcChapterId -> neue chapter_id
    const pagesCreated = applied.created.pages;
    const chaptersCreated = applied.created.chapters;
    if (applied.failed) log.warn(`book-import: ${applied.failed} Kapitel/Seiten nicht angelegt`);
    // Das Bundle hatte Abschnitte, angelegt wurde keiner (z.B. alle am Sanitizer
    // gescheitert): das ist kein Import, sondern ein leeres Buch, das wie ein
    // Ergebnis aussieht. Fehler, Buch wird zurueckgenommen.
    const pagesInBundle = ops.filter(o => o.op === 'page').length;
    if (pagesInBundle > 0 && pagesCreated === 0) {
      throw i18nError('job.error.swbookNoPagesCreated', { n: pagesInBundle });
    }
    createdBookId = null;   // Inhalt steht — spaetere Fehler nehmen das Buch nicht mehr zurueck

    log.info(`book-import abgeschlossen: ${pagesCreated} Seiten, ${chaptersCreated} Kapitel`);

    // Optionale Extra-Bloecke (Komplettanalyse / Lektorat / Chats) wiederherstellen.
    // Non-fatal: scheitert das, bleibt das Buch mit Inhalt erhalten.
    let extrasResult = null;
    if (Object.values(includes).some(Boolean)) {
      onProgress(92, 'job.book-import.restoringExtras');
      const extras = {};
      try {
        if (includes.analysis) extras.analysis = await _readJsonEntry(zip, 'analysis.json');
        if (includes.lektorat) extras.lektorat = await _readJsonEntry(zip, 'lektorat.json');
        if (includes.chats)    extras.chats = await _readJsonEntry(zip, 'chats.json');
        if (includes.research) extras.research = await _readJsonEntry(zip, 'research.json');
        if (werkData)          extras.werk = await _remapStashHtml(werkData, { chapterIdMap, sourceIdMap, pageImageIdMap: applied.pageImageIdBySrc });
        extrasResult = restoreExtras(bookId, extras, { pageIdMap, chapterIdMap, sourceIdMap, pageImageIdMap: applied.pageImageIdBySrc }, userEmail);
        log.info(`book-import Extras wiederhergestellt: ${JSON.stringify(extrasResult)}`);
      } catch (e) {
        log.warn(`book-import: Extra-Wiederherstellung fehlgeschlagen: ${e.message}`);
        extrasResult = { error: true };
      }
    }

    if (pagesCreated > 0) await seedImportBaseline(bookId, userEmail, log, '.swbook-Import');

    // Modellgewichte reisen bewusst nicht im Bundle. Aus den tatsächlich
    // restaurierten Labels werden sie auf der Zielinstanz neu trainiert — nur für
    // die hier aktive Modellversion; Labels fremder Embedding-/Rerank-Modelle
    // bleiben liegen, ein Modell dafür würde nie benutzt.
    const activeKey = currentModelKey();
    const semanticLearningScheduled = learningDb.listFeedbackModelKeys(userEmail, bookId).includes(activeKey) ? 1 : 0;
    if (semanticLearningScheduled) scheduleSemanticLearning(userEmail, activeKey, bookId);

    // `failed`/`pagesInBundle` und ein gescheiterter Extra-Block gehen ins
    // Ergebnis, damit die Karte einen Teilimport als solchen zeigt.
    return {
      bookId, bookName, pagesCreated, chaptersCreated, cappedChapters, extras: extrasResult,
      failed: applied.failed || 0, pagesInBundle, semanticLearningScheduled,
    };
  } catch (e) {
    if (createdBookId) await discardImportedBook(createdBookId, userEmail);
    throw e;
  }
}

async function runBookImportJob(jobId, { userEmail, zipLimits = SWBOOK_ZIP_LIMITS }) {
  const log = makeJobLogger(jobId);
  try {
    const entry = importBuffers.get(jobId);
    if (!entry) throw i18nError('job.error.importBufferMissing');
    const result = await importSwbookBuffer(entry.buffer, userEmail, {
      zipLimits, log,
      onProgress: (progress, statusText, statusParams) =>
        updateJob(jobId, { progress, statusText, ...(statusParams ? { statusParams } : {}) }),
      checkCancelled: () => throwIfCancelled(jobId),
    });
    completeJob(jobId, result);
  } catch (e) {
    if (e?.name !== 'AbortError') log.error(`book-import job ${jobId}: ${e.message}`, { stack: e.stack });
    failJob(jobId, e);
  } finally {
    importBuffers.delete(jobId);
  }
}

const rawZipBody = express.raw({
  type: ['application/zip', 'application/octet-stream', 'application/x-zip-compressed'],
  limit: MAX_ZIP_BYTES + 1,
});

router.post('/book-import', rawZipBody, async (req, res) => {
  const userEmail = sessionEmail(req);
  if (!userEmail) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });

  if (!req.body || !Buffer.isBuffer(req.body) || req.body.length === 0) {
    return res.status(400).json({ error_code: 'EMPTY_BODY' });
  }
  if (req.body.length > MAX_ZIP_BYTES) {
    return res.status(413).json({ error_code: 'ZIP_TOO_LARGE' });
  }

  // Dedup ueber den Inhalts-Hash + User: derselbe Upload zweimal ergibt
  // denselben Job; verschiedene Dateien gleicher Groesse bleiben verschieden.
  const dedupKey = `swbook:${contentHash(req.body)}`;
  const existing = findActiveJobId('book-import', dedupKey, userEmail);
  if (existing) return res.json({ jobId: existing, existing: true });

  const admission = importBuffers.admissionError(userEmail, req.body.length);
  if (admission) return res.status(429).json({ error_code: admission });

  const jobId = createJob('book-import', 0, userEmail, 'job.label.bookImport', {}, dedupKey);
  importBuffers.put(jobId, { buffer: req.body, userEmail });

  enqueueJob(jobId, () => runBookImportJob(jobId, { userEmail }));
  res.status(202).json({ jobId });
});

module.exports = { bookImportRouter: router, runBookImportJob, importSwbookBuffer, importBuffers, SWBOOK_ZIP_LIMITS };
