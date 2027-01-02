// «Strang entwickeln»: Lücken je Strang (public/js/book/plot/strang.js) und die
// vorbereitete Frage an den Plot-Chat; dazu die Ideen am Kapitel eines Strangs im
// Vorspann des Chats (db/ideen.js#ideasByChapterTree → plot-chat-context.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

const require = createRequire(import.meta.url);
useTmpDb('plot-strang');
const schema = require('../../db/schema');
const { db } = require('../../db/connection');
const appUsers = require('../../db/app-users');
const plot = require('../../db/plot');
const ideenDb = require('../../db/ideen');
const { loadBoardState, boardOutline } = require('../../routes/jobs/plot-chat-context');
const plotPrompts = await import('../../public/js/prompts/plot.js');

const badges = { chapterIdeenCounts: {}, ideenCounts: {}, tree: [] };
const app = {
  t: (k, p) => (p ? `${k}|${Object.values(p).join(',')}` : k),
  tn: (k, n) => `${k}#${n}`,
};
globalThis.window = globalThis.window || {};
window.__app = app;
const boardChats = { plot: { open: false, zoom: false } };
window.Alpine = { store: (name) => (name === 'shell' ? { boardChats } : badges) };
globalThis.Alpine = window.Alpine;
const { threadGaps, ideenByChapterTree, strangMethods } = await import('../../public/js/book/plot/strang.js');

const acts = [
  { id: 1, name: 'Eins', position: 0, thread_id: null },
  { id: 2, name: 'Tat', position: 1, thread_id: null },
  { id: 3, name: 'Archiv', position: 2, thread_id: null, archiviert: 1 },
  { id: 4, name: 'Eigen', position: 0, thread_id: 20 },
];
const beat = (id, thread_id, act_id, x = {}) => ({ id, thread_id, act_id, titel: `B${id}`, status: 'geplant', beschreibung: '', zeit: '', ...x });

test('threadGaps: geplante Beats ohne Beschreibung/Zeit, Akte ohne Beat', () => {
  const [a] = threadGaps({
    acts, threads: [{ id: 10, name: 'A', position: 0 }], ideenByChapter: {},
    beats: [
      beat(1, 10, 1),
      beat(2, 10, 1, { beschreibung: 'x', zeit: '1999' }),
      beat(3, 10, 1, { status: 'im_buch' }),
      beat(4, 10, 2, { verworfen: 1 }),
      beat(5, null, 2),
    ],
  });
  assert.deepEqual([a.geplant, a.ohneText, a.ohneZeit], [2, 1, 1], 'im Buch und verworfen zählen nicht');
  assert.deepEqual(a.leereAkte.map(x => x.name), ['Tat'], 'nur ein verworfener Beat = leer; Archiv zählt nicht');
});

test('threadGaps: eigene Aktstruktur misst gegen die eigenen Akte; Strang-Reihenfolge; Ideen am Kapitel', () => {
  const r = threadGaps({
    acts, beats: [beat(1, 20, 4, { beschreibung: 'x' })], ideenByChapter: { 77: 2 },
    threads: [{ id: 10, name: 'Zwei', position: 1 }, { id: 20, name: 'Eins', position: 0, chapter_id: 77 }],
  });
  assert.deepEqual(r.map(x => x.thread.id), [20, 10]);
  assert.deepEqual(r[0].leereAkte, []);
  assert.equal(r[0].ideen, 2);
  assert.deepEqual(r[1].leereAkte.map(x => x.name), ['Eins', 'Tat']);
});

test('threadGaps: ein Board ganz ohne Zeitangaben meldet keine fehlenden Zeiten', () => {
  const [a] = threadGaps({ acts, threads: [{ id: 10, position: 0 }], beats: [beat(1, 10, 1)], ideenByChapter: {} });
  assert.equal(a.ohneZeit, 0);
});

test('ideenByChapterTree: Kapitel, seine Abschnitte und Unterkapitel zählen zusammen', () => {
  const tree = [
    { type: 'chapter', id: 1, parent_id: null, pages: [{ id: 11 }, { id: 12 }] },
    { type: 'chapter', id: 2, parent_id: 1, pages: [{ id: 21 }] },
    { type: 'chapter', id: 3, parent_id: null, pages: [{ id: 31 }] },
  ];
  assert.deepEqual(ideenByChapterTree(tree, [1, 3, 99, null], { 1: 2, 2: 1 }, { 11: 3, 21: 4, 31: 5, 77: 9 }), { 1: 10, 3: 5 });
  assert.deepEqual(ideenByChapterTree([], [1], { 1: 2 }, {}), { 1: 2 }, 'Baum noch nicht geladen: wenigstens das Kapitel selbst');
});

let toggles = [];
test.beforeEach(() => { boardChats.plot.open = false; toggles = []; });
const card = (x = {}) => Object.assign({
  _memos: {}, _memo: (_k, _d, f) => f(), acts, beats: [beat(1, 10, 1)], threads: [{ id: 10, name: 'Dennis', position: 0 }],
  plotChatInput: '', closed: 0, drafts: [],
  $nextTick() {},
  async togglePlotChat() { boardChats.plot.open = !boardChats.plot.open; toggles.push(boardChats.plot.open); },
  closeActionMenu() { this.closed++; },
  async preparePlotChatDraft(text) { this.drafts.push(text); this.plotChatInput = text; },
}, strangMethods, x);

test('developThread: öffnet den Chat, bereitet die Frage vor und sendet nicht', async () => {
  const c = card();
  await c.developThread(c.threads[0]);
  assert.deepEqual(toggles, [true], 'über denselben Weg wie der Knopf, der Absprung für Esc bleibt gemerkt');
  await c.developThread(c.threads[0]);
  assert.equal(toggles.length, 1, 'schon offen: kein Zuklappen');
  c.closed = 1; c.drafts.length = 1;
  assert.equal(c.closed, 1);
  assert.equal(c.drafts.length, 1);
  assert.match(c.drafts[0], /plot\.strang\.frage\.start\|Dennis/);
  assert.match(c.drafts[0], /plot\.strang\.frage\.akte\|«Tat»/);
  assert.match(c.drafts[0], /plot\.strang\.frage\.text#1/);
});

test('developThread: eigener Entwurf bleibt erhalten, die vorige Vorlage wird ersetzt', async () => {
  const c = card({ plotChatInput: 'Mein Gedanke' });
  await c.developThread(c.threads[0]);
  assert.match(c.plotChatInput, /plot\.strang\.frage\.start[\s\S]*\n\nMein Gedanke$/);
  const d = card();
  await d.developThread(d.threads[0]);
  await d.developThread(d.threads[0]);
  assert.equal(d.plotChatInput.match(/frage\.start/g).length, 1);
});

// ── Vorspann ────────────────────────────────────────────────────────────────
const USER = 'strang@x.test';
const FREMD = 'strang-fremd@x.test';
appUsers.createUser({ email: USER });
appUsers.createUser({ email: FREMD });
const NOW = `strftime('%Y-%m-%dT%H:%M:%fZ','now')`;
let seq = 774200;
function book() {
  const B = ++seq;
  schema.upsertBookByName(B, `Buch ${B}`);
  const chapter = (n, parent = null) => {
    const id = B * 10 + n;
    db.prepare(`INSERT INTO chapters (chapter_id, book_id, chapter_name, parent_chapter_id, updated_at) VALUES (?, ?, ?, ?, ${NOW})`).run(id, B, `K${n}`, parent);
    return id;
  };
  const page = (n, ch) => {
    const id = B * 100 + n;
    db.prepare(`INSERT INTO pages (page_id, book_id, page_name, chapter_id, updated_at) VALUES (?, ?, ?, ?, ${NOW})`).run(id, B, `S${n}`, ch);
    return id;
  };
  const idee = (content, x = {}) => Number(ideenDb.createIdee({ bookId: B, userEmail: USER, content, ...x }));
  return { B, chapter, page, idee };
}
const outline = (B, user = USER) => boardOutline(loadBoardState(B, user), { ideenMarker: plotPrompts.ideenMarker });

test('Vorspann: Ideen am Kapitel des Strangs (samt Unterkapitel) stehen beim Strang', () => {
  const { B, chapter, page, idee } = book();
  const k = chapter(1); const unter = chapter(2, k); const fremd = chapter(3);
  page(1, k); page(2, k);
  plot.createAct(B, USER, { name: 'A' });
  const t = plot.createThread(B, USER, { name: 'Dennis' });
  plot.updateThread(t.id, { name: t.name, chapterId: k });
  idee('Szenario Zug', { chapterId: k });
  idee('Tief unten', { chapterId: unter });
  idee('Anderswo', { chapterId: fremd });
  const done = idee('Erledigtes', { chapterId: k });
  ideenDb.updateIdee(done, USER, { status: 'erledigt' });
  ideenDb.createIdee({ bookId: B, userEmail: FREMD, content: 'Privat', chapterId: k });
  const zeile = outline(B).split('\n').find(l => l.includes('«Dennis»'));
  assert.match(zeile, /Ideen am Kapitel/);
  assert.match(zeile, /«Szenario Zug»/);
  assert.match(zeile, /«Tief unten»/);
  assert.doesNotMatch(outline(B), /Anderswo|Erledigtes|Privat/);
});

test('Vorspann: verknüpfte Kapitel-Idee nur einmal; Kapitel mit einem Abschnitt zählt dessen Ideen', () => {
  const { B, chapter, page, idee } = book();
  const k = chapter(1); const solo = page(1, k);
  const viele = chapter(2); const p2 = page(2, viele); page(3, viele);
  plot.createAct(B, USER, { name: 'A' });
  const t = plot.createThread(B, USER, { name: 'Dennis' });
  plot.updateThread(t.id, { name: t.name, chapterId: k });
  const u = plot.createThread(B, USER, { name: 'Samuel' });
  plot.updateThread(u.id, { name: u.name, chapterId: viele });
  const i = idee('Beides', { pageId: solo });
  ideenDb.addIdeaLink(i, B, 'thread', t.id, USER);
  idee('Am Einzelabschnitt', { pageId: solo });
  idee('Nur Abschnitt', { pageId: p2 });
  const text = outline(B);
  assert.equal(text.match(/«Beides»/g).length, 1);
  assert.match(text, /«Am Einzelabschnitt»/);
  assert.doesNotMatch(text, /Nur Abschnitt/, 'Abschnitts-Ideen eines grossen Kapitels sind Arbeit am Text');
});
