'use strict';
// Integration: Nachprüf-Job der Kontinuität (routes/jobs/komplett/pruefung/job-recheck.js).
// Befunde, die dieselben Abschnitte brauchen, teilen sich einen Aufruf — der Buchtext
// ist fast der ganze Preis. Geprüft wird, dass dabei kein Urteil beim falschen Befund
// landet und ein fehlendes Urteil nicht als geprüft durchgeht.
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap, waitForJob } = require('./_helpers/setup');

let ctx;
test.before(() => { ctx = bootstrap(); });
test.after(() => { ctx.cleanup(); });

const U = 'tester@test.dev', B = 94;
const VOR = '2026-01-01T00:00:00.000Z', LAUF = '2026-02-01T00:00:00.000Z', NACH = '2026-03-01T00:00:00.000Z';
const db = () => ctx.dbSchema.db;
const SAETZE = {
  9401: 'Anna trug an diesem Morgen einen roten Mantel.',
  9402: 'Der Hund hiess Bello und schlief im Flur.',
  9403: 'Im Winter fuhr der Zug nur bis zur Grenze.',
  9404: 'Peter las die Zeitung vom Vortag noch einmal.',
};

function seed({ changed = [], len = {} } = {}) {
  ctx.dbSeed.setBook({
    chapters: [{ id: 9491, book_id: B, name: 'Teil 1' }],
    pages: Object.keys(SAETZE).map(Number).map(id => ({
      id, book_id: B, chapter_id: 9491, name: `S${id}`, updated_at: changed.includes(id) ? NACH : VOR,
    })),
    pageBodies: Object.fromEntries(Object.entries(SAETZE).map(([id, s]) =>
      [id, `<p>${s}</p>${len[id] ? `<p>${'Es regnete weiter. '.repeat(Math.ceil(len[id] / 19))}</p>` : ''}`])),
  });
}

/** Befunde [{ a, b }] in einem Prüflauf; Beschreibung «Befund a/b». */
function issues(list) {
  const check = db().prepare('INSERT INTO continuity_checks (book_id, user_email, checked_at, summary) VALUES (?,?,?,?)')
    .run(B, U, LAUF, '').lastInsertRowid;
  return list.map(({ a, b }, i) => Number(db().prepare(`
    INSERT INTO continuity_issues (check_id, book_id, user_email, schwere, typ, beschreibung, stelle_a, stelle_b, sort_order, updated_at, page_a_id, page_b_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(check, B, U, 'mittel', 'figur', `Widerspruch ${i + 1}`, 'A', 'B', i, LAUF, a, b || null).lastInsertRowid));
}

test.beforeEach(() => {
  ctx.mockAi.reset();
  ctx.dbSeed.reset();
  db().prepare('DELETE FROM continuity_checks WHERE book_id = ?').run(B);
  seed();
});

async function run(ids) {
  const shared = require('../../routes/jobs/shared');
  const { runKontinuitaetRecheckJob } = require('../../routes/jobs/komplett/pruefung/job-recheck');
  const jobId = shared.createJob('kontinuitaet-recheck', B, U, 'job.label.kontinuitaetRecheck');
  shared.enqueueJob(jobId, () => runKontinuitaetRecheckJob(jobId, B, 'Buch', U, ids));
  return waitForJob(shared, jobId);
}
const isRecheck = (e) => e.schemaKeys.includes('urteile');
const calls = () => ctx.mockAi.log;
const nummern = (prompt) => [...prompt.matchAll(/<befund nummer="(\d+)"/g)].map(m => Number(m[1]));
const urteil = (befund, u, beleg = '') => ({ befund, urteil: u, begruendung: `Grund ${befund}`, beleg, abschnitt: '' });
const stand = (id) => db().prepare('SELECT recheck_verdict v, recheck_reason r, recheck_beleg b, resolved FROM continuity_issues WHERE id = ?').get(id);

test('Befunde mit denselben Abschnitten: ein Aufruf, jeder bekommt sein eigenes Urteil', async () => {
  const ids = issues([{ a: 9401, b: 9402 }, { a: 9402, b: 9401 }, { a: 9401 }]);
  // Antwort in anderer Reihenfolge als gefragt: zugeordnet wird über die Nummer.
  ctx.mockAi.on(isRecheck, { urteile: [
    urteil(3, 'weiterhin'),
    urteil(1, 'behoben', 'Der Hund hiess Bello'),
    urteil(2, 'behoben', 'Der Hund hiess Rex'),
  ] });
  const job = await run(ids);
  assert.equal(job.status, 'done', job.error);
  assert.equal(calls().length, 1);
  assert.ok(job.tokensIn > 0 && job.result.tokensIn === job.tokensIn, 'Verbrauch steht am Job (Ledger)');
  const { prompt } = calls()[0];
  assert.deepEqual(nummern(prompt), [1, 2, 3]);
  assert.equal(prompt.split(SAETZE[9401]).length - 1, 1, 'jeder Abschnitt steht einmal im Prompt');
  assert.match(prompt, /titel="S9401" rolle="Stelle A von Befund 1, 3; Stelle B von Befund 2"/);
  assert.deepEqual(stand(ids[0]), { v: 'behoben', r: 'Grund 1', b: 'Der Hund hiess Bello', resolved: 1 });
  assert.deepEqual(stand(ids[1]), { v: 'unbelegt', r: 'Grund 2', b: 'Der Hund hiess Rex', resolved: 0 });
  assert.deepEqual(stand(ids[2]), { v: 'weiterhin', r: 'Grund 3', b: null, resolved: 0 });
  assert.deepEqual(job.result.results.map(r => [r.id, r.verdict, r.resolved]),
    [[ids[0], 'behoben', true], [ids[1], 'unbelegt', false], [ids[2], 'weiterhin', false]]);
});

test('Befunde ohne gemeinsamen Abschnitt bleiben getrennt', async () => {
  const ids = issues([{ a: 9401 }, { a: 9403 }]);
  ctx.mockAi.on(isRecheck, { urteile: [urteil(1, 'weiterhin')] });
  const job = await run(ids);
  assert.equal(job.status, 'done', job.error);
  assert.equal(calls().length, 2);
  assert.doesNotMatch(calls()[0].prompt, /Im Winter fuhr/);
  assert.doesNotMatch(calls()[1].prompt, /roten Mantel/);
});

test('beide Stellen im selben Abschnitt: er steht einmal da und trägt beide Rollen', async () => {
  const ids = issues([{ a: 9401, b: 9401 }]);
  ctx.mockAi.on(isRecheck, { urteile: [urteil(1, 'weiterhin')] });
  assert.equal((await run(ids)).status, 'done');
  assert.match(calls()[0].prompt, /rolle="Stelle A von Befund 1; Stelle B von Befund 1"/);
  assert.equal(calls()[0].prompt.split(SAETZE[9401]).length - 1, 1);
});

test('ein seither geänderter Abschnitt geht mit und verbindet; über dem Textdeckel wird geteilt', async () => {
  // 9404 ist für beide «geändert». Zusammen wären es 55 + 55 + 55 K Zeichen > 160 K.
  seed({ changed: [9404], len: { 9401: 55000, 9403: 55000, 9404: 55000 } });
  const ids = issues([{ a: 9401 }, { a: 9403 }]);
  ctx.mockAi.on(isRecheck, { urteile: [urteil(1, 'behoben', 'Peter las die Zeitung')] });
  const job = await run(ids);
  assert.equal(job.status, 'done', job.error);
  assert.equal(calls().length, 2);
  for (const c of calls()) assert.match(c.prompt, /titel="S9404" rolle="seit dem Prüflauf geändert"/);

  ctx.mockAi.reset();
  seed({ changed: [9404], len: { 9401: 30000, 9403: 30000, 9404: 55000 } });
  ctx.mockAi.on(isRecheck, { urteile: [urteil(1, 'weiterhin'), urteil(2, 'weiterhin')] });
  assert.equal((await run(ids)).status, 'done');
  assert.equal(calls().length, 1);
});

test('fehlt ein Urteil, wird nur dieser Befund einzeln nachgefragt', async () => {
  const ids = issues([{ a: 9401 }, { a: 9401 }]);
  ctx.mockAi.on(e => isRecheck(e) && nummern(e.prompt).length === 2, { urteile: [urteil(1, 'weiterhin'), urteil(7, 'weiterhin')] });
  ctx.mockAi.on(isRecheck, { urteile: [urteil(1, 'behoben', 'einen roten Mantel')] });
  const job = await run(ids);
  assert.equal(job.status, 'done', job.error);
  assert.equal(calls().length, 2);
  assert.match(calls()[1].prompt, /Widerspruch 2/);
  assert.doesNotMatch(calls()[1].prompt, /Widerspruch 1/);
  assert.equal(stand(ids[0]).v, 'weiterhin');
  assert.equal(stand(ids[1]).v, 'behoben');
});

test('auch einzeln kein Urteil: der Job scheitert, gespeicherte Urteile bleiben', async () => {
  const ids = issues([{ a: 9401 }, { a: 9401 }]);
  ctx.mockAi.on(e => isRecheck(e) && nummern(e.prompt).length === 2, { urteile: [urteil(1, 'weiterhin')] });
  ctx.mockAi.on(isRecheck, { urteile: [] });
  const job = await run(ids);
  assert.equal(job.status, 'error');
  assert.equal(job.error, 'job.error.recheckVerdictMissing');
  assert.equal(stand(ids[0]).v, 'weiterhin');
  assert.equal(stand(ids[1]).v, null);
});
