'use strict';
// Custom-PDF-Export-Job. Laedt via lib/load-contents (Buch/Kapitel/Seite),
// rendert via lib/pdf-render und persistiert das Buffer in einem In-Memory-
// Result-Store, weil die Standard-Job-Result-Serialisierung JSON ist und MB-
// Buffers darin nichts zu suchen haben. Frontend laedt das fertige PDF ueber
// einen separaten Endpoint als Stream.
//
// Job-Result-JSON enthaelt nur Metadaten: Groesse, MIME, Validation-Status,
// Render-Hinweise. Der eigentliche Buffer liegt im Result-Store
// (./pdf-export-results.js: 2 h TTL + Gesamt-Byte-Deckel mit LRU).
//
// Probeseiten (`sample: true`): nur das erste Kapitel der Einheit, ohne
// Verzeichnis/Apparat/Backmatter (Renderer honoriert `sample`), ohne
// veraPDF/Ghostscript — schnelle Satzprobe vor dem langen Volllauf.

const express = require('express');
const {
  jobs, createJob, enqueueJob, jobAbortControllers,
  updateJob, completeJob, failJob, makeJobLogger,
  findActiveJobId,
  i18nError, emptyScopeError,
  jsonBody,
} = require('./shared');
const { resolveExportBookId, loadExportBundle } = require('./shared/export-scope');
const { getPdfExportProfile, getPdfExportProfileBackCover, getPdfExportProfileSpineImage, getBookSettings } = require('../../db/schema');
// Cover/Autorfoto + Titelei sind buch-weit (book_publication), geteilt mit dem
// EPUB-Export. Der PDF-Render liest sie von hier, nicht mehr vom Profil.
const {
  getMeta: getBookPublication,
  getCover: getBookPublicationCover,
  getAuthorImage: getBookPublicationAuthorImage,
  setInteriorPageCount: setBookPublicationInteriorPages,
  getInteriorPageSetup,
} = require('../../db/book-publication');
const { getBookRole, hasMinRole } = require('../../db/book-access');
const { getSnapshotMeta } = require('../../db/book-snapshots');
const { runTask } = require('../../lib/worker-task');
const { buildBibliography, pageIdsFromGroups, citationsFromGroups } = require('../../lib/bibliography');
const { pageSetupFingerprint } = require('../../lib/pdf-page-setup');
const { computeSpineMm } = require('../../lib/pdf-cover-render');
const { isbnBarcodeFinding } = require('../../lib/pdf-barcode');
const { _imprintHasContent } = require('../../lib/pdf-render/pages');
const { validatePdfa } = require('../../lib/pdfa-validate');
const { convertToPdfX } = require('../../lib/pdfx-convert');
const { buildExportFilename } = require('../../lib/filenames');
const { resolveSlug } = require('../../lib/export-builders/shared');
const { toIntId } = require('../../lib/validate');
const { parseLeseprobe } = require('../../lib/leseprobe');
const logger = require('../../logger');
const crypto = require('crypto');
const { guardBook, sessionEmail } = require('../../lib/acl');
const { abortError } = require('../../lib/abort');
const { withRenderSlot } = require('../../lib/pdf-render-slot');
const { createResultStore } = require('./pdf-export-results');

const router = express.Router();

const VALID_SCOPES = new Set(['book', 'chapter', 'page']);
const VALID_TARGETS = new Set(['interior', 'cover']);

// jobId → { buffer, mime, filename }
const pdfResults = createResultStore();

// Satz-Slot (lib/pdf-render-slot.js): hoechstens EIN PDF-Satz gleichzeitig,
// geteilt mit dem Schnell-Export. Der Slot umfasst Satz UND veraPDF/Ghostscript-
// Nachschritt — beide halten das ganze PDF im Speicher.

// Probeseiten: Gruppen auf das erste Kapitel der Einheit kuerzen.
//  - scope 'book': erstes Top-Level-Kapitel, das Seiten traegt, samt seinen
//    Unterkapiteln (Gruppen sind depth-first sortiert). Kapitellose Seiten am
//    Buchanfang fallen weg, ausser das Buch hat gar keine Kapitel.
//  - scope 'chapter': bis einschliesslich der ersten Gruppe mit Seiten (davor
//    stehen nur die Ueberschriften-Gruppen ihrer Vorfahren).
//  - scope 'page': unveraendert.
// Wurzel-Schluessel: Kette ueber parent_chapter_id, soweit die Eltern in den
// Gruppen vorkommen (Vorfahren ohne eigene Seiten tragen eine reine
// Ueberschriften-Gruppe, lib/load-contents.js#_groupByChapter).
function sampleGroups(groups, scope) {
  if (!Array.isArray(groups) || !groups.length || scope === 'page') return groups;
  const chaptered = groups.filter(g => g.chapter);
  if (!chaptered.length) return groups.slice(0, 1);
  if (scope === 'chapter') {
    const first = chaptered.findIndex(g => g.pages?.length);
    return first < 0 ? [chaptered[0]] : chaptered.slice(0, first + 1);
  }
  const byId = new Map(chaptered.map(g => [g.chapter.id, g.chapter]));
  const rootKey = (ch) => {
    let cur = ch;
    const seen = new Set();
    while (cur.parent_chapter_id != null && byId.has(cur.parent_chapter_id) && !seen.has(cur.id)) {
      seen.add(cur.id);
      cur = byId.get(cur.parent_chapter_id);
    }
    return cur.parent_chapter_id ?? cur.id;
  };
  const root = rootKey(chaptered[0].chapter);
  return chaptered.filter(g => rootKey(g.chapter) === root);
}

// Renderer-Hinweise ins Job-Result (non-fatal). Fehlende Felder → leerer Default.
function renderWarningsFromMeta(meta = {}) {
  const arr = (v) => (Array.isArray(v) ? v : []);
  const num = (v) => (Number.isFinite(v) ? v : (Array.isArray(v) ? v.length : 0));
  return {
    footnoteFallback:      !!meta.footnoteFallback,
    footnoteOverflowPages: num(meta.footnoteOverflowPages),
    xrefUnresolved:        arr(meta.xrefUnresolved),
    fontFallbacks:         arr(meta.fontFallbacks),
    dpiWarnings:           arr(meta.dpiWarnings),
    hyphenationDisabled:   arr(meta.hyphenationDisabled),
    oversizeImages:        num(meta.oversizeImages),
    missingImages:         num(meta.missingImages),
    missingGlyphs:         arr(meta.missingGlyphs),
    blurbShrunkPt:         Number.isFinite(meta.blurbShrunkPt) ? meta.blurbShrunkPt : null,
    blurbTruncated:        !!meta.blurbTruncated,
    // Barcode an, ISBN ungueltig/fehlend: Rohwert (auch ''), sonst null.
    isbnInvalid:           typeof meta.isbnInvalid === 'string' ? meta.isbnInvalid : null,
    // Kopf-/Fusszeile ins Endformat geklemmt oder in den Satzspiegel geraten
    // (schmale Ränder, lib/pdf-render/chrome.js).
    headerFooterClamped:   !!meta.headerFooterClamped,
    // Texte, die in der Kopf-/Fusszeile mit «…» gekürzt wurden (ungekürzt).
    headerFooterTruncated: arr(meta.headerFooterTruncated),
    // Umschlag: gezählte Seitenzahl aus anderen Satz-Einstellungen, sonst null.
    pageCountOtherSetup:   Number.isInteger(meta.pageCountOtherSetup) ? meta.pageCountOtherSetup : null,
    // Kapiteltitel (lib/pdf-render/chapter-findings.js).
    doubleNumbered:        arr(meta.doubleNumbered),
    emptyChapters:         arr(meta.emptyChapters),
  };
}

// Fehler, die der User sieht, sind i18n-Keys (`job.…`). Alles andere ist ein
// technischer Fehler (Content-Store, pdfkit, sharp …): der Text geht ins Log,
// der User bekommt einen Key.
//  - Content-Store 404 / Einheit inzwischen geloescht → job.error.contentGone
//  - sonst                                              → job.error.pdfRenderFailed
const I18N_KEY_RE = /^job\.[A-Za-z0-9_.]+$/;
function userFacingError(e) {
  if (e?.status === 404 || e?.code === 'CHAPTER_NOT_FOUND') return i18nError('job.error.contentGone');
  if (typeof e?.message === 'string' && I18N_KEY_RE.test(e.message)) return e;
  return i18nError('job.error.pdfRenderFailed');
}

// Lueckenmessung am Event-Loop: ein 10-ms-Timer, dessen Abstand zum letzten
// Tick zeigt, wie lange der Loop am Stueck belegt war. Bewusst kein
// `monitorEventLoopDelay` — das Histogramm verpasst die Blockade direkt nach
// dem Start (Schriften registrieren), die hier mitzaehlt.
const STALL_MS = 50;
function watchLoopStalls() {
  const res = { maxMs: 0, stalls: 0, stalledMs: 0, stop: () => clearInterval(timer) };
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    const gap = Math.round(now - last);
    last = now;
    if (gap > res.maxMs) res.maxMs = gap;
    if (gap > STALL_MS) { res.stalls++; res.stalledMs += gap; }
  }, 10);
  timer.unref();
  return res;
}

// Kurzer Fingerabdruck des Profilstands (Konfiguration + updated_at, das auch
// Bild-Uploads vorrueckt) fuer den Dedup-Schluessel.
function profileRevision(profile) {
  return crypto.createHash('sha1')
    .update(`${profile.updated_at || ''}|${JSON.stringify(profile.config || {})}`)
    .digest('hex').slice(0, 12);
}

async function runPdfExportJob(jobId, { scope, entityId, profileId, includeSubchapters, target = 'interior', snapshotId = null, sample = false, leseprobe = null, userEmail }) {
  const log = makeJobLogger(jobId);
  const ctrl = jobAbortControllers.get(jobId);
  const signal = ctrl?.signal;
  const checkCancelled = () => { if (signal?.aborted || jobs.get(jobId)?.cancelled) throw abortError('job.cancelled'); };

  try {
    updateJob(jobId, { progress: 5, statusText: 'job.phase.loadProfile' });
    const profile = getPdfExportProfile(profileId);
    // Fremd wie fehlend — gleiche Antwort wie der POST-Handler.
    if (!profile || profile.user_email !== userEmail) throw i18nError('job.error.profileNotFound');

    updateJob(jobId, { progress: 10, statusText: 'job.phase.loadBook' });
    // snapshotId gesetzt → Bundle aus dem selbsttragenden Fassungs-Stand bauen
    // (scope ist dann immer 'book', entityId = bookId). Sonst Live-Buchinhalt.
    // leseprobe gesetzt → nur der Buchanfang (lib/leseprobe.js). Gesetzt wird
    // er wie Probeseiten (`partial`): ohne Cover, Verzeichnisse, Apparat, Anhang.
    const { bundle, frozenPub } = await loadExportBundle({ scope, entityId, includeSubchapters: includeSubchapters !== false, snapshotId, leseprobe });
    const partial = sample || !!leseprobe;
    checkCancelled();
    // Die ACL hat der POST fuer job.bookId geprueft. Liegt die Einheit inzwischen
    // in einem anderen Buch (Kapitel/Abschnitt verschoben), wuerde sie unter der
    // alten Pruefung gesetzt — wie verschwunden behandeln.
    const jobBookId = toIntId(jobs.get(jobId)?.bookId);
    if (jobBookId && toIntId(bundle.book?.id) !== jobBookId) {
      log.warn(`PDF-Export: Einheit gehoert inzwischen zu Buch ${bundle.book?.id}, Job war fuer Buch ${jobBookId} (scope=${scope}, id=${entityId})`);
      throw i18nError('job.error.contentGone');
    }
    const { book, chapter, page } = bundle;
    const groups = sample ? sampleGroups(bundle.groups, scope) : bundle.groups;
    const snapDetail = snapshotId ? `, fassungId=${snapshotId}` : '';
    const scopeDetail = scope === 'chapter' && chapter?.id ? `, chapter=${chapter.id}${includeSubchapters ? '+sub' : ''}`
                      : scope === 'page'    && page?.id    ? `, page=${page.id}`
                      : '';
    const lp = bundle.leseprobe;
    const sampleDetail = sample ? `, probe=${groups.length} Gruppe(n)`
      : lp ? `, leseprobe=${lp.n} ${lp.unit} → ${lp.pages} Abschnitt(e), ${lp.chars} Zeichen` : '';
    log.info(`Start PDF-Export «${book.name}» (scope=${scope}${scopeDetail}${snapDetail}${sampleDetail}, profile=${profile.name})`);

    updateJob(jobId, { progress: 30, statusText: 'job.phase.loadPages' });

    checkCancelled();

    const { language: bookLang, region: bookRegion } = getBookSettings(book.id, userEmail);
    const standard = profile.config.pdfa?.standard || (profile.config.pdfa?.enabled ? 'pdfa' : 'none');

    // Buch-weite Publikations-Metadaten in config.extras spiegeln, damit die
    // Render-Funktionen (pages.js, cover-render) unveraendert config.extras
    // lesen. Render-Toggles (barcode, imprintPosition) bleiben Profil-Sache.
    // Cover/Autorfoto kommen ebenfalls buch-weit (geteilt mit EPUB).
    // Bei einer Fassung mit eingefrorener Publikation (frozenPub) wird statt der
    // Live-book_publication der eingefrorene Stand gespiegelt.
    let pubCoverBuf = null;
    let pubAuthorBuf = null;
    if (scope === 'book') {
      const pub = frozenPub ? frozenPub.meta : getBookPublication(book.id);
      const ex = profile.config.extras;
      ex.authorName  = pub.author_name || '';
      ex.isbn        = pub.isbn || '';
      ex.subtitle    = pub.subtitle || '';
      ex.year        = pub.year || '';
      ex.dedication  = pub.dedication || '';
      ex.imprint     = pub.imprint || '';
      ex.copyright   = pub.copyright || '';
      ex.frontMatter = pub.frontmatter || '';
      ex.authorBio   = pub.author_bio || '';
      // PDF-Info-Dictionary/XMP (Subject, Keywords) — der Renderer liest sie
      // aus extras. Nur Laufzeit-Spiegel: validateConfig kennt die Keys nicht,
      // im gespeicherten Profil landen sie also nie.
      ex.description = pub.description || '';
      ex.keywords    = pub.keywords || '';
      // Umschlag-Rücken ist buchweit (book_publication), nicht Profil-Sache —
      // der Spiegel überschreibt, was ein älteres Profil noch trägt.
      const cs = profile.config.coverSpec || (profile.config.coverSpec = {});
      cs.pageCount = Number.isInteger(pub.interior_page_count) ? pub.interior_page_count : 0;
      cs.spineText = pub.spine_text || '';
      if (frozenPub) {
        if (frozenPub.cover) pubCoverBuf = frozenPub.cover.image;
        if (frozenPub.authorImage) pubAuthorBuf = frozenPub.authorImage.image;
      } else {
        if (pub.has_cover) { const c = getBookPublicationCover(book.id); if (c) pubCoverBuf = c.image; }
        if (pub.has_author_image) { const a = getBookPublicationAuthorImage(book.id); if (a) pubAuthorBuf = a.image; }
      }
    }

    let buffer;
    let lowResImages = 0;
    // Familien, fuer die nicht getrennt werden konnte (non-fatal, siehe
    // lib/pdf-render/fonts.js#_sharesHyphenGlyph).
    let hyphenationDisabled = [];
    let coverInInterior = false;
    let interiorPages = null;
    let interiorPageCount;
    let renderWarnings = renderWarningsFromMeta();
    let validation = { available: false };
    let pdfx = null;

    // Satz und Norm-Nachschritt in EINEM Slot (siehe lib/pdf-render-slot.js).
    await withRenderSlot(signal, async () => {
      if (target === 'cover') {
        // Separates Umschlag-PDF: nur fuer das ganze Buch sinnvoll. Front =
        // buch-weites Cover (book_publication), Rueckseite render-spezifisch (Profil).
        const cs = profile.config.coverSpec || {};
        if (!(cs.pageCount > 0) || !(cs.paperBulkMmPer1000 > 0)) {
          throw i18nError('job.error.coverSpecRequired');
        }
        const frontImageBuf = pubCoverBuf;
        let backImageBuf = null;
        if (profile.has_back_cover) {
          const back = getPdfExportProfileBackCover(profileId);
          if (back) backImageBuf = back.image;
        }
        let spineImageBuf = null;
        if (profile.has_spine) {
          const spine = getPdfExportProfileSpineImage(profileId);
          if (spine) spineImageBuf = spine.image;
        }
        checkCancelled();
        updateJob(jobId, { progress: 40, statusText: 'job.phase.renderCover' });
        // Klappentext-Befunde (blurbShrunkPt/blurbTruncated) schreibt der
        // Umschlag-Satz in `meta` — gleicher Weg wie beim Innenteil.
        const meta = {};
        const cover = await runTask('renderCover', [{
          book, profile, frontImageBuf, backImageBuf, spineImageBuf, lang: bookLang,
        }], { signal });
        buffer = cover.buffer;
        Object.assign(meta, cover.meta);
        // Die Seitenzahl wurde mit anderen Satz-Einstellungen gezählt als denen
        // dieses Profils: die Rückenbreite passt dann nicht zum Innenteil.
        const countedWith = frozenPub ? frozenPub.interiorPageSetup : getInteriorPageSetup(book.id);
        if (countedWith && countedWith !== pageSetupFingerprint(profile.config)) {
          meta.pageCountOtherSetup = cs.pageCount;
          log.warn(`Umschlag: ${cs.pageCount} Seiten stammen aus anderen Satz-Einstellungen (profile=${profile.name})`);
        }
        renderWarnings = renderWarningsFromMeta(meta);
        lowResImages = renderWarnings.dpiWarnings.length;
        if (lowResImages) log.warn(`Umschlag: ${lowResImages} Bild(er) unter ${profile.config.print?.dpiWarnThreshold} dpi`);
        if (renderWarnings.blurbTruncated) log.warn(`Klappentext gekuerzt — passt nicht auf die Rueckseite (profile=${profile.name})`);
        log.info(`Umschlag-PDF gerendert (Ruecken=${computeSpineMm(cs).toFixed(1)} mm, ${cs.pageCount} Seiten, profile=${profile.name})`);
      } else {
        const coverBuf = (scope === 'book' && profile.config.cover.enabled) ? pubCoverBuf : null;
        const authorImageBuf = (scope === 'book') ? pubAuthorBuf : null;

        // Quellenverzeichnis + Kurzbeleg-Kontext der gerenderten Einheit. Nummern
        // im numerischen Stil folgen der Einheit: ganzes Buch → Buch-Leserichtung,
        // Kapitel-/Seiten-Scope → nur deren Fundstellen ab 1 (lib/bibliography.js).
        // Fassung: Fundstellen aus deren eingefrorenem HTML, nicht aus dem
        // source_citations-Index des heutigen Seitenstands (gleiche Regel wie der
        // synchrone Fassungs-Export in routes/snapshots.js).
        let citations = null;
        if (snapshotId) {
          try { citations = await citationsFromGroups(bundle.groups); }
          catch (e) { log.warn(`Fassungs-PDF: Fundstellen nicht lesbar (${e.message})`); }
        }
        const bibliography = await buildBibliography({
          bookId: book.id,
          pageIds: scope === 'book' ? null : pageIdsFromGroups(groups),
          citations,
          userEmail,
        });
        checkCancelled();

        updateJob(jobId, { progress: 40, statusText: 'job.phase.renderPdf' });
        const meta = {};
        // Der Satz laeuft neben dem Server (lib/worker-task.js). Die Blockaden
        // des Event-Loops waehrend des Renderns stehen trotzdem im Log: sie
        // zeigen, ob die App dabei wirklich erreichbar blieb.
        // Messung erst ab Slot-Vergabe: Wartezeit ist keine Satzzeit.
        const loop = watchLoopStalls();
        const renderStart = performance.now();
        try {
          const pdf = await runTask('renderPdf', [{
            book, groups, profile,
            coverBuf, authorImageBuf, lang: bookLang, region: bookRegion,
            scope, chapter, page, bibliography,
            sample: partial,
          }], { signal });
          buffer = pdf.buffer;
          Object.assign(meta, pdf.meta);
        } finally {
          loop.stop();
        }
        log.info(`PDF-Satz ${((performance.now() - renderStart) / 1000).toFixed(1)} s, ${meta.totalPages ?? '?'} Seiten — Event-Loop blockiert max ${loop.maxMs} ms, ${loop.stalls} mal ueber ${STALL_MS} ms (zusammen ${loop.stalledMs} ms)`);
        // Impressum-Barcode: der Satz meldet nichts, der Befund entsteht hier
        // nach derselben Regel wie im Renderer (Impressum nur im Buch-Scope,
        // hinten nicht in Probeseiten). Ohne ISBN gibt es keine ISBN-Zeile und
        // keinen erwarteten Barcode — kein Befund.
        const ex = profile.config.extras || {};
        const imprintRendered = scope === 'book' && _imprintHasContent(profile.config)
          && (ex.imprintPosition !== 'back' || !partial);
        if (imprintRendered && String(ex.isbn || '').trim()) {
          const finding = isbnBarcodeFinding(!!ex.barcode, ex.isbn);
          if (finding != null) meta.isbnInvalid = finding;
        }
        renderWarnings = renderWarningsFromMeta(meta);
        lowResImages = Array.isArray(meta.dpiWarnings) ? meta.dpiWarnings.length : 0;
        interiorPages = Number.isInteger(meta.totalPages) ? meta.totalPages : null;
        // Seitenzahl des Innenteils, wie sie der Renderer fuer den Umschlag
        // (coverSpec.pageCount) meldet; setzt er sie nicht, bleibt das Feld weg.
        interiorPageCount = Number.isInteger(meta.interiorPageCount) ? meta.interiorPageCount : undefined;
        if (lowResImages) log.warn(`${lowResImages} Bild(er) unter ${profile.config.print?.dpiWarnThreshold || 300} dpi (scope=${scope})`);
        hyphenationDisabled = Array.isArray(meta.hyphenationDisabled) ? meta.hyphenationDisabled : [];
        const cutTexts = renderWarnings.headerFooterTruncated;
        if (cutTexts.length) log.warn(`Kopf-/Fusszeile gekuerzt — ${cutTexts.length} Text(e) passen nicht auf die Zeile (scope=${scope}, profile=${profile.name})`);
        if (hyphenationDisabled.length) log.warn(`Silbentrennung deaktiviert — ${hyphenationDisabled.join(', ')} legt Soft-Hyphen und Bindestrich auf denselben Glyph (scope=${scope})`);
        // Druckfertiger Innenteil sollte kein Innen-Cover tragen — Hinweis (non-fatal).
        coverInInterior = !!(scope === 'book' && coverBuf && (profile.config.print?.bleedMm > 0));
        if (coverInInterior) log.warn(`Innenteil enthaelt Cover trotz Beschnitt — separates Umschlag-PDF empfohlen (job=${jobId})`);
      }
      if (renderWarnings.isbnInvalid != null) log.warn(`Barcode ausgelassen — ISBN ungueltig oder leer («${renderWarnings.isbnInvalid}», target=${target})`);

      checkCancelled();

      if (standard === 'pdfa' && !sample) {
        updateJob(jobId, { progress: 85, statusText: 'job.phase.validatePdfa' });
        try {
          validation = await validatePdfa(buffer, { signal });
        } catch (e) {
          if (e?.name === 'AbortError') throw e;
          log.warn(`PDF/A validation failed (${e.message}); ignoring`);
          validation = { available: true, checkFailed: true, reason: 'validator-error' };
        }
        if (validation.checkFailed) {
          log.warn(`veraPDF-Pruefung ohne Ergebnis (${validation.reason}, job=${jobId})`);
        } else if (validation.available && !validation.passed) {
          log.warn(`veraPDF flagged document as non-compliant (job=${jobId})`);
        }
      }

      // PDF/X-3-Post-Step (Druckvorstufe): Ghostscript stempelt OutputIntent + ICC.
      // RGB bleibt, keine CMYK-Separation. Non-fatal — fehlt gs/ICC, bleibt das
      // unkonvertierte PDF mit Warnung im Result.
      if (standard === 'pdfx' && !sample) {
        updateJob(jobId, { progress: 85, statusText: 'job.phase.convertPdfx' });
        let conv = { available: false, reason: 'convert-error' };
        try {
          conv = await convertToPdfX(buffer, { title: book.name || 'Document', signal });
        } catch (e) {
          if (e?.name === 'AbortError') throw e;
          log.warn(`PDF/X conversion threw (${e.message}); ignoring`);
        }
        if (conv.available && conv.buffer) {
          buffer = conv.buffer;
          log.info(`PDF/X-3 erzeugt (OutputIntent=${conv.identifier}, job=${jobId})`);
        } else {
          log.warn(`PDF/X conversion unavailable (${conv.reason}); liefere unkonvertiertes PDF (job=${jobId})`);
        }
        pdfx = { applied: !!conv.available, reason: conv.reason || null, identifier: conv.identifier || null };
      }
    });

    const slug = resolveSlug(bundle);
    let filename = buildExportFilename({
      prefix: target === 'cover' ? 'umschlag' : scope, slug, ext: 'pdf', date: new Date(),
    });
    if (sample) filename = filename.replace(/\.pdf$/i, '-probe.pdf');
    else if (lp) filename = filename.replace(/\.pdf$/i, '-leseprobe.pdf');

    // Abbruch waehrend veraPDF/Ghostscript: kein Ergebnis ablegen, nicht
    // als fertig melden.
    checkCancelled();
    pdfResults.set(jobId, { buffer, mime: 'application/pdf', filename });

    // Gezählte Innenteil-Seitenzahl buchweit merken (Rückenbreite, KDP-Bundsteg):
    // nur nach einem vollständigen Innenteil des Live-Buchs — Probeseiten zählen
    // ein Kapitel, eine Fassung einen alten Stand. Schreiben nur mit
    // Schreibrecht am Buch (Export erlaubt schon `viewer`).
    let pagesCounted = false;
    if (target === 'interior' && scope === 'book' && !partial && !snapshotId
        && Number.isInteger(interiorPageCount) && interiorPageCount > 0
        && hasMinRole(getBookRole(book.id, userEmail), 'editor')) {
      try {
        pagesCounted = setBookPublicationInteriorPages(book.id, interiorPageCount, pageSetupFingerprint(profile.config));
        if (pagesCounted) log.info(`Innenteil-Seitenzahl ${interiorPageCount} in book_publication uebernommen`);
      } catch (e) {
        log.warn(`Innenteil-Seitenzahl nicht gespeichert (${e.message})`);
      }
    }

    const sizeKb = Math.round(buffer.length / 1024);
    const normLog = standard === 'pdfx'
      ? `pdfx=${pdfx?.applied ? 'ok' : `fallback(${pdfx?.reason})`}`
      : `pdfa=${validation.checkFailed ? `check-failed(${validation.reason})` : validation.available ? (validation.passed ? 'pass' : 'fail') : 'skipped'}`;
    log.info(`PDF generiert «${filename}» (${sizeKb} KB, scope=${scope}${scopeDetail}, profile=${profile.name}, ${normLog})`);

    completeJob(jobId, {
      ready: true,
      size: buffer.length,
      mime: 'application/pdf',
      filename,
      profileName: profile.name,
      scope,
      target,
      sample: !!sample,
      ...(lp ? { leseprobe: { unit: lp.unit, n: lp.n, pages: lp.pages, chars: lp.chars } } : {}),
      coverInInterior,
      interiorPages,
      interiorPageCount,
      pagesCounted,
      lowResImages,
      hyphenationDisabled,
      renderWarnings,
      dpiThreshold: profile.config.print?.dpiWarnThreshold || 0,
      standard,
      pdfa: {
        requested: standard === 'pdfa' && !sample,
        validatorAvailable: !!validation.available,
        // Validator vorhanden, Pruefung aber gescheitert (Timeout, Absturz,
        // unlesbarer Bericht): weder bestanden noch durchgefallen.
        checkFailed: !!validation.checkFailed,
        checkReason: validation.checkFailed ? (validation.reason || null) : null,
        passed: (validation.available && !validation.checkFailed) ? !!validation.passed : null,
        reason: validation.reason || null,
      },
      pdfx: pdfx ? {
        requested: true,
        applied: !!pdfx.applied,
        reason: pdfx.reason,
        identifier: pdfx.identifier,
      } : { requested: false, applied: false, reason: null, identifier: null },
    });
  } catch (e) {
    if (e?.name === 'AbortError' || e?.message === 'job.cancelled' || signal?.aborted) {
      pdfResults.delete(jobId);
      // failJob erkennt den Abbruch am Namen (bzw. job.cancelled) — ein vom
      // Renderer als plain Error('job.cancelled') geworfener Abbruch wird
      // hier normalisiert, damit er sicher als 'cancelled' endet.
      failJob(jobId, e?.name === 'AbortError' ? e : abortError('job.cancelled'));
      return;
    }
    const empty = emptyScopeError(e);
    if (empty) { failJob(jobId, empty); return; }
    const userErr = userFacingError(e);
    if (userErr === e) log.error(`pdf-export job ${jobId}: ${e.message}`);
    else log.error(`pdf-export job ${jobId}: ${e.message}${e.status ? ` (status ${e.status})` : ''} → ${userErr.message}`, { stack: String(e.stack || '').slice(0, 2000) });
    failJob(jobId, userErr);
  }
}

router.post('/pdf-export', jsonBody, async (req, res) => {
  const userEmail = sessionEmail(req);

  // Fassungs-Export: snapshotId gesetzt → immer ganzes Buch, Innenteil.
  // Gesetzt, aber keine gueltige ID → 400, nie still der Live-Stand.
  const rawSnap = req.body?.snapshot_id ?? req.body?.snapshotId;
  const snapshotId = (rawSnap == null || rawSnap === '') ? null : toIntId(rawSnap);
  if (rawSnap != null && rawSnap !== '' && !snapshotId) return res.status(400).json({ error_code: 'INVALID_SNAPSHOT_ID' });

  const rawTarget = snapshotId ? 'interior' : String(req.body?.target || 'interior').toLowerCase();
  const target = VALID_TARGETS.has(rawTarget) ? rawTarget : null;
  if (!target) return res.status(400).json({ error_code: 'BAD_TARGET' });

  // Umschlag-PDF gibt es nur fuer das ganze Buch; Fassungs-Export ebenso.
  const rawScope = (target === 'cover' || snapshotId) ? 'book' : String(req.body?.scope || 'book').toLowerCase();
  const scope = VALID_SCOPES.has(rawScope) ? rawScope : null;
  if (!scope) return res.status(400).json({ error_code: 'BAD_SCOPE' });

  const entityId = toIntId(req.body?.entityId ?? req.body?.entity_id ?? req.body?.book_id ?? req.body?.bookId);
  const profileId = toIntId(req.body?.profile_id || req.body?.profileId);
  if (!entityId || !profileId) return res.status(400).json({ error_code: 'ENTITY_OR_PROFILE_REQUIRED' });
  // Unterkapitel: Default an (wie lib/load-contents.js); nur ein explizites
  // `false` schliesst sie aus.
  const rawSub = req.body?.include_subchapters ?? req.body?.includeSubchapters;
  const includeSubchapters = scope === 'chapter' && rawSub !== false;
  // Probeseiten nur fuer den Innenteil — ein Umschlag ist ein einziger Bogen.
  const sample = req.body?.sample === true && target === 'interior';
  // Leseprobe ({ unit: 'chapters'|'normseiten', n }): nur Innenteil des ganzen
  // Buchs, nicht zusammen mit Probeseiten.
  const leseprobe = parseLeseprobe(req.body?.leseprobe);
  if (leseprobe === undefined || (leseprobe && (scope !== 'book' || target !== 'interior' || sample))) {
    return res.status(400).json({ error_code: 'INVALID_VALUE', params: { field: 'leseprobe' } });
  }

  // 1) Buch-ID aufloesen + 2) Buch-ACL vor jeder weiteren Bestandsfrage (Profil,
  //    Fassung): shared/export-scope.js. PDF-Export: viewer reicht.
  const bookId = await resolveExportBookId(req, res, scope, entityId);
  if (!bookId) return;

  // 3) Existenzpruefungen.
  //    Fremdes Profil antwortet wie ein fehlendes (kein Existenz-Orakel).
  const profile = getPdfExportProfile(profileId);
  if (!profile || profile.user_email !== userEmail) return res.status(404).json({ error_code: 'PROFILE_NOT_FOUND' });

  // Fassung muss existieren (entityId ist bei snapshotId immer die bookId).
  if (snapshotId && !getSnapshotMeta(entityId, snapshotId)) {
    return res.status(404).json({ error_code: 'SNAPSHOT_NOT_FOUND' });
  }

  // Profilstand im Schluessel: nach einer Profil-Aenderung startet ein neuer
  // Job, statt den laufenden mit der alten Konfiguration zurueckzugeben.
  const dedupId = `${target}:${scope}:${entityId}:${profileId}@${profileRevision(profile)}${includeSubchapters ? ':sub' : ''}${snapshotId ? `:snap${snapshotId}` : ''}${sample ? ':sample' : ''}${leseprobe ? `:lp-${leseprobe.unit}-${leseprobe.n}` : ''}`;
  const existing = findActiveJobId('pdf-export', dedupId, userEmail);
  if (existing) return res.json({ jobId: existing, existing: true });

  const jobId = createJob('pdf-export', bookId, userEmail, 'job.label.pdfExportProfile', { profile: profile.name }, dedupId);
  enqueueJob(jobId, () => runPdfExportJob(jobId, { scope, entityId, profileId, includeSubchapters, target, snapshotId, sample, leseprobe, userEmail }));
  res.status(202).json({ jobId, sample });
});

router.get('/pdf-export/:id/file', (req, res) => {
  const userEmail = sessionEmail(req);
  const job = jobs.get(req.params.id);
  if (!job || job.type !== 'pdf-export') return res.status(404).json({ error_code: 'JOB_NOT_FOUND' });
  if (job.userEmail !== userEmail) return res.status(403).json({ error_code: 'FORBIDDEN' });
  // Buchzugriff kann seit dem Export entzogen worden sein.
  const jobBookId = toIntId(job.bookId);
  if (jobBookId && !guardBook(req, res, jobBookId, 'viewer')) return;
  if (job.status !== 'done') return res.status(409).json({ error_code: 'JOB_NOT_READY', params: { status: job.status } });
  const r = pdfResults.get(req.params.id);
  if (!r) return res.status(410).json({ error_code: 'RESULT_EXPIRED' });

  res.setHeader('Content-Type', r.mime);
  res.setHeader('Content-Disposition', `attachment; filename="${r.filename}"`);
  res.setHeader('Content-Length', r.buffer.length);
  res.end(r.buffer);
});

module.exports = { pdfExportRouter: router, runPdfExportJob, pdfResults, sampleGroups, renderWarningsFromMeta, userFacingError, withRenderSlot };
