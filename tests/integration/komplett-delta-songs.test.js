'use strict';
// Integration: Songs im Delta-Lauf (db/komplett-delta-songs.js, routes/jobs/komplett/delta-songs.js).
//
// Ergänzen darf das Modell, entfernen nur die Textregel: der Titel stand in der früheren
// Fassung und steht heute nirgends mehr. Im Zweifel bleibt ein Song stehen.
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap, waitForJob } = require('./_helpers/setup');

let ctx;
test.before(() => { ctx = bootstrap(); });
test.after(() => { ctx.cleanup(); });

const U = 'tester@test.dev', U2 = 'zweite@test.dev', B = 96, ALT = '2026-01-01T00:00:00.000Z', LAUF = '2026-02-01T00:00:00.000Z';
const TEXT = 'Anna ging weiter durch das Land, und niemand sah ihr nach. ';
const db = () => ctx.dbSchema.db;
const all = (sql, ...a) => db().prepare(sql).all(...a);

function seedBook(texts = {}, { len = 1 } = {}) {
  const ids = [9601, 9602, 9603];
  ctx.dbSeed.setBook({
    chapters: [{ id: 9691, book_id: B, name: 'Teil 1' }, { id: 9692, book_id: B, name: 'Teil 2' }],
    pages: ids.map((id, i) => ({ id, book_id: B, chapter_id: i < 2 ? 9691 : 9692, name: `S${i + 1}`, updated_at: ALT })),
    pageBodies: Object.fromEntries(ids.map(id => [id, `<p>${TEXT.repeat(len)}${texts[id] || ''}</p>`])),
  });
}
function song(id, titel, interpret, chapters, user = U) {
  db().prepare('INSERT INTO songs (id, book_id, user_email, song_uid, titel, interpret, sort_order, updated_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(id, B, user, `song_${id}`, titel, interpret, id, ALT);
  for (const c of chapters) db().prepare('INSERT INTO song_chapters (song_id, chapter_id, haeufigkeit) VALUES (?,?,1)').run(id, c);
}

test.beforeEach(() => {
  ctx.mockAi.reset();
  ctx.dbSeed.reset();
  for (const t of ['world_facts', 'figure_scenes', 'figures', 'songs', 'zeitstrahl_events', 'page_revisions']) db().prepare(`DELETE FROM ${t} WHERE book_id = ?`).run(B);
  db().prepare('DELETE FROM job_runs').run();
  db().prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(U2);
  seedBook();
  const fig = db().prepare('INSERT INTO figures (id, book_id, fig_id, name, user_email, updated_at, ki_name, sort_order) VALUES (?,?,?,?,?,?,?,?)');
  fig.run(9601, B, 'fig_1', 'Anna', U, ALT, 'Anna', 0);
  fig.run(9602, B, 'fig_2', 'Bert', U, ALT, 'Bert', 1);
});

const isDelta = (e) => ['neu', 'geaendert', 'weg'].every(k => e.schemaKeys.includes(k));
const answer = (o = {}) => ({
  neu: { figuren: [], orte: [], songs: [], szenen: [], ereignisse: [], fakten: [], beziehungen: [], ...o.neu },
  geaendert: { figuren: [], orte: [], szenen: [], ereignisse: [], fakten: [], beziehungen: [] }, weg: [], songs_im_text: o.imText || [],
});
const neuSong = (titel, interpret, o = {}) => ({ id: 'song_1', titel, interpret, art: 'song', genre: '', kontext_typ: 'hört', beschreibung: '', stimmung: '', erste_erwaehnung: '', kapitel: [], figuren_namen: [], ...o });

/** `vorher` gelesen und analysiert (mit Revision und Laufeintrag), dann `nachher`. */
async function lauf(vorher, nachher, raw, { revision = true, opts, status } = {}) {
  const { detectTextChanges, snapshotTextState } = require('../../routes/jobs/komplett/textstand');
  const { savePageStates } = require('../../db/komplett-page-state');
  seedBook(vorher, opts);
  savePageStates(U, { clean: snapshotTextState((await detectTextChanges(B, U)).contents) });
  db().prepare("INSERT INTO job_runs (job_id, type, book_id, user_email, status, queued_at, started_at, ended_at) VALUES ('vorlauf-songs', 'komplett-analyse', ?, ?, 'done', ?, ?, ?)")
    .run(B, U, LAUF, LAUF, LAUF);
  if (revision) for (const id of [9601, 9602, 9603]) {
    db().prepare("INSERT INTO page_revisions (page_id, book_id, body_html, chars, source, created_at) VALUES (?, ?, ?, 1, 'main', ?)")
      .run(id, B, `<p>${TEXT.repeat(opts?.len || 1)}${vorher[id] || ''}</p>`, ALT);
  }
  seedBook(nachher, opts);
  if (typeof raw === 'function') raw(); else ctx.mockAi.on(isDelta, raw);
  return deltaLauf(status);
}
async function deltaLauf(status = 'done') {
  const shared = require('../../routes/jobs/shared');
  const { runKomplettDeltaJob } = require('../../routes/jobs/komplett/job-delta');
  const jobId = shared.createJob('komplett-delta', B, U, 'job.label.komplettDelta');
  shared.enqueueJob(jobId, () => runKomplettDeltaJob(jobId, B, 'Buch', U, {}));
  const job = await waitForJob(shared, jobId);
  assert.equal(job.status, status, job.error);
  return job;
}
const songs = (user = U) => all('SELECT id, titel, interpret FROM songs WHERE book_id = ? AND user_email = ? ORDER BY id', B, user).map(s => [s.id, s.titel, s.interpret]);
const kapitel = (id) => all('SELECT chapter_id c FROM song_chapters WHERE song_id = ? ORDER BY 1', id).map(r => r.c);
const figuren = (id) => all('SELECT figure_id f, kontext_typ r FROM song_figures WHERE song_id = ? ORDER BY 1', id).map(r => [r.f, r.r]);

test('bekannter Song taucht in weiterem Kapitel auf: Kapitel und Figur kommen dazu, Bestehendes bleibt', async () => {
  song(9601, 'Yesterday', 'The Beatles', [9691]);
  db().prepare("INSERT INTO song_figures (song_id, figure_id, kontext_typ) VALUES (9601, 9601, 'singt')").run();
  const job = await lauf({ 9601: 'Yesterday lief.' }, { 9601: 'Yesterday lief.', 9603: 'Bert hört Yesterday.' },
    answer({ imText: [{ id: 'M9601', abschnitt: 'A9603', figuren: [{ id: 'K9602', rolle: 'hört' }, { id: 'K9601', rolle: 'erwähnt' }] }] }));
  assert.match(ctx.mockAi.log.find(isDelta).prompt, /M9601 Yesterday \(The Beatles\)/);
  assert.deepEqual(kapitel(9601), [9691, 9692]);
  assert.deepEqual(figuren(9601), [[9601, 'singt'], [9602, 'hört']]);
  assert.equal(job.result.delta.geaendert, 1);
});

test('unbekannte Kennung, fremder Abschnitt und Song eines anderen Users: nichts geschrieben', async () => {
  song(9601, 'Yesterday', 'The Beatles', [9691]);
  song(9602, 'Help', 'The Beatles', [9691], U2);
  await lauf({}, { 9603: 'Neu.' }, answer({ imText: [
    { id: 'M9602', abschnitt: 'A9603', figuren: [] }, { id: 'M777', abschnitt: 'A9603', figuren: [] }, { id: 'M9601', abschnitt: 'A9602', figuren: [] },
  ] }));
  assert.deepEqual([kapitel(9601), kapitel(9602)], [[9691], [9691]]);
});

test('Interpret nur auf einer Seite: derselbe Song, der Interpret wird nachgetragen', async () => {
  song(9601, 'Nowhere Man', null, [9691]);
  await lauf({}, { 9603: 'Nowhere Man von den Beatles.' }, answer({ neu: { songs: [neuSong('Nowhere Man', 'The Beatles')] } }));
  assert.deepEqual(songs(), [[9601, 'Nowhere Man', 'The Beatles']]);
});

test('Interpret nur auf einer Seite, aber zwei Kandidaten: nichts zusammengelegt', async () => {
  song(9601, 'Hurt', 'Nine Inch Nails', [9691]);
  song(9602, 'Hurt', 'Johnny Cash', [9691]);
  await lauf({}, { 9603: 'Hurt lief.' }, answer({ neu: { songs: [neuSong('Hurt', '')] } }));
  assert.equal(songs().length, 3);
});

test('bekannter Song als «neu» gemeldet: kein Doppel, aber sein Kapitel kommt dazu', async () => {
  song(9601, 'Yesterday', 'The Beatles', [9691]);
  await lauf({}, { 9603: 'Yesterday lief.' }, answer({ neu: { songs: [neuSong('Yesterday', 'Beatles', { kapitel: [{ name: 'Teil 2', haeufigkeit: 1 }] })] } }));
  assert.equal(songs().length, 1);
  assert.deepEqual(kapitel(9601), [9691, 9692]);
});

test('Titel aus dem Text gestrichen: Song weg, der eines anderen Users bleibt', async () => {
  song(9601, 'Yesterday', 'The Beatles', [9691]);
  song(9602, 'Yesterday', 'The Beatles', [9691], U2);
  const job = await lauf({ 9601: 'Da lief «Yesterday» im Radio.' }, { 9601: 'Da lief nichts.' }, answer());
  assert.deepEqual(songs(), []);
  assert.equal(songs(U2).length, 1);
  assert.equal(job.result.delta.weg, 1);
});

test('nur in einem von zwei Kapiteln gestrichen: der Song bleibt im anderen', async () => {
  song(9601, 'Yesterday', 'The Beatles', [9691, 9692]);
  await lauf({ 9601: 'Yesterday.', 9603: 'Yesterday.' }, { 9603: 'Yesterday.' }, answer());
  assert.deepEqual(kapitel(9601), [9692]);
});

test('im selben Kapitel steht der Titel noch in einem anderen Abschnitt: nichts ändert sich', async () => {
  song(9601, 'Yesterday', 'The Beatles', [9691]);
  await lauf({ 9601: 'Yesterday.', 9602: 'Yesterday.' }, { 9602: 'Yesterday.' }, answer());
  assert.deepEqual(kapitel(9601), [9691]);
});

test('bleibt stehen: umschriebener Titel, fehlende frühere Fassung, Titel neu geschrieben, Titel als Wortteil', async () => {
  const f = [
    // Der Titel stand nie wörtlich im Text.
    [['Rap über die erste Liebe', 'Leonard'], { 9601: 'Leonard rappt.' }, { 9601: 'Leonard schweigt.' }, answer(), {}],
    // Keine Revision: was früher dastand, ist unbekannt.
    [['Yesterday', 'The Beatles'], { 9601: 'Yesterday.' }, { 9601: 'Nichts.' }, answer(), { revision: false }],
    // Andere Schreibweise: das Modell erkennt ihn wieder.
    [['Rockafeller Skank', 'Fatboy Slim'], { 9601: 'Rockafeller Skank.' }, { 9601: 'Rockafella Skank.' },
      answer({ imText: [{ id: 'M9601', abschnitt: 'A9601', figuren: [] }] }), {}],
    // «Air» stand früher nur in «Airline».
    [['Air', 'Air'], { 9601: 'Die Airline.' }, { 9601: 'Nichts.' }, answer(), {}],
  ];
  for (const [[titel, interpret], vorher, nachher, raw, o] of f) {
    ctx.mockAi.reset();
    db().prepare('DELETE FROM songs WHERE book_id = ?').run(B);
    db().prepare('DELETE FROM job_runs').run();
    db().prepare('DELETE FROM page_revisions WHERE book_id = ?').run(B);
    song(9601, titel, interpret, [9691]);
    await lauf(vorher, nachher, raw, o);
    assert.deepEqual([titel, songs().length, kapitel(9601)], [titel, 1, [9691]]);
  }
});

test('die Antwort nennt keine Songs im Text: ergänzt und entfernt wird nichts', async () => {
  song(9601, 'Yesterday', 'The Beatles', [9691]);
  const raw = answer();
  delete raw.songs_im_text;
  await lauf({ 9601: 'Yesterday.' }, { 9601: 'Nichts.' }, raw);
  assert.equal(songs().length, 1);
});

test('ausgefallener Block: seine Songs bleiben', async () => {
  song(9601, 'Yesterday', 'The Beatles', [9691]);
  song(9602, 'Help', 'The Beatles', [9692]);
  // Zwei Blöcke (je ~60K Zeichen), der erste fällt aus.
  await lauf({ 9601: 'Yesterday.', 9603: 'Help.' }, { 9601: 'Nichts.', 9603: 'Nichts.' }, () => {
    ctx.mockAi.on((e) => isDelta(e) && e.prompt.includes('id="A9601"'), { neu: {} });
    ctx.mockAi.on(isDelta, answer());
  }, { opts: { len: 1050 } });
  assert.deepEqual(songs().map(s => s[1]), ['Yesterday']);
});

test('Lauf scheitert nach dem ersten Block: der gestrichene Song des gespeicherten Abschnitts fällt trotzdem', async () => {
  song(9601, 'Yesterday', 'The Beatles', [9691]);
  song(9602, 'Help', 'The Beatles', [9692]);
  // Zwei Blöcke; der zweite Call scheitert hart (Netz), der Lauf endet als Fehler.
  await lauf({ 9601: 'Yesterday.', 9603: 'Help.' }, { 9601: 'Nichts.', 9603: 'Nichts.' }, () => {
    ctx.mockAi.on((e) => isDelta(e) && e.prompt.includes('id="A9603"'), () => { throw new Error('netz weg'); });
    ctx.mockAi.on(isDelta, answer());
  }, { opts: { len: 1050 }, status: 'error' });
  // 9601 gilt als gelesen: der nächste Lauf vergliche ihn nicht mehr.
  assert.deepEqual(songs().map(s => s[1]), ['Help']);
});

/** Der Autor speichert Abschnitt 9601 jetzt (nach dem letzten Lauf). */
const gespeichert = (html) => db().prepare("INSERT INTO page_revisions (page_id, book_id, body_html, chars, source, created_at) VALUES (9601, ?, ?, 1, 'main', ?)")
  .run(B, html, new Date().toISOString());

test('ausgefallener Block: der nächste Lauf vergleicht mit der gelesenen Fassung und entfernt den Song', async () => {
  song(9601, 'Yesterday', 'The Beatles', [9691]);
  await lauf({ 9601: 'Yesterday.', 9603: 'Help.' }, { 9601: 'Nichts.', 9603: 'Nichts.' }, () => {
    gespeichert(`<p>${TEXT.repeat(1050)}Nichts.</p>`);
    ctx.mockAi.on((e) => isDelta(e) && e.prompt.includes('id="A9601"'), { neu: {} });
    ctx.mockAi.on(isDelta, answer());
  }, { opts: { len: 1050 } });
  assert.equal(songs().length, 1, 'der Block fiel aus');
  ctx.mockAi.reset();
  ctx.mockAi.on(isDelta, answer());
  await deltaLauf();
  assert.deepEqual(songs(), []);
});

test('während des letzten Laufs gespeichert: es zählt, was er gelesen hat', async () => {
  // Der Stand fällt erst am Laufende; die Fassung von unterwegs hat der Lauf nicht gesehen.
  song(9601, 'Yesterday', 'The Beatles', [9691]);
  await lauf({ 9601: 'Yesterday.' }, { 9601: 'Nichts.' }, () => {
    gespeichert(`<p>${TEXT}Nichts.</p>`);
    db().prepare('UPDATE komplett_page_state SET analysed_at = ? WHERE page_id = 9601').run('2099-01-01T00:00:00.000Z');
    ctx.mockAi.on(isDelta, answer());
  });
  assert.deepEqual(songs(), []);
});
