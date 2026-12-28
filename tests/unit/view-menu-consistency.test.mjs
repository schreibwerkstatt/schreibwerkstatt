// Gleiche Bedienung ueber alle Karten mit Ansichts-Menue (DESIGN.md
// „Ansichts-Menue") und gleiche Reihenfolge der Kopf-Knoepfe auf den Boards:
//   1. Der Knopf «Ansicht» traegt ueberall dasselbe Icon — auch im
//      Notebook-Editor, der ein eigenes Menue mit Zoom hat.
//   2. Archiv-/Erledigt-Schalter heissen «… einblenden ({n})» und fehlen, wenn
//      es nichts einzublenden gibt.
//   3. Board-Kopf: Chat vor Vollbild, Vollbild zuletzt, beide mit `is-active`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT, PARTIALS_DIR, stripHtmlComments } from './_helpers/scan.mjs';

globalThis.window ??= globalThis;
window.__app = { t: (k, p) => (p?.n == null ? k : `${k}|${p.n}`) };

const { rechercheBoardMethods } = await import('../../public/js/book/recherche/board.js');
const { sourcesMethods } = await import('../../public/js/sources/manage.js');
const { ideenBoardViewMenu } = await import('../../public/js/book/ideen-board/view-menu.js');

const partial = (f) => stripHtmlComments(readFileSync(join(PARTIALS_DIR, f), 'utf8'));
const item = (spec, key) => spec.items.find(i => i.key === key);

test('Knopf «Ansicht»: ein Icon in Filterleiste und Notebook-Editor', () => {
  const triggerIcon = (f) => partial(f).match(/x-bind="trigger"[\s\S]*?icons\.svg#([\w-]+)/)[1];
  assert.equal(triggerIcon('view-menu.html'), 'eye');
  assert.equal(triggerIcon('editor-page-toolbar-view.html'), 'eye');
});

test('Recherche: Archiv-Schalter nennt die Zahl und fehlt ohne Archivierte', () => {
  const spec = (over) => rechercheBoardMethods.viewMenuSpec.call({ archivedCount: rechercheBoardMethods.archivedCount, showArchived: false, researchTotals: { active: 3, archived: 0 }, ...over });
  assert.deepEqual(spec({}).items, []);
  assert.match(item(spec({ researchTotals: { active: 3, archived: 2 } }), 'archived').label, /\|2$/);
  // Eingeschaltet (gemerkt) bleibt er stehen, sonst liesse er sich nicht abschalten.
  assert.ok(item(spec({ showArchived: true }), 'archived'));
});

test('Recherche-Liste: je Stufe ein Ausblende-Schalter, im Status-Board keiner', () => {
  const spec = (items, over) => rechercheBoardMethods.viewMenuSpec.call({
    ...rechercheBoardMethods, itemStatus: (i) => i.status, researchTotals: null,
    viewMode: 'list', showArchived: false, hideEingearbeitet: false, hideVerworfen: false, items, ...over });
  assert.deepEqual(spec([{ status: 'offen' }]).items, []);
  const all = [{ status: 'eingearbeitet' }, { status: 'verworfen' }];
  assert.deepEqual(spec(all).items.map(i => i.key), ['hideEingearbeitet', 'hideVerworfen']);
  assert.deepEqual(spec(all, { viewMode: 'status', hideVerworfen: true }).items, []);
  // Eingeschaltet bleibt er stehen, sonst liesse er sich nicht abschalten.
  assert.ok(item(spec([], { hideVerworfen: true }), 'hideVerworfen'));
});

test('Quellen: Archiv-Schalter nennt die Zahl und fehlt ohne Archivierte', () => {
  const spec = (sources) => sourcesMethods.viewMenuSpec.call({ srcShowArchived: false, sources });
  assert.deepEqual(spec([{ id: 1 }]).items, []);
  assert.match(item(spec([{ archived: 1 }, { archived: 1 }, {}]), 'archived').label, /\|2$/);
});

test('Ideen-Board: Erledigte/Verworfene nennen die Zahl und fehlen ohne solche', () => {
  const spec = (ideen, over) => ideenBoardViewMenu.viewMenuSpec.call({
    ideen, showErledigt: false, showVerworfen: false, statuses: () => ['offen', 'verworfen', 'erledigt'], ...over });
  const none = spec([{ status: 'offen' }]);
  assert.equal(item(none, 'showErledigt'), undefined);
  assert.equal(item(none, 'showVerworfen'), undefined);
  assert.deepEqual(none.items, []);
  const some = spec([{ status: 'erledigt' }, { status: 'erledigt' }, { status: 'verworfen' }]);
  assert.match(item(some, 'showErledigt').label, /\|2$/);
  assert.match(item(some, 'showVerworfen').label, /\|1$/);
  assert.ok(item(spec([], { showErledigt: true }), 'showErledigt'));
});

test('Ideen-Board: das Menü trägt nur die eigene Ansicht, keine Einstellungen', () => {
  const spec = ideenBoardViewMenu.viewMenuSpec.call({
    ideen: [{ status: 'erledigt' }, { status: 'verworfen' }], showErledigt: false, showVerworfen: false,
    statuses: () => ['offen', 'verworfen', 'erledigt'], statusLabel: (s) => s, isStageActive: () => true });
  assert.deepEqual(spec.items.map(i => i.key), ['showErledigt', 'showVerworfen']);
});

test('Schalter-Texte: ein Verb («einblenden» / «Show»), Zahl in Klammern', () => {
  const de = JSON.parse(readFileSync(join(REPO_ROOT, 'public/js/i18n/de.json'), 'utf8'));
  const en = JSON.parse(readFileSync(join(REPO_ROOT, 'public/js/i18n/en.json'), 'utf8'));
  for (const k of ['plot.archive.show', 'sources.showArchived', 'recherche.filter.showArchived',
    'ideenBoard.showErledigt', 'ideenBoard.showVerworfen',
    'kontinuitaet.view.showDismissed', 'kontinuitaet.view.showDiscarded']) {
    assert.match(de[k], / einblenden \(\{n\}\)$/, k);
    assert.match(en[k], /^Show .+ \(\{n\}\)$/, k);
  }
  for (const k of ['plot.filter.hideImBuch', 'plot.filter.hideVerworfen',
    'recherche.filter.hideEingearbeitet', 'recherche.filter.hideVerworfen']) {
    assert.match(de[k], / ausblenden$/, k);
    assert.match(en[k], /^Hide /, k);
  }
  for (const k of ['editor.toolbar.marksOn', 'styleMarks.menuEnabled', 'headline.head.on']) {
    assert.match(de[k], / einblenden$/, k);
  }
});

test('Board-Kopf: Chat vor Vollbild, Vollbild zuletzt, Zustand sichtbar', () => {
  for (const f of ['plot.html', 'ideen-board.html', 'recherche.html', 'motiv.html']) {
    const src = partial(f);
    const head = src.slice(src.indexOf('card-header-aside') > 0 ? src.indexOf('card-header-aside') : 0);
    const btns = [...head.matchAll(/<button\b(?:[^>"]|"[^"]*")*>/g)].map(m => m[0]);
    const full = btns.findIndex(b => /@click="toggle\w*Fullscreen\(\)"/.test(b));
    const chat = btns.findIndex(b => /@click="toggle\w*Chat\(\)"/.test(b));
    assert.ok(full >= 0, `${f}: kein Vollbild-Knopf`);
    assert.match(btns[full], /'is-active': \w+Fullscreen/, `${f}: Vollbild ohne is-active`);
    if (chat >= 0) assert.ok(chat < full, `${f}: Chat steht nach Vollbild`);
  }
});
