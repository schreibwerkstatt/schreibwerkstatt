'use strict';
// Integration: Job `figur-innenleben` mit Mock-AI bis zu den Lesern. Gegenstand: nur im
// genannten Abschnitt belegte Einträge werden gespeichert, ein Neulauf ersetzt, und der
// Abschnitts-Chat sieht nie, was erst später im Buch geschieht.

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap, waitForJob } = require('./_helpers/setup');

let ctx;
test.before(() => { ctx = bootstrap(); });
test.after(() => ctx.cleanup());
test.beforeEach(() => { ctx.mockAi.reset(); ctx.dbSeed.reset(); });

const USER = 'tester@test.dev';
const BOOK = 985;
const [P1, P2, P3] = [98501, 98502, 98503];
const S1 = 'Anna glaubte, Bert sei in Wien geblieben.';
const S2 = 'Anna lachte laut, als niemand etwas Lustiges sagte.';
const S3 = 'Da sah Anna Bert am Fenster und wusste, dass er sie belogen hatte.';

function seed() {
  const page = (id, name) => ({ id, book_id: BOOK, chapter_id: 9851, name, updated_at: '' });
  ctx.dbSeed.setBook({
    chapters: [{ id: 9851, book_id: BOOK, name: 'Kap 1' }],
    pages: [page(P1, 'Eins'), page(P2, 'Zwei'), page(P3, 'Drei')],
    pageBodies: { [P1]: `<p>${S1}</p>`, [P2]: `<p>${S2} Bert schwieg.</p>`, [P3]: `<p>${S3}</p>` },
  });
  ctx.dbSchema.saveFigurenToDb(BOOK, [
    { id: 'f_anna', name: 'Anna', typ: 'hauptfigur', beziehungen: [{ figur_id: 'f_bert', typ: 'ehepartner', beschreibung: 'Ehe.' }] },
    { id: 'f_bert', name: 'Bert', typ: 'nebenfigur' },
    { id: 'f_carl', name: 'Carl', typ: 'randfigur' },
  ], USER, null);
}

const antwort = (over = {}) => ({ figuren: [{
  figur: 'Anna',
  muster: [
    { art: 'abwehr', text: 'Überspielt Unbehagen mit Lachen.', zitat: S2, abschnitt: `A${P2}` },
    { art: 'scham', text: 'Erfunden.', zitat: 'Dieser Satz steht nirgends im Buch.', abschnitt: `A${P2}` },
    { art: 'ausloeser', text: 'Falscher Ort.', zitat: S2, abschnitt: `A${P1}` },
  ],
  wissen: [
    { art: 'irrtum', text: 'Hält Bert für abwesend.', zitat: S1, abschnitt: `A${P1}`, bis_abschnitt: `A${P3}` },
    { art: 'weiss', text: 'Weiss, dass Bert gelogen hat.', zitat: S3, abschnitt: `A${P3}`, bis_abschnitt: null },
    { art: 'geheimnis', text: 'Verbirgt ihr Lachen.', zitat: S2, abschnitt: `A${P2}`, bis_abschnitt: `A${P2}` },
  ],
  sichten: [
    { auf: 'Bert', naehe: -9, sicht: 'Fühlt sich verraten.', verlauf: [
      { abschnitt: `A${P1}`, naehe: 1, was: 'Vermisst ihn.' }, { abschnitt: `A${P3}`, naehe: -2, was: 'Bricht mit ihm.' },
    ] },
    { auf: 'Carl', naehe: 1, sicht: 'Keine erfasste Beziehung.', verlauf: [] },
  ],
  ...over,
}] });

async function run(result) {
  const { runFigurInnenlebenJob } = require('../../routes/jobs/figur-innenleben');
  let call = null;
  ctx.mockAi.reset();
  ctx.mockAi.on((e) => e.schemaKeys.includes('figuren'), (e) => { call = e; return result; });
  const jobId = ctx.shared.createJob('figur-innenleben', BOOK, USER, 'job.label.figurInnenleben');
  ctx.shared.enqueueJob(jobId, () => runFigurInnenlebenJob(jobId, BOOK, USER));
  return { job: await waitForJob(ctx.shared, jobId, { timeoutMs: 15000 }), call };
}

test('speichert nur Belegtes, zeigt dem Abschnitts-Chat den Stand des Abschnitts, ersetzt beim Neulauf', async () => {
  seed();
  const { job, call } = await run(antwort());
  assert.equal(job.status, 'done', job.error || '');
  assert.deepEqual(job.result.verworfen, { figur: 0, zitat: 2, angabe: 1 });
  assert.match(JSON.stringify(call), new RegExp(`id=\\\\*"A${P3}`), 'Abschnitte tragen ihre id');
  assert.doesNotMatch(JSON.stringify(call), /Carl/, 'Randfiguren werden nicht gefragt');

  const { listFigureInner } = require('../../db/figure-inner');
  const anna = [...listFigureInner(BOOK, USER).values()].find(e => e.fig_id === 'f_anna');
  assert.deepEqual(anna.muster.map(x => x.art), ['abwehr']);
  assert.equal(anna.sichten.length, 1);
  assert.equal(anna.sichten[0].naehe, -2, 'Nähe geklemmt');

  const { loadInnenleben } = require('../../routes/jobs/chat/page-chat-kontext');
  const { getFigurenNamen } = require('../../routes/jobs/shared/queries');
  const outline = [P1, P2, P3].map(id => ({ type: 'page', id }));
  const stand = (pageId) => {
    const [a] = loadInnenleben(BOOK, USER, { outline, pageId, pageText: 'Anna kam.', namen: getFigurenNamen(BOOK, USER) });
    return { wissen: a.wissen.map(x => `${x.art}${x.hier ? ' hier' : ''}${x.endet ? ' endet' : ''}`), sicht: a.sichten.map(s => s.was) };
  };
  assert.deepEqual(stand(P2), { wissen: ['irrtum', 'geheimnis hier endet'], sicht: ['Vermisst ihn.'] });
  // Was im selben Abschnitt endet, in dem es beginnt, gilt danach nicht mehr.
  assert.deepEqual(stand(P3), { wissen: ['irrtum endet', 'weiss hier'], sicht: ['Bricht mit ihm.'] });

  assert.equal((await run(antwort({ muster: [], wissen: [], sichten: [] }))).job.status, 'done');
  assert.equal(listFigureInner(BOOK, USER).size, 0, 'alter Stand ersetzt');
});

test('Antwort ohne Figuren-Liste: Fehler, der bisherige Stand bleibt', async () => {
  seed();
  await run(antwort());
  const { job } = await run({ figuren: null });
  assert.equal(job.status, 'error');
  assert.equal(require('../../db/figure-inner').listFigureInner(BOOK, USER).size, 1);
});
