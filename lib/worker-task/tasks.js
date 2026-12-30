'use strict';
// Aufgaben, die neben dem Server laufen (lib/worker-task.js). Je Aufgabe:
//   run(...args, { signal, onProgress })  Module erst hier laden — diese Datei lädt
//                    auch der Hauptprozess, und der Worker nur, was er braucht.
//                    Der letzte Parameter kommt immer dazu: Aufrufer geben jedes
//                    Argument davor an, auch ein leeres (null)
//   pure             keine DB, keine Settings: Worker bleibt warm
//   lane             'job' (Default, Hintergrund) | 'view' (User wartet am Bildschirm)
//                    | 'save' (Abschnitt speichern) | 'pure' (Default bei `pure`)
//   heapMb           Speicherdeckel, Default lib/worker-task.js#DEFAULT_HEAP_MB
// `signal` ist nur im selben Thread gesetzt (Tests); im Worker beendet ein Abbruch
// den ganzen Thread.

const toBuffer = (b) => (Buffer.isBuffer(b) || typeof b === 'string' ? b : Buffer.from(b));

const TASKS = {
  // ── Ausgabe ────────────────────────────────────────────────────────────────
  // Der Satz schreibt Befunde in `meta` — aus dem Worker kommt es als Rückgabewert.
  renderPdf: {
    heapMb: 1536,
    async run(args, { signal }) {
      const meta = {};
      const buffer = await require('../pdf-render').renderPdfBuffer({ ...args, meta, signal });
      return { buffer, meta };
    },
  },
  renderCover: {
    async run(args, { signal }) {
      const meta = {};
      const buffer = await require('../pdf-cover-render').renderCoverBuffer({ ...args, meta, signal });
      return { buffer, meta };
    },
  },
  // Der Builder legt die Zählung der Word-Änderungen in `opts` ab.
  buildDocx: {
    async run(bundle, opts) {
      const buffer = toBuffer(await require('../export-builders/docx').buildDocxProfile(bundle, opts));
      return { buffer, reviewStats: opts.reviewStats || null };
    },
  },
  buildEpub: {
    async run(bundle, opts) { return toBuffer(await require('../export-builders/epub').buildEpub(bundle, opts)); },
  },
  // Schnell- und Fassungs-Export: Format-Schlüssel aus lib/export-builders.
  buildFormat: {
    lane: 'view',
    heapMb: 1536,
    async run(fmt, bundle, opts, { signal }) {
      return toBuffer(await require('../export-builders').FORMATS[fmt].build(bundle, { ...opts, signal }));
    },
  },

  // ── Auswertung ─────────────────────────────────────────────────────────────
  analyzeLexicon: {
    heapMb: 1536,
    async run(pages, { bookId, language, nameStopwords, figures }, { signal }) {
      const { analyzeBook, LEXICON_VERSION } = require('../lexicon');
      const { findDialogRanges, buildFigureNamePatterns } = require('../page-index');
      const { throwIfAborted } = require('../abort');
      const reference = require('../../db/lexicon').loadReferenceCorpus(bookId, LEXICON_VERSION, language);
      const result = await analyzeBook(pages, {
        language, nameStopwords, reference,
        idiolect: { figures, deps: { findDialogRanges, buildFigureNamePatterns } },
        onYield: signal ? async () => throwIfAborted(signal) : undefined,
      });
      return { ...result, reference: reference && { books: reference.books, absentBound: reference.absentBound } };
    },
  },
  nameGuard: {
    lane: 'view',
    async run(bookId, names, ignores) { return require('../name-guard').checkBook(bookId, names, ignores); },
  },
  snapshotDrift: {
    lane: 'view',
    async run(bookId, knownKeys) { return require('../../routes/snapshots/drift').bookDrift(bookId, knownKeys); },
  },
  snapshotPayload: {
    lane: 'view',
    async run(bookId, userEmail) { return require('../../routes/snapshots/payload').frozenPayload(bookId, userEmail); },
  },
  druckreifeScan: {
    lane: 'view',
    async run(bookId, userEmail) { return require('../druckreife').scanBookText(bookId, userEmail); },
  },
  styleHeatmap: {
    lane: 'view',
    async run(bookId) { return require('../stil-heatmap-load').loadStilHeatmap(bookId); },
  },
  shareContent: {
    lane: 'view',
    async run(link, lang) { return require('../share-render-cache').renderContent(link, lang); },
  },

  shareWords: {
    lane: 'view',
    async run(link) { return require('../share-tts-guard').loadWords(link); },
  },

  // ── Import ─────────────────────────────────────────────────────────────────
  // Eine Datei zerlegen (DOCX/ODT/ABW/DOC → HTML); mit `split` dazu die Gliederung.
  parseImport: {
    pure: true,
    async run(filename, buffer, split) {
      const parsed = await require('../import-parsers/dispatch').parseImportFile(filename, buffer);
      if (!parsed || !split) return parsed && { parsed };
      const { splitManuscript, countHeadings } = require('../import-parsers/manuscript-split');
      return { parsed: { warnings: parsed.warnings }, split: splitManuscript(parsed.html, split), headingCounts: countHeadings(parsed.html) };
    },
  },
  wordReview: {
    async run(buffer, bookId, userEmail) { return require('../../routes/jobs/word-review').analyse(buffer, bookId, userEmail); },
  },

  // ── Blog ───────────────────────────────────────────────────────────────────
  blogHtml: { async run(name, html, args, stats) { return require('../blog-html').convert(name, html, args, stats); } },

  // ── Speichern ──────────────────────────────────────────────────────────────
  cleanPageBody: {
    pure: true,
    lane: 'save',
    async run(html) {
      const { cleanPageHtml, ensureBlockIds } = require('../html-clean');
      return ensureBlockIds(cleanPageHtml(html));
    },
  },
  cleanFragment: { pure: true, lane: 'save', async run(html) { return require('../html-clean').cleanPageHtml(html); } },

  detachPassageRefs: { pure: true, lane: 'save', async run(html, keep) { return require('../passage-transfer').detachPassageRefs(html, keep); } },

  // ── Backup ─────────────────────────────────────────────────────────────────
  dbSnapshot: { async run(dbFile, target) { return require('../db-backup-files').writeSnapshot(dbFile, target); } },
  dbCheckUpload: { async run(upload, staging) { return require('../db-backup-files').unpackAndCheck(upload, staging); } },
};

module.exports = { TASKS };
