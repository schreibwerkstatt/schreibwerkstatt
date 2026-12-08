'use strict';
// Modellstufen für openai-compat (routes/jobs/shared/model-tier.js): die bisherigen
// Job-Overrides wandern in Stufen, die Alt-Keys fallen weg.
//   - Komplett-Satz `ai.openai-compat.{model,context_window,max_tokens_out,timeout_ms,think}.komplett`
//     → Stufe «max», auf der die Komplett-Familie vorbelegt läuft (lib/ai/job-tiers.js).
//     `think.komplett = 'off'` ist dort der Default und braucht keine Zeile.
//   - Buch-Chat-Satz `….bookchat` → Stufe «leicht», `book-chat` dorthin umgehängt (nur wenn
//     ein Wert gesetzt war; vorbelegt läuft kein openai-compat-Job auf «leicht»).
//   - Denkbudget des Lektorats `reasoning_budget.lektorat` > 0 → Stufe «standard»,
//     `check` und `batch-check` dorthin umgehängt (vorbelegt läuft dort kein Job).
// Ein schon gesetzter Stufen-Key gewinnt (INSERT OR IGNORE). Dazu bekommt `ai_profiles`
// die Spalte `tiers_json` (Stufen-Werte eines Profils, db/ai-profiles.js).
const OC = 'ai.openai-compat';

function isEmpty(v) {
  return v === null || v === undefined || v === '' || v === 0;
}

module.exports = {
  version: 379,
  up(db) {
    const cols = new Set(db.prepare('PRAGMA table_info(ai_profiles)').all().map(c => c.name));
    if (cols.size && !cols.has('tiers_json')) db.exec('ALTER TABLE ai_profiles ADD COLUMN tiers_json TEXT');

    const hasSettings = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'app_settings'").get();
    if (!hasSettings) return;
    const get = db.prepare('SELECT value_json, updated_at, updated_by FROM app_settings WHERE key = ?');
    const insert = db.prepare(
      `INSERT OR IGNORE INTO app_settings (key, value_json, encrypted, updated_at, updated_by)
       VALUES (?, ?, 0, ?, ?)`
    );
    const del = db.prepare('DELETE FROM app_settings WHERE key = ?');
    const read = (key) => {
      const row = get.get(key);
      if (!row) return null;
      let value;
      try { value = JSON.parse(row.value_json); } catch { value = null; }
      return { ...row, value };
    };

    // Alt-Key → Stufen-Key; Rückgabe: true, wenn ein Wert übernommen wurde.
    const move = (oldKey, newKey, keep = v => !isEmpty(v)) => {
      const row = read(oldKey);
      if (!row) return false;
      del.run(oldKey);
      if (!keep(row.value)) return false;
      insert.run(newKey, JSON.stringify(row.value), row.updated_at, row.updated_by);
      return true;
    };
    const assign = (jobType, tier, src) => {
      insert.run(`${OC}.tier.job.${jobType}`, JSON.stringify(tier), src?.updated_at || null, src?.updated_by || null);
    };

    for (const f of ['model', 'context_window', 'max_tokens_out', 'timeout_ms']) {
      move(`${OC}.${f}.komplett`, `${OC}.${f}.tier.max`);
    }
    move(`${OC}.think.komplett`, `${OC}.think.tier.max`, v => v === 'on' || v === 'inherit');

    let bookchat = null;
    for (const f of ['model', 'context_window', 'max_tokens_out', 'timeout_ms']) {
      const row = read(`${OC}.${f}.bookchat`);
      if (move(`${OC}.${f}.bookchat`, `${OC}.${f}.tier.light`)) bookchat = row;
    }
    if (bookchat) assign('book-chat', 'light', bookchat);

    const lekt = read(`${OC}.reasoning_budget.lektorat`);
    if (move(`${OC}.reasoning_budget.lektorat`, `${OC}.reasoning_budget.tier.standard`)) {
      assign('check', 'standard', lekt);
      assign('batch-check', 'standard', lekt);
    }
  },
};
