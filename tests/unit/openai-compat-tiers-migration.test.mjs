// Migration 0379: die Job-Overrides von openai-compat wandern in Modellstufen.
//   - Komplett-Satz (`{model,context_window,max_tokens_out,timeout_ms}.komplett`,
//     `think.komplett`) → Stufe «max», auf der die Komplett-Familie vorbelegt läuft.
//   - Buch-Chat-Satz (`*.bookchat`) → Stufe «leicht», Buch-Chat dorthin umgehängt.
//   - Denkbudget des Lektorats (`reasoning_budget.lektorat` > 0) → Stufe «standard»,
//     `check` und `batch-check` dorthin umgehängt.
// Die Alt-Keys fallen weg; `ai_profiles` bekommt die Spalte `tiers_json`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require_ = createRequire(import.meta.url);
const Database = require_('better-sqlite3');
const { SQUASHED_SCHEMA } = require_('../../db/squashed-schema');

function freshDb() {
  const db = new Database(':memory:');
  db.exec(SQUASHED_SCHEMA);
  const cols = db.prepare('PRAGMA table_info(ai_profiles)').all().map(c => c.name);
  if (cols.includes('tiers_json')) db.exec('ALTER TABLE ai_profiles DROP COLUMN tiers_json');
  return db;
}
const put = (db, key, v) => db.prepare(
  `INSERT INTO app_settings (key, value_json, updated_at, updated_by) VALUES (?, ?, '2026-11-01T00:00:00.000Z', 'admin@x')`
).run(key, JSON.stringify(v));
const val = (db, key) => {
  const r = db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(key);
  return r ? JSON.parse(r.value_json) : undefined;
};
const OC = 'ai.openai-compat';
const migration = () => require_('../../db/migrations/0379-openai-compat-tiers');

test('Migration 0379: Komplett-Satz geht an die Stufe «max»', () => {
  const db = freshDb();
  put(db, `${OC}.model.komplett`, 'qwen-gross');
  put(db, `${OC}.context_window.komplett`, 200000);
  put(db, `${OC}.max_tokens_out.komplett`, 32000);
  put(db, `${OC}.timeout_ms.komplett`, 2400000);
  put(db, `${OC}.think.komplett`, 'on');
  migration().up(db);
  assert.equal(val(db, `${OC}.model.tier.max`), 'qwen-gross');
  assert.equal(val(db, `${OC}.context_window.tier.max`), 200000);
  assert.equal(val(db, `${OC}.max_tokens_out.tier.max`), 32000);
  assert.equal(val(db, `${OC}.timeout_ms.tier.max`), 2400000);
  assert.equal(val(db, `${OC}.think.tier.max`), 'on');
  for (const k of ['model', 'context_window', 'max_tokens_out', 'timeout_ms', 'think']) {
    assert.equal(val(db, `${OC}.${k}.komplett`), undefined, k);
  }
});

test('Migration 0379: Denkbudget des Lektorats → Stufe «standard», Lektorat umgehängt (Prod-Stand)', () => {
  const db = freshDb();
  put(db, `${OC}.think`, true);
  put(db, `${OC}.reasoning_budget.lektorat`, 8192);
  migration().up(db);
  assert.equal(val(db, `${OC}.reasoning_budget.tier.standard`), 8192);
  assert.equal(val(db, `${OC}.tier.job.check`), 'standard');
  assert.equal(val(db, `${OC}.tier.job.batch-check`), 'standard');
  assert.equal(val(db, `${OC}.reasoning_budget.lektorat`), undefined);
  assert.equal(val(db, `${OC}.think.tier.max`), undefined, 'Komplett bleibt auf dem Default «off»');
  assert.equal(val(db, `${OC}.tier.job.book-chat`), undefined, 'ohne Buch-Chat-Satz kein Umhängen');
});

test('Migration 0379: Buch-Chat-Satz → Stufe «leicht», Buch-Chat umgehängt', () => {
  const db = freshDb();
  put(db, `${OC}.model.bookchat`, 'qwen-tools');
  put(db, `${OC}.max_tokens_out.bookchat`, 8000);
  migration().up(db);
  assert.equal(val(db, `${OC}.model.tier.light`), 'qwen-tools');
  assert.equal(val(db, `${OC}.max_tokens_out.tier.light`), 8000);
  assert.equal(val(db, `${OC}.tier.job.book-chat`), 'light');
  assert.equal(val(db, `${OC}.model.bookchat`), undefined);
});

test('Migration 0379: leere Alt-Werte legen nichts an; ai_profiles bekommt tiers_json', () => {
  const db = freshDb();
  put(db, `${OC}.model.komplett`, '');
  put(db, `${OC}.reasoning_budget.lektorat`, 0);
  put(db, `${OC}.think.komplett`, 'off');
  migration().up(db);
  assert.equal(val(db, `${OC}.model.tier.max`), undefined);
  assert.equal(val(db, `${OC}.think.tier.max`), undefined, '«off» ist der Default der Stufe');
  assert.equal(val(db, `${OC}.tier.job.check`), undefined);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM app_settings WHERE key LIKE ?').get(`${OC}.%`).n, 0);
  const cols = db.prepare('PRAGMA table_info(ai_profiles)').all().map(c => c.name);
  assert.ok(cols.includes('tiers_json'));
  migration().up(db);  // idempotent
});
