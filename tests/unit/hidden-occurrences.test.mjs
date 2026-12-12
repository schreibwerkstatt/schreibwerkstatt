// Vom gelernten Gate ausgeblendete Beat-/Motiv-Fundstellen: gespeichert, aber
// kein Beleg. Board-Zahl, Ist-Dichte, Kapitelband und KI-Kontext sehen sie nie;
// Beat-Popover und Motiv-Detail bekommen sie auf ausdrücklichen Wunsch.
// Doku: docs/semantic-learning.md#ausgeblendete-fundstellen

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

const require = createRequire(import.meta.url);
useTmpDb('hidden-occurrences');

const schema = require('../../db/schema');
const appUsers = require('../../db/app-users');
const motifs = require('../../db/motifs');
const plot = require('../../db/plot');
const { db } = require('../../db/connection');

const USER = 'hidden@x.test';
const BOOK = 884001;

function seedPage(name) {
  const ch = db.prepare(`INSERT INTO chapters (book_id, chapter_name, updated_at)
    VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`).run(BOOK, `K ${name}`).lastInsertRowid;
  return db.prepare(`INSERT INTO pages (book_id, chapter_id, page_name, body_html, updated_at)
    VALUES (?, ?, ?, '<p>x</p>', strftime('%Y-%m-%dT%H:%M:%fZ','now'))`).run(BOOK, ch, name).lastInsertRowid;
}

appUsers.createUser({ email: USER, displayName: 'Hidden' });
schema.upsertBookByName(BOOK, 'Ausgeblendet');
const P1 = seedPage('Beleg');
const P2 = seedPage('Verworfen');

test('Beat: ausgeblendete Fundstelle zählt nicht, das Board bekommt sie separat', () => {
  const act = plot.createAct(BOOK, USER, { name: 'A' });
  const beat = plot.createBeat(BOOK, act.id, USER, { titel: 'Beat' });
  plot.replaceBeatOccurrences(beat.id, BOOK, [
    { kind: 'page', pageId: P1, score: 0.7, snippet: 'Beleg', source: 'semantic' },
    { kind: 'page', pageId: P2, score: 0.6, snippet: 'verworfen', source: 'semantic', hidden: true },
  ]);
  const plain = plot.beatOccurrenceMap(BOOK, USER).get(beat.id);
  assert.equal(plain.count, 1);
  assert.deepEqual(plain.top.map(o => o.page_id), [P1]);
  assert.equal(plain.hidden, undefined, 'ohne includeHidden kein Feld');

  const board = plot.beatOccurrenceMap(BOOK, USER, { includeHidden: true }).get(beat.id);
  assert.equal(board.count, 1);
  assert.equal(board.hiddenCount, 1);
  assert.deepEqual(board.hidden.map(o => o.page_id), [P2]);

  // Nur ausgeblendete Fundstellen: für jeden anderen Leser «nicht verankert».
  plot.replaceBeatOccurrences(beat.id, BOOK, [
    { kind: 'page', pageId: P2, score: 0.6, snippet: 'verworfen', source: 'semantic', hidden: true },
  ]);
  assert.equal(plot.beatOccurrenceMap(BOOK, USER).has(beat.id), false);
  const onlyHidden = plot.beatOccurrenceEntry(beat.id, { includeHidden: true });
  assert.equal(onlyHidden.count, 0);
  assert.equal(onlyHidden.hiddenCount, 1);
});

// Die Belege-Liste ist auf 8 gekappt («+n weitere» zählt den Rest), die
// ausgeblendeten nicht: jede muss im Popover korrigierbar bleiben.
test('Beat: alle ausgeblendeten Fundstellen kommen ins Board, nicht nur die ersten 8', () => {
  const act = plot.createAct(BOOK, USER, { name: 'Viele' });
  const beat = plot.createBeat(BOOK, act.id, USER, { titel: 'Viele verworfen' });
  const pages = Array.from({ length: 10 }, (_, i) => seedPage(`V${i}`));
  plot.replaceBeatOccurrences(beat.id, BOOK, pages.map((p, i) => ({
    kind: 'page', pageId: p, score: 0.6 - i / 100, snippet: `v${i}`, source: 'semantic', hidden: true,
  })));
  const e = plot.beatOccurrenceEntry(beat.id, { includeHidden: true });
  assert.equal(e.hiddenCount, 10);
  assert.equal(e.hidden.length, 10);
});

test('Motiv: Ist-Dichte, Kapitelband und KI-Leser ohne, Detail mit Flag', () => {
  const m = motifs.createMotif(BOOK, USER, { name: 'Spiegel' });
  motifs.replaceOccurrences(m.id, BOOK, [
    { kind: 'page', pageId: P1, score: 0.7, snippet: 'Beleg', source: 'semantic' },
    { kind: 'page', pageId: P2, score: 0.6, snippet: 'verworfen', source: 'semantic', hidden: true },
  ]);
  const node = motifs.getGraph(BOOK, USER).motifs.find(x => x.id === m.id);
  assert.equal(node.occurrenceCount, 1);
  assert.equal(node.occChapters.reduce((s, c) => s + c.n, 0), 1);
  assert.deepEqual(motifs.listOccurrences(m.id, 0, USER).map(o => o.page_id), [P1]);
  const detail = motifs.listOccurrences(m.id, 0, USER, { includeHidden: true });
  assert.deepEqual(detail.map(o => [o.page_id, o.hidden]), [[P1, false], [P2, true]]);
});
