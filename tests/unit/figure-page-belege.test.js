'use strict';
// Figuren ohne Eigennamen: Belege der Analyse, Vermutungen der Bedeutungssuche
// (docs/komplett.md «Namenlose Figuren»).
const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('figure-page-belege');
const { db } = require('../../db/connection');
require('../../db/migrations');
const { resolveAbschnitte, saveAnalysedAbschnitte, listUnlocatedFigures, replaceSemanticBelege } = require('../../db/figures/page-belege');
const { listMentionPages } = require('../../db/catalog-mentions');
const { linkFirstMentions } = require('../../db/first-mentions');
const { saveFigurenToDb } = require('../../db/figures');
const { patchFigure } = require('../../db/figures/patch');
const { waehleAbschnitt } = require('../../routes/jobs/figure-locate');
const { restoreOmittedFiguren } = require('../../routes/jobs/komplett/phases/figuren-konsol');

const ME = 'belege@test.dev';

db.prepare("INSERT INTO app_users (email, global_role, status) VALUES (?, 'user', 'active')").run(ME);
db.prepare("INSERT INTO books (book_id, name, slug, created_at, updated_at) VALUES (1, 'B', 'b', 'x', 'x')").run();
for (const [id, name] of [[10, 'Olten'], [11, 'Rumpel']]) db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, 1, ?, ?, \'x\')').run(id, name, id);
for (const [id, ch, name] of [[100, 10, 'Der Bahnhof'], [110, 11, 'Am Tresen'], [111, 11, 'Zu Hause']]) {
  db.prepare('INSERT INTO pages (page_id, book_id, chapter_id, page_name, position, updated_at) VALUES (?, 1, ?, ?, ?, \'x\')').run(id, ch, name, id);
}
const idMaps = {
  chNameToId: { Olten: 10, Rumpel: 11 },
  pageNameToIdByChapter: { 10: { 'Der Bahnhof': 100 }, 11: { 'Am Tresen': 110, 'Zu Hause': 111 } },
};
const KELLNERIN = { id: 'fig_1', name: 'Kellnerin im Rumpel', namenlos: true, kapitel: [{ name: 'Rumpel' }], erste_erwaehnung: 'Rumpel', eigenschaften: [], beziehungen: [] };
const save = (f) => saveFigurenToDb(1, [f], ME, idMaps, { onMissing: 'stale' }).rowIdByFigId.fig_1;
const row = (id) => db.prepare('SELECT * FROM figures WHERE id = ?').get(id);
const belege = (id) => db.prepare('SELECT page_id, quelle FROM figure_page_belege WHERE figure_id = ? ORDER BY page_id').all(id);

test('Abschnitte lösen im genannten Kapitel auf, Unbekanntes fällt weg', () => {
  assert.deepEqual(resolveAbschnitte([
    { kapitel: 'Rumpel', seite: 'am tresen' }, { kapitel: 'Rumpel', seite: 'Der Bahnhof' },
    { kapitel: 'Olten', seite: '' }, { kapitel: 'Rumpel', seite: '' }, { seite: 'Zu Hause' }, null,
  ].filter(Boolean), idMaps), [110, 100, 111]);
});

test('Lauf speichert namenlos + Abschnitte; sie zählen als Beleg und als erste Erwähnung', async () => {
  const id = save({ ...KELLNERIN, abschnitte: [{ kapitel: 'Rumpel', seite: 'Zu Hause' }] });
  assert.equal(row(id).namenlos, 1);
  assert.deepEqual(belege(id), [{ page_id: 111, quelle: 'analyse' }]);
  assert.deepEqual(listMentionPages('figure', 1, ME).get('fig_1'), [{ page_id: 111, count: 0 }]);
  await linkFirstMentions(1);
  assert.equal(row(id).erste_erwaehnung_page_id, 111);
});

test('leere Liste löscht nichts, ein Eigenname schon', () => {
  const id = save({ ...KELLNERIN, abschnitte: [] });
  assert.equal(belege(id).length, 1);
  saveAnalysedAbschnitte(id, { namenlos: false, abschnitte: [] }, idMaps);
  assert.equal(belege(id).length, 0);
});

test('Vermutung: nur wo nichts belegt ist, markiert, nie als erste Erwähnung', async () => {
  const id = row(db.prepare("SELECT id FROM figures WHERE fig_id = 'fig_1'").get().id).id;
  db.prepare('UPDATE figures SET erste_erwaehnung_page_id = NULL WHERE id = ?').run(id);
  db.prepare('INSERT OR IGNORE INTO figure_appearances (figure_id, chapter_id) VALUES (?, 11)').run(id);
  assert.deepEqual(listUnlocatedFigures(1).map(f => [f.id, f.kapitel]), [[id, [11]]]);
  replaceSemanticBelege(1, [{ figure_id: id, page_id: 110 }]);
  assert.deepEqual(listMentionPages('figure', 1, ME).get('fig_1'), [{ page_id: 110, count: 0, vermutet: true }]);
  await linkFirstMentions(1);
  assert.equal(row(id).erste_erwaehnung_page_id, null);
  // Ein Beleg der Analyse verdrängt die Vermutung.
  saveAnalysedAbschnitte(id, { namenlos: true, abschnitte: [{ kapitel: 'Rumpel', seite: 'Zu Hause' }] }, idMaps);
  assert.deepEqual(belege(id), [{ page_id: 111, quelle: 'analyse' }]);
  assert.deepEqual(listUnlocatedFigures(1), []);
});

test('Umbenennen durch den Autor hebt «ohne Eigennamen» auf, auch beim nächsten Lauf', () => {
  patchFigure(1, ME, 'fig_1', { name: 'Rosa Keller' });
  const id = db.prepare("SELECT id FROM figures WHERE name = 'Rosa Keller'").get().id;
  assert.equal(row(id).namenlos, null);
  assert.equal(save(KELLNERIN), id);
  assert.equal(row(id).name, 'Rosa Keller');
  assert.equal(row(id).namenlos, null);
});

test('ein Eigenname als Rufname hebt «ohne Eigennamen» auf, eine Rolle nicht', () => {
  const id = saveFigurenToDb(1, [{ ...KELLNERIN, id: 'fig_7', name: 'Mann im Mantel', kurzname: '' }], ME, idMaps, { onMissing: 'keep' }).rowIdByFigId.fig_7;
  const figId = db.prepare('SELECT fig_id FROM figures WHERE id = ?').pluck().get(id);
  patchFigure(1, ME, figId, { kurzname: 'Wirt' });
  assert.equal(row(id).namenlos, 1);
  patchFigure(1, ME, figId, { kurzname: 'Rosa' });
  assert.equal(row(id).namenlos, null);
  db.prepare('DELETE FROM figures WHERE id = ?').run(id);
});

test('Belege aus einem ausgefallenen Kapitel bleiben stehen', () => {
  const id = save(KELLNERIN);
  db.prepare('DELETE FROM figure_page_belege WHERE figure_id = ?').run(id);
  for (const p of [100, 111]) db.prepare("INSERT INTO figure_page_belege (figure_id, page_id, quelle) VALUES (?, ?, 'analyse')").run(id, p);
  const f = { namenlos: true, abschnitte: [{ kapitel: 'Rumpel', seite: 'Am Tresen' }] };
  saveAnalysedAbschnitte(id, f, idMaps, { keepChapterIds: new Set([10]) });
  assert.deepEqual(belege(id).map(b => b.page_id), [100, 110]);
  saveAnalysedAbschnitte(id, f, idMaps);
  assert.deepEqual(belege(id).map(b => b.page_id), [110]);
});

test('Abschnitte zusammenführen und teilen: die Belege bleiben', () => {
  const { applyMergeSideEffects } = require('../../lib/content-store/backends/localdb-merge-anchors');
  const { applySplitSideEffects } = require('../../lib/content-store/backends/localdb-split-anchors');
  const id = save(KELLNERIN);
  const setze = (...r) => {
    db.prepare('DELETE FROM figure_page_belege WHERE figure_id = ?').run(id);
    for (const [p, q] of r) db.prepare('INSERT INTO figure_page_belege (figure_id, page_id, quelle) VALUES (?, ?, ?)').run(id, p, q);
  };
  const s = (page_id) => ({ page_id, book_id: 1, updated_at: 'x' });
  setze([110, 'semantik'], [111, 'analyse']);
  applyMergeSideEffects({ a: s(110), b: s(111), now: 'y' });
  assert.deepEqual(belege(id), [{ page_id: 110, quelle: 'analyse' }]);
  setze([110, 'analyse']);
  applySplitSideEffects({ pageId: 110, newId: 111, bookId: 1, headHtml: '<p>a</p>', tailHtml: '<p>b</p>', prevUpdatedAt: 'x', now: 'y' });
  assert.deepEqual(belege(id).map(b => b.page_id), [110, 111]);
});

test('Teilen: die erste Erwähnung unter einem Alias zieht mit', () => {
  const { applySplitSideEffects } = require('../../lib/content-store/backends/localdb-split-anchors');
  const id = save(KELLNERIN);
  db.prepare("INSERT OR IGNORE INTO figure_aliases (figure_id, book_id, alias) VALUES (?, 1, 'Zenobia')").run(id);
  db.prepare('UPDATE figures SET erste_erwaehnung_page_id = 110 WHERE id = ?').run(id);
  applySplitSideEffects({ pageId: 110, newId: 111, bookId: 1, headHtml: '<p>nichts</p>', tailHtml: '<p>Zenobia kam.</p>', prevUpdatedAt: 'x', now: 'y' });
  assert.equal(row(id).erste_erwaehnung_page_id, 111);
  db.prepare("DELETE FROM figure_aliases WHERE alias = 'Zenobia'").run();
});

test('Semantik nimmt den besten Abschnitt nur mit klarem Abstand', () => {
  const t = (...s) => s.map((score, i) => ({ entity_id: i + 1, score }));
  assert.equal(waehleAbschnitt(t(0.6, 0.55), 5), 1);
  assert.equal(waehleAbschnitt(t(0.6, 0.59), 5), null);
  assert.equal(waehleAbschnitt(t(0.45, 0.2), 5), null);
  assert.equal(waehleAbschnitt(t(0.4), 1), 1);
  assert.equal(waehleAbschnitt([], 3), null);
});

test('Konsolidierung verliert die Abschnitte nicht', () => {
  const a = { kapitel: 'Rumpel', seite: 'Am Tresen' };
  const out = [{ id: 'fig_1', name: 'Bedienung im Rumpel', quellnamen: ['Kellnerin im Rumpel'], abschnitte: [] }];
  restoreOmittedFiguren([{ kapitel: 'Rumpel', figuren: [{ id: 'fig_9', name: 'Kellnerin im Rumpel', namenlos: true, abschnitte: [a, a] }] }], out);
  assert.deepEqual(out[0].abschnitte, [a]);
});

test('Verschmelzen zweier Varianten: Abschnitte vereinigt, ein Eigenname gewinnt', () => {
  const { mergeDuplicateFiguren } = require('../../routes/jobs/komplett/figuren-merge');
  const f = (id, namenlos, seite) => ({ id, name: 'Kellnerin im Rumpel', namenlos, kapitel: [{ name: 'Rumpel' }], beziehungen: [], abschnitte: [{ kapitel: 'Rumpel', seite }] });
  const merge = (a, b) => { const r = mergeDuplicateFiguren([a, b]); return (r.figuren || r)[0]; };
  const beide = merge(f('fig_1', true, 'Am Tresen'), f('fig_2', true, 'Zu Hause'));
  assert.equal(beide.namenlos, true);
  assert.deepEqual(beide.abschnitte.map(a => a.seite), ['Am Tresen', 'Zu Hause']);
  assert.equal(merge(f('fig_1', true, 'Am Tresen'), f('fig_2', false, 'Zu Hause')).namenlos, false);
});

test('Verortung über den Index: nur im eigenen Kapitel, nur für Figuren ohne Beleg', async () => {
  const chunks = require('../../db/semantic-chunks');
  const { locateDescribedFigures } = require('../../routes/jobs/figure-locate');
  const vec = (...v) => Float32Array.from(v);
  const put = (kind, id, v) => chunks.replaceEntity(kind, id, 1, 'm', 2, [{ chunk_ix: 0, content_hash: `${kind}${id}`, vector: v, text: 't' }]);
  const id = saveFigurenToDb(1, [{ ...KELLNERIN, id: 'fig_2', name: 'Mann mit Hut' }], ME, idMaps, { onMissing: 'stale' }).rowIdByFigId.fig_2;
  db.prepare('DELETE FROM figure_page_belege').run();
  db.prepare('INSERT OR IGNORE INTO figure_appearances (figure_id, chapter_id) VALUES (?, 11)').run(id);
  put('figure', id, vec(1, 0));
  put('page', 100, vec(1, 0)); // bester Treffer des Buchs, aber anderes Kapitel
  put('page', 110, vec(0.9, 0.4));
  put('page', 111, vec(0.1, 1));
  assert.deepEqual(await locateDescribedFigures(1, 'm'), { gesucht: 1, gefunden: 1 });
  assert.deepEqual(belege(id), [{ page_id: 110, quelle: 'semantik' }]);
  // Belegt der nächste Lauf sie, verschwindet die Vermutung.
  db.prepare('INSERT INTO page_figure_mentions (page_id, figure_id, count) VALUES (111, ?, 1)').run(id);
  assert.deepEqual(await locateDescribedFigures(1, 'm'), { gesucht: 0, gefunden: 0 });
  assert.deepEqual(belege(id), []);
});

test('neu geschriebenes Kapitel, das die Analyse noch nicht kennt: jede Nennung zählt', async () => {
  const { writeFigureMentionsForPageAllUsers } = require('../../lib/figure-mentions');
  db.prepare("INSERT INTO figures (book_id, fig_id, name, updated_at, user_email) VALUES (1, 'fig_t', 'Thomas Keller', 'x', ?)").run(ME);
  const id = db.prepare("SELECT id FROM figures WHERE fig_id = 'fig_t'").get().id;
  db.prepare('INSERT INTO figure_appearances (figure_id, chapter_id) VALUES (?, 10)').run(id);
  db.prepare("INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (12, 1, 'Neu', 12, 'x')").run();
  db.prepare("INSERT INTO pages (page_id, book_id, chapter_id, page_name, position, updated_at) VALUES (120, 1, 12, 'Frisch', 120, 'x')").run();
  const count = (pageId) => db.prepare('SELECT COALESCE(SUM(count), 0) n FROM page_figure_mentions WHERE page_id = ? AND figure_id = ?').get(pageId, id).n;
  const text = 'Und dann war da der Thomas.';
  await writeFigureMentionsForPageAllUsers(120, 1, text);
  assert.equal(count(120), 1);
  // Kapitel, das die Analyse kennt, aber ohne diese Figur: strengere Regel.
  await writeFigureMentionsForPageAllUsers(110, 1, text);
  assert.equal(count(110), 0);
});

test('Namen für die Prompts sagen, ob eine Figur ohne Eigennamen ist', () => {
  const { getFigurenNamen } = require('../../routes/jobs/shared/queries');
  db.prepare("INSERT INTO figures (book_id, fig_id, name, namenlos, updated_at, user_email) VALUES (1, 'fig_n', 'Frau am Fenster', 1, 'x', ?)").run(ME);
  assert.equal(getFigurenNamen(1, ME).find(f => f.fig_id === 'fig_n').namenlos, 1);
});

test('ein echter Name als Alias (zusammengeführte Figuren) hebt «ohne Eigennamen» auch im nächsten Lauf auf', () => {
  const { addFigureAliases } = require('../../db/figures/aliases');
  const F = { ...KELLNERIN, id: 'fig_8', name: 'Mann am Kiosk', kurzname: '' };
  const lauf = () => saveFigurenToDb(1, [F], ME, idMaps, { onMissing: 'keep' }).rowIdByFigId.fig_8;
  const id = lauf();
  addFigureAliases(id, 1, ['Kioskverkäufer']);
  assert.equal(lauf(), id);
  assert.equal(row(id).namenlos, 1, 'eine Rolle ist kein Name');
  addFigureAliases(id, 1, ['Telefonstimme']);
  assert.equal(lauf(), id);
  assert.equal(row(id).namenlos, 1, 'mit einer Umschreibung zusammengeführt: bleibt namenlos');
  // Die Zusammenführung mit einer benannten Figur hebt die Angabe auf (db/entity-merge.js).
  addFigureAliases(id, 1, ['Beat']);
  db.prepare('UPDATE figures SET namenlos = NULL WHERE id = ?').run(id);
  assert.equal(lauf(), id);
  assert.equal(row(id).namenlos, null);
  db.prepare('DELETE FROM figures WHERE id = ?').run(id);
});
