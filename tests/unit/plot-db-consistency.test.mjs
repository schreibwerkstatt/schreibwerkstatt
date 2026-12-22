// Plot-Werkstatt, DB-Layer: effektives Kapitel (eigenes, sonst vom Strang
// geerbt) in den Kapitel-/Abschnitts-Zählern und der Figuren-Beteiligung,
// Strang-Reorder (Validierung, alles oder nichts, lückenlos) und lückenlose
// Strang-Positionen nach dem Löschen, Lesereihenfolge der Figuren-Beteiligung,
// beatAnchorState = beatAnchorStale + beatAnchorLastRun.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

const require = createRequire(import.meta.url);
useTmpDb('plot-db-consistency');

const schema = require('../../db/schema');
const appUsers = require('../../db/app-users');
const plot = require('../../db/plot');
const { db } = require('../../db/connection');

const USER = 'konsistenz@x.test';
const OTHER = 'andere@x.test';
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
let bookSeq = 772100;

appUsers.createUser({ email: USER, displayName: 'Konsistenz' });
appUsers.createUser({ email: OTHER, displayName: 'Andere' });

function freshBook() {
  const id = ++bookSeq;
  schema.upsertBookByName(id, `Buch ${id}`);
  return id;
}
const seedKapitel = (B, name) => db.prepare('INSERT INTO chapters (book_id, chapter_name) VALUES (?, ?)').run(B, name).lastInsertRowid;
let pageSeq = 9_772_000;
const seedSeite = (B, chapterId) => {
  const id = ++pageSeq;
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, chapter_id, updated_at) VALUES (?, ?, ?, ?, ${NOW})`).run(id, B, `S${id}`, chapterId);
  return id;
};
const throwsCode = (fn, code) => assert.throws(fn, e => e.code === code, `erwartet ${code}`);
const threadPositions = (B, user = USER) => db.prepare(
  'SELECT id, position FROM plot_threads WHERE book_id = ? AND user_email = ? ORDER BY position, id'
).all(B, user);

test('chapterBeatCounts/pageBeatCounts zählen das vom Strang geerbte Kapitel mit', () => {
  const B = freshBook();
  const k1 = seedKapitel(B, 'Eins');
  const k2 = seedKapitel(B, 'Zwei');
  const s1 = seedSeite(B, k1);
  const s2 = seedSeite(B, k2);
  const act = plot.createAct(B, USER, { name: 'A' });
  const strang = plot.createThread(B, USER, { name: 'S', chapterId: k1 });
  plot.createBeat(B, act.id, USER, { titel: 'geerbt', threadId: strang.id });
  plot.createBeat(B, act.id, USER, { titel: 'eigenes schlägt Strang', threadId: strang.id, chapterId: k2 });
  plot.createBeat(B, act.id, USER, { titel: 'ohne Strang', chapterId: k2 });
  plot.createBeat(B, act.id, USER, { titel: 'verworfen', threadId: strang.id, verworfen: 1 });
  plot.createBeat(B, act.id, USER, { titel: 'kein Kapitel' });
  const fremd = plot.createAct(B, OTHER, { name: 'F' });
  plot.createBeat(B, fremd.id, OTHER, { titel: 'fremd', chapterId: k1 });

  assert.deepEqual(plot.chapterBeatCounts(B, USER), { [k1]: 1, [k2]: 2 });
  assert.deepEqual(plot.pageBeatCounts(B, USER), { [s1]: 1, [s2]: 2 });
});

test('figurePlotUsage: effektives Kapitel + Lesereihenfolge pro Lane', () => {
  const B = freshBook();
  const k = seedKapitel(B, 'Strangkapitel');
  const anna = db.prepare(`INSERT INTO figures (book_id, user_email, fig_id, name, kurzname, updated_at) VALUES (?, ?, 'fig_a', 'Anna', 'Anna', ${NOW})`).run(B, USER).lastInsertRowid;
  const a1 = plot.createAct(B, USER, { name: 'A1' });
  const a2 = plot.createAct(B, USER, { name: 'A2' });
  const t1 = plot.createThread(B, USER, { name: 'T1', figureId: anna, chapterId: k });
  const t2 = plot.createThread(B, USER, { name: 'T2' });
  plot.forkThreadActs(B, USER, t2.id);
  // T2s eigene Akte haben eigene Positionen 0/1 — eine Sortierung nach
  // Akt-Position verzahnte sie mit T1.
  const own = plot.listActs(B, USER).filter(a => a.thread_id === t2.id);
  plot.createBeat(B, own[0].id, USER, { titel: 'T2 früh', threadId: t2.id, figureIds: [anna] });
  plot.createBeat(B, a2.id, USER, { titel: 'T1 spät', threadId: t1.id });
  plot.createBeat(B, a1.id, USER, { titel: 'T1 früh', threadId: t1.id });

  const usage = plot.figurePlotUsage(B, USER, { sourceFigureId: anna });
  assert.deepEqual(usage.beats.map(b => b.titel), ['T1 früh', 'T1 spät', 'T2 früh']);
  assert.equal(usage.beats[0].kapitel, 'Strangkapitel');
  assert.equal(usage.beats[2].kapitel, null);
  assert.deepEqual(usage.threads.map(t => t.id), [t1.id]);
});

test('reorderThreads: Validierung wie reorderActs, alles oder nichts, lückenlos', () => {
  const B = freshBook();
  const [t1, t2, t3] = ['a', 'b', 'c'].map(name => plot.createThread(B, USER, { name }));
  const fremd = plot.createThread(B, OTHER, { name: 'fremd' });
  const before = threadPositions(B);
  throwsCode(() => plot.reorderThreads(B, USER, [t2.id, t2.id]), 'ORDER_INVALID');
  throwsCode(() => plot.reorderThreads(B, USER, [t2.id, 'x']), 'ORDER_INVALID');
  throwsCode(() => plot.reorderThreads(B, USER, [t2.id, 2.5]), 'ORDER_INVALID');
  throwsCode(() => plot.reorderThreads(B, USER, [t3.id, fremd.id]), 'ORDER_INVALID');
  throwsCode(() => plot.reorderThreads(B, USER, [t3.id, 99999999]), 'ORDER_INVALID');
  throwsCode(() => plot.reorderThreads(B, USER, 'quatsch'), 'ORDER_INVALID');
  assert.deepEqual(threadPositions(B), before, 'nichts geschrieben');

  // Teil-Liste: genannte zuerst, der Rest lückenlos dahinter.
  plot.reorderThreads(B, USER, [t3.id]);
  assert.deepEqual(threadPositions(B), [{ id: t3.id, position: 0 }, { id: t1.id, position: 1 }, { id: t2.id, position: 2 }]);
  plot.reorderThreads(B, USER, [String(t2.id), t1.id, t3.id]);
  assert.deepEqual(threadPositions(B).map(r => r.id), [t2.id, t1.id, t3.id]);
  assert.deepEqual(threadPositions(B, OTHER), [{ id: fremd.id, position: 0 }], 'fremder Strang unberührt');
});

test('deleteThread: Strang-Positionen bleiben lückenlos', () => {
  const B = freshBook();
  const [, t2] = ['a', 'b', 'c', 'd'].map(name => plot.createThread(B, USER, { name }));
  plot.deleteThread(t2.id);
  assert.deepEqual(threadPositions(B).map(r => r.position), [0, 1, 2]);
});

test('beatAnchorState liefert dieselben Werte wie beatAnchorStale + beatAnchorLastRun', () => {
  const B = freshBook();
  assert.deepEqual(plot.beatAnchorState(B, USER), { stale: false, ranAt: null });
  const act = plot.createAct(B, USER, { name: 'A' });
  plot.createBeat(B, act.id, USER, { titel: 'im Buch', status: 'im_buch' });
  const s = plot.beatAnchorState(B, USER);
  assert.deepEqual(s, { stale: plot.beatAnchorStale(B, USER), ranAt: plot.beatAnchorLastRun(B, USER) });
  assert.equal(s.stale, true, 'nie verankert');
  // Geplant zählt nur, wenn der Aufrufer es verlangt; unbekannte Status fallen raus.
  assert.equal(plot.beatAnchorState(B, USER, ['geplant', 'quatsch']).stale, false);
});
