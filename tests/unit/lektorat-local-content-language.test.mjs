// Sprache der Inhaltswerte im lokalen Lektorat-Prompt (public/js/prompts/core.js,
// SLIM_COMMON_RULES). Der Prompt-Körper (Regelblöcke, Feldnamen) ist deutsch; ohne
// ausdrückliche Anweisung schrieben lokale Modelle (Qwen3.8/Qwen4 im Modellvergleich)
// die Erklärungen zu einem englischen Buch auf Deutsch. Die Cloud-Fassung
// (`commonRules.en`) trägt die Anweisung — die Slim-Fassung muss sie ebenso tragen.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'prompt-config.json'), 'utf8'));
const prompts = await import(pathToFileURL(path.join(ROOT, 'public', 'js', 'prompts.js')).href);

function lektoratPrompt(provider, locale) {
  prompts.configurePrompts(cfg, provider);
  return String(prompts.getLocalePromptsForBook(locale, null, '').SYSTEM_LEKTORAT);
}

for (const provider of ['claude', 'openai-compat']) {
  for (const locale of ['en-US', 'en-GB']) {
    test(`${provider} ${locale}: Lektorat verlangt englische Inhaltswerte`, () => {
      assert.match(lektoratPrompt(provider, locale), /Write all content values in English/);
    });
  }
}

test('lokal de-CH: keine englische Sprachanweisung im deutschen Lektorat', () => {
  assert.doesNotMatch(lektoratPrompt('openai-compat', 'de-CH'), /Write all content values in English/);
});

// Der System-Satz allein reichte nicht: im Lektorat-Eval (qwen3.8-27b, en-GB/en-US-Fälle)
// kamen die Erklärungen weiter deutsch — der User-Prompt ist ~13K Zeichen Deutsch, mit
// deutschen Beispiel-Erklärungen. Darum steht die Sprachzeile zusätzlich unmittelbar vor
// dem Originaltext, wo sie zuletzt gelesen wird; bei deutschen Büchern fehlt sie.
for (const provider of ['claude', 'openai-compat']) {
  test(`${provider}: Sprachzeile vor dem Originaltext bei englischem Buch, nicht bei deutschem`, () => {
    prompts.configurePrompts(cfg, provider);
    const en = String(prompts.buildLektoratPrompt('The minister called.', { langCode: 'en', locale: 'en-GB' }));
    assert.match(en, /LANGUAGE: Write every «erklaerung» in English[^\n]*\n<originaltext/);
    const de = String(prompts.buildLektoratPrompt('Er ging.', { langCode: 'de', locale: 'de-CH' }));
    assert.doesNotMatch(de, /LANGUAGE:/);
  });
}
