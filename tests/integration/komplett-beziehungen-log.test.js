'use strict';
// Integration: Beziehungen, die der Volllauf nicht speichert, stehen im Log
// (docs/komplett.md «Nicht gespeicherte Beziehungen»). Je Paar bleibt eine Kante; ohne die
// Zeile ist im Nachhinein nicht zu sehen, dass die KI für das Paar etwas anderes gemeldet hat.
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap, waitForJob } = require('./_helpers/setup');

const USER = 'tester@test.dev', BOOK = 87;
let ctx;
const infos = [];
const db = () => ctx.dbSchema.db;

test.before(() => {
  ctx = bootstrap();
  const logger = require('../../logger'), orig = logger.info.bind(logger);
  logger.info = (m, ...a) => { infos.push(String(m)); return orig(m, ...a); };
});
test.after(() => { ctx.cleanup(); });

const fig = (id, name, beziehungen = []) => ({
  id, name, kurzname: name, typ: 'nebenfigur', beschreibung: `${name} im Land`, sozialschicht: 'mitte', praesenz: 'regelmaessig',
  kapitel: [{ name: 'Kapitel 1', haeufigkeit: 1 }], beziehungen, eigenschaften: [], schluesselzitate: [],
});
const zu = (figur_id, typ) => ({ figur_id, typ, machtverhaltnis: 0, naehe: 0 });
const nur = (key) => (e) => e.schemaKeys.length === 1 && e.schemaKeys.includes(key);

/** `figuren`: Antwort der Konsolidierung · `p1(kapitelNr)`: Figuren der Extraktion je Kapitel */
function mocks({ figuren, p3b, p1 = () => figuren.map(f => ({ ...f, beziehungen: [] })) }) {
  ctx.mockAi.reset();
  ctx.mockAi.on((e) => ['figuren', 'orte', 'assignments'].every(k => e.schemaKeys.includes(k)), (e) => ({
    figuren: p1(Number((e.prompt.match(/Kapitel «?Kapitel (\d)/) || [])[1] || 1)), orte: [], songs: [], szenen: [], fakten: [], assignments: [],
  }));
  ctx.mockAi.on(nur('figuren'), { figuren });
  ctx.mockAi.on(nur('beziehungen'), { beziehungen: p3b });
  ctx.mockAi.on((e) => e.schemaKeys.includes('ereignisse'), { ereignisse: [] });
}

/** Drei Kapitel; `satz` wie oft wiederholt entscheidet über Single- oder Multi-Pass. */
function seedBook(mal) {
  ctx.dbSeed.reset();
  ctx.dbSeed.setBook({
    chapters: [1, 2, 3].map(i => ({ id: 2700 + i, book_id: BOOK, name: `Kapitel ${i}` })),
    pages: [1, 2, 3].map(i => ({ id: 3700 + i, book_id: BOOK, chapter_id: 2700 + i, name: `Seite ${i}`, updated_at: '2026-01-01T00:00:00.000Z' })),
    pageBodies: Object.fromEntries([1, 2, 3].map(i => [3700 + i, `<p>${'Anna traf Bert und Clara. '.repeat(mal)}</p>`])),
  });
}

/** Ein Volllauf, nur der Katalog. → Log-Zeilen */
async function run() {
  db().prepare('DELETE FROM job_checkpoints WHERE book_id = ?').run(BOOK);
  infos.length = 0;
  const scope = { kontinuitaet: false, erzaehlprofil: false, coverage: false, figurAlter: false, schulweg: false, stationen: false };
  const jobId = ctx.shared.createJob('komplett-analyse', BOOK, USER, 'job.label.komplett');
  ctx.shared.enqueueJob(jobId, () => ctx.komplett.runKomplettAnalyseJob(jobId, BOOK, 'Buch', USER, 'claude', { scope }));
  const job = await waitForJob(ctx.shared, jobId, { timeoutMs: 15000 });
  assert.equal(job.status, 'done', `expected done, got ${job.status}: ${job.error || ''}`);
  return infos.filter(m => /Beziehungen nicht gespeichert|kapitelübergreifende Beziehungen/.test(m));
}
const kanten = () => db().prepare(`SELECT a.name || '-' || b.name || ':' || r.typ AS k FROM figure_relations r
  JOIN figures a ON a.id = r.from_fig_id JOIN figures b ON b.id = r.to_fig_id WHERE r.book_id = ? ORDER BY k`).all(BOOK).map(r => r.k);
const id = (name) => db().prepare('SELECT id FROM figures WHERE book_id = ? AND name = ?').pluck().get(BOOK, name);

test('Volllauf: nicht gespeicherte Beziehungen stehen mit Paar, Typ und Grund im Log', async () => {
  const s = require('../../lib/app-settings');
  s.set('ai.komplett.completeness_passes', 0);
  s.set('ai.komplett.coverage_audit_chapters', 0);
  seedBook(1550); // ~40K Zeichen je Kapitel → Multi-Pass

  mocks({
    // Bert und Dora nennen beide ihre Freundschaft: der Normalfall und keine Zeile wert.
    figuren: [fig('fig_1', 'Anna', [zu('fig_2', 'freund'), zu('fig_2', 'feind')]), fig('fig_2', 'Bert', [zu('fig_1', 'rivale'), zu('fig_4', 'freund')]),
      fig('fig_3', 'Clara'), fig('fig_4', 'Dora', [zu('fig_2', 'freund')])],
    p3b: [{ von: 'fig_1', zu: 'fig_2', typ: 'geschwister' }, { von: 'fig_1', zu: 'fig_3', typ: 'kollege' }],
  });
  assert.deepEqual(await run(), [
    'Phase 2 (Zusammenführen): 1 Beziehungen nicht gespeichert: Anna → Bert «feind» (Paar schon verbunden: freund).',
    'Phase 2 (Speichern): 1 Beziehungen nicht gespeichert: Bert → Anna «rivale» (Paar schon verbunden: freund).',
    'Phase 3b – 2 kapitelübergreifende Beziehungen, 1 gespeichert.',
    'Phase 3b: 1 Beziehungen nicht gespeichert: Anna → Bert «geschwister» (Paar schon verbunden: freund).',
  ]);
  assert.deepEqual(kanten(), ['Anna-Bert:freund', 'Anna-Clara:kollege', 'Bert-Dora:freund']);

  // Entscheide des Autors: Anna–Bert ist «verwandt», Bert–Clara «feind» hat er gelöscht.
  db().prepare("UPDATE figure_relations SET typ = 'verwandt', origin = 'manual' WHERE book_id = ? AND typ = 'freund' AND from_fig_id = ?").run(BOOK, id('Anna'));
  require('../../db/figures/relation-edits').suppressRelation(BOOK, USER, id('Bert'), id('Clara'), 'feind');
  mocks({
    figuren: [fig('fig_1', 'Anna', [zu('fig_2', 'freund')]), fig('fig_2', 'Bert', [zu('fig_3', 'feind')]), fig('fig_3', 'Clara')],
    p3b: [],
  });
  assert.deepEqual(await run(), [
    'Phase 2 (Speichern): 2 Beziehungen nicht gespeichert: Anna → Bert «freund» (Paar vom Autor gepflegt), Bert → Clara «feind» (vom Autor verworfen).',
    'Phase 3b – 0 kapitelübergreifende Beziehungen, 0 gespeichert.',
  ]);
  assert.deepEqual(kanten(), ['Anna-Bert:verwandt']);

  // Meldet der Lauf dasselbe, was der Autor gesetzt hat, geht nichts verloren.
  mocks({ figuren: [fig('fig_1', 'Anna', [zu('fig_2', 'verwandt')]), fig('fig_2', 'Bert'), fig('fig_3', 'Clara')], p3b: [] });
  assert.deepEqual((await run()).filter(m => m.includes('nicht gespeichert')), []);
});

test('Volllauf am Stück: der Beziehungs-Durchgang (A2) nennt, was er nicht übernimmt', async () => {
  for (const t of ['figure_relations', 'figure_relation_suppressions', 'figures']) db().prepare(`DELETE FROM ${t} WHERE book_id = ?`).run(BOOK);
  seedBook(60);
  ctx.mockAi.reset();
  const hat = (e, ...k) => k.every(x => e.schemaKeys.includes(x));
  ctx.mockAi.on((e) => hat(e, 'figuren') && !hat(e, 'orte'), { figuren: [fig('fig_1', 'Anna'), fig('fig_2', 'Bert'), fig('fig_3', 'Clara')] });
  ctx.mockAi.on((e) => hat(e, 'orte'), { orte: [], songs: [], szenen: [] });
  ctx.mockAi.on(nur('fakten'), { fakten: [] });
  ctx.mockAi.on(nur('assignments'), { assignments: [] });
  ctx.mockAi.on((e) => hat(e, 'ereignisse'), { ereignisse: [] });
  ctx.mockAi.on(nur('beziehungen'), { beziehungen: [
    { von: 'fig_1', zu: 'fig_2', typ: 'elternteil' },
    { von: 'fig_2', zu: 'fig_1', typ: 'kind' },   // dieselbe Aussage von der anderen Seite
    { von: 'fig_2', zu: 'fig_1', typ: 'feind' },
    { von: 'fig_3', zu: 'fig_9', typ: 'freund' },
  ] });
  assert.deepEqual(await run(), [
    'Single-Pass Beziehungs-Pass (A2): 2 Beziehungen nicht gespeichert: Bert → Anna «feind» (Paar schon verbunden: elternteil), Clara → fig_9 «freund» (Figur unbekannt).',
  ]);
  assert.deepEqual(kanten(), ['Anna-Bert:elternteil']);
});

test('Volllauf: was zwischen Kapiteln, in der KI-Konsolidierung und mit Pseudo-Figuren verloren geht', async () => {
  for (const t of ['figure_relations', 'figure_relation_suppressions', 'figures', 'chapter_extract_cache']) db().prepare(`DELETE FROM ${t} WHERE book_id = ?`).run(BOOK);
  seedBook(1550);
  const alle = (anna) => [fig('fig_1', 'Anna', anna), fig('fig_2', 'Bert'), fig('fig_3', 'Clara')];
  mocks({
    p1: (k) => alle({ 1: [zu('fig_2', 'freund'), zu('fig_3', 'kollege')], 2: [zu('fig_2', 'feind')] }[k] || []),
    figuren: [...alle([zu('fig_2', 'freund'), zu('fig_4', 'verwandt')]), fig('fig_4', 'Vorfahren (allgemein)')],
    p3b: [],
  });
  assert.deepEqual(await run(), [
    'Phase 2 (Vorab-Zusammenführen): 1 Beziehungen nicht gespeichert: Anna → Bert «feind» (Paar schon verbunden: freund).',
    'Phase 2 (KI-Konsolidierung): 1 Beziehungen nicht gespeichert: Anna → Clara «kollege» (von der KI weggelassen).',
    'Phase 2 (Speichern): 1 Beziehungen nicht gespeichert: Anna → Vorfahren (allgemein) «verwandt» (Figur unbekannt).',
    'Phase 3b – 0 kapitelübergreifende Beziehungen, 0 gespeichert.',
  ]);
  assert.deepEqual(kanten(), ['Anna-Bert:freund']);
});
