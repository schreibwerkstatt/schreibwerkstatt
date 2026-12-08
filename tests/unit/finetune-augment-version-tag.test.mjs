// Cache-Tag der KI-Augment-Calls im Finetune-Export: das Modell kommt aus dem
// Provider DES USERS (KI-Profil), nie aus dem globalen ai.provider — sonst
// teilten sich zwei Modelle einen finetune_ai_cache-Eintrag.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { useTmpDb } from './_helpers/tmp-db.js';

const require = createRequire(import.meta.url);
useTmpDb('ft-version-tag');
require('../../db/schema');
const appUsers = require('../../db/app-users');
const aiProfiles = require('../../db/ai-profiles');
const appSettings = require('../../lib/app-settings');
const { augmentVersionTag } = require('../../routes/jobs/finetune-export/lib/augment-util');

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
