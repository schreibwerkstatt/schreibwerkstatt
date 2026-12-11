'use strict';
// Lektorat-Qualitaet im Admin-Usage: Entscheide je Lauf (lib/lektorat-findings.js
// #runDecisions) und die Monats-/Modell-Aggregation (db/lektorat-quality.js).

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('lektorat-quality');

require('../../db/migrations');
const { db } = require('../../db/connection');
const appUsers = require('../../db/app-users');
const { runDecisions } = require('../../lib/lektorat-findings');
const lq = require('../../db/lektorat-quality');

const j = (v) => JSON.stringify(v);
const f = (typ, original) => ({ typ, original, korrektur: original + '!', erklaerung: '' });

test('runDecisions: Lauf ohne Übernahme ist nicht entschieden', () => {
  assert.equal(runDecisions({ errors_json: j([f('stil', 'a')]), applied_errors_json: null }), null);
  assert.equal(runDecisions({ errors_json: j([f('stil', 'a')]), applied_errors_json: '[]' }), null);
});

test('runDecisions: Multimenge per original — eine Annahme deckt genau einen Befund', () => {
  const out = runDecisions({
    errors_json: j([f('fuellwort', 'plötzlich'), f('fuellwort', 'plötzlich'), f('stil', 'x'), { typ: 'stil' }]),
    applied_errors_json: j([f('fuellwort', 'plötzlich')]),
  });
  assert.deepEqual(out, [
    { typ: 'fuellwort', accepted: true },
    { typ: 'fuellwort', accepted: false },
    { typ: 'stil', accepted: false },
  ]);
});

test('aggregateLektoratQuality: je Monat (App-Zeitzone), Modell und Person, Typen gezählt, Admins ausgeschlossen', () => {
  const checks = [
    // 31.10. 23:30 UTC = 1.11. in Zürich
    { checked_at: '2026-10-31T23:30:00.000Z', model: 'm1', user_email: 'a@x', errors_json: j([f('stil', 's1'), f('grammatik', 'g1')]), applied_errors_json: j([f('grammatik', 'g1')]) },
    { checked_at: '2026-11-05T10:00:00.000Z', model: 'm1', user_email: 'a@x', errors_json: j([f('stil', 's2')]), applied_errors_json: j([f('stil', 's2')]) },
    { checked_at: '2026-11-06T10:00:00.000Z', model: 'm2', user_email: 'a@x', errors_json: j([f('stil', 's3')]), applied_errors_json: j([f('stil', 's3')]) },
    { checked_at: '2026-11-07T10:00:00.000Z', model: 'm1', user_email: 'admin@x', errors_json: j([f('stil', 's4')]), applied_errors_json: j([f('stil', 's4')]) },
    { checked_at: '2026-11-08T10:00:00.000Z', model: 'm1', user_email: 'a@x', errors_json: j([f('stil', 's5')]), applied_errors_json: null },
    { checked_at: '2026-11-09T10:00:00.000Z', model: 'm1', user_email: 'b@x', errors_json: j([f('stil', 's6')]), applied_errors_json: j([f('stil', 's6')]) },
    // Konto geloescht (FK SET NULL): eigene Zeile ohne Person
    { checked_at: '2026-11-10T10:00:00.000Z', model: 'm1', user_email: null, errors_json: j([f('stil', 's7')]), applied_errors_json: j([f('stil', 's7')]) },
  ];
  const rows = lq.aggregateLektoratQuality(checks, { excludedEmails: new Set(['admin@x']), tz: 'Europe/Zurich' });
  assert.deepEqual(rows, [
    { month: '2026-11', model: 'm1', user: 'a@x', runs: 2, types: [
      { typ: 'stil', findings: 2, accepted: 1 },
      { typ: 'grammatik', findings: 1, accepted: 1 },
    ] },
    { month: '2026-11', model: 'm1', user: 'b@x', runs: 1, types: [{ typ: 'stil', findings: 1, accepted: 1 }] },
    { month: '2026-11', model: 'm1', user: null, runs: 1, types: [{ typ: 'stil', findings: 1, accepted: 1 }] },
    { month: '2026-11', model: 'm2', user: 'a@x', runs: 1, types: [{ typ: 'stil', findings: 1, accepted: 1 }] },
  ]);
});

test('lektoratQualityStats: liest page_checks im Zeitraum', () => {
  appUsers.createUser({ email: 'lq@example.com' });
  db.prepare(`INSERT INTO books (book_id, name, created_at, updated_at) VALUES (91001, 'LQ', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`).run();
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name) VALUES (91001, 91001, 'S')`).run();
  const ins = db.prepare(`INSERT INTO page_checks (page_id, book_id, checked_at, errors_json, applied_errors_json, model, saved, user_email)
                          VALUES (91001, 91001, ?, ?, ?, 'm', 1, 'lq@example.com')`);
  ins.run('2026-09-15T10:00:00.000Z', j([f('stil', 'a'), f('stil', 'b')]), j([f('stil', 'a')]));
  ins.run('2026-12-15T10:00:00.000Z', j([f('stil', 'c')]), j([f('stil', 'c')]));
  const rows = lq.lektoratQualityStats({ fromIso: '2026-09-01T00:00:00.000Z', toIso: '2026-10-01T00:00:00.000Z' });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].month, '2026-09');
  assert.equal(rows[0].user, 'lq@example.com');
  assert.deepEqual(rows[0].types, [{ typ: 'stil', findings: 2, accepted: 1 }]);
});
