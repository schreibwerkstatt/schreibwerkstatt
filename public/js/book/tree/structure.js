import { EVT } from '../../events.js';
import { contentRepo } from '../../repo/content.js';
import { tFetchError } from '../../i18n.js';
import { singleLineName } from '../../utils/text-clip.js';
import { addPageToChapter, finishTreeChange, removeChapter, renameChapter } from './mutate.js';

// Struktur-Pflege des Seitenbaums ohne Reload: frisch angelegte Abschnitte
// einhaengen, den ersten Abschnitt eines neuen Kapitels anlegen, Kapitel
// umbenennen, aus-/einschliessen und entfernen. Konsumenten: Seitenbaum-Kontextmenue (tree-context-menu.js)
// und Kapitel-Anlage (tree/load.js#createChapter). `this` = die Alpine-Komponente.

export const treeStructureMethods = {
  // Frisch angelegten Abschnitt lokal in Baum + Flat-Liste einhaengen (ohne
  // Reload), Kapitel samt Vorfahren aufklappen, leere Stats setzen. Geteilt
  // zwischen „Neuer Abschnitt" und „Neues Kapitel" mit erstem Abschnitt
  // (tree/load.js#createChapter). Liefert den dekorierten Abschnitt.
  // `byDate`: zwischen die datierten Nachbarn statt ans Kapitelende (Tagebuch-
  // Kalender, Gegenstück zu `by_date` am Server).
  _insertCreatedPageIntoTree(chapterItem, created, { byDate = false } = {}) {
    // Das Kapitel im LEBENDEN Baum aufloesen: zwischen Nachschlagen und
    // Einhaengen liegen Namensdialog und Server-Roundtrip, und der leise Nachzug
    // (tree/catchup.js) kann nav.tree in der Zeit durch neue Objekte ersetzen.
    // Am alten Objekt fehlte der Abschnitt im Seitenbaum.
    const item = this._findTreeChapter?.(chapterItem.id) || chapterItem;
    const newPage = addPageToChapter(this.$store.nav, item, created, { byDate });
    finishTreeChange(this);
    // Kapitel (und alle Vorfahren) aufklappen, sonst springt der Editor auf
    // eine Seite, die im Seitenbaum unsichtbar unter einem zugeklappten
    // Parent haengt.
    for (let cur = item; cur; cur = cur.parent_id ? this._findTreeChapter(cur.parent_id) : null) {
      cur.open = true;
    }
    this._persistTreeOpenState();
    // Ebenfalls Reassignment: der `tokTotals`-Memo haengt an der Identitaet
    // von `tokEsts` (app/app-root-getters.js).
    if (!this.tokEsts?.[newPage.id]) {
      this.tokEsts = { ...this.tokEsts, [newPage.id]: { tok: 0, words: 0, chars: 0 } };
    }
    // Organizer mit eigenem Workstate zieht nach (sonst MISSING_PAGE beim naechsten Order-PUT).
    window.dispatchEvent(new CustomEvent(EVT.PAGE_ADDED, { detail: { pageId: newPage.id } }));
    return newPage;
  },

  // Frisch angelegter, leerer Abschnitt: öffnen und gleich in den Edit-Modus
  // des Notebook-Editors — wer einen Abschnitt anlegt, will darin schreiben.
  // `startEdit` prüft selbst Rechte, Prüfmodus und geladenen Stand; greift
  // einer der Guards, bleibt die Leseansicht mit ihrem «Jetzt schreiben».
  // Konsumenten: _createFirstSection, Baum-Kontextmenü, Kapitel-Übersicht,
  // Tagebuch-Kalender.
  async openNewSectionForWriting(page) {
    await this.selectPage(page);
    if (String(this.currentPage?.id) !== String(page.id) || !this.currentPageEmpty) return;
    this.startEdit?.();
    // startEdit fokussiert per setTimeout 0 — direkt nach dem Seitenwechsel ist
    // der Editor da noch per x-show verborgen, `focus()` verpufft, und der
    // Fokus bliebe auf der Baumzeile, an die der Namensdialog ihn zurückgab.
    for (let i = 0; i < 30 && this.editMode; i++) {
      await new Promise(r => requestAnimationFrame(r));
      const el = this._getEditEl?.();
      if (el && el.offsetParent !== null) {
        if (!el.contains(document.activeElement)) el.focus();
        break;
      }
    }
  },

  // Buch aus lauter Ein-Abschnitt-Kapiteln (tree/stats.js#
  // _bookUsesSingleSectionChapters): zum neuen Kapitel entsteht der erste
  // Abschnitt gleich mit — gleichnamig, also eine Seitenbaum-Zeile ohne Doppel-
  // Ueberschrift — und oeffnet sich. Sonst kostete jedes Kapitel einen zweiten
  // Schritt mit zweiter Namensabfrage. Scheitert nur dieser Teil, bleibt das
  // leere Kapitel stehen; ein Klick darauf fuehrt wie immer zum Anlegen.
  // `open: false` haengt den Abschnitt nur in den Baum (Ideen-Board).
  async _createFirstSection(chapter, { open = true } = {}) {
    if (!chapter?.id || !this.canEdit()) return;
    // Doppelklick: solange der erste Abschnitt entsteht, ist das Kapitel noch leer.
    const key = String(chapter.id);
    const busy = (this._firstSectionBusy ||= new Set());
    if (busy.has(key)) return;
    busy.add(key);
    try {
      const page = await contentRepo.createPage({ chapter_id: chapter.id, name: chapter.name, html: '<p></p>' });
      const item = this._findTreeChapter(chapter.id);
      if (!page?.id || !item) return;
      const inserted = this._insertCreatedPageIntoTree(item, page);
      if (open) await this.openNewSectionForWriting(inserted);
    } catch (e) {
      this.setStatus?.(this.t('bookOrganizer.saveFailed', { detail: tFetchError(e) }));
    } finally {
      busy.delete(key);
    }
  },

  // Umbenanntes Kapitel in den Store spiegeln: Name am Baum-Item, die
  // `chapterName`-Aliase seiner Abschnitte (Palette, Editorkopf, Filter) und die
  // namens-keyenden Sortier-Indexe. SSoT fuer beide Umbenenn-Wege — Seitenbaum
  // (renameChapterById) und Buchorganizer
  // (book-organizer/crud.js#_doRenameChapter). Kein Event: das setzt der Aufrufer
  // (der Organizer darf sich nicht selbst neu rendern, das kostete den Fokus).
  _mirrorChapterRename(chapterId, name) {
    const item = renameChapter(this.$store.nav, chapterId, name);
    finishTreeChange(this);
    return item;
  },

  // Kapitel umbenennen: Server, dann In-Place-Mirror auf nav.tree, die
  // `chapterName`-Aliase der Seiten und die namens-keyenden Sortier-Indexe.
  // Gegenstueck zu app-view/page.js#renamePageById. Hat das Kapitel genau einen
  // Abschnitt, der bisher gleich hiess, wird er mitbenannt (_renameTwinTitle) —
  // sonst liefen die Namen auseinander, und Export/Bucheditor zeigten ab dann
  // zwei Ueberschriften.
  async renameChapterById(chapterId, newName) {
    const name = singleLineName(newName).trim();
    if (chapterId == null || !name) return false;
    const oldName = this._findTreeChapter(chapterId)?.name;
    try {
      await contentRepo.updateChapter(chapterId, { name }, { bookId: this.$store.nav.selectedBookId });
    } catch (e) {
      this.setStatus?.(this.t('bookOrganizer.saveFailed', { detail: tFetchError(e) }));
      return false;
    }
    const item = this._mirrorChapterRename(chapterId, name);
    window.dispatchEvent(new CustomEvent(EVT.TREE_RENAMED, { detail: { kind: 'chapter', id: chapterId } }));
    const twin = item && item.pages?.length === 1 && !item.hasChildren ? item.pages[0] : null;
    if (twin && this.sameStructureTitle(twin.name, oldName) && !this.sameStructureTitle(twin.name, name)) {
      await this.renamePageById(twin.id, name);
    }
    return true;
  },

  // Kapitel aus Export/Bewertung/Komplettanalyse aus- bzw. wieder einschliessen.
  // Lektorat + Fassungen bleiben unberuehrt. In-Place-Mirror auf nav.tree (flach,
  // inkl. Sub-Kapitel) fuer sofortiges Greying. Geteilt zwischen Seitenbaum-Kontext-
  // menue und Kapitelbewertungs-Meatball.
  async setChapterExcluded(chapterId, next) {
    if (chapterId == null) return;
    try {
      await contentRepo.updateChapter(chapterId, { excluded: !!next }, { bookId: this.$store.nav.selectedBookId });
      const item = this._findTreeChapter(chapterId);
      if (item) item.excluded = !!next;
      // Suchtreffer sind Kopien der Items (app.js#filteredTree) — ohne Reset
      // zeigte eine laufende Suche den alten Ausschluss weiter.
      this._bumpTreeRev();
    } catch (e) {
      this.setStatus?.(this.t('bookOrganizer.saveFailed', { detail: tFetchError(e) }));
    }
  },

  // Leeres Kapitel serverseitig loeschen und lokal aus nav.tree nehmen. Der
  // Parent verliert ggf. sein letztes Unterkapitel (`hasChildren`).
  async deleteChapterById(chapterId) {
    const bookId = this.$store.nav.selectedBookId;
    try {
      await contentRepo.deleteChapter(chapterId, { bookId });
    } catch (e) {
      this.setStatus?.(this.t('bookOrganizer.deleteFailed', { detail: tFetchError(e) }));
      return false;
    }
    removeChapter(this.$store.nav, chapterId);
    if (String(this.kapitelReviewChapterId) === String(chapterId)) this.kapitelReviewChapterId = '';
    finishTreeChange(this, { stats: true });
    this._persistTreeOpenState();
    window.dispatchEvent(new CustomEvent(EVT.CHAPTER_REMOVED, { detail: { chapterId } }));
    return true;
  },
};
