'use strict';
const crypto = require('crypto');
const express = require('express');
const {
  getBookSettings, getBookLocale,
  loadSynonymCache, saveSynonymCache,
} = require('../../db/schema');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError,
  aiCall, SHORT_ANSWER_MAX_TOKENS, getPrompts, getBookPrompts,
  tps, tierModel, applyTierAiOverrides,
  jobs, runningJobs, createJob, enqueueJob, jobKey, findActiveJobId,
  jsonBody,
} = require('./shared');
const { toIntId } = require('../../lib/validate');
const appSettings = require('../../lib/app-settings');
const { resolveProvider, _claudeUsesAdaptiveThinking } = require('../../lib/ai');
const { guardBook, sessionEmail } = require('../../lib/acl');
const { swissSpellingForBook } = require('../../lib/swiss-spelling-book');
const { WORT_MAX, dedupeSynonyme, swissSynonyme, thesaurusCandidates } = require('../../lib/synonym-list');
const openThesaurus = require('../../lib/openthesaurus');

const synonymeRouter = express.Router();

// Wort und Satz gehen unverändert in den Schlüssel: «Sie»/«sie», «Arm»/«arm»
// sind verschiedene Wörter mit verschiedenen Synonymen. Der Satz trägt die
// ⟦…⟧-Markierung, also auch, welches Vorkommen gemeint ist. Die Kandidaten stehen
// im Prompt, also auch hier.
function _synonymKeyHash(wort, satz, bookSettings, cacheVersion, kandidaten) {
  const buchtyp = bookSettings?.buchtyp || '';
  const locale = `${bookSettings?.language || 'de'}-${bookSettings?.region || 'CH'}`;
  const buchKontext = bookSettings?.buch_kontext || '';
  const stilprofil = bookSettings?.stilprofil || '';
  const raw = `${wort.trim()}|${satz.trim()}|${buchtyp}|${locale}|${buchKontext}|${stilprofil}|${cacheVersion}|${kandidaten.join(',')}`;
  return crypto.createHash('sha1').update(raw).digest('hex');
}

// Modell + Effort der Synonymsuche. Nur Claude. Das Modell kommt aus der Stufe des
// Jobs `synonym` (Default «leicht», shared/model-tier.js), `ai.claude.effort.synonym`
// (Default 'low') verhindert, dass ein denkendes Modell fuer eine Wortliste lange stumm
// nachdenkt. Effort nur bei adaptivem Denken — aeltere Modelle kuerzten sonst die
// sichtbare Antwort.
// Rueckgabe: das effektiv laufende Modell + `:e=<effort>` fuer die cacheVersion.
function applySynonymAiOverrides(effectiveProvider, logger) {
  const model = tierModel('synonym', effectiveProvider);
  if (effectiveProvider !== 'claude') return { model, cacheSuffix: '' };
  let cacheSuffix = '';
  const extra = {};
  if (_claudeUsesAdaptiveThinking(model)) {
    const effort = String(appSettings.get('ai.claude.effort.synonym') || '').trim().toLowerCase();
    if (effort) { extra.effort = effort; cacheSuffix = `:e=${effort}`; }
  }
  applyTierAiOverrides(null, 'synonym', effectiveProvider, logger, { extra });
  return { model, cacheSuffix };
}

// Länger wartet die KI-Suche nicht auf den Thesaurus (üblich: 0.2–0.4 s, oft schon im
// Cache, weil der Picker dasselbe Wort parallel nachschlägt).
const CANDIDATES_TIMEOUT_MS = 2500;

// Thesaurus-Treffer als Kandidaten für das Modell, nur wenn sie über die Grundform
// kommen («mied» → «meiden»): die kann der Picker nicht gebeugt anbieten. Direkte
// Treffer stehen dort schon passend. Ein Ausfall kostet nur die Kandidaten.
async function _loadCandidates(wort, bookId, userEmail, swiss, logger) {
  const locale = bookId ? getBookLocale(bookId, userEmail) : 'de-CH';
  if (!String(locale || '').toLowerCase().startsWith('de')) return [];
  try {
    const { synonyme, lemma } = await openThesaurus.lookup(wort, { signal: AbortSignal.timeout(CANDIDATES_TIMEOUT_MS) });
    if (!lemma) return [];
    const out = thesaurusCandidates(swiss ? swissSynonyme(synonyme, wort) : synonyme);
    logger.info(`«${wort}» – ${out.length} Thesaurus-Kandidaten über Grundform «${lemma}» (${synonyme.length} Treffer).`);
    return out;
  } catch (e) {
    logger.warn(`«${wort}» – ohne Thesaurus-Kandidaten: ${e.message}`);
    return [];
  }
}

async function runSynonymJob(jobId, wort, satz, bookId, userEmail, pageId, wortOffset = null) {
  const logger = makeJobLogger(jobId);
  const pageTag = pageId ? ` page=${pageId}` : '';
  const prompts = await getPrompts(userEmail);
  const { buildSynonymPrompt, prepareSynonymSatz, SCHEMA_SYNONYM, SYNONYM_PROMPT_REV, PROMPTS_VERSION } = prompts;
  const { SYSTEM_SYNONYM } = await getBookPrompts(bookId, userEmail);
  const bookSettings = bookId ? getBookSettings(bookId, userEmail) : null;
  // Gekürzt + Wort markiert; der Cache-Key hasht genau den Satz, der im Prompt steht.
  const promptSatz = prepareSynonymSatz(wort, satz, wortOffset);
  const effectiveProvider = resolveProvider({ userEmail });
  const { model, cacheSuffix } = applySynonymAiOverrides(effectiveProvider, logger);
  const cacheVersion = `${model}${cacheSuffix}:${PROMPTS_VERSION || ''}:syn${SYNONYM_PROMPT_REV}`;
  try {
    logger.info(`Start: «${wort}»${pageTag}`);
    updateJob(jobId, { statusText: 'job.phase.searchingSynonyms', progress: 10 });

    // Schweizer Buch ohne ß: Vorschläge auf ss (lib/swiss-spelling-book.js) — auch
    // Cache-Treffer, die vor dieser Regel gespeichert wurden.
    const swiss = await swissSpellingForBook(bookId, userEmail);
    const spell = (list) => (swiss ? swissSynonyme(list, wort) : list);
    const kandidaten = await _loadCandidates(wort, bookId, userEmail, swiss, logger);
    const keyHash = _synonymKeyHash(wort, promptSatz, bookSettings, cacheVersion, kandidaten);
    const cachedRaw = loadSynonymCache(userEmail, keyHash, effectiveProvider);
    const cached = cachedRaw ? spell(cachedRaw) : null;
    if (cached) {
      logger.info(`«${wort}»${pageTag} – Cache-HIT, spart Synonym-Call.`);
      completeJob(jobId, { synonyme: cached, model, tokensIn: 0, tokensOut: 0, cached: true },
        null, `«${wort}» Cache-HIT ${cached.length} Vorschläge`);
      return;
    }

    const tok = { in: 0, out: 0, ms: 0 };
    const result = await aiCall(jobId, tok,
      buildSynonymPrompt(wort, promptSatz, bookSettings?.language, kandidaten),
      SYSTEM_SYNONYM,
      10, 95, 800, 0.3, SHORT_ANSWER_MAX_TOKENS, undefined, SCHEMA_SYNONYM,
    );

    if (!Array.isArray(result?.synonyme)) throw i18nError('job.error.synonymeArrayMissing');
    const synonyme = spell(dedupeSynonyme(result.synonyme
      .filter(s => s && typeof s.wort === 'string' && s.wort.trim())
      .map(s => ({ wort: s.wort.trim(), hinweis: typeof s.hinweis === 'string' ? s.hinweis.trim() : '' })), wort));

    // Leere Liste nicht cachen: ein einzelner Fehlgriff des Modells hielte sonst
    // 90 Tage (cache-cleanup TTL) für genau dieses Wort in diesem Satz.
    if (synonyme.length > 0) saveSynonymCache(userEmail, keyHash, synonyme, effectiveProvider);

    completeJob(jobId, { synonyme, model, tokensIn: tok.in, tokensOut: tok.out },
      tps(tok), `«${wort}» ${synonyme.length} Vorschläge`);
  } catch (e) {
    if (e.name !== 'AbortError') logger.error(`Fehler «${wort}»${pageTag}: ${e.message}`, { stack: e.stack });
    failJob(jobId, e);
  }
}

synonymeRouter.post('/synonym', jsonBody, (req, res) => {
  const { wort, satz } = req.body || {};
  const book_id = toIntId(req.body?.book_id);
  const page_id = toIntId(req.body?.page_id);
  if (!wort || typeof wort !== 'string' || !wort.trim()) return res.status(400).json({ error_code: 'WORT_REQUIRED' });
  if (wort.trim().length > WORT_MAX) return res.status(400).json({ error_code: 'WORT_TOO_LONG' });
  if (!satz || typeof satz !== 'string' || !satz.trim()) return res.status(400).json({ error_code: 'SATZ_REQUIRED' });
  if (book_id && !guardBook(req, res, book_id, 'lektor')) return;
  const userEmail = sessionEmail(req);
  const satzTrim = satz.trim();
  // Position des Worts im (ungetrimmten) Satz, vom Editor. Optional: fehlt sie
  // oder passt sie nicht, markiert prepareSynonymSatz das erste Vorkommen.
  const rawOffset = req.body?.wort_offset;
  const wortOffset = Number.isInteger(rawOffset) && rawOffset >= 0
    ? rawOffset - (satz.length - satz.trimStart().length)
    : null;
  // Ganzer Satz im Key: zwei lange Sätze mit gleichem Anfang sind verschiedene
  // Kontexte; die Position trennt zwei Vorkommen im selben Satz.
  const satzHash = crypto.createHash('sha1').update(satzTrim).digest('hex').slice(0, 16);
  const entityKey = `${book_id || 0}|${wort.trim()}|${satzHash}|${wortOffset ?? ''}`;
  const existing = findActiveJobId('synonym', entityKey, userEmail);
  if (existing) return res.json({ jobId: existing, existing: true });
  const label = 'job.label.synonymWord';
  const labelParams = { word: wort.trim() };
  const jobId = createJob('synonym', book_id || 0, userEmail, label, labelParams, entityKey);
  enqueueJob(jobId, () => runSynonymJob(jobId, wort.trim(), satzTrim, book_id || null, userEmail, page_id || null, wortOffset));
  res.json({ jobId });
});

module.exports = { synonymeRouter, runSynonymJob, applySynonymAiOverrides };
