// Plot-/Ideen-Chat: Übergabe an den Recherche-Chat, Archiv-Zugriff, Gliederung und
// offene Ideen im Vorspann des Plot-Chats, Verknüpfung Idee ↔ Beat.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

const require = createRequire(import.meta.url);
useTmpDb('plot-chat-ideen-recherche');

const schema = require('../../db/schema');
const appUsers = require('../../db/app-users');
const ideenDb = require('../../db/ideen');
const plot = require('../../db/plot');
const { db } = require('../../db/connection');
const { executePlotChatTool } = require('../../routes/jobs/plot-chat-tools');
const { loadBoardState, boardOutline, proposalLabel } = require('../../routes/jobs/plot-chat-context');
const { openIdeenOutline } = require('../../routes/jobs/plot-chat-ideen');
const { gliederungOutline } = require('../../routes/jobs/gliederung-outline');
const { collectClassicProposals } = require('../../routes/jobs/plot-chat');
const { proposeRecherche, rechercheContextInfo, RECHERCHE_FRAGE_MAX } = require('../../routes/jobs/recherche-handoff');
const P = await import('../../public/js/prompts.js');
const { proposalStatus, discardedDependency, linkBeatId } = await import('../../public/js/chat/plot-chat-proposals.js');

const USER = 'plotideen@x.test';
const FREMD = 'fremd@x.test';
const BOOK = 770301;
const KAP = 880301;
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
appUsers.createUser({ email: USER });
appUsers.createUser({ email: FREMD });
schema.upsertBookByName(BOOK, 'Ideenbuch');
db.prepare(`INSERT INTO chapters (chapter_id, book_id, chapter_name, updated_at) VALUES (?, ?, 'Dennis', ${NOW})`).run(KAP, BOOK);
db.prepare(`INSERT INTO pages (page_id, book_id, page_name, chapter_id, updated_at) VALUES (990301, ?, 'Zug', ?, ${NOW})`).run(BOOK, KAP);
const act = plot.createAct(BOOK, USER, { name: 'Akt' });
const thread = plot.createThread(BOOK, USER, { name: 'Dennis' });
plot.updateThread(thread.id, { name: 'Dennis', chapterId: KAP });
const beat = plot.createBeat(BOOK, act.id, USER, { titel: 'Aufbruch', chapterId: KAP });
const weg = plot.createBeat(BOOK, act.id, USER, { titel: 'Verworfen' });
plot.updateBeat(weg.id, { verworfen: 1 });
const idee = (content, x = {}) => Number(ideenDb.createIdee({ bookId: BOOK, userEmail: USER, content, ...x }));
const offen = idee('Dennis fährt mit dem Nachtzug', { chapterId: KAP });
const verknuepft = idee('Schon am Beat');
ideenDb.addIdeaLink(verknuepft, BOOK, 'beat', beat.id, USER);
const fertig = idee('Längst erledigt');
ideenDb.updateIdee(fertig, USER, { status: 'erledigt' });
const fremd = Number(ideenDb.createIdee({ bookId: BOOK, userEmail: FREMD, content: 'Privat' }));

const chapterNames = new Map([[KAP, 'Dennis']]);
const mkCtx = () => ({ bookId: BOOK, userEmail: USER, proposals: [], chapterNames, offeredTools: new Set(), logger: { info() {}, warn() {} } });
const textOf = (blocks) => blocks.map(b => b.text).join('\n');

test('Board-Gliederung: Akt, Strang und Kapitel tragen ihre Art in der Kennung, Beats bleiben [#id]', () => {
  const text = boardOutline(loadBoardState(BOOK, USER, chapterNames));
  assert.match(text, new RegExp(`- \\[thread#${thread.id}\\] «Dennis», Kapitel «Dennis» \\[chapter#${KAP}\\]`));
  assert.match(text, new RegExp(`AKT \\[act#${act.id}\\]`));
  assert.match(text, new RegExp(`\\[#${beat.id}\\] «Aufbruch»; geplant; Kapitel «Dennis» \\[chapter#${KAP}\\]`));
});

test('gliederungOutline: kürzere Inhaltsangaben, bevor sie ganz wegfallen', () => {
  const pages = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, name: `S${i}`, chapter_id: 1 }));
  const state = {
    chaptersFlat: [{ id: 1, name: 'K' }], pages, chapterDepth: new Map([[1, 0]]), editStatus: {},
    summaries: new Map(pages.map(p => [p.id, { inhalt: 'w '.repeat(190), stale: false }])),
  };
  const full = gliederungOutline(state);
  const mid = gliederungOutline(state, { budgetChars: full.length - 1 });
  assert.ok(mid.length < full.length * 0.7);
  assert.match(mid, /Inhalt: w w/);
  assert.match(mid, /\[page#20\]/);
});

test('openIdeenOutline: nur eigene offene Ideen, mit Kennung, Ort und Verknüpfung; Deckel wird ausgewiesen', () => {
  const list = ideenDb.listBoardIdeen(BOOK, USER);
  const { text, trimmed } = openIdeenOutline(list);
  assert.match(text, new RegExp(`\\[idee#${offen}\\] «Dennis fährt mit dem Nachtzug»; am Kapitel «Dennis»`));
  assert.match(text, new RegExp(`\\[idee#${verknuepft}\\].*verknüpft: .*«Aufbruch»`));
  assert.doesNotMatch(text, /Längst erledigt|Privat/);
  assert.equal(trimmed, false);
  const small = openIdeenOutline(list, { budgetChars: 100 });
  assert.equal(small.trimmed, true);
  assert.match(small.text, /weitere/);
});

test('propose_idee_link: bestehende Idee an bestehenden Beat; schreibt nichts', async () => {
  const ctx = mkCtx();
  const out = await executePlotChatTool('propose_idee_link', { idee_id: offen, beat_id: beat.id, begruendung: 'gehört dazu' }, ctx);
  assert.equal(out.ok, true, out.error);
  const { begruendung, ...p } = ctx.proposals[0];
  assert.equal(begruendung, 'gehört dazu');
  assert.deepEqual(p, {
    type: 'link_create', idee_id: offen, target_kind: 'beat', target_id: beat.id, ref: 1,
    labels: { idee: 'Dennis fährt mit dem Nachtzug', target: 'Aufbruch' },
  });
  assert.equal(ideenDb.getIdee(offen).links?.length || 0, 0);
  assert.equal(proposalLabel(ctx.proposals[0]), 'Dennis fährt mit dem Nachtzug ↔ Aufbruch');
  assert.match((await executePlotChatTool('propose_idee_link', { idee_id: offen, beat_id: beat.id, begruendung: 'b' }, ctx)).error, /schon vorgeschlagen/);
});

test('propose_idee_link: neue Idee und neuer Beat derselben Antwort über ref', async () => {
  const { proposals, rejected } = await collectClassicProposals([
    { werkzeug: 'propose_beat', act_id: act.id, ohne_strang: true, titel: 'Nachtzug', begruendung: 'b' },
    { werkzeug: 'propose_idee', content: 'Fahrplan prüfen', begruendung: 'b' },
    { werkzeug: 'propose_idee_link', idee_ref: 2, beat_ref: 1, begruendung: 'b' },
  ], { ...mkCtx(), pageById: new Map() }, null);
  assert.equal(rejected, 0);
  assert.equal(proposals[2].idee_ref, 2);
  assert.equal(proposals[2].target_ref, 1);
  assert.deepEqual(proposals[2].labels, { idee: 'Fahrplan prüfen', target: 'Nachtzug' });
});

test('propose_idee_link: unbekannt, fremd, abgeschlossen, verworfener Beat, schon verknüpft → Fehler', async () => {
  const ctx = mkCtx();
  const run = (x) => executePlotChatTool('propose_idee_link', { begruendung: 'b', ...x }, ctx);
  assert.match((await run({ idee_id: 999999, beat_id: beat.id })).error, /gibt es nicht/);
  assert.match((await run({ idee_id: fremd, beat_id: beat.id })).error, /gibt es nicht/);
  assert.match((await run({ idee_id: fertig, beat_id: beat.id })).error, /erledigt/);
  assert.match((await run({ idee_id: offen, beat_id: weg.id })).error, /[Vv]erworfen/);
  assert.match((await run({ idee_id: verknuepft, beat_id: beat.id })).error, /schon verknüpft/);
  assert.ok((await run({ idee_id: offen })).error);
  assert.equal(ctx.proposals.length, 0);
});

test('Frontend-Status link_create: wartet auf neuen Beat und neue Idee, entfällt mit verworfenem Bezug', () => {
  const board = { beats: [{ id: 10 }], acts: [], threads: [], relations: [] };
  const b = { type: 'beat_create', fields: { titel: 'Nachtzug' } };
  const i = { type: 'idee_create', fields: { content: 'Fahrplan' } };
  const l = { type: 'link_create', idee_ref: 2, target_kind: 'beat', target_ref: 1 };
  assert.equal(proposalStatus(l, [b, i, l], board).blocked.key, 'plot.chat.block.refBeat');
  const bDone = { ...b, applied_at: 'x', applied_id: 10 };
  assert.deepEqual(proposalStatus(l, [bDone, i, l], board).blocked, { key: 'ideenBoard.chat.block.refIdee', params: { text: 'Fahrplan' } });
  const iDone = { ...i, applied_at: 'x', applied_id: 5 };
  assert.equal(proposalStatus(l, [bDone, iDone, l], board).blocked, null);
  assert.equal(linkBeatId(l, [bDone, iDone, l], board), 10);
  assert.ok(discardedDependency(l, [bDone, { ...i, status: 'discarded' }, l]));
  assert.equal(proposalStatus({ type: 'link_create', idee_id: 1, target_kind: 'beat', target_id: 99 }, [], board).blocked.key, 'plot.chat.block.beatGone');
});

test('proposeRecherche: eine Übergabe je Antwort, gedeckelt; ohne Frage abgelehnt', () => {
  const ctx = {};
  assert.ok(proposeRecherche({ frage: ' ' }, ctx).error);
  assert.deepEqual(rechercheContextInfo(ctx), {});
  assert.equal(proposeRecherche({ frage: 'A' }, ctx).ok, true);
  assert.equal(proposeRecherche({ frage: `  ${'x'.repeat(RECHERCHE_FRAGE_MAX + 50)}` }, ctx).ok, true);
  assert.equal(rechercheContextInfo(ctx).recherche_hinweis, true);
  assert.equal(rechercheContextInfo(ctx).recherche_frage.length, RECHERCHE_FRAGE_MAX);
});

test('Prompts: Aussenwelt-Regel nennt Archiv und Übergabe nur, wenn angeboten; klassisch keine Übergabe', () => {
  for (const build of [P.buildPlotChatSystemPrompt, P.buildIdeenChatSystemPrompt]) {
    const full = textOf(build('B', { mode: 'agent', toolNames: ['search_research_passages', 'propose_recherche', 'propose_idee', 'final_answer'] }));
    assert.match(full, /AUSSENWELT:/);
    assert.match(full, /search_research_passages/);
    assert.match(full, /`propose_recherche`/);
    const none = textOf(build('B', { mode: 'agent', toolNames: ['final_answer'] }));
    assert.match(none, /AUSSENWELT:/);
    assert.doesNotMatch(none, /propose_recherche|search_research_passages/);
    assert.doesNotMatch(textOf(build('B', { mode: 'classic' })), /propose_recherche/);
  }
  assert.ok(!P.SCHEMA_PLOT_CHAT_CLASSIC.properties.vorschlaege.items.properties.frage);
});

test('Plot-Prompt: Gliederung und offene Ideen im Vorspann, Kennungen erklärt', () => {
  const blocks = P.buildPlotChatSystemPrompt('B', { mode: 'agent', gliederungOutline: '- Kapitel [chapter#1] «K»', ideenOutline: '- [idee#3] «X»' });
  const pre = blocks.find(b => b.preamble).text;
  assert.match(pre, /=== GLIEDERUNG[\s\S]*\[chapter#1\]/);
  assert.match(pre, /=== OFFENE IDEEN[\s\S]*\[idee#3\]/);
  assert.match(pre, /\[thread#id\]/);
  assert.match(blocks[0].text, /`propose_idee_link`/);
});

test('Ideen-Prompt: Ideen beim Wortlaut statt mit Nummer; alle Ideen des Auftrags', () => {
  const sys = P.buildIdeenChatSystemPrompt('B', { mode: 'agent' })[0].text;
  assert.match(sys, /Nummern[^\n]*gehören nur in die Werkzeug-Felder/);
  assert.match(sys, /Prüfe alle Ideen, die der Auftrag umfasst/);
  assert.doesNotMatch(sys, /lieber wenige Ideen/);
});
