'use strict';
// Integration: Delta-Lauf «Nur Änderungen» (routes/jobs/komplett/delta/job.js) — der Job,
// der Erkennung, Prompt und Speichern verbindet. Was hier schiefgeht, kostet Geld (zu viel
// gelesen) oder lässt den Katalog still veralten (Ausfall gilt als analysiert).
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap, waitForJob } = require('./_helpers/setup');

let ctx;
test.before(() => { ctx = bootstrap(); });
test.after(() => { ctx.cleanup(); });

const U = 'tester@test.dev', B = 93, T = '2026-01-01T00:00:00.000Z';
const TEXT = 'Anna ging weiter durch das Land, und niemand sah ihr nach. ';
const db = () => ctx.dbSchema.db;
const M = () => ({
  ...require('../../routes/jobs/komplett/textstand'),
  ...require('../../db/komplett-page-state'),
});

function seedBook(texts = {}, { len = 1 } = {}) {
  const ids = [1, 2, 3, 4].map(i => 9300 + i);
  ctx.dbSeed.setBook({
    chapters: [{ id: 9391, book_id: B, name: 'Teil 1' }, { id: 9392, book_id: B, name: 'Teil 2' }],
    pages: ids.map((id, i) => ({ id, book_id: B, chapter_id: i < 2 ? 9391 : 9392, name: `S${i + 1}`, updated_at: T })),
    pageBodies: Object.fromEntries(ids.map(id => [id, `<p>${TEXT.repeat(len)}${texts[id] || ''}</p>`])),
  });
}

test.beforeEach(async () => {
  ctx.mockAi.reset();
  ctx.dbSeed.reset();
  for (const t of ['world_facts', 'figure_scenes', 'figures', 'zeitstrahl_events', 'job_runs']) {
    db().prepare(`DELETE FROM ${t} WHERE book_id = ?`).run(B);
  }
  seedBook();
  const d = db();
  d.prepare('INSERT INTO figures (id, book_id, fig_id, name, user_email, updated_at, ki_name, sort_order) VALUES (?,?,?,?,?,?,?,?)').run(9301, B, 'fig_1', 'Anna', U, T, 'Anna', 0);
  for (let i = 1; i <= 4; i++) {
    d.prepare('INSERT INTO figure_scenes (id, book_id, user_email, titel, wertung, kommentar, sort_order, chapter_id, page_id, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(9300 + i, B, U, `Szene ${i}`, 'mittel', 'Ok.', i, i < 3 ? 9391 : 9392, 9300 + i, T);
  }
});

const isDelta = (e) => ['neu', 'geaendert', 'weg'].every(k => e.schemaKeys.includes(k));
const answer = (o = {}) => ({
  neu: { figuren: [], orte: [], songs: [], szenen: [], ereignisse: [], fakten: [], beziehungen: [], ...o.neu },
  geaendert: { figuren: [], orte: [], szenen: [], ereignisse: [], fakten: [], beziehungen: [], ...o.geaendert },
  weg: o.weg || [],
});
const event = (abschnitt, ereignis, figuren) => ({
  abschnitt, ereignis, typ: 'persoenlich', subtyp: 'sonstiges', datum: '1999', datum_label: '1999', datum_year: 1999,
  figuren: figuren.map(id => ({ id, bedeutung: '' })),
});
const figur = (id, name) => ({
  id, name, kurzname: name, typ: 'nebenfigur', beschreibung: 'Neu.', praesenz: 'episodisch', kapitel: [], beziehungen: [], eigenschaften: [], schluesselzitate: [],
});

/** Textstand wie nach einem Volllauf, danach die Änderung. */
async function analysedThen(texts, opts) {
  seedBook({}, opts);
  M().savePageStates(U, { clean: M().snapshotTextState((await M().detectTextChanges(B, U)).contents) });
  seedBook(texts, opts);
}
async function run(scope) {
  const shared = require('../../routes/jobs/shared');
  const { runKomplettDeltaJob } = require('../../routes/jobs/komplett/delta/job');
  const jobId = shared.createJob('komplett-delta', B, U, 'job.label.komplettDelta');
  shared.enqueueJob(jobId, () => runKomplettDeltaJob(jobId, B, 'Buch', U, { scope }));
  return waitForJob(shared, jobId);
}
const changed = async () => (await M().detectTextChanges(B, U)).changed.map(p => p.id);
const deltaCalls = () => ctx.mockAi.log.filter(isDelta);

test('liest nur den geänderten Abschnitt, speichert, baut den Zeitstrahl neu auf', async () => {
  await analysedThen({ 9302: 'Neu geschrieben.' });
  ctx.mockAi.on(isDelta, answer({
    neu: { ereignisse: [event('A9302', 'Anna zieht um', ['K9301'])] },
    weg: [{ id: 'S9302', grund: 'x' }],
  }));
  const job = await run();
  assert.equal(job.status, 'done', job.error);
  assert.equal(deltaCalls().length, 1);
  assert.match(deltaCalls()[0].prompt, /A9302/);
  assert.doesNotMatch(deltaCalls()[0].prompt, /id="A9301"/);
  assert.deepEqual(job.result.delta, { abschnitte: 1, neu: 1, geaendert: 0, weg: 1 });
  assert.deepEqual(db().prepare('SELECT ereignis FROM zeitstrahl_events WHERE book_id = ?').all(B).map(r => r.ereignis), ['Anna zieht um']);
  assert.deepEqual(db().prepare('SELECT id FROM figure_scenes WHERE book_id = ? AND stale = 0 ORDER BY id').all(B).map(r => r.id), [9301, 9303, 9304]);
  assert.deepEqual(await changed(), []);
});

test('nichts geändert: kein KI-Call, leeres Ergebnis', async () => {
  await analysedThen({});
  const job = await run();
  assert.equal(job.status, 'done', job.error);
  assert.equal(job.result.empty, true);
  assert.equal(ctx.mockAi.log.length, 0);
});

test('Prüfungen laufen nur, wenn sie gewählt sind', async () => {
  await analysedThen({ 9302: 'Neu.' });
  ctx.mockAi.on(isDelta, answer());
  assert.equal((await run()).result.pruefJobs, undefined);
});

test('nichts geändert: eine gewählte Prüfung läuft trotzdem', async () => {
  await analysedThen({});
  const job = await run({ figurAlter: true });
  assert.equal(job.result.empty, true);
  assert.deepEqual(Object.keys(job.result.pruefJobs || {}), ['figur-alter']);
  await waitForJob(require('../../routes/jobs/shared'), job.result.pruefJobs['figur-alter']);
});

test('fällt das Urteil über ähnliche Einträge aus, steht es im Ergebnis', async () => {
  const fakt = (f) => ({ abschnitt: 'A9302', kategorie: 'figur', subjekt: 'Anna', fakt: f });
  await analysedThen({ 9302: 'Neu.' });
  ctx.mockAi.on(isDelta, answer({ neu: { fakten: [
    fakt('Der Turm in Bern misst neun hohe Stockwerke.'), fakt('Neun Stockwerke misst der hohe Turm in Bern.'),
  ] } }));
  ctx.mockAi.on((e) => e.schemaKeys.includes('paare'), { irgendwas: true });
  const job = await run();
  assert.equal(job.status, 'done', job.error);
  assert.equal(ctx.mockAi.log.filter(e => e.schemaKeys.includes('paare')).length, 1);
  assert.deepEqual(job.result.warnings, [{ key: 'job.warn.entityMatchDegraded' }]);
  assert.equal(db().prepare('SELECT COUNT(*) n FROM world_facts WHERE book_id = ?').get(B).n, 2, 'ohne Urteil bleiben beide');
});

// Zwei Abschnitte à ~60K Zeichen: zwei Blöcke.
const GROSS = { len: 1050 };

test('ein ausgefallener Block: der andere ist gespeichert, seine Abschnitte bleiben geändert', async () => {
  await analysedThen({ 9301: 'Neu.', 9303: 'Neu.' }, GROSS);
  ctx.mockAi.on((e) => isDelta(e) && e.prompt.includes('id="A9301"'), { neu: {} });
  ctx.mockAi.on(isDelta, answer({ weg: [{ id: 'S9303', grund: 'x' }] }));
  const job = await run();
  assert.equal(job.status, 'done', job.error);
  assert.equal(deltaCalls().length, 2);
  assert.equal(job.result.warnings[0].key, 'job.warn.deltaBlocksFailed');
  assert.equal(job.result.warnings[0].params.n, 1);
  assert.deepEqual(await changed(), [9301]);
  assert.equal(db().prepare('SELECT stale FROM figure_scenes WHERE id = 9303').get().stale, 1);
});

test('eine unlesbare Antwort kostet nur ihren Block, nicht die übrigen', async () => {
  await analysedThen({ 9301: 'Neu.', 9303: 'Neu.' }, GROSS);
  ctx.mockAi.on((e) => isDelta(e) && e.prompt.includes('id="A9301"'),
    { __raw: { text: '{"neu":{"szenen":[{"titel":"X","kommentar":"Die "Lotte", "Anna" und "Tom" gehen"}]},"weg":[]}' } });
  ctx.mockAi.on(isDelta, answer({ weg: [{ id: 'S9303', grund: 'x' }] }));
  const job = await run();
  assert.equal(job.status, 'done', job.error);
  assert.equal(deltaCalls().length, 2);
  assert.deepEqual(job.result.warnings.map(w => [w.key, w.params.n]), [['job.warn.deltaBlocksFailed', 1]]);
  assert.deepEqual(await changed(), [9301], 'der ausgefallene Abschnitt kommt im nächsten Lauf wieder');
  assert.equal(db().prepare('SELECT stale FROM figure_scenes WHERE id = 9303').get().stale, 1);
});

test('fallen alle Blöcke aus, ist der Lauf ein Fehler und nichts gilt als analysiert', async () => {
  await analysedThen({ 9302: 'Neu.' });
  ctx.mockAi.on(isDelta, { neu: {} });
  const job = await run();
  assert.equal(job.status, 'error');
  assert.equal(job.error, 'job.error.komplettDeltaMissing');
  assert.deepEqual(await changed(), [9302]);
});

test('abgeschnittene Antwort: der Block wird halbiert statt verloren', async () => {
  await analysedThen({ 9301: 'Neu.', 9303: 'Neu.' });
  ctx.mockAi.on((e) => isDelta(e) && e.prompt.includes('id="A9301"') && e.prompt.includes('id="A9303"'),
    { __raw: { text: '{"neu":{', truncated: true } });
  ctx.mockAi.on(isDelta, answer());
  const job = await run();
  assert.equal(job.status, 'done', job.error);
  assert.equal(deltaCalls().length, 3);
  assert.deepEqual(job.result.warnings, []);
  assert.deepEqual(await changed(), []);
});

test('ein späterer Block sieht die Figur, die ein früherer angelegt hat', async () => {
  await analysedThen({ 9301: 'Neu.', 9303: 'Neu.' }, GROSS);
  ctx.mockAi.on((e) => isDelta(e) && e.prompt.includes('id="A9301"'), answer({ neu: { figuren: [figur('fig_9', 'Zoltan')] } }));
  ctx.mockAi.on(isDelta, answer());
  const job = await run();
  assert.equal(job.status, 'done', job.error);
  assert.match(deltaCalls()[1].prompt, /K\d+[^\n]*Zoltan/);
});

test('Buch ohne Textstand: Vergleich nach Speicherzeit, danach steht der ganze Stand', async () => {
  db().prepare(`INSERT INTO job_runs (job_id, type, book_id, user_email, status, queued_at, started_at, ended_at)
                VALUES ('voll-93', 'komplett-analyse', ?, ?, 'done', '2026-02-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z', '2026-02-01T01:00:00.000Z')`).run(B, U);
  db().prepare("UPDATE pages SET updated_at = '2026-03-01T00:00:00.000Z' WHERE page_id = 9304").run();
  ctx.mockAi.on(isDelta, answer());
  const job = await run();
  assert.equal(job.status, 'done', job.error);
  assert.equal(deltaCalls().length, 1);
  assert.equal(M().loadPageStates(B, U).size, 4);
  assert.deepEqual(await changed(), []);
});

test('Indikation: Delta-Lauf ist der letzte Lauf, die Drift zählt weiter ab dem Volllauf', async () => {
  const { computeKomplettDelta } = require('../../routes/jobs/komplett/indikation');
  const ins = db().prepare(`INSERT INTO job_runs (job_id, type, book_id, user_email, status, queued_at, started_at, ended_at)
                VALUES (?, ?, ?, ?, 'done', ?, ?, ?)`);
  ins.run('voll-93b', 'komplett-analyse', B, U, '2026-02-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z', '2026-02-01T01:00:00.000Z');
  ins.run('delta-93b', 'komplett-delta', B, U, '2026-04-01T00:00:00.000Z', '2026-04-01T00:00:00.000Z', '2026-04-01T01:00:00.000Z');
  db().prepare("UPDATE pages SET updated_at = '2026-03-01T00:00:00.000Z' WHERE page_id IN (9303, 9304)").run();
  M().savePageStates(U, { clean: M().snapshotTextState((await M().detectTextChanges(B, U)).contents) });
  let d = await computeKomplettDelta(B, U);
  assert.equal(d.lastRun.delta, true);
  assert.equal(d.verdict.level, 'skip');
  assert.equal(d.textstand.changed, 0);
  assert.ok(Math.abs(d.textstand.driftRatio - 0.5) < 0.01, String(d.textstand.driftRatio));
  // Ein Abschnitt, dessen Block ausfiel, bleibt sichtbar offen.
  db().prepare("UPDATE komplett_page_state SET text_hash = '' WHERE page_id = 9301").run();
  d = await computeKomplettDelta(B, U);
  assert.equal(d.textstand.changed, 1);
  assert.equal(d.verdict.level, 'optional');
});

test('Indikation misst an der zuletzt gelesenen Fassung: ein im letzten Lauf ausgefallener Abschnitt zählt', async (t) => {
  const { computeKomplettDelta } = require('../../routes/jobs/komplett/indikation');
  const ins = db().prepare(`INSERT INTO job_runs (job_id, type, book_id, user_email, status, queued_at, started_at, ended_at)
                VALUES (?, ?, ?, ?, 'done', ?, ?, ?)`);
  ins.run('voll-93c', 'komplett-analyse', B, U, '2026-02-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z', '2026-02-01T01:00:00.000Z');
  ins.run('delta-93c', 'komplett-delta', B, U, '2026-04-01T00:00:00.000Z', '2026-04-01T00:00:00.000Z', '2026-04-01T01:00:00.000Z');
  const rev = db().prepare("INSERT INTO page_revisions (page_id, book_id, body_html, chars, source, created_at) VALUES (9301, ?, ?, 1, 'main', ?)");
  t.after(() => {
    db().prepare('DELETE FROM page_revisions WHERE book_id = ?').run(B);
    db().prepare('DELETE FROM page_deletions WHERE book_id = ?').run(B);
  });
  const neu = 'Im Hafen wartete Solveig auf das Schiff. Am Abend ging Solveig heim.';
  await analysedThen({ 9301: neu });
  // Im März gespeichert, der Block fiel im Delta-Lauf vom April aus: der Stand ist der alte.
  db().prepare("UPDATE pages SET updated_at = '2026-03-01T00:00:00.000Z' WHERE page_id = 9301").run();
  rev.run(B, `<p>${TEXT}</p>`, T);
  rev.run(B, `<p>${TEXT}${neu}</p>`, '2026-03-01T00:00:00.000Z');
  // Nach dem Volllauf gelöscht: der Delta-Lauf danach hat die Einträge nicht aufgeräumt.
  db().prepare("INSERT INTO page_deletions (book_id, page_id, page_name, deleted_at, body_html) VALUES (?, 9399, 'Weg', '2026-03-05T00:00:00.000Z', '<p>x</p>')").run(B);

  const d = await computeKomplettDelta(B, U);
  assert.equal(d.textstand.changed, 1);
  assert.equal(d.changedPages, 1);
  assert.ok(d.added >= 60 && d.added <= 70, `nur der neue Satz zählt, nicht der ganze Abschnitt: ${d.added}`);
  assert.equal(d.approx, false);
  assert.ok(d.novelNames.some(n => n.name === 'Solveig'), JSON.stringify(d.novelNames));
  assert.equal(d.textstand.geloescht, 1);
  assert.equal(d.deletedPages, 0);
});
