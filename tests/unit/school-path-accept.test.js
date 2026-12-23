'use strict';
// Schulweg-Vorschlag übernehmen (db/figure-school-paths.js#acceptSchoolPathVorschlag):
// Felder setzen und Vorschlag leeren sind EIN Schreibvorgang. Scheitert das Leeren,
// bleibt auch der übernommene Weg nicht stehen — sonst stünde der Vorschlag als
// offen da, obwohl er schon in den Feldern steckt.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('school-path-accept');
delete process.env.ADMIN_EMAIL;

require('../../db/migrations');
const { db } = require('../../db/connection');
const sp = require('../../db/figure-school-paths');

const U = 'schule@x.ch';
const NOW = new Date().toISOString();
let figId;

test.before(() => {
  db.prepare('INSERT OR IGNORE INTO app_users (email, display_name) VALUES (?, ?)').run(U, U);
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)')
    .run(7701, 'Buch', NOW, NOW, U);
  figId = Number(db.prepare('INSERT INTO figures (book_id, fig_id, name, updated_at, user_email) VALUES (?, ?, ?, ?, ?)')
    .run(7701, 'fig_1', 'Anna', NOW, U).lastInsertRowid);
});

const seed = () => {
  sp.setSchoolPath(figId, { weg: 'sek', einschulung_jahr: 1990, repetitionen: [] }, 'autor');
  sp.setSchoolPathJobErgebnis(figId, { vorschlag: { weg: 'gym' } });
};

test('übernehmen: Felder gesetzt (source ki), Vorschlag geleert', () => {
  seed();
  const r = sp.acceptSchoolPathVorschlag(figId, { weg: 'gym', einschulung_jahr: 1991, repetitionen: [] });
  assert.equal(r.weg, 'gym');
  assert.equal(r.source, 'ki');
  assert.equal(r.vorschlag, null);
});

test('scheitert das Leeren des Vorschlags, bleibt auch der Weg beim alten Stand', () => {
  seed();
  db.exec(`CREATE TEMP TRIGGER sp_fail BEFORE UPDATE OF vorschlag_json ON figure_school_paths
    WHEN NEW.vorschlag_json IS NULL BEGIN SELECT RAISE(ABORT, 'simulierter Fehler'); END`);
  try {
    assert.throws(() => sp.acceptSchoolPathVorschlag(figId, { weg: 'gym', einschulung_jahr: 1991, repetitionen: [] }), /simulierter Fehler/);
  } finally {
    db.exec('DROP TRIGGER sp_fail');
  }
  const cur = sp.getSchoolPath(figId);
  assert.equal(cur.weg, 'sek', 'Weg nicht halb übernommen');
  assert.equal(cur.source, 'autor');
  assert.deepEqual(cur.vorschlag, { weg: 'gym' });
});
