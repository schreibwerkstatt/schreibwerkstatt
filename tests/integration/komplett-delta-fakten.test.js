'use strict';
// Integration: ein Welt-Fakt kennt ALLE Abschnitte, die ihn belegen (world_fact_pages).
//
// Kern-Invariante: der Delta-Lauf entfernt eine Aussage erst, wenn ihr letzter Beleg
// fällt. Mit nur einem gemerkten Abschnitt ging sie verloren, obwohl sie weiter im Buch
// stand, und nach einer Änderung am zweiten Abschnitt sah das Modell sie gar nicht.
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');

let ctx, M;
test.before(() => {
  ctx = bootstrap();
  M = {
    ...require('../../routes/jobs/komplett/delta/save'),
    ...require('../../routes/jobs/komplett/textstand'),
    ...require('../../db/komplett-delta-bestand'),
    ...require('../../db/world-facts'),
  };
});
test.after(() => { ctx.cleanup(); });

const U = 'tester@test.dev', B = 95, T = '2026-01-01T00:00:00.000Z';
const [S1, S2, S3] = [9501, 9502, 9503], [K1, K2] = [9591, 9592];
const TEXT = 'Anna ging weiter durch das Land, und niemand sah ihr nach. ';
const db = () => ctx.dbSchema.db;
const log = { info() {}, warn() {} };
const all = (sql, ...a) => db().prepare(sql).all(...a);

/** S1 und S2 in Teil 1, S3 in Teil 2. */
function seed(texts = {}, chapterOf = {}, ohne = []) {
  ctx.dbSeed.setBook({
    chapters: [{ id: K1, book_id: B, name: 'Teil 1' }, { id: K2, book_id: B, name: 'Teil 2' }],
    pages: [[S1, K1, 'S1'], [S2, K1, 'S2'], [S3, K2, 'S3']].filter(([id]) => !ohne.includes(id))
      .map(([id, ch, name]) => ({ id, book_id: B, chapter_id: chapterOf[id] ?? ch, name, updated_at: T })),
    pageBodies: Object.fromEntries([S1, S2, S3].map(id => [id, `<p>${TEXT}${texts[id] || ''}</p>`])),
  });
}
const FAKT = { kategorie: 'ort', subjekt: 'Bern', fakt: 'liegt an der Aare' };
/** Volllauf: `stellen` = [[Kapitelname, Abschnittsname]] derselben Aussage. */
const volllauf = (stellen, f = FAKT, opts) => M.saveFaktenToDb(B, stellen.map(([kapitel, seite]) => ({ kapitel, fakten: [{ ...f, seite }] })), U, null, opts);

test.beforeEach(() => {
  ctx.mockAi.reset();
  ctx.dbSeed.reset();
  for (const t of ['world_facts', 'world_fact_suppressions']) db().prepare(`DELETE FROM ${t} WHERE book_id = ?`).run(B);
  seed();
});

const answer = ({ neu = [], geaendert = [], weg = [] } = {}) => ({
  songs_im_text: [],
  neu: { figuren: [], orte: [], songs: [], szenen: [], ereignisse: [], fakten: neu, beziehungen: [] },
  geaendert: { figuren: [], orte: [], szenen: [], ereignisse: [], fakten: geaendert, beziehungen: [] },
  weg: weg.map(id => ({ id, grund: 'x' })),
});
/** Ein Delta-Block über `pageIds` mit dieser Antwort. */
async function block(pageIds, a) {
  const changes = await M.detectTextChanges(B, U);
  return M.saveDeltaBlock({ bookId: B, userEmail: U, raw: answer(a), changes, log, block: { pageIds, bestand: M.loadDeltaBestand(B, U, pageIds) } });
}
const fakten = () => all('SELECT id, fakt, seite_label FROM world_facts WHERE book_id = ? ORDER BY id', B);
const id = () => { const r = fakten(); assert.equal(r.length, 1, JSON.stringify(r)); return r[0].id; };
const kapitel = (f) => all('SELECT chapter_id FROM world_fact_chapters WHERE fact_id = ? ORDER BY 1', f).map(r => r.chapter_id);
const imBlock = (...pages) => M.loadDeltaBestand(B, U, pages).fakten.map(f => f.id);

test('Volllauf: Aussage aus zwei Abschnitten eines Kapitels überlebt, bis beide sie verlieren', async () => {
  volllauf([['Teil 1', 'S1'], ['Teil 1', 'S2']]);
  const f = id();
  assert.deepEqual([imBlock(S1), imBlock(S2), imBlock(S3)], [[f], [f], []], 'jeder Beleg-Abschnitt zeigt sie dem Modell');
  await block([S1], { weg: [`F${f}`] });
  assert.equal(id(), f);
  assert.equal(fakten()[0].seite_label, 'S2', 'Anzeige nennt den verbliebenen Abschnitt');
  assert.deepEqual(kapitel(f), [K1]);
  assert.deepEqual([imBlock(S1), imBlock(S2)], [[], [f]]);
  await block([S2], { weg: [`F${f}`] });
  assert.deepEqual(fakten(), []);
});

test('Delta-Lauf: bekannte Aussage in einem weiteren Abschnitt wird dort verknüpft', async () => {
  volllauf([['Teil 1', 'S1']]);
  const f = id();
  await block([S2], { neu: [{ ...FAKT, abschnitt: `A${S2}` }] });
  assert.equal(id(), f);
  assert.equal(fakten()[0].seite_label, 'S1', 'die erste Fundstelle bleibt die angezeigte');
  await block([S1], { weg: [`F${f}`] });
  assert.equal(id(), f);
});

test('beide Abschnitte im selben Block: eine Zeile im Bestand, weg löst beide', async () => {
  volllauf([['Teil 1', 'S1'], ['Teil 1', 'S2']]);
  const b = M.loadDeltaBestand(B, U, [S1, S2]);
  assert.deepEqual(b.fakten.map(x => x.page_ids), [[S1, S2]]);
  await block([S1, S2], { weg: [`F${id()}`] });
  assert.deepEqual(fakten(), []);
});

test('anderes Kapitel belegt sie noch: nur das Kapitel des Blocks fällt weg', async () => {
  volllauf([['Teil 1', 'S1'], ['Teil 1', 'S2'], ['Teil 2', 'S3']]);
  const f = id();
  await block([S1], { weg: [`F${f}`] });
  assert.deepEqual(kapitel(f), [K1, K2], 'S2 belegt Teil 1 weiter');
  await block([S2], { weg: [`F${f}`] });
  assert.deepEqual(kapitel(f), [K2]);
});

test('geaendert: gilt die alte Fassung anderswo weiter, entsteht die neue daneben', async () => {
  volllauf([['Teil 1', 'S1'], ['Teil 1', 'S2']]);
  const f = id();
  await block([S1], { geaendert: [{ ...FAKT, fakt: 'liegt am Rhein', id: `F${f}`, abschnitt: `A${S1}` }] });
  assert.deepEqual(fakten().map(r => [r.fakt, r.seite_label]), [['liegt an der Aare', 'S2'], ['liegt am Rhein', 'S1']]);
  assert.deepEqual(imBlock(S1), [fakten()[1].id]);
  assert.deepEqual(imBlock(S2), [f]);
});

test('geaendert ohne weiteren Beleg: dieselbe Zeile, neuer Wortlaut', async () => {
  volllauf([['Teil 1', 'S1']]);
  const f = id();
  await block([S1], { geaendert: [{ ...FAKT, fakt: 'liegt am Rhein', id: `F${f}`, abschnitt: `A${S1}` }] });
  assert.equal(id(), f);
  assert.equal(fakten()[0].fakt, 'liegt am Rhein');
  assert.deepEqual(imBlock(S1), [f]);
});

test('geaendert auf eine bekannte Aussage, die alte Fassung kommt in derselben Antwort neu dazu', async () => {
  volllauf([['Teil 1', 'S1']]);
  volllauf([['Teil 2', 'S3']], { ...FAKT, fakt: 'liegt am Rhein' }, { keepChapterIds: new Set([K1]) });
  const alt = fakten().find(r => r.fakt === FAKT.fakt).id;
  await block([S1, S2], {
    geaendert: [{ ...FAKT, fakt: 'liegt am Rhein', id: `F${alt}`, abschnitt: `A${S1}` }],
    neu: [{ ...FAKT, abschnitt: `A${S2}` }],
  });
  assert.deepEqual(fakten().map(r => [r.fakt, r.seite_label]), [['liegt am Rhein', 'S3'], ['liegt an der Aare', 'S2']]);
  assert.deepEqual(kapitel(fakten()[0].id), [K1, K2]);
});

test('Abschnitt in ein anderes Kapitel verschoben: sein letzter Fakt fällt ganz weg', async () => {
  volllauf([['Teil 1', 'S2']]);
  const f = id();
  seed({ [S2]: 'Neu.' }, { [S2]: K2 });
  await block([S2], { weg: [`F${f}`] });
  assert.deepEqual(fakten(), [], 'das alte Kapitel ist kein Beleg');
});

test('Abschnitt verschoben, Aussage noch da: die Kapitel folgen beim nächsten Block', async () => {
  volllauf([['Teil 1', 'S2']]);
  const f = id();
  seed({ [S2]: 'Neu.' }, { [S2]: K2 });
  await block([S2], { neu: [{ ...FAKT, abschnitt: `A${S2}` }] });
  assert.deepEqual(kapitel(f), [K2]);
});

test('Abschnitt ohne Text: die Aussage bleibt, solange ein anderer sie belegt', async () => {
  volllauf([['Teil 1', 'S1'], ['Teil 1', 'S2']]);
  const f = id();
  M.retireRemovedSections({ bookId: B, userEmail: U, pageIds: [S1], log });
  assert.equal(id(), f);
  M.retireRemovedSections({ bookId: B, userEmail: U, pageIds: [S2], log });
  assert.deepEqual(fakten(), []);
});

test('Volllauf mit ausgefallenem Kapitel: dessen Abschnitte bleiben verknüpft', () => {
  volllauf([['Teil 1', 'S1'], ['Teil 1', 'S2'], ['Teil 2', 'S3']]);
  volllauf([['Teil 2', 'S3']], FAKT, { keepChapterIds: new Set([K1]) });
  const f = id();
  assert.deepEqual([imBlock(S1), imBlock(S2), imBlock(S3)], [[f], [f], [f]]);
});

test('gepflegter Fakt: der Volllauf verknüpft ihn mit den neuen Fundstellen, der Delta-Lauf löst nichts', async () => {
  volllauf([['Teil 1', 'S1']]);
  const f = id();
  db().prepare('UPDATE world_facts SET manually_edited = 1 WHERE id = ?').run(f);
  volllauf([['Teil 1', 'S2']]);
  assert.equal(id(), f);
  assert.deepEqual([imBlock(S1), imBlock(S2)], [[], [f]]);
  await block([S2], { weg: [`F${f}`] });
  assert.deepEqual(imBlock(S2), [f]);
});
