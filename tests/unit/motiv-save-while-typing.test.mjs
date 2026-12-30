// Motiv-/Themen-Formular: was während des eigenen Speicherns getippt oder
// zurückgenommen wird, bleibt stehen (motiv/crud.js, `_editSent`).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const nav = { selectedBookId: 1 };
globalThis.window = Object.assign(new EventTarget(), { __app: { t: (k) => k } });
globalThis.Alpine = window.Alpine = { store: () => nav };
let server; let theme; let during = null;
const log = [];
globalThis.fetch = async (u, o = {}) => {
  const m = o.method || 'GET';
  if (m !== 'GET') {
    const b = JSON.parse(o.body);
    log.push([m, u, b]);
    if (u.includes('/themes/')) theme = { ...theme, ...b };
    else if (u.endsWith('/links')) { if (b.beats) server = { ...server, beats: b.beats.map((id) => ({ id })) }; }
    else server = { ...server, ...b };
    during?.();
    during = null;
  }
  return new Response(JSON.stringify(u.includes('?book_id') ? { themes: [theme], motifs: [server] } : { ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
const { crudMethods } = await import('../../public/js/book/motiv/crud.js');
const { lifecycleMethods } = await import('../../public/js/book/motiv/lifecycle.js');
const { motivHistoryMethods } = await import('../../public/js/book/motiv/history.js');
const links = Object.values(await import('../../public/js/book/motiv/links.js')).find((x) => x?.linksDirty);

function mk(sel = { selectedMotifId: 5, selectedThemeId: null }) {
  log.length = 0;
  server = { id: 5, book_id: 1, name: 'alt', theme_id: null, beschreibung: '', trigger_terms: ['a', 'b'], figures: [], draftFigures: [], beats: [{ id: 1 }], chapters: [], pages: [] };
  theme = { id: 3, book_id: 1, name: 'Thema', beschreibung: '' };
  const c = {
    ...motivHistoryMethods, ...links, ...lifecycleMethods, ...crudMethods, $store: { nav },
    themes: [{ ...theme }], motifs: [structuredClone(server)], relations: [], _memos: {}, _editSent: null, undo: [], ...sel,
    _pushUndo(r) { this.undo.push(r); },
    async loadBoard() { this._setBoardRows(await (await fetch('/motifs?book_id=1')).json()); },
  };
  c._loadMotifBuffer(c.selectedMotif()); c._loadLinkBuffer(c.selectedMotif()); c._loadThemeBuffer(c.selectedTheme());
  return c;
}

test('Name während des Speicherns zurückgetippt: die Rücknahme bleibt und gilt als ungespeichert', async () => {
  const c = mk();
  c.editName = 'neu';
  during = () => { c.editName = 'alt'; };
  await c.saveMotifEdit();
  assert.equal(c.editName, 'alt');
  assert.equal(c.motifDirty(), true);
});

test('Beat während des Speicherns ausgetauscht: der entfernte kommt nicht zurück', async () => {
  const c = mk();
  c.editBeats = [{ id: 1 }, { id: 2 }];
  during = () => { c.editBeats = [{ id: 1 }, { id: 3 }]; };
  await c.saveMotifEdit();
  assert.deepEqual(c.editBeats.map((x) => x.id), [1, 3]);
});

test('Nur die Reihenfolge der Auslöser anders: keine Änderung, kein leerer Save', async () => {
  const c = mk();
  c.editTriggerTerms = ['b', 'a'];
  assert.equal(c.motifDirty(), false);
  await c.saveMotifEdit();
  assert.deepEqual(log, []);
  assert.deepEqual(c.undo, []);
});

test('Unverändert gebliebene Felder ziehen nach dem Save auf den Server-Stand', async () => {
  const c = mk();
  c.editName = ' neu ';
  await c.saveMotifEdit();
  assert.equal(c.editName, 'neu');
  assert.equal(c.motifDirty(), false);
});

test('Thema: weitergetippt während des Speicherns bleibt stehen', async () => {
  const c = mk({ selectedMotifId: null, selectedThemeId: 3 });
  c.editThemeName = 'Neu';
  during = () => { c.editThemeName = 'Neuer'; };
  await c.saveThemeEdit();
  assert.equal(c.editThemeName, 'Neuer');
  assert.equal(c.themeDirty(), true);
});
