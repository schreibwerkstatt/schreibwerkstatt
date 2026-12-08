// Modellstufen für openai-compat (routes/jobs/shared/model-tier.js, Katalog lib/ai/job-tiers.js).
//
// Wie bei Claude läuft jeder Job auf einer von vier Stufen (`ai.openai-compat.tier.job.<typ>`).
// «stark» = die globalen openai-compat-Werte (kein Bag). max/standard/leicht tragen je
// Modell, Fenster, Output-Cap, Timeout, Thinking (inherit/on/off), Denk-Reserve,
// Denkbudget und Think-Temperatur; leer/0/«inherit» = globaler Wert. Vorbelegt läuft die
// Komplettanalyse-Familie auf «max» (Thinking aus, 60 Min Timeout), alles andere stark.
// Ein KI-Profil kann je Stufe eigene Werte tragen: ohne eigenen Host über den
// Instanz-Stufen, mit eigenem Host ohne sie (dort wären die Modellnamen fremd).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { makeTmpDir } from './_helpers/tmp-dir.js';

const require_ = createRequire(import.meta.url);

function _bootstrap() {
  const dir = makeTmpDir('model-tier-oc-');
  process.env.DB_PATH = join(dir, 'test.db');
  process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test';
  for (const key of Object.keys(require_.cache)) {
    if (key.includes('/db/') || key.includes('/lib/') || key.includes('/routes/')) delete require_.cache[key];
  }
  require_('../../db/connection');
  require_('../../db/migrations').runMigrations();
  const appSettings = require_('../../lib/app-settings');
  const set = (k, v) => appSettings.set(k, v, { updatedBy: 'test' });
  set('ai.openai-compat.model', 'qwen-alltag');
  set('ai.openai-compat.think', true);
  set('ai.openai-compat.context_window', 131072);
  set('ai.openai-compat.max_tokens_out', 16000);
  return {
    appSettings, set,
    logCtx: require_('../../lib/log-context'),
    tier: require_('../../routes/jobs/shared/model-tier'),
    config: require_('../../lib/ai/config'),
    model: require_('../../routes/jobs/shared/model'),
    profiles: require_('../../db/ai-profiles'),
    users: require_('../../db/app-users'),
    teardown: () => { try { rmSync(dir, { recursive: true, force: true }); } catch {} },
  };
}

// Läuft fn im Kontext eines Jobs, wie die Queue ihn startet (Stufe gebunden).
function inJob(env, type, fn, user = null) {
  return env.logCtx.runWithContext({ job: type, user }, () => {
    env.tier.bindJobTier(type, 'openai-compat');
    return fn();
  });
}

test('Vorbelegung: Komplett-Familie auf «max» ohne Thinking, Chats und Lektorat stark', () => {
  const env = _bootstrap();
  try {
    for (const t of ['komplett-analyse', 'kontinuitaet', 'kontinuitaet-recheck', 'erzaehlprofil', 'faktencheck']) {
      assert.equal(env.tier.jobTier(t, 'openai-compat'), 'max', t);
    }
    for (const t of ['check', 'batch-check', 'chat', 'book-chat', 'research-chat', 'plot-chat', 'ideen-chat', 'synonym']) {
      assert.equal(env.tier.jobTier(t, 'openai-compat'), 'strong', t);
    }
    inJob(env, 'komplett-analyse', () => {
      assert.equal(env.config.openaiCompatThink(), false);
      assert.equal(env.logCtx.getContext().aiJob?.timeoutMs, 3600000);
      assert.equal(env.model._modelName('openai-compat'), 'qwen-alltag', 'Stufe ohne Modell = globales Modell');
    });
    inJob(env, 'chat', () => {
      assert.equal(env.config.openaiCompatThink(), true, 'globales Thinking');
      assert.equal(env.logCtx.getContext().aiJob, undefined, 'stark bindet keinen Bag');
    });
    // Claude behält seine eigene Vorbelegung (Komplett stark).
    assert.equal(env.tier.jobTier('komplett-analyse', 'claude'), 'strong');
  } finally { env.teardown(); }
});

test('Stufe trägt Modell, Fenster, Output, Thinking, Budgets und Think-Temperatur in den Bag', () => {
  const env = _bootstrap();
  try {
    env.set('ai.openai-compat.model.tier.standard', 'qwen-think');
    env.set('ai.openai-compat.context_window.tier.standard', 65536);
    env.set('ai.openai-compat.max_tokens_out.tier.standard', 24000);
    env.set('ai.openai-compat.timeout_ms.tier.standard', 1200000);
    env.set('ai.openai-compat.think.tier.standard', 'on');
    env.set('ai.openai-compat.think_budget.tier.standard', 12000);
    env.set('ai.openai-compat.reasoning_budget.tier.standard', 8192);
    env.set('ai.openai-compat.think_temperature.tier.standard', 0.7);
    env.set('ai.openai-compat.think', false);
    env.set('ai.openai-compat.tier.job.check', 'standard');
    inJob(env, 'check', () => {
      assert.equal(env.model._modelName('openai-compat'), 'qwen-think', 'Stufen-Modell geht in die cacheVersion');
      const cfg = env.config.getContextConfigFor('openai-compat');
      assert.equal(cfg.contextWindow, 65536);
      assert.equal(cfg.maxTokensOut, 24000);
      assert.equal(env.logCtx.getContext().aiJob.timeoutMs, 1200000);
      assert.equal(env.config.openaiCompatThink(), true, '«on» schlägt globales false');
      assert.equal(env.config.openaiCompatReasoningBudget(), 8192);
      assert.equal(env.config.openaiCompatThinkBudget(), 12000);
      assert.deepEqual(env.config.openaiCompatSampling(), { temperature: 0.7, top_p: 0.95 });
    });
    assert.equal(env.tier.tierModel('check', 'openai-compat'), 'qwen-think', 'job_runs.model bei der Job-Anlage');
    inJob(env, 'chat', () => assert.equal(env.config.openaiCompatThink(), false, 'starker Job folgt global'));
  } finally { env.teardown(); }
});

test('Globales Denkbudget gilt für starke Jobs, nur mit Thinking', () => {
  const env = _bootstrap();
  try {
    env.set('ai.openai-compat.reasoning_budget', 4000);
    inJob(env, 'chat', () => assert.equal(env.config.openaiCompatReasoningBudget(), 4000));
    env.set('ai.openai-compat.think', false);
    inJob(env, 'chat', () => assert.equal(env.config.openaiCompatReasoningBudget(), 0));
  } finally { env.teardown(); }
});

test('Ein Claude-Job bekommt nie eine openai-compat-Stufe und umgekehrt', () => {
  const env = _bootstrap();
  try {
    env.set('ai.openai-compat.model.tier.max', 'qwen-gross');
    env.logCtx.runWithContext({ job: 'komplett-analyse' }, () => {
      env.tier.bindJobTier('komplett-analyse', 'claude');
      assert.equal(env.config.jobOverride('openai-compat', 'model'), undefined);
    });
    assert.equal(env.tier.jobTierSpec('komplett-analyse', 'ollama'), null);
  } finally { env.teardown(); }
});

test('Profil ohne eigenen Host: eigene Stufenwerte über den Instanz-Stufen', () => {
  const env = _bootstrap();
  try {
    env.set('ai.openai-compat.model.tier.max', 'qwen-gross');
    env.set('ai.openai-compat.context_window.tier.max', 200000);
    const prof = env.profiles.createProfile({
      name: 'p', provider: 'openai-compat',
      tiers: { max: { think: 'on', reasoning_budget: 2000 } },
    }, null);
    assert.deepEqual(prof.tiers, { max: { think: 'on', reasoning_budget: 2000 } });
    env.users.createUser({ email: 'u@x', aiProfileId: prof.id });
    inJob(env, 'komplett-analyse', () => {
      const bag = env.logCtx.getContext().aiJob;
      assert.equal(bag.model, 'qwen-gross', 'Instanz-Modell der Stufe');
      assert.equal(bag.contextWindow, 200000);
      assert.equal(env.config.openaiCompatThink(), true, 'Profil schlägt «off» der Instanz-Stufe');
      assert.equal(env.config.openaiCompatReasoningBudget(), 2000);
    }, 'u@x');
  } finally { env.teardown(); }
});

test('Profil mit eigenem Host: Instanz-Stufen gelten nicht, nur die des Profils', () => {
  const env = _bootstrap();
  try {
    env.set('ai.openai-compat.model.tier.max', 'qwen-gross');
    env.set('ai.openai-compat.model.tier.standard', 'qwen-mittel');
    const prof = env.profiles.createProfile({
      name: 'gehostet', provider: 'openai-compat', host: 'https://api.example.com', model: 'kimi',
      tiers: { standard: { model: 'kimi-think', think: 'on' } },
    }, null);
    env.users.createUser({ email: 'h@x', aiProfileId: prof.id });
    env.set('ai.openai-compat.tier.job.chat', 'standard');
    inJob(env, 'komplett-analyse', () => {
      assert.equal(env.logCtx.getContext().aiJob, undefined, 'leere Profil-Stufe = Profil-Basis');
      assert.equal(env.model._modelName('openai-compat'), 'kimi');
    }, 'h@x');
    inJob(env, 'chat', () => {
      assert.equal(env.model._modelName('openai-compat'), 'kimi-think');
      assert.equal(env.config.openaiCompatThink(), true);
    }, 'h@x');
    assert.equal(env.tier.tierModel('komplett-analyse', 'openai-compat', { userEmail: 'h@x' }), 'kimi');
  } finally { env.teardown(); }
});

test('Profil-Stufen werden normalisiert: leere Werte und «inherit» fallen weg', () => {
  const env = _bootstrap();
  try {
    const prof = env.profiles.createProfile({
      name: 'n', provider: 'openai-compat',
      tiers: { max: { model: ' ', think: 'inherit', context_window: '' }, light: { think_budget: '3000' }, bogus: { model: 'x' } },
    }, null);
    assert.deepEqual(prof.tiers, { light: { think_budget: 3000 } });
    const upd = env.profiles.updateProfile(prof.id, { tiers: null });
    assert.equal(upd.tiers, null);
  } finally { env.teardown(); }
});
