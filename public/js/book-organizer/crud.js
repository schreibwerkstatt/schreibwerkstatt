// Create/Rename/Delete-Slice. Server-Calls via contentRepo + In-Place-Mirror
// in nav.tree/nav.pages. History-Push pro erfolgreichem Schritt.
import { contentRepo } from '../repo/content.js';
import { localIsoDate } from '../utils.js';
import { MAX_CHAPTER_DEPTH } from './constants.js';
import { sameStructureTitle } from '../structure-title.js';
import { singleSectionOf } from './view.js';
import { tFetchError } from '../i18n.js';
import { isSelectedBook } from '../cards/book-guard.js';
import { findChapterItem } from '../book/tree/chapter-items.js';

export const crudMethods = {
  onRenameChapter(id, ev) {
    const newName = (ev?.target?.value || '').trim();
    const ch = this._findChapter(id)?.node;
    if (!ch || !newName || ch.name === newName) {
      if (ch && ev?.target) ev.target.value = ch.name;
      return;
    }
    const oldName = ch.name;
    this._trackRename(this._doRenameChapter(id, newName, ev.target).then(ok => {
      if (ok) this._recordRenameChapter(id, oldName, newName);
    }));
  },

  // Umbenennen laeuft ohne `organizerSaving` — der Flag disabled alle Name-
  // Inputs, und ein Blur durch Klick ins NAECHSTE Feld verloere sonst sofort den
  // Fokus. Stattdessen merkt sich die Karte die laufenden Renames; Undo/Redo
  // warten darauf (history.js), damit der Record der Umbenennung im Stack liegt,
  // bevor einer herausgenommen wird. Ohne das nahm ein Klick auf „Rueckgaengig"
  // (Blur → Rename startet) den VORHERIGEN Record, und der spaeter gepushte
  // Rename-Record leerte den Redo-Stack.
  _trackRename(promise) {
    const all = Promise.all([this._renamesInFlight, promise]);
    this._renamesInFlight = all;
    all.finally(() => { if (this._renamesInFlight === all) this._renamesInFlight = null; });
    return promise;
  },

  // Kapitel aus genau einem gleichnamigen Abschnitt: der Abschnitt wird
  // mitbenannt, wie in der Sidebar (tree-context-menu.js#renameChapterById) —
  // sonst laufen die Namen auseinander, und Editorkopf und Sidebar zeigen
  // Verschiedenes. Undo/Redo laufen ueber denselben Weg und nehmen ihn mit.
  async _doRenameChapter(id, newName, inputEl) {
    const root = window.__app;
    const twin = this._singleSectionTwin(id);
    const oldName = this._findChapter(id)?.node?.name;
    const bookId = Alpine.store('nav').selectedBookId;
    try {
      await contentRepo.updateChapter(id, { name: newName }, { bookId });
      // Buch inzwischen gewechselt: der Server hat den Namen, die Karte gehoert
      // schon dem neuen Buch — nichts spiegeln, keinen Undo-Schritt dort anlegen.
      if (!isSelectedBook(bookId)) return false;
      const ch = this._findChapter(id)?.node;
      if (ch) ch.name = newName;
      // In-place mirror ueber den Root-Helper (tree/structure.js), denselben
      // wie die Sidebar: Baum-Item, `chapterName` der Abschnitte, Indexe.
      root._mirrorChapterRename(id, newName);
      this._signalXrefsChanged();
      if (twin && sameStructureTitle(twin.name, oldName) && !sameStructureTitle(twin.name, newName)) {
        await this._doRenamePage(twin.id, newName, null, { syncTwin: false });
      }
      return true;
    } catch (e) {
      root.setStatus(root.t('bookOrganizer.saveFailed', { detail: tFetchError(e) }));
      const ch = this._findChapter(id)?.node;
      if (ch && inputEl) inputEl.value = ch.name;
      return false;
    }
  },

  onRenamePage(id, ev) {
    const newName = (ev?.target?.value || '').trim();
    const page = this._findPage(id);
    if (!page || !newName || page.name === newName) {
      if (page && ev?.target) ev.target.value = page.name;
      return;
    }
    const oldName = page.name;
    this._trackRename(this._doRenamePage(id, newName, ev.target).then(ok => {
      if (ok) this._recordRenamePage(id, oldName, newName);
    }));
  },

  // Gegenstueck zu _doRenameChapter: der einzige gleichnamige Abschnitt
  // benennt sein Kapitel mit.
  async _doRenamePage(id, newName, inputEl, { syncTwin = true } = {}) {
    const root = window.__app;
    const nav = Alpine.store('nav');
    const oldName = this._findPage(id)?.name;
    const chapterId = this._findPage(id)?.chapter_id || 0;
    const twinOf = syncTwin && chapterId && this._singleSectionTwin(chapterId)?.id === id
      ? this._findChapter(chapterId)?.node : null;
    const bookId = nav.selectedBookId;
    try {
      // bookId: der Buch-Baum traegt die Abschnittsnamen — ohne Cache-Bust
      // zeigte der naechste Kaltstart aus dem SW-Cache den alten Namen.
      await contentRepo.updatePage(id, { name: newName }, { bookId });
      if (!isSelectedBook(bookId)) return false; // wie _doRenameChapter
      const page = this._findPage(id);
      if (page) page.name = newName;
      // In-place mirror: Page in nav.pages + ggf. solo-Tree-Entry.
      const rp = nav.pages.find(p => p.id === id);
      if (rp) rp.name = newName;
      for (const it of nav.tree) {
        if (it.type === 'chapter' && it.solo && it.pages?.[0]?.id === id) it.name = newName;
      }
      // Order-Maps neu aufbauen (Reihenfolge unverändert, aber Name-Index drin).
      this._rebuildOrderMaps();
      this._invalidateDiaryCache();
      this._signalXrefsChanged();
      if (twinOf && sameStructureTitle(twinOf.name, oldName) && !sameStructureTitle(twinOf.name, newName)) {
        await this._doRenameChapter(chapterId, newName, null);
      }
      return true;
    } catch (e) {
      root.setStatus(root.t('bookOrganizer.saveFailed', { detail: tFetchError(e) }));
      const page = this._findPage(id);
      if (page && inputEl) inputEl.value = page.name;
      return false;
    }
  },

  async createChapter() {
    const root = window.__app;
    const name = await root.appPrompt({
      message: root.t('bookOrganizer.promptChapterName'),
      placeholder: root.t('bookOrganizer.placeholderChapterName'),
      confirmLabel: root.t('bookOrganizer.create'),
    });
    if (!name) return;
    // Buch aus lauter Ein-Abschnitt-Kapiteln: der erste Abschnitt entsteht
    // gleichnamig mit, wie in der Sidebar (tree/load.js#createChapter). Vor dem
    // Anlegen messen, solange der Workstate noch der alte ist.
    const withFirstSection = window.__app._bookUsesSingleSectionChapters();
    const bookId = Alpine.store('nav').selectedBookId;
    let createdId = null;
    const ok = await this._runMutation(async (assertBook) => {
      const created = await contentRepo.createChapter({
        book_id: parseInt(bookId, 10),
        name,
      });
      assertBook();
      if (!created?.id) return;
      createdId = created.id;
      this._mirrorCreatedChapter(created, name);
      // Aufgeklappt anlegen (wie createSubchapter): ein zugeklapptes leeres
      // Kapitel hat keine Seitenliste im DOM, also auch kein Drop-Ziel.
      this.chapterOpen = { ...this.chapterOpen, [created.id]: true };
      await this._rerender();
    }, 'bookOrganizer.createFailed');
    if (ok && createdId != null) await this._finishCreatedChapter(bookId, createdId, name, withFirstSection);
  },

  // Gemeinsamer Abschluss von createChapter/createSubchapter: Erst-Abschnitt im
  // Ein-Abschnitt-Buch, dann der Verlaufsschritt. Beides nur, solange das Buch
  // noch gewaehlt ist — sonst landete der Abschnitt mit fremder Kapitel-ID im
  // neuen Buch bzw. der Schritt im frisch geleerten Verlauf des neuen Buchs.
  async _finishCreatedChapter(bookId, chapterId, name, withFirstSection) {
    if (!isSelectedBook(bookId)) return;
    const pageId = withFirstSection ? await this._createTwinSection(chapterId, name) : null;
    if (!isSelectedBook(bookId)) return;
    this._recordCreateChapter(chapterId, name, pageId);
  },

  // Buch aus lauter Ein-Abschnitt-Kapiteln: der erste Abschnitt eines neuen
  // (Unter-)Kapitels entsteht gleichnamig mit, wie in der Sidebar
  // (tree/load.js#createChapter, auch mit `parentChapterId`). Scheitert nur
  // dieser Teil, bleibt das leere Kapitel stehen — derselbe Zustand wie nach dem
  // Anlegen in einem Mehr-Abschnitt-Buch. Liefert die ID des Abschnitts oder null.
  async _createTwinSection(chapterId, name) {
    let pageId = null;
    await this._runMutation(async (assertBook) => {
      pageId = (await this._createPageRaw({ name, chapterId }, assertBook))?.id ?? null;
      // Eine Zeile wie jedes Ein-Abschnitt-Kapitel (view.js#isSingleSectionChapter).
      this.chapterOpen = { ...this.chapterOpen, [chapterId]: false };
      await this._rerender();
    }, 'bookOrganizer.createFailed');
    return pageId;
  },

  // Der einzige Abschnitt eines Kapitels ohne Unterkapitel, sonst null.
  _singleSectionTwin(chapterId) {
    return singleSectionOf(this._findChapter(chapterId)?.node);
  },

  async createPage(chapterId) {
    const root = window.__app;
    const isDiary = root.isTagebuch();
    const name = await root.appPrompt({
      message: root.t('bookOrganizer.promptPageName'),
      placeholder: root.t('bookOrganizer.placeholderPageName'),
      defaultValue: isDiary ? localIsoDate() : '',
      confirmLabel: root.t('bookOrganizer.create'),
    });
    if (!name) return;
    let createdId = null;
    const ok = await this._runMutation(async (assertBook) => {
      const created = await this._createPageRaw({ name, chapterId }, assertBook);
      if (!created?.id) return;
      createdId = created.id;
    }, 'bookOrganizer.createFailed');
    if (ok && createdId != null) this._recordCreatePage(createdId, chapterId || 0, name);
  },

  // Reine Create-Operation ohne Prompt — auch von History-Redo nutzbar.
  // `assertBook` aus `_runMutation`: bricht nach einem Buchwechsel vor dem Spiegeln ab.
  async _createPageRaw({ name, chapterId }, assertBook = () => {}) {
    const body = {
      book_id: parseInt(Alpine.store('nav').selectedBookId, 10),
      name,
      // Server (routes/content.js) defaultet HTML auf '<p></p>' wenn leer —
      // notwendig, weil sonst ein Draft angelegt wird, der nicht in GET /pages
      // auftaucht. Explizit hier setzen schadet nicht.
      html: '<p></p>',
    };
    if (chapterId) body.chapter_id = chapterId;
    const created = await contentRepo.createPage(body);
    assertBook();
    if (!created?.id) return null;
    this._mirrorCreatedPage(created, chapterId);
    // Kapitel aufklappen, damit die neue Seite sichtbar ist (frisch erstellte
    // Kapitel sind im Organizer per Default zu). Vor _rerender setzen:
    // _recomputeInitialOpenState behält bekannte Keys, danach bindet
    // _initSortables die jetzt sichtbare Pages-UL.
    if (chapterId) this.chapterOpen = { ...this.chapterOpen, [chapterId]: true };
    await this._rerender();
    return created;
  },

  _mirrorCreatedChapter(created, name) {
    const nav = Alpine.store('nav');
    // Neues Top-Level-Kapitel steht in Depth-First-Reihenfolge am Ende — push
    // trifft die richtige Position, kein Re-Sort (der wuerde Sub-Kapitel aus
    // ihrem Parent reissen, siehe mirror.js Ordnungs-Invariante).
    nav.tree.push(this._buildChapterEntry(created, name, { depth: 1, parentId: null }));
    this._rebuildOrderMaps();
    this._refreshChapterStats();
  },

  // Tree-Item eines neuen Kapitels. Shape muss zu tree/build.js passen.
  _buildChapterEntry(created, name, { depth, parentId }) {
    return {
      type: 'chapter',
      id: created.id,
      name: created.name || name,
      // Server liefert `position`; `priority` ist der UI-Alias (tree/build.js#decoratePage).
      priority: created.position ?? created.priority ?? Number.MAX_SAFE_INTEGER,
      depth,
      parent_id: parentId,
      excluded: false,
      hasChildren: false,
      open: true,
      solo: false,
      pages: [],
    };
  },

  // Neue Seite in den Store spiegeln. Mit Kapitel: derselbe Root-Helper wie
  // die Sidebar (tree/structure.js#_insertCreatedPageIntoTree) — Einsortieren in
  // nav.pages hinter die letzte Seite des Kapitels, `priority`-Alias, Vorfahren
  // aufklappen, Stats, `page:added`. Ohne Kapitel: Solo-Entry hinter den
  // bestehenden Solo-Items (die stehen per Invariante vor allen Kapiteln).
  _mirrorCreatedPage(created, chapterId) {
    const root = window.__app;
    const nav = Alpine.store('nav');
    const treeCh = chapterId ? findChapterItem(nav.tree, chapterId) : null;
    if (treeCh) {
      root._insertCreatedPageIntoTree(treeCh, created);
    } else {
      const newPage = { ...created, priority: created.position ?? created.priority, chapterName: null };
      nav.pages.splice(this._soloPageInsertIndex(nav.pages), 0, newPage);
      let lastSolo = -1;
      for (let i = 0; i < nav.tree.length; i++) {
        if (nav.tree[i].type === 'chapter' && nav.tree[i].solo) lastSolo = i;
      }
      nav.tree.splice(lastSolo + 1, 0, this._buildSoloEntry(newPage));
      // Reassignment statt Index-Assign: der `tokTotals`-Memo haengt an der
      // Identitaet von `tokEsts` (app/app-root-getters.js).
      root.tokEsts = { ...root.tokEsts, [newPage.id]: { tok: 0, words: 0, chars: 0 } };
      this._rebuildOrderMaps();
    }
    this._invalidateDiaryCache();
    this._refreshChapterStats();
  },

  // Kapitellose Seiten stehen in nav.pages vorne (tree/build.js) — die neue
  // hinter die letzte davon.
  _soloPageInsertIndex(pages) {
    let i = 0;
    while (i < pages.length && !pages[i].chapter_id) i++;
    return i;
  },

  async deleteChapter(id) {
    const root = window.__app;
    const ch = this._findChapter(id)?.node;
    if (!ch) return;
    // Ein-Abschnitt-Kapitel: eine Zeile, also ein Loeschen fuer beides — wie
    // das Sidebar-Kontextmenue (tree-context-menu.js#pagetreeCtxDeleteChapter).
    // Der Abschnitt landet im Papierkorb, das Kapitel nicht; darum keine History.
    const single = singleSectionOf(ch);
    if (single) {
      const ok = await root.appConfirm({
        message: root.t('pagetreeCtx.confirmDeleteSingleChapter', { name: ch.name }),
        confirmLabel: root.t('common.delete'),
        cancelLabel: root.t('common.cancel'),
        danger: true,
      });
      if (!ok) return;
      if (!await this._deletePageRaw(single.id, { name: single.name, confirm: false })) return;
      await this._deleteChapterRaw(id);
      this._clearHistory();
      return;
    }
    if (ch.pages.length > 0) {
      root.setStatus(root.tn('bookOrganizer.chapterNotEmpty', ch.pages.length, { name: ch.name }));
      return;
    }
    if ((ch.subchapters?.length || 0) > 0) {
      root.setStatus(root.t('bookOrganizer.chapterHasSubchapters', { name: ch.name }));
      return;
    }
    const ok = await root.appConfirm({
      message: root.t('bookOrganizer.confirmDeleteChapter', { name: ch.name }),
      confirmLabel: root.t('common.delete'),
      cancelLabel: root.t('common.cancel'),
      danger: true,
    });
    if (!ok) return;
    await this._deleteChapterRaw(id);
    this._clearHistory();
  },

  // Loescht ein LEERES Kapitel (Vorbedingung beider Aufrufer: deleteChapter
  // prueft pages/subchapters, Create-Undo betrifft ein frisch erstelltes).
  //
  // Der Loeschvorgang selbst liegt beim Root (`deleteChapterById`, tree/
  // structure.js): EINE Methode fuer Sidebar-Kontextmenue und diese Karte, inkl.
  // Server-Call, Fehlermeldung und Store-Pflege (Eltern-`hasChildren`, Indexe,
  // Aufklapp-Zustand, Kapitel-Review-Auswahl, `chapter:removed`). Wie bei
  // `_deletePageRaw` bleibt hier nur der Saving-Flag; der Workstate zieht ueber
  // den `chapter:removed`-Listener nach.
  async _deleteChapterRaw(id) {
    if (!this._findChapter(id)) return false;
    this.organizerSaving = true;
    let ok = false;
    try {
      ok = await window.__app.deleteChapterById(id);
    } finally {
      this.organizerSaving = false;
      this.organizerStatus = '';
      // Der `chapter:removed`-Neuaufbau kam waehrend `organizerSaving` und wurde
      // nur vorgemerkt (persist.js#_requestRerender) — jetzt nachholen.
      await this._flushRerender();
    }
    if (ok) this._signalXrefsChanged();
    return ok;
  },

  // Neues Sub-Kapitel unter einem bestehenden Kapitel anlegen.
  async createSubchapter(parentChapterId) {
    const root = window.__app;
    const parent = this._findChapter(parentChapterId)?.node;
    if (!parent) return;
    if (parent.depth >= MAX_CHAPTER_DEPTH) {
      root.setStatus(root.t('bookOrganizer.maxDepthReached'));
      return;
    }
    const name = await root.appPrompt({
      message: root.t('bookOrganizer.promptChapterName'),
      placeholder: root.t('bookOrganizer.placeholderChapterName'),
      confirmLabel: root.t('bookOrganizer.create'),
    });
    if (!name) return;
    // Vor dem Anlegen messen, solange der Workstate noch der alte ist (wie createChapter).
    const withFirstSection = root._bookUsesSingleSectionChapters();
    const bookId = Alpine.store('nav').selectedBookId;
    let createdId = null;
    const ok = await this._runMutation(async (assertBook) => {
      const created = await contentRepo.createChapter({
        book_id: parseInt(bookId, 10),
        name,
        parent_chapter_id: parentChapterId,
      });
      assertBook();
      if (!created?.id) return;
      createdId = created.id;
      this.chapterOpen = { ...this.chapterOpen, [parentChapterId]: true, [created.id]: true };
      // Parent NACH dem Prompt neu suchen: waehrend des Dialogs kann ein
      // `pages:loaded` den Workstate ersetzt haben. Fehlt er, bleibt nur der
      // volle Resync.
      const parentNow = this._findChapter(parentChapterId)?.node;
      if (!parentNow) { await this._applyMirror('reload'); return; }
      // Server haengt das Kapitel ans Ende der Geschwister (localdb#createChapter)
      // — dieselbe Stelle im Workstate. Den Platz im flachen nav.tree bestimmt
      // anschliessend `_reorderNavTree` ueber den Depth-First-Rang.
      parentNow.subchapters = [...(parentNow.subchapters || []), {
        id: created.id,
        name: created.name || name,
        depth: parentNow.depth + 1,
        parent_id: parentNow.id,
        pages: [],
        subchapters: [],
      }];
      Alpine.store('nav').tree.push(this._buildChapterEntry(created, name,
        { depth: parentNow.depth + 1, parentId: parentNow.id }));
      this._mirrorChapterOrderInRoot();
      await this._reattachSortables();
    }, 'bookOrganizer.createFailed');
    if (ok && createdId != null) await this._finishCreatedChapter(bookId, createdId, name, withFirstSection);
  },

  // Gelöschte Seiten landen im Papierkorb (page_deletions) — darum ist das
  // Loeschen ueber die History umkehrbar: Undo stellt sie wieder her und setzt
  // sie an ihre alte Stelle (history.js#_restoreDeletedPage). Position VOR dem
  // Loeschen merken, danach ist die Seite aus dem Workstate verschwunden.
  // Rueckfrage VOR der Speicher-Sperre (wie deleteChapter): sonst stuende die
  // ganze Karte gesperrt, solange der Dialog offen ist.
  async deletePage(id) {
    const root = window.__app;
    const page = this._findPage(id);
    if (!page) return;
    const name = page.name;
    const bookId = Alpine.store('nav').selectedBookId;
    if (!await root.confirmDeletePage(name)) return;
    // Waehrend des Dialogs kann die Seite verschwunden oder das Buch gewechselt sein.
    if (!isSelectedBook(bookId) || !this._findPage(id)) return;
    const pos = this._pagePosition(id);
    const ok = await this._deletePageRaw(id, { name });
    if (!ok || !isSelectedBook(bookId)) return;
    this._recordDeletePage(id, name, pos.chapterId, pos.index);
    root.setStatus(root.t('bookOrganizer.deletedUndoHint', { name }), false, 5000);
  },

  // Kapitel + Index einer Seite im Workstate (0 = ohne Kapitel).
  _pagePosition(id) {
    const page = this._findPage(id);
    const chapterId = page?.chapter_id || 0;
    const bucket = this._pagesBucket(chapterId) || [];
    return { chapterId, index: Math.max(0, bucket.findIndex(p => p.id === id)) };
  },

  // Ohne Rueckfrage per Default — der History-Undo eines `create-page` loescht
  // die Seite wieder und darf dafuer keinen Dialog zeigen.
  //
  // Der Loeschvorgang selbst liegt beim Root (`deletePageById`): EINE Methode
  // fuer alle drei Loeschorte (Sidebar-Kontextmenue, Editor, diese Karte), inkl.
  // Server-Call, Entwurfs-Cleanup, Fehlermeldung und Store-Pflege. Hier bleibt
  // nur der Saving-Flag der Karte; ihr Workstate zieht ueber den
  // `page:removed`-Listener nach — derselbe Weg wie beim Remote-Delete.
  async _deletePageRaw(id, opts = {}) {
    this.organizerSaving = true;
    try {
      return await window.__app.deletePageById(id, { confirm: false, ...opts });
    } finally {
      this.organizerSaving = false;
      this.organizerStatus = '';
      // Der `page:removed`-Neuaufbau kam waehrend `organizerSaving` und wurde
      // nur vorgemerkt (persist.js#_requestRerender) — jetzt nachholen, bevor
      // Aufrufer (Ein-Abschnitt-Kapitel loeschen, Create-Undo) weiterarbeiten.
      await this._flushRerender();
    }
  },

  // Entfernt eine Seite aus Store + Tree, OHNE Server-Call. Die Mutation liegt
  // beim Root (`_removePageFromTree`, SSoT): sie dispatcht `page:removed`, und
  // der Card-Listener zieht Workstate, Order-Maps und Diary-Cache nach.
  // Bleibt als eigene Methode fuer movePageToBook — dort verlaesst die Seite
  // dieses Buch, ohne geloescht zu werden.
  _forgetPageLocally(id) {
    window.__app._removePageFromTree(id);
  },

  // „In anderes Buch" als Picker-Popover (public/js/picker-popover.js, Markup
  // organizer-book-move.html): Zielbuch waehlen und im selben Popover
  // bestaetigen. Die Warnung (Buchwelt-Analyse des Abschnitts wird gekappt)
  // steht dort, wo gewaehlt wird — keine zweite Rueckfrage danach.
  openBookMove(ev, page) {
    this.bookMovePageId = page.id;
    this.bookMoveTarget = '';
    this._openPickerPopover(ev, 'bookMovePopover', () => this.cancelBookMove());
  },

  cancelBookMove() {
    this.bookMovePageId = null;
    this.bookMoveTarget = '';
    this._releasePickerPopover();
  },

  bookMovePage() {
    return this.bookMovePageId == null ? null : this._findPage(this.bookMovePageId);
  },

  async applyBookMove() {
    const pageId = this.bookMovePageId;
    const target = this.bookMoveTarget;
    if (pageId == null || !target || this.organizerSaving) return;
    this.cancelBookMove();
    await this.movePageToBook(pageId, target);
  },

  // Seite in ein anderes Buch verschieben (bestaetigt im Picker, siehe oben):
  // Server-Move + lokale Entfernung aus diesem Buch. Die Seite landet im
  // Zielbuch top-level — Einsortierung in ein Kapitel erfolgt dort im
  // Organizer. Nicht via History rueckgaengig.
  async movePageToBook(pageId, targetBookIdRaw) {
    const root = window.__app;
    const nav = Alpine.store('nav');
    if (this.organizerSaving) return;
    const targetBookId = parseInt(targetBookIdRaw, 10);
    if (!targetBookId) return;
    const page = this._findPage(pageId);
    if (!page) return;
    const book = (nav.books || []).find(b => String(b.id) === String(targetBookId));
    const bookName = book?.name || ('#' + targetBookId);
    const sourceBookId = parseInt(nav.selectedBookId, 10);
    const pageName = page.name;
    const done = await this._runMutation(async (assertBook) => {
      await contentRepo.movePage(pageId, { target_book_id: targetBookId }, { sourceBookId });
      assertBook();
      this._forgetPageLocally(pageId);
      await this._reattachSortables();
    }, 'bookOrganizer.moveToBookFailed');
    if (done) {
      // Cross-Book-Move ist nicht reversibel → History invalidieren.
      this._clearHistory();
      root.setStatus(root.t('bookOrganizer.moveToBookSuccess', { page: pageName, book: bookName }));
    }
  },
};
