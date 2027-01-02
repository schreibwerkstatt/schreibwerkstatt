import { escHtml, localeTag } from './utils.js';
import { hasUnreadChangelog } from './cards/help-card.js';

import { historyMethods } from './book/history.js';
import { treeMethods } from './book/tree.js';
import { bookListMethods } from './book/book-list.js';
import { treeContextMenuMethods } from './book/tree-context-menu.js';
import { actionMenuMethods } from './action-menu.js';
import { diaryCalendarMethods } from './book/diary-calendar.js';
import { lektoratMethods } from './editor/lektorat.js';
import { lektoratLiveMethods } from './editor/lektorat-live.js';
import { lektoratUndoMethods } from './editor/lektorat-undo.js';
import { findingsTuckMethods } from './editor/lektorat-tuck.js';
// readNormalSnapshot/clearNormalSnapshot werden in editor-notebook-card.js via
// notebook/card.js konsumiert (Restore-Lifecycle dort).
import { kapitelReviewMethods } from './book/kapitel-review.js';
import { figurenMethods } from './book/figuren.js';
import { ereignisseMethods } from './book/ereignisse.js';
import { writingTimeMethods } from './book/writing-time.js';
import { sttTimeMethods } from './book/stt-time.js';
import { lektoratTimeMethods } from './book/lektorat-time.js';
import { szenenMethods } from './book/szenen.js';
import { ideenPlace, soleChapterPages } from './book/ideen-shared.js';
import { orteMethods } from './book/orte.js';
import { songsMethods } from './book/songs.js';
import { i18nMethods } from './i18n.js';
import { pageViewMethods } from './book/page-view.js';
import { notebookTrampoline } from './editor/notebook/trampoline.js';
import { focusMethods } from './editor/focus.js';
import { sttDictationMethods } from './editor/notebook/stt-dictation.js';
import { ttsProofMethods } from './editor/notebook/tts-proof.js';
import { synonymMethods } from './editor/synonyme.js';
import { figurLookupMethods } from './editor/figur-lookup.js';
import { shortcutsMethods } from './editor/shortcuts.js';
import { asideHotkeyMethods } from './editor/aside-hotkeys.js';
import { paneHotkeyMethods } from './app/pane-hotkeys.js';
import { stashHotkeyMethods } from './ablage/stash-hotkey.js';
import { ablagePanelMethods } from './ablage/ablage-panel.js';
import { bookChatHotkeyMethods } from './chat/chat-open-hotkey.js';
import { sectionNavMethods } from './editor/section-nav.js';
import { featuresUsageMethods } from './features-usage.js';
import { initialLektoratState } from './app/app-state.js';
import { appUiMethods } from './app/app-ui.js';
import { appChromeMethods } from './app/app-chrome.js';
import { sidebarMethods } from './app/sidebar.js';
import { appKomplettMethods } from './app/app-komplett.js';
import { appJobsCoreMethods } from './app/app-jobs-core.js';
import { appCollabMethods } from './app/app-collab.js';
import { appCollabLockMethods } from './app/app-collab-lock.js';
import { appCollabStreamMethods } from './app/app-collab-stream.js';
import { appOutboxMethods } from './app/app-outbox.js';
import { appOfflineRescueMethods } from './app/app-offline-rescue.js';
import { appOfflineBooksMethods } from './app/app-offline-books.js';
import { appViewMethods } from './app/app-view.js';
import { appNavigationMethods } from './app/app-navigation.js';
import { appHashRouterMethods } from './app/app-hash-router.js';
import { appOnboardingMethods } from './app/app-onboarding.js';
import { rootGetterDescriptors } from './app/app-root-getters.js';
import { appInitMethods } from './app/app-init.js';
import { installFetchGuard } from './app/boot/fetch-guard.js';
import { registerServiceWorker } from './app/boot/sw-register.js';
import { setupInternalLinkA11y } from './app/boot/internal-links.js';
import { registerAppMagics, registerAllCards } from './app/register-cards.js';
import { installXShowGuard } from './app/boot/x-show-guard.js';

// ── Boot (vor alpine:init) ───────────────────────────────────────────────────
installFetchGuard();
registerServiceWorker();
setupInternalLinkA11y();

document.addEventListener('alpine:init', () => {
  if (!installXShowGuard()) console.error('[x-show-guard] Alpine-Interna fehlen — Schutz nicht aktiv');
  registerAppMagics();
  registerAllCards();

  Alpine.data('lektorat', () => {
    // Root-Getter (z.B. tokTotals) leben in app/app-root-getters.js als
    // Property-Descriptors. Object-Spread würde Getter zur Spread-Zeit
    // einmalig auswerten und als statischen Wert kopieren — darum
    // descriptor-basiertes Object.defineProperties auf dem fertigen Objekt.
    const obj = ({
    // ── State ────────────────────────────────────────────────────────────────
    ...initialLektoratState(),

    // Navigations-State (books, selectedBookId, pages, tree) lebt in
    // Alpine.store('nav') (cards/nav-store.js) und wird direkt via $store.nav /
    // this.$store.nav gelesen (kein Root-Proxy — wie catalog/tts/jobs).

    // Ungelesene Release-Notizen? Traegt den Achtungs-Punkt am Hilfe-Knopf im
    // Header. Pure Funktion aus der Hilfe-Karte — dieselbe Frage, die die Karte
    // beim Oeffnen stellt, damit Punkt und Reiterwahl nie auseinanderlaufen.
    hasUnreadChangelog,

    // ── Computed ─────────────────────────────────────────────────────────────
    // Admin-only View: Globaler Admin (global_role='admin') bekommt eine
    // reduzierte Oberfläche — kein Seitenbaum, keine Buchwahl, nur Admin-Tiles
    // als Landing. Dev-Mode-Admin (LOCAL_DEV_MODE) bleibt davon ausgenommen,
    // damit lokale Entwicklung mit Admin-Konto die volle UI behält.
    get isAdminOnly() {
      return !!this.$store.session.currentUser?.isAdmin && !this.$store.session.devMode;
    },
    // O(1)-Lookup-Maps für Figuren/Orte. Rebuild nur bei Referenz-Wechsel
    // (loadFiguren/loadOrte reassignen, pushen nie). In Render-Loops
    // (figuren.html, orte.html, szenen.html) ersetzen diese ein vielfaches
    // `.find(x => x.id === id)` pro Zeile durch einen Map-Lookup.
    get figurenById() {
      if (this._figMapRef !== this.$store.catalog.figuren) {
        this._figMapRef = this.$store.catalog.figuren;
        this._figMap = new Map((this.$store.catalog.figuren || []).map(f => [f.id, f]));
      }
      return this._figMap;
    },
    get orteById() {
      if (this._ortMapRef !== this.$store.catalog.orte) {
        this._ortMapRef = this.$store.catalog.orte;
        this._ortMap = new Map((this.$store.catalog.orte || []).map(o => [o.id, o]));
      }
      return this._ortMap;
    },
    get szenenById() {
      if (this._szeneMapRef !== this.$store.catalog.szenen) {
        this._szeneMapRef = this.$store.catalog.szenen;
        this._szeneMap = new Map((this.$store.catalog.szenen || []).map(s => [s.id, s]));
      }
      return this._szeneMap;
    },
    get songsByFigurId() {
      const map = new Map();
      for (const s of (this.$store.catalog.songs || [])) {
        for (const f of (s.figuren || [])) {
          const id = f.fig_id || f;
          if (!id) continue;
          if (!map.has(id)) map.set(id, []);
          map.get(id).push(s);
        }
      }
      return map;
    },
    get statusHtml() {
      if (!this.status) return '';
      const safe = escHtml(this.status);
      return this.statusSpinner
        ? `<span class="spinner"></span>${safe}`
        : safe;
    },

    // Ziele der Ideen-Verschieben-Combobox: jedes Kapitel und jeder Abschnitt
    // des Buches, der aktuelle Anker ausgenommen. Werte 'chapter:<id>' bzw.
    // 'page:<id>' — die Idee darf die Ankerart wechseln. Je Kapitel eine Gruppe
    // (Kopf = Kapitelpfad, damit gleichnamige Unterkapitel unterscheidbar
    // bleiben), darin zuerst das Kapitel selbst, dann seine Abschnitte.
    // Ein Einabschnitts-Kapitel ist EIN Ort (docs/ideen-board.md
    // „Einabschnitts-Kapitel") und steht darum einmal da: Kapitelname, Ziel ist
    // der kanonische Anker, der Abschnitt — wie im Ideen-Board. Es steht in der
    // Gruppe seines Elternkapitels, auf oberster Ebene unter «Kapitel»; eine
    // eigene Gruppe wiederholte den Namen als Kopfzeile.
    // Liegt am Root, weil x-effect der Combobox-Sub-x-data nur $app/Magics,
    // nicht Karten-Methoden sieht.
    ideenMovePickerOptions() {
      const tree = this.$store.nav.tree || [];
      // Der Ort der Karte — beim Einabschnitts-Kapitel Abschnitt UND Kapitel
      // (ideenPlace); beide sind kein Ziel.
      const place = ideenPlace(tree, this.ideenScope === 'chapter'
        ? { kind: 'chapter', id: this.ideenChapterId }
        : { kind: 'page', id: this.currentPage?.id });
      const curPageId = place?.pageId ?? null;
      const curChapterId = place?.chapterId ?? null;
      const pageOpt = (p, group) => ({ value: 'page:' + p.id, label: p.name, group });
      const byId = new Map(tree.filter(it => !it.solo).map(it => [it.id, it]));
      const pathOf = (ch) => {
        const names = [];
        for (let c = ch; c; c = c.parent_id ? byId.get(c.parent_id) : null) names.unshift(c.name);
        return names.join(' › ');
      };
      const noChapter = this.t('ideen.moveNoChapter');
      const sole = soleChapterPages(tree);
      const out = tree
        .filter(it => it.solo && it.pages[0] && it.pages[0].id !== curPageId)
        .map(it => pageOpt(it.pages[0], noChapter));
      for (const ch of tree) {
        if (ch.solo) continue;
        const solePageId = sole.get(ch.id);
        if (solePageId != null) {
          if (solePageId !== curPageId && ch.id !== curChapterId) {
            const parent = ch.parent_id ? byId.get(ch.parent_id) : null;
            out.push({ value: 'page:' + solePageId, label: ch.name,
              group: parent ? pathOf(parent) : this.t('ideenBoard.groupChapters') });
          }
          continue;
        }
        const group = pathOf(ch);
        if (ch.id !== curChapterId) {
          out.push({ value: 'chapter:' + ch.id, label: ch.name, sublabel: this.t('ideen.moveWholeChapter'), group });
        }
        for (const p of ch.pages || []) if (p.id !== curPageId) out.push(pageOpt(p, group));
      }
      return out;
    },

    get selectedBookName() {
      const book = this.$store.nav.books.find(b => String(b.id) === String(this.$store.nav.selectedBookId));
      return book?.name || '';
    },

    get _numLocale() {
      // defaultRegion lesen hält den Getter reaktiv auf Region-Wechsel; die
      // Tag-Bildung selbst ist SSoT in utils/format.js#localeTag.
      void this.$store.shell.defaultRegion;
      return localeTag(this.$store.shell.uiLocale);
    },

    get filteredTree() {
      const tree = this.$store.nav.tree;
      // Stand-Filter (tree/edit-status.js): arbeitet auf dem Such-Ergebnis bzw.
      // dem ganzen Baum und klappt alles auf, wie die Suche.
      if (this._editFilterActive()) return this._editFilterTree(this.pageSearch ? this._searchTree(tree) : tree);
      if (!this.pageSearch) {
        // BEWUSST NICHT memoisiert — anders als der Search-Branch unten.
        // Dieser Zweig haengt an `item.open`, und das wird IN PLACE mutiert
        // (tree/open-state.js, tree-context-menu.js, book-organizer/crud.js),
        // ohne dass `tree` seine Identitaet wechselt. Ein Ref-Vergleich-Memo
        // wie unten (`memo.tree === tree`) waere hier also ein Cache-Hit auf
        // veraltete Sichtbarkeit → das Auf-/Zuklappen von Kapiteln im
        // Seitenbaum wuerde nichts mehr tun. Ein korrekter Cache-Key muesste den
        // open-Zustand aller Items einbeziehen und kostete damit denselben
        // O(n)-Durchlauf, den er sparen soll. Kein Problem in der Praxis:
        // sidebar.html liest `filteredTree` zweimal pro Render (x-for +
        // Leer-Check), nicht pro Page-Row.
        const byId = new Map(tree.map(it => [it.id, it]));
        const isVisible = (item) => {
          let cur = item;
          while (cur.parent_id) {
            const parent = byId.get(cur.parent_id);
            if (!parent) break;
            if (!parent.open) return false;
            cur = parent;
          }
          return true;
        };
        return tree.filter(isVisible);
      }
      return this._searchTree(tree);
    },

    // ── Methoden aus Modulen ─────────────────────────────────────────────────
    // init() + destroy() (Root-Lifecycle) leben in app/app-init.js.
    ...appInitMethods,
    ...historyMethods,
    ...bookListMethods,
    ...treeMethods,
    ...actionMenuMethods,
    ...treeContextMenuMethods,
    ...diaryCalendarMethods,
    ...lektoratMethods,
    ...lektoratLiveMethods,
    ...lektoratUndoMethods,
    ...findingsTuckMethods,
    ...kapitelReviewMethods,
    ...figurenMethods,
    ...ereignisseMethods,
    // writingTimeMethods bleiben im Root: Schreibzeit-Heartbeat lauscht auf
    // editMode/focusActive, läuft unabhängig von der bookStatsCard-Sichtbarkeit.
    ...writingTimeMethods,
    // lektoratTimeMethods analog: lauscht auf checkDone (Prüfmodus) +
    // currentPage.id + selectedBookId; bucht Sekunden pro (User, Buch, Seite, Tag).
    ...lektoratTimeMethods,
    // sttTimeMethods: lauscht auf sttRecording (Mic aktiv); bucht Diktat-Sekunden
    // + diktierte Zeichen pro (User, Buch, Tag). _trackSttChars wird aus
    // stt-dictation.js beim Einfügen jedes Transkript-Segments aufgerufen.
    ...sttTimeMethods,
    ...szenenMethods,
    ...orteMethods,
    ...songsMethods,
    ...i18nMethods,
    ...pageViewMethods,
    ...notebookTrampoline,
    ...focusMethods,
    ...sttDictationMethods,
    ...ttsProofMethods,
    ...synonymMethods,
    ...figurLookupMethods,
    ...shortcutsMethods,
    ...asideHotkeyMethods,
    ...paneHotkeyMethods,
    ...stashHotkeyMethods,
    ...ablagePanelMethods,
    ...bookChatHotkeyMethods,
    ...sectionNavMethods,
    ...appUiMethods,
    ...appChromeMethods,
    ...sidebarMethods,
    ...appKomplettMethods,
    ...appJobsCoreMethods,
    ...appCollabMethods,
    ...appCollabLockMethods,
    ...appCollabStreamMethods,
    ...appOutboxMethods,
    ...appOfflineRescueMethods,
    ...appOfflineBooksMethods,
    ...appViewMethods,
    ...appNavigationMethods,
    ...appHashRouterMethods,
    ...appOnboardingMethods,
    ...featuresUsageMethods,
    });
    Object.defineProperties(obj, rootGetterDescriptors);
    return obj;
  });
});
