// Fine-Tuning-Export: KI-Aufrufe je Phase (stats.aiCalls = { [phase]: { ok, failed } },
// gezählt von routes/jobs/finetune-export/lib/augment-util.js#aiTry). Pure
// Funktionen ohne Alpine; die Karte warnt mit ihnen am gespeicherten Set und
// übersetzt die Phase in der Fehlermeldung eines abgebrochenen Exports.

// Phase des Servers → Label der zugehörigen Option der Karte.
export const AI_PHASE_LABEL_KEYS = {
  'reverse-prompts': 'finetune.ai.reversePrompts',
  'fact-qa': 'finetune.ai.factQA',
  'voice-rewrite': 'finetune.ai.voiceRewrite',
  paraphrase: 'finetune.ai.paraphrase',
  'why-questions': 'finetune.ai.whyQuestions',
  'reader-persona': 'finetune.ai.persona',
  'reader-deutung': 'finetune.ai.deutung',
};

/** Label einer Phase; eine unbekannte bleibt beim rohen Namen. */
export function aiPhaseLabel(phase, t) {
  const key = AI_PHASE_LABEL_KEYS[phase];
  return key ? t(key) : String(phase ?? '');
}

/** Phasen mit mindestens einem Fehlschlag: [{ phase, label, failed, total }]. */
export function aiCallFailures(aiCalls, t) {
  const out = [];
  for (const [phase, c] of Object.entries(aiCalls || {})) {
    const failed = Number(c?.failed) || 0;
    if (failed <= 0) continue;
    out.push({ phase, label: aiPhaseLabel(phase, t), failed, total: failed + (Number(c?.ok) || 0) });
  }
  return out;
}
