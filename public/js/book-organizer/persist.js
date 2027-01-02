// Persist-Slice: Snapshot-Aufbau, _runMutation, _persistOrder, Workstate-Clone.
import { contentRepo } from '../repo/content.js';
import { EVT } from '../events.js';
import { isTempId } from '../repo/structure-queue.js';
import { tFetchError } from '../i18n.js';
import { isSelectedBook } from '../cards/book-guard.js';
import { nameFieldSel } from './view.js';
import { isChapterItem } from '../book/tree/chapter-items.js';

// Fehlercode, mit dem `_runMutation` eine Mutation nach einem Buchwechsel
// still abbricht (siehe dort).
const BOOK_SWITCHED = 'ORGANIZER_BOOK_SWITCHED';

export const persistMethods = {
  // Workstate aus dem Store neu aufbauen und Sortables neu binden. Direkt nur
  // aus eigenen Mutationen; Fremd-Ereignisse gehen ueber `_requestRerender`.
  async _rerender() {
    const typing = this._captureTypedName();
    this._destroySortables();
    this._rerenderPending = false;
    this._snapshotFromNav();
    await this.$nextTick();
    this._restoreTypedName(typing);
    this._initSortables();
    this._refreshSortableDisabled();
  },

  // Neuaufbau auf Anstoss von aussen (Store neu geladen, Abschnitt/Kapitel
  // anderswo angelegt, geloescht, umbenannt). Laeuft gerade ein Zug oder eine
  // eigene Speicherung, wird er nur vorgemerkt:
  //  - Zug: `_destroySortables` beendet einen laufenden Zug ueber SortableJS'
  //    `destroy()` → `_onDrop()` und loeste den Drop-Handler mitten im Ziehen aus.
  //  - Speicherung: der Snapshot ersetzte den optimistisch mutierten Workstate
  //    durch den Store-Stand von vor der Mutation, und der anschliessende Mirror
  //    spiegelte diesen alten Stand zurueck in den Seitenbaum.
  // `_flushRerender` holt ihn nach (Drag-Ende, Ende von `_runMutation`).
  _requestRerender({ redaktion = false } = {}) {
    if (redaktion) this._redaktionPending = true;
    this._rerenderPending = true;
    return this._flushRerender();
  },

  async _flushRerender() {
    if (this._dragPressed || this._dragActive || this.organizerSaving) return;
    const rerender = this._rerenderPending;
    const redaktion = this._redaktionPending;
    this._redaktionPending = false;
    if (rerender) await this._rerender();
    if (redaktion) this.loadRedaktion?.();
  },

  // Getippter, noch nicht uebernommener Name im fokussierten Namensfeld. Der
  // Neuaufbau tauscht die Zeilen-Objekte aus, `:value` schriebe den alten Namen
  // ueber die Eingabe — nach dem Render wieder einsetzen.
  _captureTypedName() {
    const el = typeof document !== 'undefined' ? document.activeElement : null;
    const root = this._cardRoot?.();
    if (!el || !root?.contains?.(el) || !el.classList?.contains('organizer-name')) return null;
    const pageId = el.closest('[data-page-id]')?.dataset.pageId;
    const chapterId = el.closest('.organizer-chapter[data-chapter-id]')?.dataset.chapterId;
    const sel = pageId != null
      ? nameFieldSel('page', pageId)
      : chapterId != null ? nameFieldSel('chapter', chapterId) : null;
    if (!sel) return null;
    return { sel, value: el.value, start: el.selectionStart, end: el.selectionEnd };
  },

  _restoreTypedName(typing) {
    if (!typing) return;
    const el = this._cardRoot?.()?.querySelector?.(typing.sel);
    if (!el || el.value === typing.value) return;
    el.value = typing.value;
    if (document.activeElement !== el) el.focus();
    try { el.setSelectionRange(typing.start, typing.end); } catch {}
  },

  // Baut den genesteten Edit-Tree (workTree/soloPages) aus dem Seitenbaum-Store.
  // `nav.tree` ist flach, enthaelt aber ALLE Kapitel jeder Tiefe mit `depth`
  // und `parent_id` (tree/load.js#loadPages, depth-first) — das Nesting laesst
  // sich daraus verlustfrei rekonstruieren, ein eigener Tree-Fetch ist unnoetig.
  // Erst-Render vor abgeschlossenem loadPages liefert einen leeren Snapshot;
  // das anschliessende `pages:loaded` triggert den echten (Card-Listener).
  _snapshotFromNav() {
    const nav = Alpine.store('nav');
    const nodes = [];
    const byId = new Map();
    for (const it of (nav.tree || [])) {
      if (!isChapterItem(it)) continue;
      const node = {
        id: it.id,
        name: it.name,
        depth: it.depth || 1,
        parent_id: it.parent_id ?? null,
        pages: (it.pages || []).map(p => ({ id: p.id, name: p.name, chapter_id: it.id })),
        subchapters: [],
      };
      nodes.push(node);
      byId.set(it.id, node);
    }
    // Zweiter Pass: verlinken. Array-Reihenfolge liefert die Geschwister-
    // Reihenfolge, `parent_id` das Nesting — bewusst zwei Paesse, damit die
    // Rekonstruktion nicht von depth-first-Sortierung des Stores abhaengt.
    const roots = [];
    for (const node of nodes) {
      const parent = node.parent_id != null ? byId.get(node.parent_id) : null;
      if (parent) parent.subchapters.push(node);
      else roots.push(node);
    }
    // depth aus dem rekonstruierten Nesting neu ableiten statt dem Store zu
    // vertrauen (haelt promote/demote-Mirror und Snapshot konsistent).
    for (const r of roots) this._setSubtreeDepth(r, 1);
    this.workTree = roots;
    this.soloPages = (nav.pages || [])
      .filter(p => !p.chapter_id)
      .map(p => ({ id: p.id, name: p.name, chapter_id: 0 }));
    this._recomputeInitialOpenState();
  },

  // Deep-Clone von workTree+soloPages für History-Records. JSON-Roundtrip
  // entpackt Alpine-Proxys zum Plain-Object — structuredClone wirft auf
  // Proxies, daher JSON.
  _snapshotWorkstate() {
    return {
      workTree: JSON.parse(JSON.stringify(this.workTree)),
      soloPages: JSON.parse(JSON.stringify(this.soloPages)),
    };
  },

  // Speicher-Sperre: `organizerSaving` steht, solange irgendeine Speicherung
  // laeuft (auch zwei ueberlappende), sonst baute `_flushRerender` nach der ersten
  // mitten in der zweiten neu auf. Die Epoche trennt Speicherungen von vor einem
  // Karten-Reset ab: sie duerfen die Sperre einer neueren nicht freigeben.
  _beginSaving() {
    this._savesRunning = (this._savesRunning || 0) + 1;
    this.organizerSaving = true;
    return this._saveEpoch || 0;
  },

  _endSaving(epoch) {
    if (epoch !== (this._saveEpoch || 0)) return;
    this._savesRunning = Math.max(0, (this._savesRunning || 0) - 1);
    if (this._savesRunning) return;
    this.organizerSaving = false;
    this.organizerStatus = '';
  },

  // Karten-Reset (`book:changed`, `view:reset`): laufende Speicherungen gehoeren
  // nicht mehr zum Workstate, der danach entsteht.
  _leaveSaving() {
    this._saveEpoch = (this._saveEpoch || 0) + 1;
    this._savesRunning = 0;
    this.organizerSaving = false;
    this.organizerStatus = '';
  },

  // `fn` bekommt `assertBook()`: nach jedem Server-Await vor dem Spiegeln
  // aufrufen. Hat der User waehrenddessen das Buch oder zur Startseite gewechselt, bricht die
  // Mutation still ab — der Mirror liefe sonst mit dem geleerten Workstate
  // (`book:changed` → freshState) gegen den Store des neuen Buchs und
  // entfernte dort z. B. alle kapitellosen Abschnitte aus dem Seitenbaum.
  async _runMutation(fn, errKey = 'bookOrganizer.saveFailed') {
    const root = window.__app;
    const bookId = Alpine.store('nav').selectedBookId;
    const epoch = this._beginSaving();
    const isCurrent = () => isSelectedBook(bookId) && epoch === (this._saveEpoch || 0);
    const assertBook = () => {
      if (!isCurrent()) { const e = new Error('book switched'); e.code = BOOK_SWITCHED; throw e; }
    };
    let ok = false;
    try {
      await fn(assertBook);
      ok = true;
    } catch (e) {
      if (e?.code === BOOK_SWITCHED) {
        // Nichts melden: der Reset hat die Karte schon geleert. Steht noch
        // dasselbe Buch, fehlt dem Seitenbaum die gespeicherte Aenderung (der
        // Mirror fiel aus) — frisch laden.
        if (isSelectedBook(bookId)) await root.loadPages({ fresh: true });
      } else if (e?.code === 'ORDER_CONFLICT') {
        // Die Struktur wurde anderswo umgebaut (anderer Tab/Geraet), seit dieser
        // Workstate entstand. Nicht ueberschreiben: frisch laden, die Karte
        // zeigt danach den fremden Stand. Die History beruht auf dem alten
        // Bestand — ein Undo schriebe den fremden Umbau zurueck.
        root.setStatus(root.t('bookOrganizer.orderConflict'), false, 8000);
        this._clearHistory?.();
        await root.loadPages({ fresh: true });
      } else {
        root.setStatus(root.t(errKey, { detail: tFetchError(e) }));
        // Bei Fehler einmal voll resynchronisieren — Server-Zustand könnte
        // partiell mutiert sein. loadPages feuert `pages:loaded`, der Card-
        // Listener zieht den Snapshot nach.
        await root.loadPages();
      }
    } finally {
      this._endSaving(epoch);
    }
    if (!isCurrent()) return false;
    if (ok) this._signalXrefsChanged();
    // Waehrend der Mutation vorgemerkter Neuaufbau (auch der `pages:loaded`
    // aus dem Fehler- bzw. Konflikt-Resync) — erst jetzt, da Workstate und
    // Store uebereinstimmen. Kein `return` in den Zweigen oben: er
    // uebersprange diesen Schritt, und die Karte zeigte weiter den
    // abgelehnten Stand.
    await this._flushRerender();
    return ok;
  },

  // Jede Organizer-Mutation verschiebt die Ziele von Querverweisen: Umsortieren
  // aendert die Kapitelnummern, Umbenennen den Titel im Ziel-Picker, Loeschen
  // die Verfuegbarkeit. Der Picker cacht die Zielliste je Buch — ohne dieses
  // Signal zeigte er bis zum Buchwechsel veraltete Nummern. Aufrufer:
  // `_runMutation` und die Rename-Pfade (die laufen ohne den Wrapper).
  // Bewusst NICHT bei `pages:loaded`: das feuert auch bei jeder Navigation und
  // wuerde den Cache sinnlos machen.
  _signalXrefsChanged() {
    const bookId = window.Alpine?.store('nav')?.selectedBookId ?? null;
    window.dispatchEvent(new CustomEvent(EVT.XREFS_CHANGED, { detail: { bookId } }));
  },

  // Single-Tree-PUT. Statt per-Item update fuer alle veraenderten Items wird
  // der vollstaendige Tree atomar an /content/books/:id/order geschickt.
  // Server validiert + materialisiert chapters.position/parent_chapter_id/
  // pages.position/pages.chapter_id in einer Transaction.
  //
  // Kanonische Reihenfolge (Server erzwingt sie, db/book-order.js): innerhalb
  // eines Kapitels seine eigenen Abschnitte VOR den Unterkapiteln — so zeigen
  // es Seitenbaum und Organizer. Offline angelegte Abschnitte (temporaere ID,
  // repo/structure-queue.js) kennt der Server noch nicht; sie bleiben draussen.
  _buildTreeFromWorkstate() {
    const pageNode = (p) => (isTempId(p.id) ? null : { type: 'page', id: p.id });
    function buildChapter(c) {
      const children = [];
      for (const p of (c.pages || [])) { const n = pageNode(p); if (n) children.push(n); }
      for (const sub of (c.subchapters || [])) children.push(buildChapter(sub));
      return { type: 'chapter', id: c.id, children };
    }
    // Seiten ohne Kapitel zuerst (UI-Invariante), dann Kapitel in workTree-Order.
    const tree = [];
    for (const p of this.soloPages) { const n = pageNode(p); if (n) tree.push(n); }
    for (const c of this.workTree) tree.push(buildChapter(c));
    return tree;
  },

  // Order-PUT mit Strukturstand (`expected_updated_at`, book/tree/catchup.js).
  // Der neue Stand aus der Antwort wird der Basis des naechsten PUT — sonst
  // liefe schon der zweite eigene Umbau in ORDER_CONFLICT. Einziger Weg zum
  // Order-PUT im Organizer (Persist + Papierkorb-Restore in history.js).
  //
  // Laufende Umbenennungen zuerst abwarten: ein Kapitel-Rename ist selbst ein
  // Struktur-Write (repo/content.js#updateChapter → `_noteStructureWrite`). Ein
  // Order-PUT parallel dazu — Name tippen, dann Ein-/Ausruecken per Knopf oder
  // Alt+Shift+Pfeil; der Blur startet den Rename — schickte den Stand von davor
  // und liefe in ORDER_CONFLICT (Hinweis, History weg, voller Reload).
  async _saveOrder(bookId, tree) {
    if (this._renamesInFlight) await this._renamesInFlight;
    const root = window.__app;
    const expectedUpdatedAt = await root?._structureVersionForWrite?.(bookId);
    const res = await contentRepo.saveOrder(bookId, tree, { expectedUpdatedAt });
    root?._noteStructureVersion?.(res?.updated_at);
    return res;
  },

  // `mirror` waehlt, wie der Seitenbaum-Store nachgezogen wird:
  //   'chapters' — Kapitel-Struktur (Order/Tiefe/Parent) hat sich geaendert.
  //   'pages'    — Seiten-Zugehoerigkeit/-Reihenfolge; `affectedChapters` grenzt
  //                den Rebuild der treeCh.pages-Arrays ein (null = alle).
  //   'both'     — beides (History-Replay: Snapshot kann alles enthalten).
  // Der Modus 'reload' von `_applyMirror` (Papierkorb-Restore, Rueckfall in
  // createSubchapter) laeuft nicht ueber diesen Weg.
  async _persistOrder({ mirror = 'chapters', affectedChapters = null } = {}) {
    const root = window.__app;
    const bookId = parseInt(Alpine.store('nav').selectedBookId, 10);
    if (!bookId) return false;
    const tree = this._buildTreeFromWorkstate();
    return await this._runMutation(async (assertBook) => {
      this.organizerStatus = root.t('bookOrganizer.savingOrder');
      await this._saveOrder(bookId, tree);
      assertBook();
      await this._applyMirror(mirror, affectedChapters);
    });
  },

  async _applyMirror(mirror, affectedChapters = null) {
    if (mirror === 'reload') {
      await window.__app.loadPages?.();
      return;
    }
    if (mirror === 'pages') {
      this._mirrorPageMembershipInRoot(affectedChapters);
      return;
    }
    this._mirrorChapterOrderInRoot();
    if (mirror === 'both') this._mirrorPageMembershipInRoot(null);
  },
};
