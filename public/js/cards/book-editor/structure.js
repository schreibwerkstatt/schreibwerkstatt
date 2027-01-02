// Teil von bookEditorCard (Facade cards/book-editor-card.js): Gliederung des
// Streams gegen den Seitenbaum halten. Methoden in den Card-Scope
// gespreadet (gemeinsames `this`).
//
// Der Stream ist ein Abbild der Gliederung zum Ladezeitpunkt. Der Seitenbaum
// (`$store.nav.pages`/`.tree`) wird dagegen live nachgeführt — eigene
// Strukturaktionen im Seitenbaum, fremde über die Collab-Schicht
// (app-collab.js, tree/catchup.js). Darum ist er die Vergleichsquelle:
//   - Abschnitt gelöscht: nur auf das ausdrückliche Signal hin (`PAGE_REMOVED`
//     aus tree/build.js#_removePageFromTree — eigene Löschung im Seitenbaum oder
//     Buchorganizer wie fremde über die Collab-Schicht —, dazu
//     `PAGE_REMOTE_CHANGED` mit `kind: 'delete'`). Ein unveränderter Block
//     verschwindet still; einer mit eigener Änderung bleibt mit «anderswo
//     gelöscht» stehen (`deleted`), wird nicht mehr gespeichert und lässt sich
//     verwerfen. NICHT aus dem Fehlen im Baum: der Baum hinkt dem frisch
//     geladenen Stream oft nach (Abschnitt auf einem anderen Gerät angelegt),
//     ein so «gelöschter» Block verschwände zu Unrecht.
//   - Umbenannt: der Name im Block zieht nach (`_syncBlockName`) — aus der
//     Antwort jedes Nachladens bzw. Saves (remote.js, save.js) und aus
//     `TREE_RENAMED` (Umbenennen in diesem Tab). Ein reines Umbenennen braucht
//     darum kein «Neu laden».
//   - Neu, verschoben, Kapitel geändert: Hinweisleiste
//     «Gliederung geändert» (`structureStale`) mit «Neu laden» — kein stiller
//     Neuaufbau unter dem Schreibenden. Nur, wenn der Baum sich SEIT DEM LADEN
//     verändert hat (`_navKeyAtLoad`) und vom Stream abweicht: ein beim Laden
//     nachhinkender Baum ist kein Grund für einen Hinweis.
// Verglichen wird nur, wenn der Baum zum geladenen Buch gehört und der Stream
// vollständig ist (eine Offline-Kopie mit fehlenden Abschnitten wiche immer ab).
//
// Warmhalten: erneutes Öffnen der Karte auf demselben Buch baut nicht neu auf
// (Scrollposition, Undo, aktiver Abschnitt bleiben); Abschnitte mit neuerem
// Stempel im Baum ziehen über `_pullRemoteBlock` nach.

import { clearDraftIfWriter } from '../../editor/draft-storage.js';
import { sectionTitleRedundant } from '../../structure-title.js';
import { EVT } from '../../events.js';
import { isChapterItem } from '../../book/tree/chapter-items.js';

// Gliederung als vergleichbarer Schlüssel: Abschnitte (Reihenfolge, Name,
// Kapitel) und Kapitel (Reihenfolge, Name, Eltern). Pure.
export function structureSignature(pages, chapters) {
  const n = (v) => (v == null ? null : Number(v));
  return JSON.stringify([
    (pages || []).map((p) => [n(p.id), p.name || '', n(p.chapterId)]),
    (chapters || []).map((c) => [n(c.id), c.name || '', n(c.parentId)]),
  ]);
}

// Heisst der erste Abschnitt eines Kapitels wie das Kapitel (blocks.js#
// buildBlocksFromPages, nach einem Umbenennen neu gerechnet)? Pure.
function isDupTitle(blocks, block) {
  const head = blocks[blocks.findIndex((b) => b.pageId === block.pageId) - 1];
  if (head?.kind !== 'chapter' || head.chapterId !== block.chapterId) return false;
  const count = blocks.filter((b) => b.kind === 'page' && b.chapterId === block.chapterId).length;
  return sectionTitleRedundant({ index: 0, count, pageName: block.name, chapterName: head.name });
}

// Gliederung des Seitenbaums (tree/build.js#_buildTreeFromResponse). Pure.
export function navStructure(nav) {
  const pages = (nav?.pages || []).map((p) => ({ id: p.id, name: p.name, chapterId: p.chapter_id ?? null }));
  const chapters = (nav?.tree || [])
    .filter((i) => isChapterItem(i))
    .map((c) => ({ id: c.id, name: c.name, parentId: c.parent_id ?? null }));
  return { pages, chapters };
}

// Gliederung des Streams: Abschnitte aus den Blöcken, Kapitel aus der
// Lade-Antwort (sie kennt auch Kapitel ohne Abschnitt). Pure.
export function streamStructure(blocks, chapters) {
  const pages = (blocks || []).filter((b) => b.kind === 'page')
    .map((b) => ({ id: b.pageId, name: b.name, chapterId: b.chapterId ?? null }));
  return { pages, chapters: chapters || [] };
}

export const bookEditorStructureMethods = {
  // Aus init(): Baum beobachten, Löschmeldungen der Collab-Schicht annehmen.
  _initStructureWatch() {
    this.$watch(() => this._navStructureKey(), () => this._checkStructure());
    window.addEventListener(EVT.TREE_RENAMED, (e) => this._onTreeRenamed(e.detail), { signal: this._lifecycle?.signal });
  },

  // Umbenennen in diesem Tab (Seitenbaum, Editor-Kopf): Name aus dem Baum.
  _onTreeRenamed(detail) {
    if (detail?.kind !== 'page') return;
    const block = this._blockById(Number(detail.id));
    const page = (window.Alpine?.store('nav')?.pages || []).find((p) => Number(p.id) === Number(detail.id));
    if (block && page?.name) this._syncBlockName(block, page.name);
  },

  // Name eines Blocks nachziehen. `_namesRev` lässt das Inhaltsverzeichnis neu
  // rechnen (es memoisiert auf die Blockliste, deren Identität bleibt).
  _syncBlockName(block, name) {
    if (!name || block.name === name) return;
    block.name = name;
    block.dupTitle = isDupTitle(this.blocks, block);
    this._namesRev++;
    this._checkStructure?.();
  },

  // Schlüssel des Baums, nur wenn er zum geladenen Buch gehört — sonst null
  // (Buchwechsel, Baum lädt noch, leerer Zwischenstand).
  _navStructureKey() {
    const nav = window.Alpine?.store('nav');
    if (!nav || this._loadedBookId == null) return null;
    if (String(nav.selectedBookId) !== String(this._loadedBookId)) return null;
    const app = window.__app;
    if (app && app._treeBookId != null && String(app._treeBookId) !== String(this._loadedBookId)) return null;
    if (!Array.isArray(nav.pages) || nav.pages.length === 0) return null;
    const s = navStructure(nav);
    return structureSignature(s.pages, s.chapters);
  },

  _checkStructure() {
    if (this.loading || this._switching || !this._structureComparable) return;
    const key = this._navStructureKey();
    if (key == null) return;
    // Erster Blick nach dem Laden: Ausgangsstand des Baums merken.
    if (this._navKeyAtLoad == null) { this._navKeyAtLoad = key; return; }
    if (key === this._navKeyAtLoad) return;
    const s = streamStructure(this.blocks.filter((b) => !b.deleted), this._chapters);
    this.structureStale = key !== structureSignature(s.pages, s.chapters);
  },

  // Abschnitt anderswo gelöscht. Ohne eigene Änderung: Block weg. Mit:
  // stehen lassen (der Text lebt nur noch hier und im Entwurf), nicht mehr
  // speichern — der PUT liefe in 404.
  _onPageGone(pageId) {
    const block = this._blockById(Number(pageId));
    if (!block || block.deleted) return;
    if (!block.dirty && !block.saving && !block.conflict) {
      this._removeBlock(block);
      return;
    }
    block.deleted = true;
    this._autosave.clear(block.pageId);
    this.saveQueue = this.saveQueue.filter((id) => id !== block.pageId);
    if (this.conflictResolution?.pageId === block.pageId) this.conflictResolution = null;
    block.conflict = null;
    block.saveError = '';
    // Steht der Caret darin: verlassen. Ein gelöschter Abschnitt ist nicht mehr
    // bearbeitbar (activation.js#activateBlock) — weiter Getipptes landete nur
    // noch im Entwurf, nie auf dem Server.
    if (this.activePageId === block.pageId) this._deactivateBlock?.();
  },

  // «Verwerfen» am gelöschten Block: Text und eigener Entwurf weg (Übernehmen
  // in den Ziel-Abschnitt bzw. in die Ablage: relocate.js).
  async discardDeletedBlock(block) {
    const app = window.__app;
    if (!block?.deleted) return;
    const ok = await app?.appConfirm?.({ message: app.t('bookEditor.deleted.discardConfirm', { name: block.name || '' }), danger: true });
    if (!ok) return;
    clearDraftIfWriter(block.pageId, 'book', { savedAt: block._draftAdoptedAt });
    this._removeBlock(block);
  },

  _removeBlock(block) {
    if (this.activePageId === block.pageId) this.activePageId = null;
    this._autosave.clear(block.pageId);
    this._historyDrop?.(block.pageId);
    const i = this.blocks.indexOf(block);
    if (i < 0) return;
    const next = this.blocks.slice();
    next.splice(i, 1);
    // Der Kapitel-Kopf bleibt stehen, auch wenn sein letzter Abschnitt fällt:
    // ein leeres Kapitel ist weiterhin Gliederung (wie nach einem Neuladen).
    this.blocks = next;
    // Treffer und Kommentar-Anker können auf den entfernten Block zeigen: die
    // Treffer des Abschnitts sofort weg (samt Markierung), der Rest der Suche
    // rechnet neu und bleibt an seiner Stelle (find.js#_scheduleFindRefresh).
    this._dropFindMatchesOf?.(block.pageId);
    this._scheduleFindRefresh?.();
    this._scheduleCommentRecompute?.();
    this.$nextTick?.(() => this._initOutlineObserver?.());
  },

  // Kapitel-Eintrag des Seitenbaums zum Kapitel-Kopf im Stream (Bearbeitungs-
  // stand). Ein Index statt `tree.find(...)` je Kopf und Render. Der Baum wird
  // an Ort und Stelle verändert (push/splice), darum hängt der Index an Array
  // UND Länge und jeder Treffer wird gegengeprüft — sonst Linearsuche.
  chapterTreeItem(chapterId) {
    const tree = window.Alpine?.store('nav')?.tree || [];
    const index = this._memo('chapterTreeIndex', [tree, tree.length], () => {
      const m = new Map();
      // Erster Treffer gewinnt — wie `find`.
      tree.forEach((it, i) => { if (it?.type === 'chapter' && !m.has(String(it.id))) m.set(String(it.id), i); });
      return m;
    });
    const i = index.get(String(chapterId));
    const hit = i != null ? tree[i] : null;
    if (hit?.type === 'chapter' && String(hit.id) === String(chapterId)) return hit;
    return tree.find((it) => it?.type === 'chapter' && String(it.id) === String(chapterId)) || null;
  },

  // «Neu laden» in der Hinweisleiste: regulärer Neuaufbau (sichert vorher,
  // was offen ist — _load → _settleBlocks).
  async reloadStructure() {
    const bookId = window.Alpine?.store('nav')?.selectedBookId;
    if (bookId) await this._load(bookId);
  },

  // Karte wieder eingeblendet. Gleiches Buch, sauber geladen → warm bleiben
  // und nur nachziehen; sonst regulär laden.
  async _open(bookId) {
    // Wechsel läuft noch (`_switching`): der räumte einen warmen Stream danach
    // ab — neu laden überholt ihn.
    const warm = bookId != null && !this._switching
      && String(bookId) === String(this._loadedBookId)
      && this.blocks.length > 0 && !this.loadError && !this.loading && !this.offlineSource;
    if (!warm) return this._load(bookId);
    // Vor dem Verlassen aktiver Abschnitt: sein Fokus ist weg, und ein Entwurf aus
    // dem Notebook-Editor käme sonst nicht in den Block, sondern nur in die Sicherung.
    this._deactivateBlock();
    this._restoreBlockDrafts({ late: true });
    this._checkStructure();
    await this._pullStaleBlocks();
  },

  // Abschnitte, deren Stempel im Baum neuer ist als die Basis des Blocks,
  // nacheinander nachziehen (Live-Meldungen, die während der geschlossenen
  // Karte oder eines schlafenden Tabs verpasst wurden). `_pullRemoteBlock`
  // prüft selbst gegen den echten Seitenstand und lässt bearbeitete Blöcke aus.
  async _pullStaleBlocks() {
    const nav = window.Alpine?.store('nav');
    if (!nav?.pages?.length) return;
    const stamp = new Map(nav.pages.map((p) => [Number(p.id), p.updated_at]));
    const stale = [];
    for (const b of this.blocks) {
      if (b.kind !== 'page' || b.dirty || b.saving || b.conflict) continue;
      const at = stamp.get(Number(b.pageId));
      const t = Date.parse(at || '');
      const l = Date.parse(b.originalUpdatedAt || '');
      if (Number.isFinite(t) && (!Number.isFinite(l) || t > l)) stale.push(b.pageId);
    }
    for (const id of stale) await this._pullRemoteBlock(id);
  },
};
