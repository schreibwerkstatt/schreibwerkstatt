// Karten-Verhalten rund um Aktionsmenüs und Edit-Formulare, ohne Browser: Fehler
// bleiben sichtbar, Menüs öffnen am ⋯-Knopf auch neben einem offenen Formular,
// Löschfragen nennen den Eintrag, ein verschwundener Eintrag nimmt nichts Getipptes mit.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const stores = {
  nav: { selectedBookId: '7', tree: [] }, shell: { uiLocale: 'de' }, catalog: { globalZeitstrahl: [] },
  badges: { ideenCounts: {}, chapterIdeenCounts: {} },
};
const factories = {};
globalThis.window = globalThis.window || {};
window.Alpine = { data: (n, f) => { factories[n] = f; }, store: (n) => stores[n] };
globalThis.Alpine = window.Alpine;
globalThis.Element = globalThis.Element || class {};
window.addEventListener = () => {};
window.dispatchEvent = () => true;

const load = (p) => import('../../public/js/' + p);
(await load('cards/submissions-card.js')).registerSubmissionsCard();
(await load('cards/sources-card.js')).registerSourcesCard();
(await load('cards/world-facts-card.js')).registerWorldFactsCard();
const { ereignisEditMethods } = await load('cards/ereignisse/edit.js');
const { ideenSharedMethods } = await load('book/ideen-methods-shared.js');
const { ideenMethods } = await load('book/ideen.js');
const { crudMethods: motivCrud } = await load('book/motiv/crud.js');
const plotActs = Object.values(await load('book/plot/acts.js')).find(m => m?.moveAct);
const plotThreads = Object.values(await load('book/plot/threads.js')).find(m => m?.moveThread);
const { contextMenuMethods } = await load('figur-werkstatt/context-menu.js');

const { draftFromSubmission } = await load('book/submissions.js');
const partial = (n) => readFileSync(new URL(`../../public/partials/${n}.html`, import.meta.url), 'utf8');

let answer, asked;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
beforeEach(() => {
  asked = [];
  stores.nav.selectedBookId = '7';
  answer = () => json({});
  window.__app = {
    t: (k, p) => k + (p ? JSON.stringify(p) : ''), tn: (k) => k, canEdit: () => true,
    appConfirm: async (o) => { asked.push(o); return false; },
  };
  globalThis.fetch = async (url, o = {}) => answer(String(url), o.method || 'GET');
});

test('Einreichungen: der Konflikt beim Schnellwechsel bleibt nach dem Neuladen stehen', async () => {
  const c = factories.submissionsCard();
  answer = (u, m) => (m === 'PATCH' ? json({ error_code: 'SUBMISSION_CONFLICT' }, 409) : json({ submissions: [{ id: 1 }] }));
  await c._subPatch({ id: 1 }, { status: 'zusage' });
  assert.equal(c.subError, 'submissions.conflict.quick');
  assert.equal(c.submissions.length, 1);
});

test('Einreichungen und Quellen: der ⋯-Knopf öffnet das Menü auch neben dem offenen Formular', () => {
  for (const [name, open, id] of [['submissionsCard', 'subOpenMenu', 'subEditingId'], ['sourcesCard', 'srcOpenMenu', 'srcEditingId']]) {
    const c = factories[name]();
    const opened = [];
    c.openActionMenu = (ev) => opened.push(ev.type);
    c[id] = 5;
    c[open]({ type: 'contextmenu' }, { id: 5 });
    c[open]({ type: 'click' }, { id: 5 });
    assert.deepEqual(opened, ['click'], name);
  }
});

test('Einreichungen: ein Verlaufseintrag aktualisiert die Zeile auch nach dem Schliessen des Panels', async () => {
  const c = factories.submissionsCard();
  Object.assign(c, { submissions: [{ id: 1, updated_at: 'a' }], histSubId: 1, histBookId: '7' });
  const ok = await c._histSend(async () => { c.histSubId = null; return { events: [], submission: { id: 1, updated_at: 'b' } }; });
  assert.equal(ok, false);
  assert.equal(c.submissions[0].updated_at, 'b');
});

test('Buchfakten: verschwindet der bearbeitete Fakt, bleibt das Getippte als neuer Fakt', async () => {
  const c = factories.worldFactsCard();
  const f = { id: 3, kategorie: 'sonstiges', subjekt: 'Rad', fakt: 'rot' };
  c.fakten = [f];
  c.wfStartEdit(f);
  answer = () => json({ fakten: [] });
  await c.loadWorldFacts();
  assert.equal(c.wfEdit.mode, null, 'unverändert → Formular zu');
  c.fakten = [f];
  c.wfStartEdit(f);
  c.wfEdit.draft.fakt = 'blau';
  await c.loadWorldFacts();
  assert.equal(c.wfEdit.mode, 'new');
  assert.equal(c.wfEdit.draft.fakt, 'blau');
  assert.match(c.wfEdit.error, /gone/);
});

test('Buchfakten: ein Ladefehler steht in der Karte, der nächste Erfolg räumt ihn ab', async () => {
  const c = factories.worldFactsCard();
  answer = () => json({ error_code: 'X' }, 500);
  await c.loadWorldFacts();
  assert.ok(c.wfLoadError);
  answer = () => json({ fakten: [] });
  await c.loadWorldFacts();
  assert.equal(c.wfLoadError, '');
});

test('Ereignisse: ein verschwundenes Ereignis meldet den verlorenen Entwurf', async () => {
  const flashes = [];
  const c = { ...ereignisEditMethods, eventEditId: 1, eventEditDraft: { ereignis: 'x' }, _flashMessage: (m, e) => flashes.push(e) };
  await c.openEventEdit({ id: 2 });
  assert.deepEqual(flashes, [true]);
  assert.equal(c.eventEditId, 2);
});

test('Löschfrage nennt die Idee', async () => {
  await ideenSharedMethods.deleteIdee.call({ ...ideenSharedMethods }, { id: 1, content: 'Brief am Anfang' });
  assert.match(asked[0].message, /Brief am Anfang/);
});

test('Ideen: Löschen nach einem Abschnittswechsel zählt die Plakette des alten Orts herunter', () => {
  stores.badges.ideenCounts = { 10: 2 };
  const c = { ...ideenMethods, ideen: [] };
  c._afterIdeenRemoved([{ id: 1, page_id: 10, status: 'offen' }]);
  assert.equal(stores.badges.ideenCounts[10], 1);
});

test('Motive: neu Angelegtes verschwindet nicht hinter der Suche', () => {
  const c = { ...motivCrud, motivQuery: 'rad' };
  c._revealCreated('Fahrrad');
  assert.equal(c.motivQuery, 'rad');
  c._revealCreated('Wasser');
  assert.equal(c.motivQuery, '');
});

test('Plot: Verschieben ist am Rand gesperrt, archivierte Nachbarn zählen nicht', () => {
  const acts = [{ id: 1, position: 0, archiviert: 1 }, { id: 2, position: 1 }, { id: 3, position: 2 }];
  const a = { ...plotActs, acts, _actVisible: (x) => !x.archiviert };
  assert.deepEqual([a.canMoveAct(acts[1], -1), a.canMoveAct(acts[1], 1), a.canMoveAct(acts[2], 1)], [false, true, false]);
  const threads = [{ id: 1, position: 0 }, { id: 2, position: 1 }];
  const t = { ...plotThreads, threads };
  assert.deepEqual([t.canMoveThread(threads[0], -1), t.canMoveThread(threads[0], 1)], [false, true]);
});

test('Mindmap: kein Geschwister-Knoten am Wurzelknoten', () => {
  const c = { ...contextMenuMethods, _jm: { get_node: (id) => ({ isroot: id === 'root' }) } };
  assert.deepEqual([c.canAddSibling('root'), c.canAddSibling('n1'), c.canAddSibling(null)], [false, true, false]);
});

test('Buchfakten: der gerettete Fakt gilt als ungespeichert', async () => {
  const c = factories.worldFactsCard();
  c.fakten = [{ id: 3, kategorie: 'sonstiges', subjekt: 'Rad', fakt: 'rot' }];
  c.wfStartEdit(c.fakten[0]);
  c.wfEdit.draft.fakt = 'blau';
  answer = () => json({ fakten: [] });
  await c.loadWorldFacts();
  assert.equal(c.wfEdit.rescued, true);
  assert.match(partial('world-facts-edit'), /x-unsaved="[^"]*dirty: \(\) => wfEdit\.rescued/);
  c.wfCancelEdit();
  assert.equal(c.wfEdit.rescued, false);
});

test('Einreichungen: der Schnellwechsel zieht das offene Formular mit, Getipptes bleibt', async () => {
  const c = factories.submissionsCard();
  const row = { id: 1, recipient: 'Agentur A', status: 'gesendet', response_on: null, notes: '', updated_at: 'a' };
  c.submissions = [row];
  c.subEditingId = 1;
  c._setSubDraft(draftFromSubmission(row));
  c.subDraft.notes = 'getippt';
  const after = { ...row, status: 'zusage', response_on: '2026-12-30', updated_at: 'b' };
  answer = (u, m) => json(m === 'PATCH' ? after : { submissions: [after] });
  await c._subPatch(row, { status: 'zusage' });
  assert.equal(c.subDraft.expected_updated_at, 'b');
  assert.equal(c.subDraft.status, 'zusage');
  assert.equal(c.subDraft.response_on, '2026-12-30');
  assert.equal(c.subDraft.notes, 'getippt');
  assert.equal(c.subFormDirty(), true);
  c.subDraft.notes = '';
  assert.equal(c.subFormDirty(), false);
});

test('Quellen: Archivieren aus dem Menü gilt auch im offenen Formular, ohne als Eingabe zu zählen', async () => {
  const c = factories.sourcesCard();
  const s = { id: 4, title: 'T', archived: 0 };
  Object.assign(c, { sources: [s], srcEditingId: 4, srcDraft: { title: 'T', archived: 0 }, _sourcesChanged() {} });
  const before = JSON.stringify(c.srcUnsavedDraft());
  answer = (u, m) => (m === 'PUT' ? json({}) : json([{ ...s, archived: 1 }]));
  await c.toggleSourceArchived(s);
  assert.equal(c.srcDraft.archived, 1);
  assert.equal(JSON.stringify(c.srcUnsavedDraft()), before);
  c.srcDraft.archived = false;
  assert.notEqual(JSON.stringify(c.srcUnsavedDraft()), before);
  assert.match(partial('sources-form'), /draft: \(\) => srcUnsavedDraft\(\)/);
});

test('Bearbeiten am schon offenen Eintrag lässt das Getippte stehen', () => {
  const src = factories.sourcesCard();
  Object.assign(src, { sources: [{ id: 4, title: 'alt' }], srcEditingId: 4, srcDraft: { title: 'getippt' }, _srcReveal() {} });
  src.startEditSource({ id: 4, title: 'alt' });
  assert.equal(src.srcDraft.title, 'getippt');
  const sub = factories.submissionsCard();
  Object.assign(sub, { submissions: [{ id: 1 }], subEditingId: 1, subDraft: { notes: 'getippt' } });
  sub.startEditSubmission({ id: 1 });
  assert.equal(sub.subDraft.notes, 'getippt');
});

test('Bearbeiten nimmt den aktuellen Stand der Zeile, nicht den beim Klick', () => {
  const src = factories.sourcesCard();
  Object.assign(src, { sources: [{ id: 4, title: 'neu' }], srcIsOwner: () => true, _srcReveal() {} });
  src.startEditSource({ id: 4, title: 'alt' });
  assert.equal(src.srcDraft.title, 'neu');
  const sub = factories.submissionsCard();
  sub.submissions = [{ id: 1, notes: 'neu', updated_at: 'b' }];
  sub.startEditSubmission({ id: 1, notes: 'alt', updated_at: 'a' });
  assert.equal(sub.subDraft.expected_updated_at, 'b');
});

test('Wechsel bei geleertem Text: verworfen statt «Speichern fehlgeschlagen»', async () => {
  for (const [file, commit] of [['ideen-board-list', 'commitEdit(idee)'], ['ideen-board-grid', 'commitEdit(idee)'],
    ['ideen-edit', 'commitEditIdee(idee)'], ['plot-board-grid', 'commitEditThread(row.lane.thread)']]) {
    const saves = [...partial(file).matchAll(/x-unsaved="\{ key: \(\) => editing[^"]*?save: \(\) => ([^,]+)/g)].map(m => m[1]);
    assert.deepEqual(saves, [commit], file);
  }
  const act = { ...plotActs, editingActId: 2, actDraft: ' ', errorMessage: '' };
  await act.saveEditAct({ id: 2, name: 'Eins' });
  assert.equal(act.editingActId, null);
  assert.equal(act.errorMessage, '');
});

test('Buchfakten: gespeichert wird nur, was seit dem Öffnen geändert wurde', async () => {
  const c = factories.worldFactsCard();
  c.fakten = [{ id: 3, kategorie: 'sonstiges', subjekt: 'Rad', fakt: 'rot' }];
  c.wfStartEdit(c.fakten[0]);
  const sent = [];
  globalThis.fetch = async (url, o = {}) => {
    if (o.method === 'PATCH') sent.push(JSON.parse(o.body));
    return json({ fakten: [] });
  };
  // Der zweite Tab hat den Text inzwischen geändert; hier steht noch der alte.
  c.wfEdit.draft.subjekt = 'Velo';
  await c.wfSaveEdit();
  assert.deepEqual(sent, [{ subjekt: 'Velo' }]);
  // Nichts geändert: kein Request, Formular zu.
  c.fakten = [{ id: 3, kategorie: 'sonstiges', subjekt: 'Rad', fakt: 'rot' }];
  c.wfStartEdit(c.fakten[0]);
  await c.wfSaveEdit();
  assert.equal(sent.length, 1);
  assert.equal(c.wfEdit.mode, null);
});

test('Ereignisse: lädt die Liste bei offenem Formular nach, setzt das Speichern Fremdes nicht zurück', async () => {
  const ev = { id: 1, ereignis: 'Unfall', bedeutung: 'alt', typ: 'extern', subtyp: 'sonstiges' };
  const c = { ...ereignisEditMethods, eventEditId: null, eventEditDraft: {}, eventEditBusy: false, _flashMessage() {} };
  window.__app._reloadZeitstrahl = async () => {};
  let sent;
  globalThis.fetch = async (url, o = {}) => { sent = JSON.parse(o.body); return json({}); };
  c.startEventEdit(ev);
  c.eventEditDraft.ereignis = 'Unfall am See';
  await c.saveEventEdit({ ...ev, bedeutung: 'neu aus dem zweiten Tab' });
  assert.deepEqual(sent, { fields: { ereignis: 'Unfall am See' } });
});

test('Ideen-Leiste: gewählte Sortierung gilt über Stufen hinweg, Abgeschlossenes bleibt unten', () => {
  stores.session = { currentUser: { email: 'a@b' } };
  const idee = (id, status, content, due_date, sort_order) => ({ id, status, content, due_date, sort_order, created_at: `2027-01-0${id}` });
  const c = { ...ideenMethods, ideenSort: 'manual', ideen: [
    idee(1, 'offen', 'Beta', null, 1), idee(2, 'in_arbeit', 'Alpha', '2027-02-01', 1),
    idee(3, 'erledigt', 'Aal', '2027-01-01', 1), idee(4, 'offen', 'Gamma', '2027-03-01', 2),
  ] };
  for (const [by, ids] of [['created', [4, 2, 1, 3]], ['due', [2, 4, 1, 3]], ['title', [2, 1, 4, 3]], ['manual', [1, 4, 2, 3]]]) {
    c.setIdeenSort(by);
    assert.deepEqual(c.ideen.map(i => i.id), ids, by);
  }
});
