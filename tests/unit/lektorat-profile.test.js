'use strict';
// Lektorat-Befund + Fehlertypen für «Meine Statistik» (lib/lektorat-profile.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { computeLektoratProfile } = require('../../lib/lektorat-profile');

const f = (typ, original) => ({ typ, original });
const check = (id, page_id, checked_at, errors, applied = null, extra = {}) => ({
  id, page_id, checked_at, error_count: errors.length, errors_json: JSON.stringify(errors),
  applied_errors_json: applied ? JSON.stringify(applied) : null, saved_at: applied ? checked_at : null, words: 500, ...extra,
});
const run = (checks) => computeLektoratProfile(checks, { cutoffIso: '2026-05-01T00:00:00.000Z', dayOf: iso => iso.slice(0, 10) });

test('übernommene Fundstellen sind nicht mehr offen', () => {
  const r = run([check(1, 1, '2026-06-01T10:00:00.000Z', [f('stil', 'a'), f('stil', 'b'), f('grammatik', 'c')], [f('stil', 'a')])]);
  assert.equal(r.pagesChecked, 1);
  assert.equal(r.reported, 3);
  assert.equal(r.open, 2);
});

test('Trend vergleicht den offenen Stand am Stichtag, spätere Übernahmen zählen dort nicht', () => {
  // Vor dem Stichtag geprüft, erst danach übernommen: damals 2 offen, heute 0.
  const applied = [{ ...f('stil', 'a'), at: '2026-06-02T00:00:00.000Z' }, { ...f('stil', 'b'), at: '2026-06-02T00:00:00.000Z' }];
  const r = run([check(1, 1, '2026-04-01T10:00:00.000Z', [f('stil', 'a'), f('stil', 'b')], applied)]);
  assert.equal(r.open, 0);
  assert.equal(r.trend, -1);
  assert.equal(r.trendPages, 1);
});

test('Fehlertypen: erneut gemeldete Fundstelle zählt einmal, Übernahme aus dem späteren Lauf gilt', () => {
  const r = run([
    check(1, 1, '2026-06-01T10:00:00.000Z', [f('stil', 'a'), f('grammatik', 'b')]),
    check(2, 1, '2026-06-05T10:00:00.000Z', [f('stil', 'a'), f('stil', 'neu')], [f('stil', 'a')]),
  ]);
  assert.deepEqual(r.types, [
    { date: '2026-06-01', typ: 'grammatik', found: 1, decided: 0, accepted: 0, first: 1 },
    { date: '2026-06-01', typ: 'stil', found: 1, decided: 1, accepted: 1, first: 1 },
    { date: '2026-06-05', typ: 'stil', found: 1, decided: 1, accepted: 0, first: 0 },
  ]);
  assert.deepEqual(r.words, [{ date: '2026-06-01', words: 500 }], 'Textmenge nur aus der Erstprüfung');
});

test('Lauf ohne gespeicherte Befundliste: error_count gilt als offen', () => {
  const r = run([{ id: 1, page_id: 1, checked_at: '2026-06-01T10:00:00.000Z', error_count: 4, errors_json: null }]);
  assert.deepEqual([r.open, r.reported], [4, 4]);
});
