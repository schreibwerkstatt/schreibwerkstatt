'use strict';

// Optionen des Finetune-Exports aus dem Request-Body (index.js): Export-
// Vorgaben auf die Profil-Vorgaben legen und begrenzen.

const { normalizeCritiquePatterns } = require('./critique');

const clamp = (v, lo, hi, dflt) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : dflt);
const shareMap = (over, base) => Object.fromEntries(Object.entries(base)
  .map(([k, v]) => [k, clamp(over?.[k], 0, 1, v)]));

// Export-Vorgaben aus dem Body auf die Profil-Vorgaben legen, Werte begrenzen.
// Unbekannte Schlüssel fallen weg.
function normalizeExportOptions(base, over = {}) {
  const o = over && typeof over === 'object' ? over : {};
  const caps = { ...base.maxAnswerChars };
  if (o.maxAnswerChars && typeof o.maxAnswerChars === 'object') {
    for (const [k, v] of Object.entries(o.maxAnswerChars)) {
      const n = clamp(v, 0, 100000, null);
      if (n !== null && /^[a-zA-Z]+$/.test(k)) caps[k] = n;
    }
  }
  return {
    minMentions: Math.round(clamp(o.minMentions, 1, 1000, base.minMentions)),
    factParaphrases: Math.round(clamp(o.factParaphrases, 1, 10, base.factParaphrases)),
    maxVariantsPerFact: Math.round(clamp(o.maxVariantsPerFact, 1, 10, base.maxVariantsPerFact)),
    corePerTier: Object.fromEntries(Object.entries(base.corePerTier)
      .map(([k, v]) => [k, Math.round(clamp(o.corePerTier?.[k], 1, 13, v))])),
    coreFactRepeat: Math.round(clamp(o.coreFactRepeat, 1, 4, base.coreFactRepeat)),
    valRefusalMin: Object.fromEntries(Object.entries(base.valRefusalMin || {})
      .map(([k, v]) => [k, Math.round(clamp(o.valRefusalMin?.[k], 0, 100, v))])),
    familyTokenShares: shareMap(o.familyTokenShares, base.familyTokenShares),
    refusalShareBasis: 'count',
    refusalShare: clamp(o.refusalShare, 0, 0.5, base.refusalShare),
    refusalMix: shareMap(o.refusalMix, base.refusalMix),
    refusalMin: Object.fromEntries(Object.entries(base.refusalMin || {})
      .map(([k, v]) => [k, Math.round(clamp(o.refusalMin?.[k], 0, 2000, v))])),
    verbatimMaxTokenShare: clamp(o.verbatimMaxTokenShare, 0, 1, base.verbatimMaxTokenShare),
    maxAnswerChars: caps,
    maxTargetsPerParagraph: Math.round(clamp(o.maxTargetsPerParagraph, 0, 50, base.maxTargetsPerParagraph)),
    maxPerFactAnswer: Math.round(clamp(o.maxPerFactAnswer, 0, 50, base.maxPerFactAnswer ?? 0)),
    whoSaysMinWords: Math.round(clamp(o.whoSaysMinWords, 1, 50, base.whoSaysMinWords)),
    editorFeedback: typeof o.editorFeedback === 'boolean' ? o.editorFeedback : !!base.editorFeedback,
    aiParaphrase: typeof o.aiParaphrase === 'boolean' ? o.aiParaphrase : !!base.aiParaphrase,
    aiWhyQuestions: typeof o.aiWhyQuestions === 'boolean' ? o.aiWhyQuestions : !!base.aiWhyQuestions,
    // Wörtliche Wendungen, im POST-Handler schon geprüft (lib/critique.js).
    critiquePatterns: normalizeCritiquePatterns(o.critiquePatterns).patterns,
  };
}

// Zahl aus dem Body, sonst der Standard — 0 ist ein gültiger Wert («aus»).
const numOr = (v, dflt) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? dflt : Number(v));

module.exports = { normalizeExportOptions, numOr };
