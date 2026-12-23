'use strict';

// Token-Schätzer für Ministral 3 / Mistral-Small-3.2 (Tekken-Tokenizer, vocab=131k).
// Empirisch: DE ≈ 3.3 Zeichen/Token, EN ≈ 4.0 Zeichen/Token. Bewusst
// konservativ (eher aufrunden), damit `maxSeqTokens`-Filter nicht in
// Truncation läuft. Tekken-V7 ist byte-level-BPE — bei reinem DE-Fliesstext
// liegt die echte Rate näher an 3.5-3.8 char/tok, daher ist 3.3 ~10 % Puffer.
// `perToken` (optional): Zeichen pro Token des Profil-Tokenizers
// (finetune-profiles.js#charsPerToken, z.B. Qwen), sonst die Tekken-Werte.
function estimateTokens(text, langIsEn, perToken = null) {
  if (!text) return 0;
  return Math.ceil(text.length / (perToken || defaultCharsPerToken(langIsEn)));
}
const defaultCharsPerToken = (langIsEn) => (langIsEn ? 4.0 : 3.3);

// Mistral-Tekken-Chat-Template (Ministral-3- und Mistral-Small-3.2-Format).
// Layout pro Mistral-Common-Spec (das führende <s> setzt der Tokenizer, s. u.):
//   <s>[SYSTEM_PROMPT]<sys>[/SYSTEM_PROMPT][INST]<user1>[/INST]<asst1></s>[INST]<user2>[/INST]<asst2></s>
// Alle Marker ([SYSTEM_PROMPT], [/SYSTEM_PROMPT], [INST], [/INST], <s>, </s>)
// sind in Tekken-V7 als atomare Single-Tokens encoded — keine Spaces drum
// nötig oder erwünscht. Kein erneutes <s> zwischen Multi-Turn-Pairs.
//
// Wird von `emit_text=true` für `dataset_text_field="text"` (Unsloth/TRL)
// verwendet. Fehl-Template hier → Modell trainiert auf V3, Inference nutzt
// V7 → silent generation-quality drop.
//
// Das führende BOS `<s>` steht NICHT im Text: der Mistral-Tokenizer setzt es
// beim Tokenisieren selbst (add_special_tokens, Default auch für
// `dataset_text_field` im SFTTrainer) — ein literales `<s>` hiesse <s><s>,
// was das Modell in der Inferenz nie sieht. train_book.py prüft genau das
// (Assert nach dem Rendern), das Modelfile lässt es aus demselben Grund weg
// (public/js/book/finetune-modelfile.js).
function renderMistralChat(messages) {
  let out = '';
  const sys = messages.find(m => m.role === 'system')?.content || '';
  if (sys) out += '[SYSTEM_PROMPT]' + sys + '[/SYSTEM_PROMPT]';
  const turns = messages.filter(m => m.role !== 'system');
  for (const m of turns) {
    if (m.role === 'user') {
      out += '[INST]' + m.content + '[/INST]';
    } else if (m.role === 'assistant') {
      out += m.content + '</s>';
    }
  }
  return out;
}

// ChatML (Qwen): <|im_start|>role\n…<|im_end|>\n je Nachricht.
function renderChatML(messages) {
  return messages.map(m => `<|im_start|>${m.role}\n${m.content}<|im_end|>\n`).join('');
}

// Perzentile aus sortiertem Numeric-Array (Nearest-Rank).
function percentile(sortedNums, p) {
  if (!sortedNums.length) return 0;
  const idx = Math.min(sortedNums.length - 1, Math.floor(sortedNums.length * p));
  return sortedNums[idx];
}

// Empfohlene `max_seq_length` für Unsloth/TRL: nächste Potenz von 2 über p95
// mit ~10 % Puffer fürs Chat-Template. Min 1024, max 32768 — Ministral 3
// hat 262144 native Kontext, aber jenseits von 32768 sprengen die
// Activations jede Einzel-GPU-QLoRA. Wer mehr will, override per opts.
function recommendSeqLen(p95) {
  const target = Math.ceil(p95 * 1.1);
  let n = 1024;
  while (n < target && n < 32768) n *= 2;
  return Math.max(1024, Math.min(32768, n));
}

module.exports = {
  estimateTokens,
  defaultCharsPerToken,
  renderMistralChat,
  renderChatML,
  percentile,
  recommendSeqLen,
};
