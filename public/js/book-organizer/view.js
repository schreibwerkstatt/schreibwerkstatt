// View-Slice: UI-State (collapse, search, jump) + Filter + Helper für die
// Comboboxen. Keine Daten-Mutation — alles, was Server-State ändert, lebt in
// dnd/persist/crud.
//
// chapterOpen ist ein per-chapter-id Object-Map. Beim ersten Snapshot wird
// COLLAPSE_THRESHOLD geprüft: > N Kapitel → alle zu, sonst alle auf. Inkremen-
// telle Re-Snapshots (z.B. nach pages:loaded) übernehmen den User-Zustand und
// ergänzen nur neue/entfernte IDs — neue starten offen (ein zugeklapptes leeres
// Kapitel haette keine Seitenliste und damit kein Drop-Ziel). Kapitel aus genau
// einem Abschnitt starten immer zu: ihre Kopfzeile traegt den Abschnitt
// (isSingleSectionChapter).

import { MAX_CHAPTER_DEPTH, COLLAPSE_THRESHOLD } from './constants.js';
import { memoMethods } from '../cards/card-memo.js';
import { numberFormat } from '../utils.js';
import { sameStructureTitle } from '../structure-title.js';
import { eachChapter } from './tree-walk.js';
import { searchFold } from '../book/tree/search.js';

function _walkAll(chapters) {
  const out = [];
  eachChapter(chapters, (c) => out.push(c));
  return out;
}

// Kapitel aus genau einem Abschnitt ohne Unterkapitel (Workstate-Knoten).
export function singleSectionOf(ch) {
  if (!ch || (ch.subchapters?.length || 0) > 0 || ch.pages?.length !== 1) return null;
  return ch.pages[0];
}

// Namensfeld einer Zeile (Umbenennen aus dem Menue, Fokus nach Tastatur-Umbau).
export function nameFieldSel(kind, id) {
  return kind === 'chapter'
    ? `.organizer-chapter[data-chapter-id="${id}"] > .organizer-chapter-header .organizer-name--chapter`
    : `.organizer-page[data-page-id="${id}"] .organizer-name`;
}

export const viewMethods = {
  _recomputeInitialOpenState() {
    const nodes = _walkAll(this.workTree);
    const ids = nodes.map(c => c.id);
    const knownKeys = Object.keys(this.chapterOpen);
    if (knownKeys.length === 0) {
      const wantOpen = ids.length <= COLLAPSE_THRESHOLD;
      const next = {};
      for (const c of nodes) next[c.id] = wantOpen && !singleSectionOf(c);
      this.chapterOpen = next;
      return;
    }
    const next = { ...this.chapterOpen };
    for (const c of nodes) if (next[c.id] === undefined) next[c.id] = !singleSectionOf(c);
    for (const k of knownKeys) {
      const id = parseInt(k, 10);
      if (!ids.includes(id)) delete next[k];
    }
    this.chapterOpen = next;
  },

  // Pages-UL ist x-if-gated: nach Open/Close erscheinen/verschwinden ULs im DOM,
  // Sortable muss daher neu gebunden werden (_reattachSortables wartet auf den
  // nextTick und zieht die Such-Disable-Invariante mit).
  toggleChapter(id) {
    this.chapterOpen = { ...this.chapterOpen, [id]: !this.chapterOpen[id] };
    this._reattachSortables();
  },

  expandAll() {
    this._setAllChaptersOpen(true);
  },

  collapseAll() {
    this._setAllChaptersOpen(false);
  },

  _setAllChaptersOpen(open) {
    const next = {};
    for (const c of _walkAll(this.workTree)) next[c.id] = open;
    this.chapterOpen = next;
    this._reattachSortables();
  },

  // Rekursiver Suchfilter: zeigt Kapitel, wenn Name-Match ODER ein Sub-/Page
  // tief drunter matched. Ein Kapitel mit Name-Match bleibt komplett sichtbar
  // (alle Seiten UND alle Sub-Kapitel, als Kontext); sonst nur die passenden
  // Seiten und die Sub-Kapitel, in denen etwas passt. Vergleich wie die
  // Sidebar-Suche (tree/search.js#searchFold): ohne Gross-/Kleinschreibung,
  // Akzente und ß — `q` ist bereits gefaltet.
  _filterChapter(ch, q) {
    if (searchFold(ch.name).includes(q)) return ch;
    const pages = ch.pages.filter(p => searchFold(p.name).includes(q));
    const subs = (ch.subchapters || [])
      .map(s => this._filterChapter(s, q))
      .filter(Boolean);
    if (pages.length === 0 && subs.length === 0) return null;
    return { ...ch, pages, subchapters: subs };
  },

  _searchQuery() {
    return searchFold((this.organizerSearch || '').trim());
  },

  // Methoden, keine Getter: beim {...viewMethods}-Spread in der Facade wuerden
  // Getter-Definitionen sofort ausgefuehrt (this = POJO) und das Ergebnis als
  // statisches Property eingefroren. Methoden bleiben reaktiv.
  filteredWorkTree() {
    const q = this._searchQuery();
    if (!q) return this.workTree;
    return this.workTree.map(ch => this._filterChapter(ch, q)).filter(Boolean);
  },

  filteredSoloPages() {
    const q = this._searchQuery();
    if (!q) return this.soloPages;
    return this.soloPages.filter(p => searchFold(p.name).includes(q));
  },

  // Findet ein Kapitel im workTree (rekursiv). Liefert den Knoten, seine
  // Geschwister-Liste (`parentList`), den Index darin und den Eltern-Knoten
  // (`parent`, null bei Top-Level) — genug fuer splice-basierte Struktur-Moves.
  _findChapter(id) {
    const stack = [{ list: this.workTree, parent: null }];
    while (stack.length) {
      const { list, parent } = stack.pop();
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (c.id === id) return { node: c, parent, parentList: list, index: i };
        if (c.subchapters?.length) stack.push({ list: c.subchapters, parent: c });
      }
    }
    return null;
  },

  // Sammelt alle Nachfahren-Kapitel-IDs eines Knotens (Cycle-Prevention bei DnD).
  _descendantIdsOf(ch) {
    const ids = new Set();
    eachChapter(ch?.subchapters, (sub) => ids.add(sub.id));
    return ids;
  },

  // Maximale Tiefe im Subtree (1 = nur dieses Kapitel, keine Subs).
  // Abschnitte im ganzen Unterbaum — dieselbe Zaehlung wie das Kapitel-Tag der
  // Sidebar (tree/stats.js#_chapterPageCount). Bei aktiver Suche ist `ch` die
  // gefilterte Kopie: dann die Treffer im Unterbaum, wie dort.
  // Wie die Sidebar (tree/stats.js#_isSingleSectionChapter): die Kopfzeile
  // steht fuer Kapitel und Abschnitt, ohne Abschnittszaehler; ein abweichender
  // Abschnittsname steht grau daneben. Aufklappen zeigt die Abschnittszeile
  // (verschieben in ein anderes Kapitel, Abschnitts-Aktionen).
  //
  // Gemessen wird immer am ganzen Kapitel: bei aktiver Suche reicht das Template
  // die gefilterte Kopie herein, und ein Kapitel mit drei Abschnitten, von
  // denen einer trifft, saehe sonst wie ein Ein-Abschnitt-Kapitel aus (ohne
  // Zaehler, mit aktivem «Kapitel und Abschnitt löschen»).
  _wholeChapter(ch) {
    if (!ch || !this._searchQuery()) return ch;
    return this._findChapter(ch.id)?.node || ch;
  },

  isSingleSectionChapter(ch) {
    return !!singleSectionOf(this._wholeChapter(ch));
  },

  singleSectionName(ch) {
    return singleSectionOf(this._wholeChapter(ch))?.name || '';
  },

  singleSectionNameDiffers(ch) {
    const whole = this._wholeChapter(ch);
    const page = singleSectionOf(whole);
    return !!page && !sameStructureTitle(page.name, whole.name);
  },

  // Loeschen-Knopf eines Kapitels: ein Ein-Abschnitt-Kapitel geht samt Abschnitt,
  // sonst nur ein leeres (crud.js#deleteChapter) — beides am ganzen Kapitel.
  _chapterIsEmpty(ch) {
    const whole = this._wholeChapter(ch);
    return !(whole?.pages?.length) && !(whole?.subchapters?.length);
  },

  canDeleteChapter(ch) {
    return this.isSingleSectionChapter(ch) || this._chapterIsEmpty(ch);
  },

  deleteChapterTipKey(ch) {
    if (this.isSingleSectionChapter(ch)) return 'bookOrganizer.deleteSingleChapter';
    return this._chapterIsEmpty(ch) ? 'bookOrganizer.deleteChapter' : 'bookOrganizer.deleteChapterNotEmptyHint';
  },

  chapterPageTotal(ch) {
    let n = ch?.pages?.length || 0;
    for (const sub of ch?.subchapters || []) n += this.chapterPageTotal(sub);
    return n;
  },

  _subtreeDepth(ch) {
    if (!ch.subchapters?.length) return 1;
    return 1 + Math.max(...ch.subchapters.map(s => this._subtreeDepth(s)));
  },

  // SortableJS bei aktiver Suche disablen — gefilterter DOM-Zustand würde
  // Reorder verfälschen. Teil von _reattachSortables, damit kein Re-Init die
  // Invariante vergisst.
  // Ebenso waehrend einer Speicherung: ein Zug, der dann startet, faende sein
  // Ende im Neuaufbau der laufenden Mutation (dnd.js#_onSortableEnd), und ein
  // Drop wuerde ohnehin verworfen. Die Karte ruft das bei jedem Wechsel von
  // `organizerSaving` (book-organizer-card.js).
  _refreshSortableDisabled() {
    const disabled = !!this._searchQuery() || !!this.organizerSaving;
    for (const s of (this._sortables || [])) {
      try { s.option('disabled', disabled); } catch {}
    }
  },

  // Kapitel samt aller Vorfahren aufklappen (neues Objekt: Alpine-Reaktivitaet).
  // Sortables bindet der Aufrufer neu (x-if-gatete Listen entstehen).
  _openChapterChain(chId) {
    const opens = { ...this.chapterOpen, [chId]: true };
    let cur = this._findChapter(chId)?.parent || null;
    while (cur) {
      opens[cur.id] = true;
      cur = this._findChapter(cur.id)?.parent || null;
    }
    this.chapterOpen = opens;
  },

  async jumpToChapter(chIdRaw) {
    const chId = parseInt(chIdRaw, 10);
    if (!chId) return;
    // Alle Vorfahren oeffnen, damit das Kapitel sichtbar ist.
    this._openChapterChain(chId);
    // Aufklappen erzeugt x-if-gatete Seiten-/Sub-Kapitel-Listen → Sortable neu
    // binden (wie toggleChapter), sonst ist DnD dort tot. Wartet den nextTick ab.
    await this._reattachSortables();
    this._cardRoot().querySelector(`[data-chapter-id="${chId}"]`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    this.jumpToChapterId = '';
  },

  // Alle Kapitel als Combobox-Optionen, rekursiv mit Einrueckungspraefix, damit
  // die Hierarchie im Picker erkennbar bleibt. `exclude` haelt das eigene
  // Kapitel aus der Move-Liste.
  _chapterOptions({ exclude = null } = {}) {
    const opts = [];
    eachChapter(this.workTree, (ch, _i, depth) => {
      if (ch.id !== exclude) {
        opts.push({ value: ch.id, label: (depth > 1 ? '— '.repeat(depth - 1) : '') + ch.name });
      }
    });
    return opts;
  },

  // Move-Combobox pro Page. Wird im x-effect aufgerufen — die gelesenen
  // Reactive-Felder (workTree, ch.name) sind damit Alpine-getrackt.
  chapterMoveOptions(currentChId) {
    const opts = this._chapterOptions({ exclude: currentChId });
    if (currentChId !== 0) {
      opts.unshift({ value: 0, label: window.__app.t('bookOrganizer.soloHeader') });
    }
    return opts;
  },

  jumpChapterOptions() {
    return this._chapterOptions();
  },

  // Options-Array fuer den „In anderes Buch"-Picker: Buecher, in die der User
  // schreiben darf (`role` aus /content/books), ohne das aktuelle und ohne
  // archivierte. Der Server erzwingt die ACL ohnehin (editor auf beiden) — hier
  // geht es darum, kein Ziel anzubieten, das erst NACH der Rueckfrage mit 403
  // scheitert.
  // Memo, weil jede Seitenzeile die Liste fuer ihr `x-if` abfragt.
  bookMoveOptions() {
    const nav = Alpine.store('nav');
    return this._memo('bookMoveOpts', [nav.books, nav.selectedBookId], () => {
      const cur = String(nav.selectedBookId);
      return (nav.books || [])
        .filter(b => String(b.id) !== cur && !b.archived
          && (b.role == null || b.role === 'owner' || b.role === 'editor'))
        .map(b => ({ value: b.id, label: b.name || ('#' + b.id) }));
    });
  },

  // Zeilen-Comboboxen („Verschieben nach", Redaktions-Stufe) montieren erst
  // beim Klick auf ihren Platzhalter-Trigger und bauen sich beim Schliessen
  // wieder ab (organizer-page-actions.html); „In anderes Buch" ist ein
  // Picker-Popover ausserhalb der Zeilen (crud.js#openBookMove). Pro Zeile echte
  // Comboboxen waeren bei hunderten Seiten tausend Alpine-Komponenten mit je
  // zwei globalen Listenern, und jede Kapitel-Umbenennung liesse alle
  // Options-Effekte neu laufen. Es ist hoechstens EINE offen: `activeRowCombo`.
  isRowCombo(pageId, kind) {
    return this.activeRowCombo === pageId + ':' + kind;
  },

  openRowCombo(pageId, kind) {
    this.activeRowCombo = pageId + ':' + kind;
  },

  // Fokus nur zuruecksetzen, wenn er in der Combobox lag (Escape/Enter) — beim
  // Klick ausserhalb gehoert er dem angeklickten Element.
  closeRowCombo(pageId, kind, ev) {
    const key = pageId + ':' + kind;
    if (this.activeRowCombo !== key) return;
    const hadFocus = !!ev?.target?.contains?.(document.activeElement);
    this.activeRowCombo = null;
    if (hadFocus) {
      this.$nextTick(() => this._cardRoot().querySelector(`[data-row-combo="${key}"]`)?.focus());
    }
  },

  // Promote-Validierung: Kapitel auf Top-Level (depth=1) hat keinen Parent.
  // Ein-/Ausruecken ist wie Ziehen und moveChapterBy bei aktiver Suche gesperrt:
  // das massgebliche Vor-Geschwister bzw. der Parent kann herausgefiltert sein,
  // der Umbau traefe dann ein Kapitel, das der User gar nicht sieht.
  canPromoteChapter(id) {
    if (this._searchQuery()) return false;
    const found = this._findChapter(id);
    return !!(found && found.node.depth > 1);
  },

  // Demote-Validierung: Vor-Geschwister muss existieren UND subtreeDepth + 1 darf
  // MAX_CHAPTER_DEPTH nicht ueberschreiten.
  canDemoteChapter(id) {
    if (this._searchQuery()) return false;
    const found = this._findChapter(id);
    if (!found) return false;
    if (found.index === 0) return false; // kein Vor-Geschwister
    const newDepth = found.node.depth + 1;
    return (newDepth + this._subtreeDepth(found.node) - 1) <= MAX_CHAPTER_DEPTH;
  },

  // Tastatur im Namensfeld (Alt+Shift+Pfeile, wie Listen in Textprogrammen):
  //   Kapitel:   ←/→ eine Ebene hoeher/tiefer, ↑/↓ unter den Geschwistern.
  //   Abschnitt: ↑/↓ innerhalb des Kapitels.
  // Tab bleibt Fokuswechsel. Vor dem Umbau wird ein getippter Name per Blur
  // uebernommen (die Zeile wandert und wird neu erzeugt — ein entferntes Feld
  // feuert kein blur mehr), danach steht der Fokus wieder im Namensfeld.
  _structureKey(ev) {
    if (!ev?.altKey || !ev.shiftKey || ev.ctrlKey || ev.metaKey || ev.isComposing) return null;
    return { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }[ev.key] || null;
  },

  onChapterKey(ev, id) {
    const k = this._structureKey(ev);
    if (!k) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (this.organizerSaving) return;
    const run = { left: () => this.canPromoteChapter(id) && this.promoteChapter(id),
                  right: () => this.canDemoteChapter(id) && this.demoteChapter(id),
                  up: () => this.moveChapterBy(id, -1),
                  down: () => this.moveChapterBy(id, 1) }[k];
    return this._keyStructureMove(ev, run, nameFieldSel('chapter', id));
  },

  onPageKey(ev, id) {
    const k = this._structureKey(ev);
    if (k !== 'up' && k !== 'down') return;
    ev.preventDefault();
    ev.stopPropagation();
    if (this.organizerSaving) return;
    return this._keyStructureMove(ev, () => this.movePageBy(id, k === 'up' ? -1 : 1), nameFieldSel('page', id));
  },

  async _keyStructureMove(ev, run, focusSel) {
    ev.target?.blur?.();
    const res = run();
    if (!res) { ev.target?.focus?.(); return; }
    await res;
    await this.$nextTick();
    const el = this._cardRoot()?.querySelector(focusSel);
    if (el) { el.focus(); el.scrollIntoView?.({ block: 'nearest' }); }
  },

  // Kapitel-Längenverteilung (Zeichen) für die Collapse-Tile am Organizer-Fuss.
  // Quelle: nav.tree Top-Level-Kapitel mit .stats (von _refreshChapterStats
  // gefüllt, Sub-Kapitel-Zeichen sind bereits aufaggregiert). Diverging-Bar um
  // Median analog overviewChapterDistribution. Reihenfolge = Lese-Reihenfolge.
  chapterLengthDist() {
    const roots = (Alpine.store('nav').tree || [])
      .filter(it => it.type === 'chapter' && !it.solo && it.parent_id == null);
    // Signatur statt tree-Ref: stats wird in-place mutiert (kein neuer Ref),
    // sonst bliebe das Memo nach DnD/Stats-Refresh stale.
    const sig = roots.map(c => c.id + ':' + (c.stats?.chars || 0)).join('|');
    return this._memo('chapterLenDist', [sig], () => _computeChapterLengthDist(roots));
  },

  // Umfang-Plakette eines Kapitels samt Unterkapiteln: derselbe Text wie in der
  // Sidebar (tree/stats.js#_refreshChapterStats schreibt `stats` in-place).
  chapterLengthBadge(id) {
    const tree = Alpine.store('nav').tree || [];
    const byId = this._memo('navChapters', [tree, tree.length], () =>
      new Map(tree.filter(it => it.type === 'chapter' && !it.solo).map(it => [it.id, it])));
    return (byId.get(id) || tree.find(it => it.id === id))?.stats?.badge || '';
  },

  _fmtNum(n) {
    return numberFormat(Alpine.store('shell').uiLocale).format(Number(n || 0));
  },

  // Eine Nachkommastelle (Normseiten in der Längenverteilung).
  _fmtDec1(n) {
    return numberFormat(Alpine.store('shell').uiLocale,
      { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Number(n || 0));
  },

  // Memo-Helper (cards/card-memo.js), gemeinsamer this._memos-Speicher.
  ...memoMethods,
};

// Reiner Compute-Body des Memos (CLAUDE.md „Memo-Pattern"): nimmt die
// Top-Level-Kapitel-Items des Sidebar-Trees und liefert die Zeilen der
// Diverging-Bar. Ohne `this` → unit-testbar (tests/unit/book-organizer.test.mjs).
export function _computeChapterLengthDist(roots) {
  const out = roots
    .map(c => ({
      id: c.id,
      name: c.name,
      chars: c.stats?.chars || 0,
      words: c.stats?.words || 0,
      pages: c.stats?.count || 0,
      normseiten: c.stats?.normseiten || 0,
    }))
    .filter(c => c.chars > 0);
  if (out.length === 0) return [];
  const maxChars = Math.max(1, ...out.map(c => c.chars));
  const minChars = Math.min(...out.map(c => c.chars));
  const sorted = out.map(c => c.chars).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
  const withDelta = out.map(c => ({
    ...c,
    deltaPct: median > 0 ? Math.round(((c.chars - median) / median) * 100) : 0,
    isMax: c.chars === maxChars && maxChars > 0 && maxChars !== minChars,
    isMin: c.chars === minChars && maxChars !== minChars,
  }));
  const maxAbsDelta = Math.max(1, ...withDelta.map(c => Math.abs(c.deltaPct)));
  const HALF = 48; // % of full track (cap, damit Bars nicht an Rand stossen)
  return withDelta.map(c => {
    const halfPct = (Math.abs(c.deltaPct) / maxAbsDelta) * HALF;
    return {
      ...c,
      median,
      barWidthPct: halfPct,
      barLeftPct: c.deltaPct >= 0 ? 50 : 50 - halfPct,
      isPositive: c.deltaPct >= 0,
    };
  });
}
