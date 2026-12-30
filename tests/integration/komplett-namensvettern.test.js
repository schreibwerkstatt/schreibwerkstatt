'use strict';
// Integration: zwei Figuren mit demselben blossen Rufnamen in verschiedenen Kapiteln
// (docs/komplett.md, routes/jobs/komplett/namensvettern.js). Der Freund darf den Jahrgang
// des Vaters nicht erben. Der ganze Multi-Pass-Lauf bis in die Tabelle `figures`.
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap, waitForJob } = require('./_helpers/setup');

let ctx;
test.before(() => { ctx = bootstrap(); });
test.after(() => { ctx.cleanup(); });

const USER = 'tester@test.dev';
const NUR_KATALOG = { kontinuitaet: false, erzaehlprofil: false, coverage: false, figurAlter: false, schulweg: false, stationen: false };

test.beforeEach(() => {
  ctx.mockAi.reset();
  ctx.dbSeed.reset();
  const s = require('../../lib/app-settings');
  s.set('ai.komplett.completeness_passes', 0);
  s.set('ai.komplett.coverage_audit_chapters', 0);
  s.set('ai.komplett.attribute_check', false);
  s.set('ai.komplett.narrative_profile', false);
  s.set('ai.komplett.entity_match_judge', true);
});

const nur = (key) => (e) => e.schemaKeys.length === 1 && e.schemaKeys.includes(key);
const chapterOf = (e) => (e.prompt.match(/Kapitel «?(Kapitel \d)/) || [])[1] || 'Kapitel 1';
const thomas = (kapitel, o) => ({
  id: 'fig_1', name: 'Thomas', kurzname: 'Thomas', typ: 'nebenfigur', geschlecht: 'männlich',
  sozialschicht: 'mittelschicht', praesenz: 'punktuell', kapitel: [{ name: kapitel, haeufigkeit: 1 }],
  beziehungen: [], eigenschaften: [], schluesselzitate: [], ...o,
});
const FIGUREN = {
  'Kapitel 1': [thomas('Kapitel 1', { geburtstag: '1964', beschreibung: 'Vater von Tobias, seit Jahren verschwunden.', kapitel: [{ name: 'Kapitel 1', haeufigkeit: 5 }] })],
  'Kapitel 2': [],
  'Kapitel 3': [thomas('Kapitel 3', { beschreibung: 'Schulfreund von Fabio.' })],
};

async function lauf(bookId, gleich) {
  const ids = [1, 2, 3];
  ctx.dbSeed.setBook({
    chapters: ids.map(i => ({ id: 2700 + i, book_id: bookId, name: `Kapitel ${i}` })),
    pages: ids.map(i => ({ id: 3700 + i, book_id: bookId, chapter_id: 2700 + i, name: `Seite ${i}`, updated_at: '2026-01-01' })),
    pageBodies: Object.fromEntries(ids.map(i => [3700 + i, `<p>${'Thomas ging weiter durch das Land. '.repeat(1215)}</p>`])),
  });
  ctx.mockAi.on((e) => ['figuren', 'orte', 'assignments'].every(k => e.schemaKeys.includes(k)), (e) => ({
    figuren: structuredClone(FIGUREN[chapterOf(e)]), orte: [], songs: [], szenen: [], fakten: [], assignments: [],
  }));
  ctx.mockAi.on(nur('paare'), { paare: [{ nr: 1, gleich }] });
  // Die Konsolidierung liefert nichts Brauchbares: es gilt der Bestand aus dem Vor-Merge.
  ctx.mockAi.on(nur('figuren'), { __raw: { text: '{"', truncated: true } });
  ctx.mockAi.on(nur('beziehungen'), { beziehungen: [] });
  const jobId = ctx.shared.createJob('komplett-analyse', bookId, USER, 'job.label.komplett');
  ctx.shared.enqueueJob(jobId, () => ctx.komplett.runKomplettAnalyseJob(jobId, bookId, 'Buch', USER, 'claude', { scope: NUR_KATALOG }));
  const job = await waitForJob(ctx.shared, jobId, { timeoutMs: 15000 });
  assert.equal(job.status, 'done', `expected done, got ${job.status}: ${job.error || ''}`);
  assert.equal(ctx.mockAi.log.filter(nur('paare')).length, 1, 'genau eine Rückfrage');
  return ctx.dbSchema.db.prepare('SELECT name, geburtstag FROM figures WHERE book_id = ? ORDER BY name').all(bookId);
}

test('gleicher Rufname, Urteil «verschieden»: zwei Figuren, der Freund erbt den Jahrgang nicht', async () => {
  assert.deepEqual(await lauf(287, false), [
    { name: 'Thomas', geburtstag: '1964' },
    { name: 'Thomas (Kapitel 3)', geburtstag: null },
  ]);
});

test('gleicher Rufname, Urteil «gleich»: eine Figur', async () => {
  assert.deepEqual(await lauf(288, true), [{ name: 'Thomas', geburtstag: '1964' }]);
});
