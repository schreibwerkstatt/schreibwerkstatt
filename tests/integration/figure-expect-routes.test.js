'use strict';
// Integration: Vorbedingung «noch dieselbe Figur» (routes/figure-expect.js) an den
// Schreibrouten der Figurenkarte — PATCH Steckbrief (routes/figures.js), Schulweg
// (routes/figures-schulweg.js), Berufsweg/Hobbys (routes/figures-stationen.js).
//
// Die Komplettanalyse vergibt `fig_id` bei jedem Lauf neu, die Zeile `figures.id`
// bleibt. Ein vor dem Lauf geöffnetes Formular schickt danach eine fig_id, die eine
// andere Figur bezeichnet. Mit `expect_id` (= `row_id` aus GET) antwortet der Server
// 409 FIGURE_CHANGED und schreibt nichts; ohne `expect_id` gilt die fig_id wie
// bisher. Ausserdem: ausgemusterte (stale) Figuren sind kein Schreibziel von
// Schulweg und Stationen — ihre Lesepfade zeigen sie nicht.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const ME = 'expect-autor@test.dev';
const BOOK = 9541;
const NOW = '2026-01-01T00:00:00.000Z';

let db; let srv; let annaRow; let beatRow;

test.before(async () => {
  bootstrap();
  db = require('../../db/schema').db;
  db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(ME);
  seedBook({ id: BOOK, name: 'Der Amoklauf', user: ME, role: 'owner', owner: ME, now: NOW });
  srv = await startApp({ user: ME, mount: (app) => {
    app.use('/figures', require('../../routes/figures-schulweg'));
    app.use('/figures', require('../../routes/figures-stationen'));
    app.use('/figures', require('../../routes/figures'));
  } });
  const ins = db.prepare(`INSERT INTO figures (book_id, user_email, fig_id, name, beruf, stale, sort_order, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 0, ?)`);
  annaRow = Number(ins.run(BOOK, ME, 'fig_1', 'Anna Berg', 'Köchin', 0, NOW).lastInsertRowid);
  beatRow = Number(ins.run(BOOK, ME, 'fig_2', 'Beat Keller', 'Mechaniker', 0, NOW).lastInsertRowid);
  ins.run(BOOK, ME, 'fig_9', 'Alte Figur', null, 1, NOW);
});

test.after(() => srv.close());

// Wie ein Analyse-Lauf: Anna und Beat tauschen ihre fig_id, die Zeilen bleiben.
function swapFigIds() {
  const set = db.prepare('UPDATE figures SET fig_id = ? WHERE id = ?');
  const get = db.prepare('SELECT fig_id FROM figures WHERE id = ?');
  db.transaction(() => {
    const a = get.get(annaRow).fig_id, b = get.get(beatRow).fig_id;
    set.run('fig_tmp', annaRow);
    set.run(a, beatRow);
    set.run(b, annaRow);
  })();
}
const beruf = (row) => db.prepare('SELECT beruf FROM figures WHERE id = ?').get(row).beruf;

test('GET liefert je Figur die Zeilen-ID als row_id', async () => {
  const r = await srv.api('GET', `/figures/${BOOK}`);
  assert.equal(r.status, 200);
  const byId = Object.fromEntries(r.json.figuren.map(f => [f.id, f.row_id]));
  assert.equal(byId.fig_1, annaRow);
  assert.equal(byId.fig_2, beatRow);
});

test('PATCH: expect_id passt → geschrieben; ungültig → 400', async () => {
  const ok = await srv.api('PATCH', `/figures/${BOOK}/fig_1`, { fields: { beruf: 'Ärztin' }, expect_id: annaRow });
  assert.equal(ok.status, 200);
  assert.equal(beruf(annaRow), 'Ärztin');
  const bad = await srv.api('PATCH', `/figures/${BOOK}/fig_1`, { fields: { beruf: 'x' }, expect_id: 'abc' });
  assert.equal(bad.status, 400);
  assert.equal(beruf(annaRow), 'Ärztin');
});

test('nach neuer fig_id-Vergabe: 409 FIGURE_CHANGED an PATCH, Schulweg und Stationen — nichts geschrieben', async () => {
  swapFigIds();
  try {
    // Das Formular war für Anna (Zeile annaRow, damals fig_1) offen; fig_1 ist jetzt Beat.
    const patch = await srv.api('PATCH', `/figures/${BOOK}/fig_1`, { fields: { beruf: 'Pilotin' }, expect_id: annaRow });
    assert.equal(patch.status, 409);
    assert.equal(patch.json.error_code, 'FIGURE_CHANGED');
    assert.equal(beruf(beatRow), 'Mechaniker', 'Beat unverändert');
    assert.equal(beruf(annaRow), 'Ärztin', 'Anna unverändert');

    const sw = await srv.api('PUT', `/figures/${BOOK}/schulwege/fig_1?expect_id=${annaRow}`, { weg: null });
    assert.equal(sw.status, 409);
    assert.equal(sw.json.error_code, 'FIGURE_CHANGED');
    const swDel = await srv.api('DELETE', `/figures/${BOOK}/schulwege/fig_1/vorschlag?expect_id=${annaRow}`);
    assert.equal(swDel.status, 409);

    const st = await srv.api('POST', `/figures/${BOOK}/stationen/hobbys/fig_1?expect_id=${annaRow}`, { hobby: 'Schach' });
    assert.equal(st.status, 409);
    assert.equal(st.json.error_code, 'FIGURE_CHANGED');
    const n = db.prepare('SELECT COUNT(*) AS n FROM figure_hobbies WHERE figure_id IN (?, ?)').get(annaRow, beatRow).n;
    assert.equal(n, 0, 'keine Station angelegt');

    // Mit der richtigen Zeile (Anna heisst jetzt fig_2) geht es.
    const st2 = await srv.api('POST', `/figures/${BOOK}/stationen/hobbys/fig_2?expect_id=${annaRow}`, { hobby: 'Schach' });
    assert.equal(st2.status, 200);
    assert.equal(db.prepare('SELECT figure_id FROM figure_hobbies WHERE id = ?').get(st2.json.station.id).figure_id, annaRow);
    const swOk = await srv.api('DELETE', `/figures/${BOOK}/schulwege/fig_2/vorschlag?expect_id=${annaRow}`);
    assert.equal(swOk.status, 200);
  } finally {
    swapFigIds();
  }
});

test('ohne expect_id gilt die fig_id wie bisher', async () => {
  const r = await srv.api('PATCH', `/figures/${BOOK}/fig_2`, { fields: { beruf: 'Schlosser' } });
  assert.equal(r.status, 200);
  assert.equal(beruf(beatRow), 'Schlosser');
});

test('ausgemusterte Figur ist kein Schreibziel von Schulweg und Stationen', async () => {
  const sw = await srv.api('DELETE', `/figures/${BOOK}/schulwege/fig_9/vorschlag`);
  assert.equal(sw.status, 404);
  assert.equal(sw.json.error_code, 'FIGURE_NOT_FOUND');
  const st = await srv.api('POST', `/figures/${BOOK}/stationen/hobbys/fig_9`, { hobby: 'Schach' });
  assert.equal(st.status, 404);
  assert.equal(st.json.error_code, 'FIGURE_NOT_FOUND');
});

test('Katalog-PUT: row_id je Figur als Vorbedingung — nach neuer fig_id-Vergabe 409, nichts geschrieben', async () => {
  const stand = (await srv.api('GET', `/figures/${BOOK}`)).json.figuren;
  // Das Formular editiert Anna (fig_1) — danach vergibt ein Lauf die fig_ids neu.
  const body = stand.map(f => (f.id === 'fig_1' ? { ...f, beruf: 'Richterin' } : f));
  swapFigIds();
  try {
    const r = await srv.api('PUT', `/figures/${BOOK}`, { figuren: body });
    assert.equal(r.status, 409);
    assert.equal(r.json.error_code, 'FIGURE_CHANGED');
    assert.notEqual(beruf(beatRow), 'Richterin', 'Beat nicht überschrieben');
    assert.notEqual(beruf(annaRow), 'Richterin');
    // Ohne row_id gilt die fig_id wie bisher (ältere Clients): der Save geht durch.
    const ohne = (await srv.api('GET', `/figures/${BOOK}`)).json.figuren.map(({ row_id: _r, ...f }) => f);
    assert.equal((await srv.api('PUT', `/figures/${BOOK}`, { figuren: ohne })).status, 200);
  } finally {
    swapFigIds();
  }
  // Passende row_id: der Save geht durch.
  const frisch = (await srv.api('GET', `/figures/${BOOK}`)).json.figuren;
  const ok = await srv.api('PUT', `/figures/${BOOK}`, { figuren: frisch.map(f => (f.row_id === annaRow ? { ...f, beruf: 'Richterin' } : f)) });
  assert.equal(ok.status, 200);
  assert.equal(beruf(annaRow), 'Richterin');
});

test('Katalog-PUT: row_id einer Zeile, die unter neuer fig_id weiterlebt → 409; gelöschte Zeile → neu angelegt', async () => {
  const stand = (await srv.api('GET', `/figures/${BOOK}`)).json.figuren;
  const anna = stand.find(f => f.row_id === annaRow);
  // Lauf parkt Anna unter einer neuen fig_id; ihre alte fig_id ist frei.
  const alt = anna.id;
  db.prepare('UPDATE figures SET fig_id = ? WHERE id = ?').run('fig_neu', annaRow);
  try {
    const r = await srv.api('PUT', `/figures/${BOOK}`, { figuren: stand });
    assert.equal(r.status, 409);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM figures WHERE id = ?').get(annaRow).n, 1, 'Anna nicht gelöscht');
  } finally {
    db.prepare('UPDATE figures SET fig_id = ? WHERE id = ?').run(alt, annaRow);
  }
  // Eine Figur, deren Zeile gelöscht ist, stellt der PUT wieder her (Snapshot-Restore).
  const ins = db.prepare(`INSERT INTO figures (book_id, user_email, fig_id, name, stale, sort_order, updated_at)
    VALUES (?, ?, 'fig_weg', 'Weg', 0, 0, ?)`).run(BOOK, ME, NOW).lastInsertRowid;
  const mitWeg = (await srv.api('GET', `/figures/${BOOK}`)).json.figuren;
  db.prepare('DELETE FROM figures WHERE id = ?').run(ins);
  assert.equal((await srv.api('PUT', `/figures/${BOOK}`, { figuren: mitWeg })).status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM figures WHERE book_id = ? AND fig_id = 'fig_weg'").get(BOOK).n, 1);
});
