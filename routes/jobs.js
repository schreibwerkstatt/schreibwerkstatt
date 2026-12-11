'use strict';
const express = require('express');
const router = express.Router();

const { enforceBudget } = require('../lib/budget');
const { sharedRouter } = require('./jobs/shared');
const { lektoratRouter } = require('./jobs/lektorat');
const { reviewRouter } = require('./jobs/review');
const { kapitelRouter } = require('./jobs/kapitel');
const { komplettRouter, runKomplettAnalyseAll } = require('./jobs/komplett');
const { chatRouter } = require('./jobs/chat');
const { synonymeRouter } = require('./jobs/synonyme');
const { stilprofilRouter } = require('./jobs/stilprofil');
const { ideenAutoCheckRouter } = require('./jobs/ideen-auto-check');
const { autorenprofilRouter } = require('./jobs/autorenprofil');
const { rueckblickRouter } = require('./jobs/rueckblick');
const { pageSummariesRouter } = require('./jobs/page-summaries');
const { exposeRouter } = require('./jobs/expose');
const { finetuneExportRouter } = require('./jobs/finetune-export');
const { pdfExportRouter } = require('./jobs/pdf-export');
const { epubExportRouter } = require('./jobs/epub-export');
const { docxExportRouter } = require('./jobs/docx-export');
const { figurWerkstattRouter } = require('./jobs/figur-werkstatt');
const { figurAlterRouter } = require('./jobs/figur-alter');
const { schulwegVorschlagRouter } = require('./jobs/schulweg-vorschlag');
const { figurenNaeheRouter } = require('./jobs/figuren-naehe');
const { stationenVorschlagRouter } = require('./jobs/stationen-vorschlag');
const { plotRouter } = require('./jobs/plot');
const { folderImportRouter } = require('./jobs/folder-import');
const { manuscriptImportRouter } = require('./jobs/manuscript-import');
const { geocodeRouter } = require('./jobs/geocode');
const { researchLinkRouter } = require('./jobs/research-link');
const { researchLinkCheckRouter } = require('./jobs/research-link-check');
const { researchCrosscheckRouter } = require('./jobs/research-crosscheck');
const { bookImportRouter } = require('./jobs/book-import');
const { blogSyncRouter } = require('./jobs/blog-sync');
const { hubspotSyncRouter } = require('./jobs/hubspot-sync');
const { embedIndexRouter } = require('./jobs/embed-index');
const { sourceEmbedIndexRouter } = require('./jobs/source-embed-index');
const { chatEmbedIndexRouter } = require('./jobs/chat-embed-index');
const { motifScanRouter } = require('./jobs/motif-scan');
const { motifBrainstormRouter } = require('./jobs/motif-brainstorm');
const { motifConsistencyRouter } = require('./jobs/motif-consistency');
const { beatAnchorRouter } = require('./jobs/beat-anchor');
const { figurAnchorRouter } = require('./jobs/figur-anchor');
const { redundancyRouter } = require('./jobs/redundancy');
const { semanticLearningRouter } = require('./jobs/semantic-learning');
const { bookMapRouter } = require('./jobs/book-map');
const { bookMapLabelRouter } = require('./jobs/book-map-label');
const { sourceDetectRouter } = require('./jobs/source-detect');
const { sourcePdfDraftRouter } = require('./jobs/source-pdf-draft');
const { lexiconScanRouter } = require('./jobs/lexicon-scan');
const { strukturRouter } = require('./jobs/struktur');
const { headlineRouter } = require('./jobs/headline');
const { interviewRouter } = require('./jobs/interview');

// Budget-Enforcement greift VOR allen Sub-Routern, sonst lassen sich
// die Job-POSTs unter /jobs/* nicht mit einer einzigen Middleware kapseln.
// enforceBudget skipped non-POST und non-Claude-Provider intern.
router.use((req, res, next) => {
  if (req.method !== 'POST') return next();
  return enforceBudget(req, res, next);
});

// Feature-Router zuerst mounten – sharedRouter zuletzt, weil GET /:id und DELETE /:id
// als Catch-All wirken und sonst spezifischere Routen (z.B. DELETE /book-chat-cache,
// GET /kontinuitaet/:book_id) abfangen würden.
router.use('/', lektoratRouter);
router.use('/', reviewRouter);
router.use('/', kapitelRouter);
router.use('/', komplettRouter);
router.use('/', chatRouter);
router.use('/', synonymeRouter);
router.use('/', stilprofilRouter);
router.use('/', ideenAutoCheckRouter);
router.use('/', autorenprofilRouter);
router.use('/', rueckblickRouter);
router.use('/', pageSummariesRouter);
router.use('/', exposeRouter);
router.use('/', finetuneExportRouter);
router.use('/', pdfExportRouter);
router.use('/', epubExportRouter);
router.use('/', docxExportRouter);
router.use('/', figurWerkstattRouter);
router.use('/', figurAlterRouter);
router.use('/', schulwegVorschlagRouter);
router.use('/', figurenNaeheRouter);
router.use('/', stationenVorschlagRouter);
router.use('/', plotRouter);
router.use('/', folderImportRouter);
router.use('/', manuscriptImportRouter);
router.use('/', geocodeRouter);
router.use('/', researchLinkRouter);
router.use('/', researchLinkCheckRouter);
router.use('/', researchCrosscheckRouter);
router.use('/', bookImportRouter);
router.use('/', blogSyncRouter);
router.use('/', hubspotSyncRouter);
router.use('/', embedIndexRouter);
router.use('/', sourceEmbedIndexRouter);
router.use('/', chatEmbedIndexRouter);
router.use('/', motifScanRouter);
router.use('/', motifBrainstormRouter);
router.use('/', motifConsistencyRouter);
router.use('/', beatAnchorRouter);
router.use('/', figurAnchorRouter);
router.use('/', redundancyRouter);
router.use('/', semanticLearningRouter);
router.use('/', bookMapRouter);
router.use('/', bookMapLabelRouter);
router.use('/', sourceDetectRouter);
router.use('/', sourcePdfDraftRouter);
router.use('/', lexiconScanRouter);
router.use('/', strukturRouter);
router.use('/', headlineRouter);
router.use('/', interviewRouter);
router.use('/', sharedRouter);

module.exports = { router, runKomplettAnalyseAll };
