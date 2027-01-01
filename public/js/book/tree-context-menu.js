import { EVT } from '../events.js';
import { singleLineName } from '../utils/text-clip.js';
import { contentRepo } from '../repo/content.js';
import { localIsoDate } from '../utils.js';
import { MAX_CHAPTER_DEPTH } from '../book-organizer/constants.js';
import { tFetchError } from '../i18n.js';
import { isChapterItem, findChapterItem } from './tree/chapter-items.js';
import { isTempId } from '../repo/structure-queue.js';
import { readDraft, moveDraftToBackup } from '../editor/draft-storage.js';
import { claimNav } from '../app/nav-intent.js';
import { isSelectedBook } from '../cards/book-guard.js';
import { openPageComments } from '../cards/share-link-comments.js';
// Pagetree-Rechtsklick-Menü. Aktionen pro Node-Typ:
//   page    → Öffnen, Editieren (Notebook), Teilen, Exportieren, Neues Kapitel,
//             Mit nächstem Abschnitt zusammenführen, Löschen (danger)
//   chapter → Öffnen (Header-Activate = Toggle + ggf. Kapitel-Review), Kapitel
//             lektorieren, Kapitel bewerten, Teilen, Exportieren, Neues Kapitel, Neue Seite,
//             Neues Unterkapitel (bis Tiefe 3), Aus-/Einschliessen
//   beide   → Bearbeitungsstand (Abschnitt: eigene Stufe; Kapitel: alle darunter)
//   page mit `single` (Ein-Abschnitt-Kapitel, eine Seitenbaum-Zeile) → die
//             Seiten-Eintraege PLUS die Kapitel-Eintraege; Umbenennen, Teilen
//             und Exportieren wirken auf das Kapitel (`chapterId`), Umbenennen
//             zieht den gleichnamigen Abschnitt mit (renameChapterById).
//   Neues Kapitel wird hinter dem Ziel-Kapitel (bzw. dem Kapitel der Ziel-Seite)
//   als dessen Geschwister eingefügt, sonst ans Ende.
//
// SCHREIBENDE EINTRAEGE SIND `canEdit()`-GEGATET — Editieren, Teilen, Neue Seite,
// Neues Kapitel, Aus-/Einschliessen und Loeschen; Lektorieren braucht `canReview()`. Die Sichtbarkeit im Partial und der Guard in
// der Methode gehoeren zusammen: ohne den Guard bliebe der Pfad ueber Tastatur
// oder einen veralteten Rollen-Stand erreichbar, ohne die Sichtbarkeit saehe ein
// viewer/lektor Eintraege, die serverseitig mit 403 enden. Lesende Eintraege
// (Oeffnen, Bewertung ansehen, Exportieren) bleiben ungegated — sie brauchen nur `viewer`.
//
// State + Mechanik aus action-menu.js (`actionMenuState`/`actionMenuMethods`,
// in den Root gespreadet); Ziel steht als `actionMenuTarget` im Menue. Render-
// HTML in public/partials/sidebar-pagetree-menu.html.
// Methoden hier werden über `treeContextMenuMethods` in den Root gespreadet —
// `this` ist die Alpine-Root-Komponente.

const MENU_CLOSE_EVENTS = [EVT.BOOK_CHANGED, EVT.VIEW_RESET];

// Plaketten einer Zeile als Menü-Einträge: Icon + Text je Art.
const CTX_BADGES = {
  kommentare: { icon: 'message-square', label: 'pagetreeCtx.openKommentare' },
  ideen: { icon: 'lightbulb', label: 'pagetreeCtx.openIdeen' },
  recherche: { icon: 'compass', label: 'pagetreeCtx.openRecherche' },
};

export const treeContextMenuMethods = {
  // Rechtsklick bzw. Long-Press auf eine Baum-Zeile. Mechanik (Position,
  // Tastatur, Schliessen, Fokus zurueck) aus action-menu.js. Ein Buchwechsel
  // macht das Ziel ungueltig. Ein neu geladener Baum (auch der leise Nachzug im
  // Hintergrund) nur, wenn es das Ziel darin nicht mehr gibt; sonst bekommt das
  // Menue dessen neuen Stand (Name, ausgeschlossen, …).
  _openPagetreeContextMenu(ev, target) {
    if (!target || !target.kind || target.id == null) return;
    this.openActionMenu(ev, `pagetree:${target.kind}:${target.id}`, target, {
      closeOn: MENU_CLOSE_EVENTS,
      recheck: { on: [EVT.PAGES_LOADED], target: () => this._pagetreeTargetNow(target) },
    });
  },

  _pagetreeTargetNow({ kind, id }) {
    return kind === 'chapter'
      ? this._pagetreeChapterTarget(this._findTreeChapter(id))
      : this._pagetreePageTarget(this._findTreePage(id));
  },

  // Menue-Ziel einer Kapitelzeile bzw. eines Abschnitts — EIN Bauplan fuer alle
  // Oberflaechen, die das Baum-Menue oeffnen (Seitenbaum, Buchuebersicht,
  // Bucheditor). `item` = Kapitel-Item der Oberflaeche (Seitenbaum: bei aktiver
  // Suche die gefilterte Kopie, `_isSingleSectionChapter` rechnet damit); ohne
  // Angabe aus `nav.tree`. Eine Ein-Abschnitt-Zeile wirkt wie im Seitenbaum
  // auf das Kapitel (`single` + `chapterId`).
  _pagetreeChapterTarget(item) {
    if (!item) return null;
    return {
      kind: 'chapter', id: item.id, name: item.name, excluded: item.excluded,
      excludedByParent: this._chapterExcludedByAncestor(item),
      empty: item.pages.length === 0 && !item.hasChildren,
    };
  },

  _pagetreePageTarget(page, item = this._findTreeChapter(page?.chapter_id)) {
    if (!page) return null;
    return this._isSingleSectionChapter(item)
      ? { kind: 'page', id: page.id, name: item.name, single: true, chapterId: item.id,
          excluded: item.excluded, excludedByParent: this._chapterExcludedByAncestor(item) }
      : { kind: 'page', id: page.id, name: page.name };
  },

  // Einstieg fuer Oberflaechen ausserhalb des Seitenbaums: nur die ID, der Rest
  // kommt aus dem Store — dasselbe Menue mit denselben Eintraegen.
  openPageContextMenu(ev, pageId) {
    this._openPagetreeContextMenu(ev, this._pagetreePageTarget(this._findTreePage(pageId)));
  },

  openChapterContextMenu(ev, chapterId) {
    this._openPagetreeContextMenu(ev, this._pagetreeChapterTarget(this._findTreeChapter(chapterId)));
  },

  // Sucht das Kapitel-Item im Tree (tree/chapter-items.js#findChapterItem).
  // `nav.tree` ist FLACH + depth-annotiert (Invariante in tree/load.js) — ein
  // Durchlauf trifft alle Ebenen. Solo-Abschnitte sind keine Kapitel.
  _findTreeChapter(id) {
    return findChapterItem(this.$store.nav.tree, id);
  },

  _findTreePage(id) {
    return (this.$store.nav.pages || []).find(p => String(p.id) === String(id)) || null;
  },

  // Kapitel, auf das ein Menue-Ziel wirkt: der Kapitelkopf selbst oder das
  // Kapitel hinter einer Ein-Abschnitt-Zeile. Sonst null (normaler Abschnitt).
  _pagetreeCtxChapterId(target = this.actionMenuTarget) {
    if (!target) return null;
    if (target.kind === 'chapter') return target.id;
    return target.single ? target.chapterId : null;
  },

  // Plaketten der Zeile als Menue-Eintraege (Tastatur-Zugang: die Plaketten
  // selbst liegen ausserhalb der Tab-Folge). Abschnitt: seine Zaehler; Kapitel-
  // kopf: die des Kapitels; Ein-Abschnitt-Zeile: Abschnitt, sonst Kapitel.
  _pagetreeCtxBadges(target = this.actionMenuTarget) {
    if (!target) return [];
    const b = this.$store.badges;
    const chapterId = this._pagetreeCtxChapterId(target);
    const out = [];
    const add = (kind, scope, id, n) => {
      if (n > 0 && !out.some(o => o.kind === kind)) out.push({
        kind, scope, id, n,
        ...CTX_BADGES[kind],
      });
    };
    if (target.kind === 'page') {
      add('kommentare', 'page', target.id, b.shareCommentCounts[target.id] || 0);
      add('ideen', 'page', target.id, b.ideenCounts[target.id] || 0);
      add('recherche', 'page', target.id, b.rechercheCounts[target.id] || 0);
    }
    if (chapterId != null) {
      add('ideen', 'chapter', chapterId, b.chapterIdeenCounts[chapterId] || 0);
      add('recherche', 'chapter', chapterId, b.chapterRechercheCounts[chapterId] || 0);
    }
    return out;
  },

  pagetreeCtxOpenBadge(badge) {
    if (!badge) return;
    if (badge.kind === 'kommentare') openPageComments(this, badge.id);
    else if (badge.kind === 'ideen') {
      if (badge.scope === 'page') this.openIdeenForPage(badge.id);
      else this.openIdeenForChapter(badge.id);
    } else if (badge.scope === 'page') this.openRechercheForPage(badge.id);
    else this.openRechercheForChapter(badge.id);
  },

  // Eine Bewertung braucht Text: ohne Eintrag in der Kapitelauswahl der Karte
  // bliebe der Klick folgenlos.
  _pagetreeCtxCanReviewChapter() {
    const id = this._pagetreeCtxChapterId();
    return id != null && this.kapitelReviewChapterOptions().some(c => String(c.id) === String(id));
  },

  pagetreeCtxReviewChapter() {
    const chapterId = this._pagetreeCtxChapterId();
    if (chapterId != null) this.openKapitelReviewForChapter(chapterId);
  },

  pagetreeCtxOpen() {
    const target = this.actionMenuTarget;
    if (!target) return;
    if (target.kind === 'page') {
      const page = this._findTreePage(target.id);
      if (page) this.selectPage(page);
    } else {
      const item = this._findTreeChapter(target.id);
      if (item) this._onChapterHeaderActivate(item);
    }
  },

  pagetreeCtxPeek() {
    const target = this.actionMenuTarget;
    if (target?.kind === 'page') this.openSectionPeek(target.id);
  },

  async pagetreeCtxEdit() {
    const target = this.actionMenuTarget;
    if (!target || target.kind !== 'page' || !this.canEdit()) return;
    const page = this._findTreePage(target.id);
    if (!page) return;
    await this.selectPage(page);
    // selectPage kann ohne Wechsel zurueckkehren (Dirty-Rueckfrage abgelehnt)
    // — dann gehoert die Folgeaktion nicht der weiterhin offenen Seite.
    if (this.currentPage?.id !== page.id) return;
    // selectPage öffnet die Editor-Karte im View-Mode; Notebook-Edit-Trampoline
    // setzt editMode=true und installiert Autosave.
    this.startEdit?.();
  },

  async pagetreeCtxLektorieren() {
    const target = this.actionMenuTarget;
    if (!target || target.kind !== 'page') return;
    const page = this._findTreePage(target.id);
    if (!page) return;
    await this.selectPage(page);
    if (this.currentPage?.id !== page.id) return; // siehe pagetreeCtxEdit
    this.runCheck?.();
  },

  // Alle Abschnitte des Kapitels (inkl. Unterkapitel) als Serien-Lektorat.
  pagetreeCtxLektorierenChapter() {
    const target = this.actionMenuTarget;
    if (!target || target.kind !== 'chapter') return;
    this.batchCheck?.(target.id);
  },

  // Markierte Stufe im Bearbeitungsstand-Block: am Abschnitt seine eigene, am
  // Kapitelkopf die schwaechste darunter (tree/edit-status.js).
  _pagetreeCtxStatus(target = this.actionMenuTarget) {
    if (!target) return null;
    if (target.kind === 'page') return this.pageEditStatus(target.id)?.status || null;
    return this.chapterEditStatus(this._findTreeChapter(target.id))?.status || null;
  },

  // Abschnitt: Klick auf die aktive Stufe nimmt sie zurueck. Kapitel: setzt
  // alle Abschnitte darunter (Rueckfrage bei abweichenden Einzelstaenden).
  async pagetreeCtxSetStatus(status) {
    const target = this.actionMenuTarget;
    const current = this._pagetreeCtxStatus(target);
    if (!target) return;
    if (target.kind === 'page') {
      await this.setPageEditStatus(target.id, current === status ? null : status);
    } else {
      await this.setChapterEditStatus(target.id, status);
    }
  },

  // Seite oder Kapitel umbenennen (Titel per appPrompt, vorbelegt).
  async pagetreeCtxRename() {
    const target = this.actionMenuTarget;
    if (!target || !this.canEdit()) return;
    const chapterId = this._pagetreeCtxChapterId(target);
    const current = chapterId == null
      ? this._findTreePage(target.id)?.name
      : this._findTreeChapter(chapterId)?.name;
    if (current == null) return;
    const name = (await this.appPrompt({
      message: this.t(chapterId == null ? 'pagetreeCtx.renamePagePrompt' : 'pagetreeCtx.renameChapterPrompt'),
      defaultValue: current,
      confirmLabel: this.t('pagetreeCtx.renameConfirm'),
    }))?.trim();
    if (!name || name === current) return;
    if (chapterId == null) await this.renamePageById(Number(target.id), name);
    else await this.renameChapterById(chapterId, name);
  },

  // Ein-Abschnitt-Zeile, deren Abschnitt anders heisst als das Kapitel (der
  // Seitenbaum zeigt den Abschnittsnamen dann grau daneben). Exporte und
  // Bucheditor drucken nur den Kapitelnamen; der abweichende Name lebt nur im
  // Editorkopf weiter und haengt das Mitbenennen ab.
  _pagetreeCtxTitlesDiffer(target = this.actionMenuTarget) {
    if (!target?.single) return false;
    const page = this._findTreePage(target.id);
    const ch = this._findTreeChapter(target.chapterId);
    return !!page && !!ch && !this.sameStructureTitle(page.name, ch.name);
  },

  // Abschnitt bekommt den Kapitelnamen — ab dann benennen sich beide
  // gegenseitig mit (renameChapterById / renamePageById).
  async pagetreeCtxAlignTitles() {
    const target = this.actionMenuTarget;
    if (!this.canEdit() || !this._pagetreeCtxTitlesDiffer(target)) return;
    const ch = this._findTreeChapter(target.chapterId);
    await this.renamePageById(Number(target.id), ch.name);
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
    const item = this._mirrorChapterRename(chapterId, name); // tree/structure.js
    window.dispatchEvent(new CustomEvent(EVT.TREE_RENAMED, { detail: { kind: 'chapter', id: chapterId } }));
    const twin = item && item.pages?.length === 1 && !item.hasChildren ? item.pages[0] : null;
    if (twin && this.sameStructureTitle(twin.name, oldName) && !this.sameStructureTitle(twin.name, name)) {
      await this.renamePageById(twin.id, name);
    }
    return true;
  },

  pagetreeCtxShare() {
    const target = this.actionMenuTarget;
    if (!target) return;
    const chapterId = this._pagetreeCtxChapterId(target);
    if (chapterId == null) this.openShareLinksForPage(target.id);
    else this.openShareLinksForChapter(chapterId);
  },

  // Kapitel aus Export/Bewertung/Komplettanalyse aus- bzw. wieder einschliessen.
  // Lektorat + Fassungen bleiben unberuehrt. In-Place-Mirror auf nav.tree (flach,
  // inkl. Sub-Kapitel) fuer sofortiges Greying. Geteilt zwischen Seitenbaum-Kontext-
  // menue und Kapitelbewertungs-Meatball.
  async setChapterExcluded(chapterId, next) {
    if (chapterId == null) return;
    try {
      await contentRepo.updateChapter(chapterId, { excluded: !!next }, { bookId: this.$store.nav.selectedBookId });
      for (const it of (this.$store.nav.tree || [])) {
        if (isChapterItem(it) && String(it.id) === String(chapterId)) it.excluded = !!next;
      }
      // Suchtreffer sind Kopien der Items (app.js#filteredTree) — ohne Reset
      // zeigte eine laufende Suche den alten Ausschluss weiter.
      this._bumpTreeRev();
    } catch (e) {
      this.setStatus?.(this.t('bookOrganizer.saveFailed', { detail: tFetchError(e) }));
    }
  },

  pagetreeCtxToggleExclude() {
    const target = this.actionMenuTarget;
    const chapterId = this._pagetreeCtxChapterId(target);
    if (chapterId == null || !this.canEdit()) return;
    // Ueber einen Vorfahren ausgeschlossen: das eigene Flag zu setzen aenderte
    // nichts (Kaskade in lib/load-contents.js) — der Eintrag ist dort gesperrt.
    if (target.excludedByParent && !target.excluded) return;
    this.setChapterExcluded(chapterId, !target.excluded);
  },

  // Seite aus dem Kontextmenü löschen (danger, bestätigungspflichtig).
  async pagetreeCtxDeletePage() {
    const target = this.actionMenuTarget;
    if (!target || target.kind !== 'page' || !this.canEdit()) return;
    const page = this._findTreePage(target.id);
    if (!page) return;
    // Offene Seite: ueber `deleteCurrentPage`, damit der Kapitel-Rueckfall
    // greift (sonst stuende der User nach dem Loeschen vor einer leeren
    // Ansicht). Der eigentliche Loeschvorgang liegt in beiden Faellen in
    // `deletePageById` — Rueckfrage, Server-Call und Tree-Pflege inklusive.
    if (this.currentPage && this.currentPage.id === page.id) {
      await this.deleteCurrentPage();
      return;
    }
    await this.deletePageById(page.id, { name: page.name });
  },

  // Direkt folgender Abschnitt derselben Geschwisterliste (gleiches Kapitel
  // bzw. beide ohne Kapitel), sonst null. `nav.pages` steht in Lesereihenfolge,
  // die eigenen Abschnitte eines Kapitels darin am Stueck (tree/build.js) —
  // der Nachbar in der Liste mit gleichem `chapter_id` ist also der Geschwister.
  // Der Server prueft dieselbe Nachbarschaft am Baum noch einmal
  // (MERGE_NOT_ADJACENT). Noch nicht ausgelieferte Offline-Abschnitte zaehlen nicht.
  _pagetreeCtxNextPage(target = this.actionMenuTarget) {
    if (!target || target.kind !== 'page' || target.single) return null;
    const pages = this.$store.nav.pages || [];
    const i = pages.findIndex(p => String(p.id) === String(target.id));
    const a = pages[i];
    const b = i >= 0 ? pages[i + 1] : null;
    if (!a || !b || (a.chapter_id ?? null) !== (b.chapter_id ?? null)) return null;
    if (isTempId(a.id) || isTempId(b.id)) return null;
    return b;
  },

  // Folgeabschnitt in diesen aufgehen lassen (Modell: lib/content-store/backends/
  // localdb-merge-anchors.js).
  // Laeuft auf A oder B gerade eine Bearbeitung, erst beenden lassen — sonst
  // schriebe der naechste Autosave den alten Text von A zurueck bzw. liefe auf
  // einen geloeschten Abschnitt. Ebenso ein ungesendeter Entwurf von B (offline,
  // Konflikt): der Server kennt ihn nicht, er fehlte im Ergebnis. Den von A
  // gleicht das naechste Oeffnen mit dem Server-Stand ab.
  async pagetreeCtxMergeNext() {
    const target = this.actionMenuTarget;
    if (!target || target.kind !== 'page' || !this.canEdit()) return;
    const a = this._findTreePage(target.id);
    const b = this._pagetreeCtxNextPage(target);
    if (!a || !b) return;
    const open = this.currentPage && [a.id, b.id].includes(this.currentPage.id);
    const query = { ids: [a.id, b.id], held: false };
    window.dispatchEvent(new CustomEvent(EVT.PAGES_UNSAVED_QUERY, { detail: query }));
    if ((open && (this.editMode || this.editDirty || this.focusActive)) || query.held) {
      this.setStatus(this.t('pagetreeCtx.mergeEditing'), false, 6000);
      return;
    }
    if (readDraft(b.id)) {
      this.setStatus(this.t('pagetreeCtx.mergeDraft', { name: b.name }), false, 8000);
      return;
    }
    const bookId = this.$store.nav.selectedBookId;
    const ok = await this.appConfirm({
      message: this.t('pagetreeCtx.mergeConfirm', { a: a.name, b: b.name }),
      confirmLabel: this.t('pagetreeCtx.mergeConfirmLabel'),
      cancelLabel: this.t('common.cancel'),
    });
    if (!ok) return;
    let out;
    try {
      out = await contentRepo.mergePageWithNext(a.id, {
        next_page_id: b.id,
        expected_updated_at: a.updated_at || null,
        next_expected_updated_at: b.updated_at || null,
      }, { bookId });
    } catch (e) {
      const code = e?.code || e?.body?.error_code;
      const key = {
        PAGE_CONFLICT: 'pagetreeCtx.mergeConflict',
        MERGE_NOT_ADJACENT: 'pagetreeCtx.mergeNotAdjacent',
        MERGE_BLOG_LINKED: 'pagetreeCtx.mergeBlogLinked',
        PAGE_LOCKED: 'pagetreeCtx.mergeLocked',
      }[code];
      this.setStatus(key ? this.t(key) : this.t('pagetreeCtx.mergeFailed', { detail: tFetchError(e) }), false, 8000);
      return;
    }
    // Entwurf, der waehrend der Rueckfrage entstand (anderer Tab): sichern.
    try { moveDraftToBackup(b.id); } catch {}
    if (!isSelectedBook(bookId)) return;
    // page_stats schreibt nur das Frontend nach einem Save (tree/stats.js); B's
    // Zeile fiel per CASCADE, A traegt noch seinen alten Umfang. Vorher A auf
    // A + B setzen: das Zusammenfuehren ist fuer den Schreibsprint netto null.
    if (out?.page) {
      const prevA = this.tokEsts?.[a.id];
      const prevB = this.tokEsts?.[b.id];
      const next = { ...this.tokEsts };
      delete next[b.id];
      if (prevA && prevB) {
        next[a.id] = {
          tok: (prevA.tok || 0) + (prevB.tok || 0),
          words: (prevA.words || 0) + (prevB.words || 0),
          chars: (prevA.chars || 0) + (prevB.chars || 0),
        };
      } else {
        delete next[a.id];
      }
      this.tokEsts = next;
      this._syncPageStatsAfterSave?.(out.page, out.page.html || '');
    }
    if (this.currentPage?.id === b.id) this.resetPage();
    // Bucheditor: Block von B entfernen, A nachziehen (book-editor/structure.js).
    this._removePageFromTree(b.id);
    window.dispatchEvent(new CustomEvent(EVT.PAGE_REMOTE_CHANGED, { detail: { pageId: a.id, kind: 'update' } }));
    await this.loadPages?.({ fresh: true });
    const merged = this._findTreePage(a.id);
    if (open && merged) await this.selectPage(merged);
    // Leser-Kommentare des zweiten Abschnitts gehören jetzt hierher.
    window.dispatchEvent(new CustomEvent(EVT.SHARE_COMMENTS_CHANGED));
    window.dispatchEvent(new CustomEvent(EVT.XREFS_CHANGED, { detail: { bookId: bookId ?? null } }));
    this.setStatus(this.t('pagetreeCtx.mergeDone', { name: a.name }), false, 5000);
  },

  // Kapitel loeschen: am Kapitelkopf nur ein LEERES (wie im Buchorganizer,
  // book-organizer/crud.js#deleteChapter), an einer Ein-Abschnitt-Zeile samt dem
  // einen Abschnitt. Der Abschnitt geht wie jedes Loeschen in den Papierkorb,
  // das dann leere Kapitel wird entfernt. Scheitert der zweite Schritt, bleibt
  // ein leeres Kapitel stehen — derselbe Zustand wie nach „Abschnitt loeschen".
  async pagetreeCtxDeleteChapter() {
    const target = this.actionMenuTarget;
    const chapterId = this._pagetreeCtxChapterId(target);
    if (chapterId == null || !this.canEdit()) return;
    const item = this._findTreeChapter(chapterId);
    if (!item || item.solo || item.hasChildren) return;
    if (target.single) {
      if (item.pages.length !== 1) return;
      const page = item.pages[0];
      if (!await this.confirmDeleteSingleChapter(item.name, { chapterId, pageId: page.id })) return;
      // Während der Rückfrage kann ein anderer Tab Inhalt ergänzt haben.
      const now = this._findTreeChapter(chapterId);
      if (!now || now.hasChildren || now.pages.length !== 1 || now.pages[0].id !== page.id) return;
      const wasOpen = this.currentPage?.id === page.id;
      if (!await this.deletePageById(page.id, { name: page.name, confirm: false })) return;
      await this.deleteChapterById(chapterId);
      // Der offene Abschnitt ist weg: Uebersicht statt leerer Ansicht.
      if (wasOpen && !this.currentPage) await this._maybeOpenBookOverview({ restoreLastPage: false });
      return;
    } else {
      if (item.pages.length > 0) return;
      if (!await this.confirmDeleteChapter(item.name, chapterId)) return;
      const now = this._findTreeChapter(chapterId);
      if (!now || now.hasChildren || now.pages.length) return;
    }
    await this.deleteChapterById(chapterId);
  },

  // Neue Seite direkt im angeklickten Kapitel anlegen: Titel per appPrompt,
  // dann Baum + Flat-Liste lokal einhängen und zur neuen Seite springen.
  async pagetreeCtxNewPage() {
    const target = this.actionMenuTarget;
    const chapterId = this._pagetreeCtxChapterId(target);
    if (chapterId == null || !this.canEdit()) return;
    const item = this._findTreeChapter(chapterId);
    if (!item || item.solo) return;
    const bookId = this.$store.nav.selectedBookId;
    const isDiary = this.isTagebuch();
    const name = await this.appPrompt({
      message: this.t('pagetreeCtx.newPagePrompt'),
      placeholder: this.t('pagetreeCtx.newPagePlaceholder'),
      defaultValue: isDiary ? localIsoDate() : '',
      confirmLabel: this.t('pagetreeCtx.newPageConfirm'),
    });
    if (!name) return;
    try {
      const created = await contentRepo.createPage({
        chapter_id: parseInt(chapterId, 10),
        name,
        html: '<p></p>',
      });
      if (!created?.id || !isSelectedBook(bookId)) return;
      const newPage = this._insertCreatedPageIntoTree(item, created);
      await this.openNewSectionForWriting(newPage);
    } catch (e) {
      this.setStatus?.(this.t('bookOrganizer.saveFailed', { detail: tFetchError(e) }));
    }
  },

  // Neues Kapitel direkt aus dem Kontextmenü. Position: hinter dem
  // angeklickten Kapitel bzw. hinter dem Kapitel der angeklickten Seite, auf
  // derselben Ebene (kein Match → ans Ende). createChapter liest `newChapterTitle`.
  async pagetreeCtxNewChapter() {
    const target = this.actionMenuTarget;
    if (!target || !this.canEdit()) return;
    let afterChapterId = null;
    if (target.kind === 'chapter') {
      afterChapterId = target.id;
    } else if (target.kind === 'page') {
      afterChapterId = this._findTreePage(target.id)?.chapter_id ?? null;
    }
    const name = await this.appPrompt({
      message: this.t('bookOrganizer.promptChapterName'),
      placeholder: this.t('bookOrganizer.placeholderChapterName'),
      confirmLabel: this.t('bookOrganizer.create'),
    });
    if (!name) return;
    this.newChapterTitle = name;
    // createChapter hängt das Kapitel (open:true) lokal in den Tree — es
    // erscheint sofort im Seitenbaum; keine Karte aufreissen.
    await this.createChapter({ afterChapterId });
  },

  // Unterkapitel im angeklickten Kapitel (bzw. dem Kapitel hinter einer
  // Ein-Abschnitt-Zeile) anlegen — als letztes Kind, nur bis zur dritten Ebene
  // (MAX_CHAPTER_DEPTH, Server antwortet sonst CHAPTER_MAX_DEPTH).
  _pagetreeCtxCanAddSubchapter(target = this.actionMenuTarget) {
    const chapterId = this._pagetreeCtxChapterId(target);
    if (chapterId == null) return false;
    const item = this._findTreeChapter(chapterId);
    return !!item && !item.solo && (item.depth || 1) < MAX_CHAPTER_DEPTH;
  },

  async pagetreeCtxNewSubchapter() {
    const target = this.actionMenuTarget;
    const ok = this._pagetreeCtxCanAddSubchapter(target);
    const parentId = this._pagetreeCtxChapterId(target);
    if (!ok || !this.canEdit()) return;
    const name = await this.appPrompt({
      message: this.t('pagetreeCtx.newSubchapterPrompt'),
      placeholder: this.t('bookOrganizer.placeholderChapterName'),
      confirmLabel: this.t('bookOrganizer.create'),
    });
    if (!name) return;
    this.newChapterTitle = name;
    await this.createChapter({ parentChapterId: parentId });
  },

  async pagetreeCtxExport() {
    const target = this.actionMenuTarget;
    const chapterId = this._pagetreeCtxChapterId(target);
    if (chapterId != null) {
      await this.openExportFor('chapter', chapterId);
    } else if (target?.kind === 'page') {
      await this.openExportFor(target.kind, target.id);
    } else {
      await this.openExportFor();
    }
  },

  // Export-Karte öffnen, optional mit Seiten-/Kapitel-Preset. Geteilt zwischen
  // Seitenbaum-Kontextmenue und den Meatball-Menues (Notebook-Seitenaktionen +
  // Kapitelbewertung).
  async openExportFor(kind, id) {
    const preset = (kind === 'page' || kind === 'chapter') && id != null
      ? { kind, id }
      : null;
    if (preset) {
      this.__exportPreset = preset;
      window.dispatchEvent(new CustomEvent(EVT.EXPORT_PRESET, { detail: preset }));
    }
    if (!this.showExportCard) await this.toggleExportCard();
    else { claimNav(this); this._scrollToCardByKey('export'); }
  },
};
