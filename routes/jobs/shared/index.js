'use strict';
// Facade-Re-Export: alle bisherigen `module.exports`-Keys von `shared.js`
// stehen weiterhin als `require('./shared')` zur Verfügung.
const express = require('express');
const { getPrompts, getPromptConfig } = require('../../../lib/prompts-loader');

const state    = require('./state');
const queue    = require('./queue');
const jobsMod  = require('./jobs');
const model    = require('./model');
const modelTier = require('./model-tier');
const ai       = require('./ai');
const loader   = require('./loader');
const bookTextFormat = require('./book-text-format');
const sectionReader = require('./section-reader');
const queries  = require('./queries');
const router   = require('./router');
const { bundleBlocks } = require('./bundles');

const { getBookSettings } = require('../../../db/schema');
const { narrativeLabels } = require('../narrative-labels');
const { getMeta: getPublicationMeta } = require('../../../db/book-publication');

// Buch-Locale-Prompts mit Buchtyp + Buchkontext augmentieren. Liest
// book_settings, ohne Zeile mit den Profil-Defaults des Buch-Owners.
async function getBookPrompts(bookId, userEmail = null) {
  // userEmail waehlt zusaetzlich die Prompt-VARIANTE (cloud/local) nach dem
  // effektiven Provider dieses Users — siehe lib/prompts-loader.js.
  const { getLocalePromptsForBook, buildErzaehlweiseLine } = await getPrompts(userEmail);
  const settings = bookId
    ? getBookSettings(bookId, userEmail)
    : { language: 'de', region: 'CH', buchtyp: null, buch_kontext: null, is_finished: 0, schauplatz_land: null, zeitlinie_real: 0 };
  const locale = `${settings.language}-${settings.region}`;
  // Erzählweise (Perspektive, Erzählzeit) für Abschnitts- und Buch-Chat — beide
  // Pfade des Buch-Chats (klassisch + agentisch) lesen sie aus SYSTEM_BOOK_CHAT.
  const erzaehlweise = buildErzaehlweiseLine(narrativeLabels(settings));
  // Zielgruppe hat ihren Ort in book_publication (Reiter «Publikation»), gelesen statt kopiert.
  const zielgruppe = bookId ? (getPublicationMeta(bookId)?.zielgruppe || null) : null;
  return getLocalePromptsForBook(locale, settings.buchtyp || null, settings.buch_kontext || null, !!settings.is_finished, settings.schauplatz_land || null, settings.stilprofil || null, !!settings.zeitlinie_real, {
    erzaehlweise,
    handlungsjahr: settings.handlungsjahr ?? null,
    orteReal: !!settings.orte_real,
    zielgruppe,
    genderSchreibweise: settings.gender_schreibweise || null,
    ansprache: settings.ansprache || null,
    mundartDialoge: !!settings.mundart_dialoge,
  });
}

// Buchkontext der Prompts ohne Lektorats-Persona und Stilprofil (Recherche-, Plot-,
// Ideen-Chat, Exposé): Sprachnorm der Buch-Locale + Buchtyp, Angaben des Autors,
// Hauptland, Handlungsjahr, reale Schauplätze, reale Zeitlinie. Eine Zuordnung Einstellung → Option
// für alle vier Aufrufer (prompts/core.js#getResearchPromptContext).
function bookResearchContext(prompts, settings) {
  const s = settings || {};
  return prompts.getResearchPromptContext(`${s.language || 'de'}-${s.region || 'CH'}`, {
    buchtyp: s.buchtyp || null,
    buchKontext: s.buch_kontext || null,
    hauptland: s.schauplatz_land || null,
    handlungsjahr: s.handlungsjahr ?? null,
    orteReal: !!s.orte_real,
    zeitlinieReal: !!s.zeitlinie_real,
  });
}

// Rückwärtskompatibler Export – einige Module lesen _promptConfig direkt.
const _promptConfig = getPromptConfig();

const jsonBody = express.json();
const jsonBodyLarge = express.json({ limit: '5mb' });

module.exports = {
  _promptConfig,
  jobs: state.jobs,
  runningJobs: state.runningJobs,
  jobAbortControllers: state.jobAbortControllers,
  jobQueue: state.jobQueue,
  jobKey: state.jobKey,

  makeJobLogger: jobsMod.makeJobLogger,
  enqueueJob: queue.enqueueJob,
  startBookJob: require('./start-job').startBookJob,
  komplettRunningPrecheck: require('./start-job').komplettRunningPrecheck,
  createJob: jobsMod.createJob,
  updateJob: jobsMod.updateJob,
  setJobModel: jobsMod.setJobModel,
  EMBED_PROVIDER: jobsMod.EMBED_PROVIDER,
  EMBED_JOB_TYPES: jobsMod.EMBED_JOB_TYPES,
  STT_PROVIDER: jobsMod.STT_PROVIDER,
  STT_JOB_TYPES: jobsMod.STT_JOB_TYPES,
  NO_AI_JOB_TYPES: jobsMod.NO_AI_JOB_TYPES,
  tps: jobsMod.tps,
  completeJob: jobsMod.completeJob,
  failJob: jobsMod.failJob,
  cancelJob: jobsMod.cancelJob,
  isJobActive: jobsMod.isJobActive,
  throwIfCancelled: jobsMod.throwIfCancelled,
  jobAbortSignal: jobsMod.jobAbortSignal,
  findActiveJobId: jobsMod.findActiveJobId,
  findOccupyingJobId: jobsMod.findOccupyingJobId,
  findOccupyingKatalogJobId: jobsMod.findOccupyingKatalogJobId,
  findActiveBookJobId: jobsMod.findActiveBookJobId,
  fmtTok: jobsMod.fmtTok,
  i18nError: jobsMod.i18nError,
  i18nErrText: jobsMod.i18nErrText,
  contentHttpError: jobsMod.contentHttpError,
  emptyScopeError: jobsMod.emptyScopeError,
  normalizeGesamtnote: require('./review-validate').normalizeGesamtnote,
  assertChapterAnalysis: require('./review-validate').assertChapterAnalysis,
  sortEmpfehlungen: require('./review-validate').sortEmpfehlungen,
  sigHash: require('./review-sig').sigHash,
  buildChapterPagesSig: require('./review-sig').buildChapterPagesSig,
  systemChars: require('./review-sig').systemChars,

  _modelName: model._modelName,
  applyEffortSetting: model.applyEffortSetting,
  applyReviewAiOverrides: model.applyReviewAiOverrides,
  applyTierAiOverrides: modelTier.applyTierAiOverrides,
  tierModel: modelTier.tierModel,
  bindJobTier: modelTier.bindJobTier,
  settledAll: ai.settledAll,
  retryOnTransientAi: ai.retryOnTransientAi,

  htmlToText: ai.htmlToText,
  htmlToTextForPrompt: ai.htmlToTextForPrompt,
  cleanPageTextForAi: ai.cleanPageTextForAi,

  loadOrderedBookContents: loader.loadOrderedBookContents,
  idMapsFromContents: loader.idMapsFromContents,
  loadPageContents: loader.loadPageContents,
  groupByChapter: loader.groupByChapter,
  buildSinglePassBookText: loader.buildSinglePassBookText,
  splitGroupsIntoChunks: loader.splitGroupsIntoChunks,
  halveChunkPages: loader.halveChunkPages,
  pageSigSuffix: loader.pageSigSuffix,
  formatAbschnitt: bookTextFormat.formatAbschnitt,
  formatAbschnitte: bookTextFormat.formatAbschnitte,
  formatKapitel: bookTextFormat.formatKapitel,
  wrapKapitel: bookTextFormat.wrapKapitel,
  pageTextForAi: bookTextFormat.pageTextForAi,

  aiCall: ai.aiCall,
  isAiTruncated: ai.isAiTruncated,
  aiTruncatedError: ai.aiTruncatedError,
  settleAiUsage: ai.settleAiUsage,
  settleFailedUsage: ai.settleFailedUsage,
  chatStreamProgress: ai.chatStreamProgress,
  SHORT_ANSWER_MAX_TOKENS: ai.SHORT_ANSWER_MAX_TOKENS,
  toSystemBlocks: ai.toSystemBlocks,
  summarizeCostByPhase: ai.summarizeCostByPhase,
  formatCostByPhase: ai.formatCostByPhase,
  recordCallCost: ai.recordCallCost,

  getPrompts,
  getBookPrompts,
  bookResearchContext,
  bookTextOpts: sectionReader.bookTextOpts,
  readSections: sectionReader.readSections,

  getFiguren: queries.getFiguren,
  getFigurenNamen: queries.getFigurenNamen,
  getLatestReview: queries.getLatestReview,
  getLatestPageCheck: queries.getLatestPageCheck,
  getOpenIdeen: queries.getOpenIdeen,
  getOpenBookIdeen: queries.getOpenBookIdeen,
  buildChatMessageHistory: queries.buildChatMessageHistory,
  splitCurrentTurn: queries.splitCurrentTurn,
  openQuestions: queries.openQuestions,

  BATCH_SIZE: loader.BATCH_SIZE,
  chunkLimitsFor: loader.chunkLimitsFor,
  fitsSinglePass: loader.fitsSinglePass,
  resolveExtractSinglePassLimit: loader.resolveExtractSinglePassLimit,
  bundleBlocks,

  jsonBody, jsonBodyLarge,
  sharedRouter: router.sharedRouter,
};
