// Offenes, unberührtes Formular über einem Bestand, der sich darunter ändert
// (Live-Abgleich, zweites Gerät, andere Karte): das Schliessen darf den alten
// Stand nicht zurückschreiben, und eine eigene Änderung sendet nur ihr Feld.
// Betroffen: Motiv-, Plot-, Figuren-Werkstatt, Recherche (utils/draft-base.js).
import test from 'node:test';
import assert from 'node:assert/strict';

const nav = { selectedBookId: 1, tree: [], pages: [] };
const Alpine = { store: (n) => (n === 'nav' ? nav : { figuren: [1] }) };
globalThis.Alpine = Alpine;
globalThis.window = globalThis;
globalThis.__app = { t: (k) => k, tn: (k) => k, loadFiguren() {}, refreshPlotBeatCounts() {}, appConfirm: async () => false };
let log = [];
let answer = () => ({});
globalThis.fetch = async (url, opts = {}) => {
  const call = { url: String(url), method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null };
  if (call.method !== 'GET') log.push(call);
  const body = answer(call);
  const status = body?.__status || 200;
  return { ok: status < 400, status, json: async () => structuredClone(body), clone() { return this; } };
};

const { rebaseDraft, changedFields } = await import('../../public/js/utils/draft-base.js');
const pick = async (path, key) => Object.values(await import(path)).find((v) => v?.[key]);
const motivLife = await pick('../../public/js/book/motiv/lifecycle.js', 'loadBoard');
const motivCrud = await pick('../../public/js/book/motiv/crud.js', 'saveMotifEdit');
const motivLinks = await pick('../../public/js/book/motiv/links.js', 'linksDirty');
const motivHist = await pick('../../public/js/book/motiv/history.js', '_motifCoreSnap');
const motivDnd = await pick('../../public/js/book/motiv/dnd.js', 'onMotifSortEnd');
const { lifecycleMethods: plotLife } = await import('../../public/js/book/plot/lifecycle.js');
const { beatsMethods } = await import('../../public/js/book/plot/beats.js');
const { historyMethods: plotHist } = await import('../../public/js/book/plot/history.js');
const { mutationMethods } = await import('../../public/js/book/plot/mutation.js');
const { rechercheItemMethods } = await import('../../public/js/book/recherche/items.js');
const { rechercheBoardMethods } = await import('../../public/js/book/recherche/board.js');
const { crudMethods: werkstatt } = await import('../../public/js/figur-werkstatt/crud.js');

const noop = () => {};
test.beforeEach(() => { log = []; answer = () => ({}); nav.selectedBookId = 1; });

test('rebaseDraft: Unberührtes zieht nach, Eigenes bleibt, ID-Listen werden zusammengeführt', () => {
  const base = { a: 'x', b: 'y', ids: [1, 2] };
  assert.deepEqual(rebaseDraft({ a: 'x', b: 'mein', ids: [2, 3] }, base, { a: 'neu', b: 'fremd', ids: [1, 2, 9] }),
    { a: 'neu', b: 'mein', ids: [2, 9, 3] });
  assert.deepEqual(changedFields({ a: 'x', b: 'mein', ids: [2, 1] }, base), { b: 'mein' });
  assert.deepEqual(changedFields({ z: null }, { z: '' }), {});
});

// ── Motiv ───────────────────────────────────────────────────────────────────
const motifRow = (x = {}) => ({ id: 1, book_id: 1, name: 'Wasser', theme_id: null, beschreibung: 'alt', trigger_terms: ['See'], figures: [], draftFigures: [], beats: [], chapters: [], pages: [], position: 0, ...x });
function motivCard(motifs, themes = []) {
  return {
    ...motivLife, ...motivLinks, ...motivCrud, ...motivHist, ...motivDnd,
    $store: { nav, catalog: { figuren: [1] } }, $nextTick: noop, _memos: {}, _bandOccGen: 0, _occSeq: 0,
    themes: structuredClone(themes), motifs: structuredClone(motifs), relations: [], _savedPositions: {}, embedIndexStale: false,
    selectedMotifId: null, selectedThemeId: null, occurrences: [], busy: false, errorMessage: '',
    loadBrainstormRuns: noop, loadMotifChecks: noop, loadConsistencyRuns: noop, loadIdeaBacklinks: noop,
    renderMotivGraph: noop, _highlightNode: noop, _pushUndo: noop, _ensureBeats: noop, _ensureDraftFiguren: noop,
    motivTreeDraggable: () => true, motivGroups() {
      return [...this.themes.map((t) => ({ key: 't' + t.id, motifs: this.motifs.filter((m) => m.theme_id === t.id) })), { key: 'none', motifs: this.motifs.filter((m) => !m.theme_id) }];
    },
  };
}
const board = (motifs, themes = []) => (c) => (c.url.startsWith('/motifs?') ? { motifs, themes, relations: [], layout: {} } : { occurrences: [] });

test('Motiv: fremde Änderung am gewählten, unberührten Motiv wird übernommen und nicht zurückgeschrieben', async () => {
  const c = motivCard([motifRow(), motifRow({ id: 2, name: 'Feuer' })]);
  await c.selectMotif(1);
  answer = board([motifRow({ beschreibung: 'fremd', beats: [{ id: 7, titel: 'B' }] }), motifRow({ id: 2, name: 'Feuer' })]);
  await c.loadBoard({ silent: true });
  assert.equal(c.motifDirty(), false);
  assert.equal(c.editBeschreibung, 'fremd');
  await c.selectMotif(2);
  assert.deepEqual(log, []);
});

test('Motiv: eigene Änderung überlebt das Nachladen und sendet nur ihr Feld', async () => {
  const c = motivCard([motifRow()]);
  await c.selectMotif(1);
  c.editName = 'Meer';
  answer = board([motifRow({ beschreibung: 'fremd', beats: [{ id: 7, titel: 'B' }] })]);
  await c.loadBoard({ silent: true });
  assert.equal(c.editName, 'Meer');
  await c.saveMotifEdit();
  assert.deepEqual(log, [{ url: '/motifs/1', method: 'PATCH', body: { name: 'Meer' } }]);
});

test('Motiv: Verknüpfung hier und eine andere anderswo ergeben beide', async () => {
  const c = motivCard([motifRow()]);
  await c.selectMotif(1);
  c.editBeats.push({ id: 3, titel: 'hier' });
  answer = board([motifRow({ beats: [{ id: 7, titel: 'dort' }] })]);
  await c.loadBoard({ silent: true });
  await c.saveMotifEdit();
  assert.deepEqual(log, [{ url: '/motifs/1/links', method: 'PUT', body: { beats: [7, 3] } }]);
});

test('Motiv: das gewählte Motiv in ein anderes Thema gezogen bleibt dort', async () => {
  const c = motivCard([motifRow(), motifRow({ id: 2, position: 1 })], [{ id: 5, name: 'T' }]);
  await c.selectMotif(1);
  const zone = (group, ids) => {
    const children = ids.map((id) => ({ dataset: { motifId: String(id) }, nodeType: 1 }));
    return { dataset: { group }, children, insertBefore: noop, removeChild: noop, appendChild: noop, querySelectorAll: () => children };
  };
  const to = zone('5', [1]);
  answer = board([motifRow({ theme_id: 5 }), motifRow({ id: 2, position: 1 })], [{ id: 5, name: 'T' }]);
  await c.onMotifSortEnd({ from: zone('', [2]), to, oldIndex: 0, newIndex: 0, item: to.children[0] });
  assert.equal(c.motifDirty(), false);
  assert.equal(c.editThemeId, '5');
});

test('Thema: fremde Umbenennung wird nicht zurückgeschrieben', async () => {
  const theme = { id: 5, book_id: 1, name: 'alt', beschreibung: '' };
  const c = motivCard([], [theme]);
  await c.selectTheme(5);
  answer = board([], [{ ...theme, name: 'fremd' }]);
  await c.loadBoard({ silent: true });
  assert.equal(c.themeDirty(), false);
  assert.equal(c.editThemeName, 'fremd');
});

// ── Plot ────────────────────────────────────────────────────────────────────
const beatRow = (x = {}) => ({ id: 1, act_id: 1, thread_id: null, titel: 'T', beschreibung: 'alt', status: 'geplant', fig_ids: ['f1'], ...x });
function plotCard() {
  return {
    ...plotLife, ...plotHist, ...beatsMethods, ...mutationMethods,
    acts: [], threads: [], beats: [beatRow()], relations: [], geburtsjahre: {}, geburtsjahrAusText: [], beatAnchorInfo: null,
    _memos: {}, _undoStack: [], _redoStack: [], _historyEpoch: 0, _inHistoryFlight: false, _boardWrites: 0,
    busy: false, errorMessage: '', _dragBeatId: null, _activeMutation: null, _pendingWake: false,
    editingBeatId: null, beatDraft: {}, loadIdeaBacklinks: noop, loadTimeChecks: noop, $nextTick: noop,
    loadBrainstormRuns: noop, loadConsistencyRuns: noop, _reattachActiveJobs: noop,
  };
}

test('Plot: Klick daneben am unberührten Beat schreibt die fremde Änderung nicht zurück', async () => {
  const c = plotCard();
  await c.startEditBeat(c.beats[0]);
  answer = () => ({ beats: [beatRow({ beschreibung: 'fremd', status: 'geschrieben' })] });
  await c.loadBoard({ silent: true }).catch(noop);
  assert.equal(c.beats[0].beschreibung, 'fremd');
  assert.equal(c.beatDraft.beschreibung, 'fremd', 'das offene Formular zeigt den neuen Stand');
  assert.equal(c.beatDirty(), false, 'keine Warnung vor dem Verlassen');
  await c.saveEditBeat(c.beats[0]);
  assert.deepEqual(log, []);
  assert.equal(c.editingBeatId, null);
});

test('Plot: eigene Änderung sendet nur ihr Feld, Undo dreht nur dieses zurück', async () => {
  const c = plotCard();
  await c.startEditBeat(c.beats[0]);
  c.beatDraft.titel = 'Neu';
  c.beats = [beatRow({ beschreibung: 'fremd' })];
  answer = () => beatRow({ titel: 'Neu', beschreibung: 'fremd' });
  assert.equal(await c.saveEditBeat(c.beats[0]), true);
  assert.deepEqual(log[0].body, { titel: 'Neu' });
  assert.deepEqual(c._undoStack.at(-1).before, { titel: 'T' });
});

// ── Recherche ───────────────────────────────────────────────────────────────
const item = (x = {}) => ({ id: 1, kind: 'note', title: 'T', body: 'alt', urls: [], source: '', tags: [], ...x });
const recherche = () => ({
  ...rechercheBoardMethods, ...rechercheItemMethods,
  items: [item()], busy: false, detailItemId: 1, detailEditing: false, draft: {}, _memos: {}, formError: '',
  filterText: '', _loadTags: noop, ensureLinkTargets: noop, loadIdeaBacklinks: noop, _pruneSelection: noop, closeActionMenu: noop, $nextTick: noop,
});

test('Recherche: Klick daneben am unberührten Fundstück schreibt den alten Text nicht zurück', async () => {
  const c = recherche();
  c.startEdit(c.items[0]);
  answer = (r) => (r.url.startsWith('/research?') ? [item({ body: 'fremd' })] : {});
  await c.loadRecherche({ silent: true });
  assert.equal(c.draft.body, 'fremd');
  assert.equal(c.editDirty(), false);
  assert.equal(await c.commitEdit(c.items[0]), true);
  assert.deepEqual(log, []);
});

test('Recherche: eigene Änderung sendet nur ihr Feld', async () => {
  const c = recherche();
  c.startEdit(c.items[0]);
  c.draft.title = 'Neu';
  answer = (r) => (r.url.startsWith('/research?') ? [item({ body: 'fremd' })] : item({ title: 'Neu', body: 'fremd' }));
  await c.loadRecherche({ silent: true });
  await c.commitEdit(c.items[0]);
  assert.deepEqual(log[0].body, { title: 'Neu' });
});

// ── Figuren-Werkstatt ───────────────────────────────────────────────────────
const draft = (x = {}) => ({ id: 1, name: 'A', archetype: null, notes: 'alt', mindmap: {}, updated_at: 'T1', ...x });
const figurCard = () => ({
  ...werkstatt, drafts: [draft(), draft({ id: 2, name: 'B' })], selectedDraftId: 1, editName: 'A', editArchetype: '', editNotes: 'alt',
  _mindmapGen: 0, _mindmapSavedGen: 0, _mindmapMountKey: 0, _jmDraftId: null, busy: false, errorMessage: '',
  _destroyMindmap: noop, loadArc: noop,
});

test('Figuren-Werkstatt: Wiederöffnen zeigt den neuen Stand statt ihn beim Verlassen zu überschreiben', async () => {
  const c = figurCard();
  answer = () => [draft({ notes: 'fremd', updated_at: 'T2' }), draft({ id: 2, name: 'B' })];
  await c.loadDrafts();
  assert.equal(c.editNotes, 'fremd');
  assert.equal(c.isDirty(), false);
  assert.equal(c._mindmapMountKey, 1, 'auch eine nur in der Mindmap geänderte Figur wird neu aufgebaut');
});

test('Figuren-Werkstatt: mit eigener Änderung bleibt der alte Stempel, der Konflikt wird gemeldet', async () => {
  const c = figurCard();
  c.editNotes = 'mein';
  answer = () => [draft({ notes: 'fremd', updated_at: 'T2' })];
  await c.loadDrafts();
  assert.equal(c.editNotes, 'mein');
  answer = () => draft({ notes: 'mein', updated_at: 'T3' });
  await c.saveDraft();
  assert.equal(log[0].body.expectedUpdatedAt, 'T1');
});

test('Figuren-Werkstatt: Wechsel der Figur während des Ladens hebt den Konfliktschutz nicht auf', async () => {
  const c = figurCard();
  // Während die Liste lädt: B wählen und bearbeiten. B wurde anderswo geändert.
  answer = () => {
    Object.assign(c, { selectedDraftId: 2, editName: 'B', editNotes: 'mein B' });
    return [draft(), draft({ id: 2, name: 'B', notes: 'fremd', updated_at: 'T2' })];
  };
  await c.loadDrafts();
  assert.equal(c.editNotes, 'mein B');
  assert.equal(c.selectedDraft().updated_at, 'T1', 'der alte Stempel bleibt, der Server meldet den Konflikt');
});

test('Figuren-Werkstatt: Wechsel während des Ladens, unberührt → neuer Stand', async () => {
  const c = figurCard();
  answer = () => {
    Object.assign(c, { selectedDraftId: 2, editName: 'B', editNotes: 'alt' });
    return [draft(), draft({ id: 2, name: 'B', notes: 'fremd', updated_at: 'T2' })];
  };
  await c.loadDrafts();
  assert.equal(c.editNotes, 'fremd');
});

test('Figuren-Werkstatt: eine während des Ladens gespeicherte Figur behält ihren neuen Stand', async () => {
  const c = figurCard();
  answer = () => {
    c.drafts = [draft({ notes: 'gespeichert', updated_at: 'T5' }), c.drafts[1]];
    Object.assign(c, { selectedDraftId: 2, editName: 'B', editNotes: 'alt' });
    return [draft(), draft({ id: 2, name: 'B' })];
  };
  await c.loadDrafts();
  assert.equal(c.drafts[0].updated_at, 'T5');
});

test('Figuren-Werkstatt: während des Ladens angelegt bleibt, während des Ladens gelöscht bleibt weg', async () => {
  const c = figurCard();
  answer = () => {
    c.drafts = [draft({ id: 9, name: 'Neu' }), c.drafts[0]]; // 9 angelegt, 2 gelöscht
    Object.assign(c, { selectedDraftId: 9, editName: 'Neu', editNotes: 'getippt' });
    return [draft(), draft({ id: 2, name: 'B' })];
  };
  await c.loadDrafts();
  assert.deepEqual(c.drafts.map(d => d.id), [9, 1]);
  assert.equal(c.selectedDraftId, 9);
  assert.equal(c.editNotes, 'getippt');
});

test('Figuren-Werkstatt: der Wechsel nimmt den Stand nach dem Speichern der alten Figur', async () => {
  const c = Object.assign(figurCard(), { editNotes: 'mein A' });
  c.saveDraft = async () => {
    c.drafts = [draft({ notes: 'mein A', updated_at: 'T2' }), draft({ id: 2, name: 'B', notes: 'fremd', updated_at: 'T9' })];
    return true;
  };
  await c.selectDraft(2);
  assert.equal(c.editNotes, 'fremd');
  assert.equal(c.isDirty(), false);
});

test('Figuren-Werkstatt: «Verwerfen» lädt trotz eigener Änderung den Server-Stand', async () => {
  const c = figurCard();
  c.editNotes = 'mein';
  globalThis.__app.appConfirm = async () => true;
  answer = () => [draft({ notes: 'fremd', updated_at: 'T2' })];
  await c.discardDraftEdits({ reload: true });
  assert.equal(c.editNotes, 'fremd');
  assert.equal(c.isDirty(), false);
});

test('Figuren-Werkstatt: geleerte Notizen und Archetyp gehen als leer an den Server', async () => {
  const c = figurCard();
  c.editNotes = '';
  answer = () => draft({ notes: null });
  await c.saveDraft();
  assert.equal(log[0].body.notes, '', '`null` heisst auf dem Server «nicht ändern»');
  assert.equal(log[0].body.archetype, '');
});

test('Figuren-Werkstatt: ein Ladefehler lässt die Liste stehen und hebt den Konfliktschutz nicht auf', async () => {
  const c = figurCard();
  c.editNotes = 'mein';
  answer = () => ({ __status: 500 });
  assert.equal(await c.loadDrafts(), false);
  assert.equal(c.drafts.length, 2);
  answer = () => [draft({ notes: 'fremd', updated_at: 'T2' }), draft({ id: 2, name: 'B' })];
  await c.loadDrafts();
  assert.equal(c.selectedDraft().updated_at, 'T1');
});

test('Figuren-Werkstatt: die einzige Figur, während des Ladens gelöscht, bleibt weg', async () => {
  const c = Object.assign(figurCard(), { drafts: [draft()] });
  answer = () => { Object.assign(c, { drafts: [], selectedDraftId: null }); return [draft()]; };
  await c.loadDrafts();
  assert.deepEqual(c.drafts, []);
});

test('Ladefehler: ein gelungenes direktes Laden hebt ihn auf, ein überholtes meldet keinen', async () => {
  const c = Object.assign(motivCard([]), { cardLoadFailed: true });
  answer = board([]);
  await c.loadBoard({ silent: true });
  assert.equal(c.cardLoadFailed, false);
  answer = () => { c._boardLoadSeq++; return { __status: 500 }; };
  assert.notEqual(await c.loadBoard(), false);
  const p = Object.assign(plotCard(), { beats: [], cardLoadFailed: true });
  answer = () => ({ beats: [] });
  await p.loadBoard({ silent: true }).catch(noop);
  assert.equal(p.cardLoadFailed, false);
  const f = Object.assign(figurCard(), { cardLoadFailed: true });
  answer = () => [];
  await f.loadDrafts();
  assert.equal(f.cardLoadFailed, false);
});
