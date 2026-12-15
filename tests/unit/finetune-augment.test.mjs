// Unit: KI-Augment-Calls im Finetune-Export (routes/jobs/finetune-export/lib/augment-util.js):
// Pool-Grösse — nur Haiku bekommt den grossen Pool, jedes andere (oder
// unbekannte) Modell bleibt beim kleinen; Output-Deckel mit Reserve fürs
// adaptive Denken, wächst mit der erwarteten Antwortlänge, gedeckelt; Cache-Tag
// mit dem Modell aus dem Provider DES USERS (KI-Profil), nie aus dem globalen
// ai.provider — sonst teilten sich zwei Modelle einen finetune_ai_cache-Eintrag.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { useTmpDb } from './_helpers/tmp-db.js';

const require = createRequire(import.meta.url);
useTmpDb('ft-augment');
require('../../db/schema');
const appUsers = require('../../db/app-users');
const aiProfiles = require('../../db/ai-profiles');
const appSettings = require('../../lib/app-settings');
const {
  augmentConcurrency, AUGMENT_CONCURRENCY, AUGMENT_CONCURRENCY_HAIKU, augmentMaxTokens, augmentVersionTag,
} = require('../../routes/jobs/finetune-export/lib/augment-util.js');

// ── Pool-Grösse ─────────────────────────────────────────────────────────
test('Haiku läuft mit dem grossen Pool', () => {
  assert.ok(AUGMENT_CONCURRENCY_HAIKU > AUGMENT_CONCURRENCY);
  assert.equal(augmentConcurrency('claude-haiku-5-5'), AUGMENT_CONCURRENCY_HAIKU);
  assert.equal(augmentConcurrency('claude-haiku-4-5-20251001'), AUGMENT_CONCURRENCY_HAIKU);
});

test('andere Modelle und fehlendes Modell bleiben beim kleinen Pool', () => {
  for (const m of ['claude-opus-5-5', 'claude-sonnet-5-5', 'gpt-5', 'qwen3', '', undefined, null]) {
    assert.equal(augmentConcurrency(m), AUGMENT_CONCURRENCY, String(m));
  }
});

// ── Output-Deckel ───────────────────────────────────────────────────────
test('augmentMaxTokens: Denk-Reserve, wächst mit der Länge, oben gedeckelt', () => {
  // Kurze Antworten bekommen deutlich mehr als die früheren festen 1500.
  assert.ok(augmentMaxTokens(600) >= 3000);
  // Langer Entwicklungsbogen (~6000 Zeichen, 1,5-fach erwartet) passt samt Reserve.
  assert.ok(augmentMaxTokens(9000) > 3000 + 9000 / 3.3);
  assert.ok(augmentMaxTokens(9000) > augmentMaxTokens(600));
  assert.equal(augmentMaxTokens(1e7), 16000);
  assert.equal(augmentMaxTokens(undefined), 3000);
});

// ── Cache-Tag ───────────────────────────────────────────────────────────
const USER = 'ft-tag@test.dev';
appUsers.createUser({ email: USER });

test('augmentVersionTag: ohne ctx.aiModel zählt das Modell aus dem Profil des Users', () => {
  appSettings.set('ai.provider', 'claude');
  appSettings.set('ai.claude.model', 'claude-global-model');
  const p = aiProfiles.createProfile({ name: 'LocalAI', provider: 'openai-compat', model: 'qwen-local' });
  appUsers.setAiProfile(USER, p.id);
  const tag = augmentVersionTag({ userEmail: USER }, { PROMPTS_VERSION: 'v9' });
  assert.match(tag, /^qwen-local:v9$/);
});

test('augmentVersionTag: ctx.aiModel (gebundene Stufe) hat Vorrang', () => {
  assert.equal(augmentVersionTag({ userEmail: USER, aiModel: 'tier-model' }, { PROMPTS_VERSION: 'v9' }), 'tier-model:v9');
});

test('Finetune-Export liest den globalen ai.provider nirgends direkt', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '../../routes/jobs/finetune-export');
  const hits = [];
  const walk = (d) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith('.js') && /get\(\s*'ai\.provider'\s*\)/.test(readFileSync(p, 'utf8'))) hits.push(p);
    }
  };
  walk(root);
  assert.deepEqual(hits, []);
});
