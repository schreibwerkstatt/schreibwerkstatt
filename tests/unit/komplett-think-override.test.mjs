// Komplettanalyse ohne Thinking (openai-compat): die Komplett-Familie ist auf die
// Modellstufe «max» vorbelegt, deren Thinking-Schalter `ai.openai-compat.think.tier.max`
// per Default «off» ist. _komplettAiOverrides (routes/jobs/komplett/ai-overrides.js) bindet
// die Stufe als Job-Bag; lib/ai/config.js#openaiCompatThink liest den Bag vor
// Profil/Instanz. Chats und Lektorat laufen auf «stark» ohne Bag und denken weiter nach
// der globalen Einstellung. Die Extraktions-Cache-Version trägt den Schalter, sonst
// lieferte der Single-Pass-Cache nach dem Umschalten die Antwort des anderen Modus.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { makeTmpDir } from './_helpers/tmp-dir.js';

const require_ = createRequire(import.meta.url);

function _bootstrap() {
  const dir = makeTmpDir('komplett-think-');
  process.env.DB_PATH = join(dir, 'test.db');
  process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test';
  for (const key of Object.keys(require_.cache)) {
    if (key.includes('/db/') || key.includes('/lib/') || key.includes('/routes/')) delete require_.cache[key];
  }
  require_('../../db/connection');
  require_('../../db/migrations').runMigrations();
  const appSettings = require_('../../lib/app-settings');
  appSettings.set('ai.openai-compat.think', true, { updatedBy: 'test' });
  appSettings.set('ai.openai-compat.temperature', 0.15, { updatedBy: 'test' });
  return {
    appSettings,
    logCtx: require_('../../lib/log-context'),
    shared: require_('../../routes/jobs/komplett/ai-overrides'),
    config: require_('../../lib/ai/config'),
    sig: require_('../../routes/jobs/komplett/signatures'),
    teardown: () => { try { rmSync(dir, { recursive: true, force: true }); } catch {} },
  };
}

const inKomplett = (logCtx, shared, fn) => logCtx.runWithContext({ job: 'komplett-analyse' }, () => {
  const o = shared._komplettAiOverrides('openai-compat');
  if (o) logCtx.setContext(o);
  return fn();
});

test('Default: Komplettanalyse denkt nicht, ausserhalb (Chat, Lektorat) gilt das globale Thinking', () => {
  const { logCtx, shared, config, teardown } = _bootstrap();
  try {
    assert.equal(inKomplett(logCtx, shared, () => config.openaiCompatThink()), false);
    assert.deepEqual(inKomplett(logCtx, shared, () => config.openaiCompatSampling()),
      { temperature: 0.15, repeat_penalty: 1.15 }, 'Nicht-Think-Sampling mit Repeat-Penalty');
    logCtx.runWithContext({ job: 'chat' }, () => assert.equal(config.openaiCompatThink(), true));
  } finally { teardown(); }
});

test('«inherit» folgt dem globalen Wert, «on» erzwingt Thinking', () => {
  const { appSettings, logCtx, shared, config, teardown } = _bootstrap();
  try {
    appSettings.set('ai.openai-compat.think.tier.max', 'inherit', { updatedBy: 'test' });
    assert.equal(inKomplett(logCtx, shared, () => config.openaiCompatThink()), true);
    appSettings.set('ai.openai-compat.think', false, { updatedBy: 'test' });
    appSettings.set('ai.openai-compat.think.tier.max', 'on', { updatedBy: 'test' });
    assert.equal(inKomplett(logCtx, shared, () => config.openaiCompatThink()), true);
  } finally { teardown(); }
});

test('Extraktions-Cache-Version unterscheidet Thinking an/aus', () => {
  const { appSettings, logCtx, shared, sig, teardown } = _bootstrap();
  try {
    const base = () => inKomplett(logCtx, shared,
      () => sig.extractCacheBase({ provider: 'openai-compat', tier: null, sys: {}, extractVersion: 'v1' }));
    const off = base();
    appSettings.set('ai.openai-compat.think.tier.max', 'on', { updatedBy: 'test' });
    const on = base();
    assert.notEqual(off, on);
  } finally { teardown(); }
});
