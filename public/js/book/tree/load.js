import { fetchJson } from '../../utils.js';
import { contentRepo } from '../../repo/content.js';
import { whenStructureQueueReady } from '../../repo/structure-queue.js';
import { EVT } from '../../events.js';
import { tFetchError } from '../../i18n.js';
import { isSelectedBook } from '../../cards/book-guard.js';
import { isPageUnloading } from '../../page-unload.js';
import { findChapterItem } from './chapter-items.js';
import { addChapter, clearTree, finishTreeChange } from './mutate.js';

// Seitenbaum eines Buchs laden, Kapitel-Anlage. Buchliste + Buchwahl:
// book/book-list.js. Baum-Umbau: tree/mutate.js.
// Umfang-Schaetzwerte: tree/token-estimates.js. `this` = die Alpine-Komponente.

// Ereignis-getriggerte Reloads lesen frisch, der Kaltstart darf aus dem Cache.
//
// WHY: Der SW liefert /content/*-Listen als Stale-While-Revalidate aus — der
// Cache-Hit kommt sofort, die Netzantwort landet nur im Cache und nicht mehr in
// dem schon gerenderten Seitenbaum. Fuer den KALTSTART ist das genau richtig (der
// Seitenbaum steht sofort, offline ueberhaupt). Fuer einen Reload, den ein Ereignis
// ausloest, ist es die falsche Antwort auf die gestellte Frage: Wake-Refresh,
// Buchwechsel und "Job fertig" fragen nach dem Serverstand, nicht nach dem, was
// beim letzten Mal galt. Beim Wake-Refresh hob der Cache-Hit den ganzen Zweck
// der Funktion auf; nach einem Import-/Pull-Job (der die Seiten SERVERSEITIG
// anlegt, also ohne Cache-Bust im Browser) blieben die neuen Seiten unsichtbar.
//
// Nicht jeder Read darf fresh sein: `fresh` wartet auf das Netz, und damit
// waeren der sofortige Seitenbaum beim Kaltstart und das Lesen ohne Verbindung
// beide weg. Die Offline-Kopie wandert trotzdem mit — der SW legt die Antwort
// eines frischen Reads unter dem Pfad ohne Marker ab (public/sw.js, `__fresh`).
// `manual` ist der Neuladen-Knopf des Seitenbaums: wer ihn klickt, zweifelt
// genau den Stand an, den der Cache liefern wuerde.
// `login` ist ein weiterer Fall und aus demselben Grund dabei: nach einer
// Anmeldung kann der Cache einer beliebig alten (oder fremden) Sitzung
// gehoeren, und im Browser KANN kein Bust gelaufen sein — der Logout-Griff, der
// ihn leert, setzt einen Klick auf den Logout-Link voraus. Erste Wahl bleibt
// dort, den Cache zu leeren (public/js/app/boot/session-change.js); dieser
// Quellwert ist der Rueckfall, wenn kein SW erreichbar ist.
// So lange wartet der Baum nach einem Buchwechsel hoechstens auf die Plaketten.
const BADGES_WITH_TREE_MS = 400;

// Wartet auf `promise`, hoechstens `ms`. Das Ergebnis liest der Aufrufer selbst.
function settledWithin(promise, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    promise.finally(() => { clearTimeout(timer); resolve(); });
  });
}

const FRESH_SOURCES = new Set(['bookSwitch', 'wake', 'job', 'login', 'manual']);

export function readsFresh(opts = {}) {
  return opts.fresh === true || FRESH_SOURCES.has(opts.source);
}

export const treeLoadMethods = {
  async refreshPageAges() {
    const bookId = this.$store.nav.selectedBookId;
    if (!bookId) return;
    try {
      const map = await fetchJson('/history/page-ages/' + bookId);
      if (isSelectedBook(bookId)) this.pageLastChecked = map || {};
    } catch { /* ignore */ }
  },

  async loadPages(opts = {}) {
    const bookId = this.$store.nav.selectedBookId;
    if (!bookId) return;
    // Laufenden Figuren-Job-Poll abbrechen (Buch könnte gewechselt haben).
    // checkPendingJobs am Ende reconnectet korrekt für das neue Buch.
    if (this._figuresPollTimer) { clearInterval(this._figuresPollTimer); this._figuresPollTimer = null; }
    this.$store.catalogUi.figurenLoading = false;
    this.$store.catalogUi.figurenProgress = 0;
    this.$store.catalogUi.figurenStatus = '';
    // Vorherigen Buch-Load abbrechen (Buchwechsel während laufendem bookTree
    // bei grossem Buch sonst: Request hängt 30s am Netz, Server verarbeitet
    // weiter, Browser-Slot blockiert). Stale-Guards verwerfen zwar Resultate,
    // brechen aber nichts ab. Re-Entry-Guard, nur in dieser Methode + dem
    // book-switch-Reset gelesen — daher keine Initial-Feld-Deklaration.
    this._bookLoadAbort?.abort(new DOMException('book switch', 'AbortError'));
    const loadCtrl = new AbortController();
    this._bookLoadAbort = loadCtrl;
    const signal = loadCtrl.signal;
    // Generation fuer den leisen Nachzug (tree/catchup.js): ein Voll-Load, der
    // waehrend dessen Fetch startet UND endet, ist juenger als dessen Antwort.
    this._treeLoadGen = (this._treeLoadGen || 0) + 1;
    // Buchwechsel vs. Reload desselben Buchs (Wake, Job, manuell, Nachzug):
    // nur der Wechsel raeumt buchgebundenen Seitenbaum-Zustand (Suche, Plaketten,
    // Stats), dimmt den alten Baum und verwirft ihn bei einem Fehler. Ein Reload
    // laesst Suche und Baum stehen — ein fertiger Sync-Job darf dem User nicht
    // den Suchbegriff unter den Fingern loeschen. `login` zaehlt als Wechsel:
    // der Baum davor kann einer fremden Sitzung gehoeren.
    const bookSwitch = String(this._treeBookId ?? '') !== String(bookId) || opts.source === 'login';
    this.treeLoading = true;
    this.treeSwitching = bookSwitch;
    this._syncSidebarMode(bookSwitch);
    try {
      this.setStatus(this.t('tree.loadingPages'), true);
      // Tree/Pages werden NICHT vorab geleert — alter Tree bleibt sichtbar
      // (beim Buchwechsel gedimmt + klick-blockiert via .tree-card--loading),
      // bis der neue Tree da ist. Scheitert der Fetch beim Buchwechsel, raeumt
      // der catch-Block auf, statt einen Sackgassen-Tree mit Seiten aus dem
      // alten Buch stehen zu lassen.
      if (bookSwitch) this._resetSidebarForBook();
      this._tokenEstGen++;
      // Frische-Entscheidung: readsFresh (siehe FRESH_SOURCES oben).
      // Plaketten zugleich mit dem Baum holen; nach einem Buchwechsel sollen sie
      // mit ihm erscheinen — nachgereicht naehmen sie den Namen Platz weg, und
      // lange Titel spraengen sichtbar auf eine Zeile mehr. Gedeckelt: eine
      // langsame Antwort haelt den Baum nicht auf.
      const badgeReads = this._fetchSidebarBadges(bookId, signal);
      const tree = await contentRepo.bookTree(bookId, { fresh: readsFresh(opts), signal });
      if (bookSwitch) await settledWithin(badgeReads, BADGES_WITH_TREE_MS);

      // Buch wurde gewechselt während die Anfrage lief → veraltete Daten verwerfen.
      if (!isSelectedBook(bookId)) return;

      // pages-Cache im Hintergrund aktualisieren (fire-and-forget)
      const qs = opts.source ? `?source=${encodeURIComponent(opts.source)}` : '';
      fetch('/sync/pages/' + bookId + qs, { method: 'POST', signal }).catch(() => {});

      // Offline vorgemerkte Abschnitte/Namen kommen über den Server-Baum
      // (app-outbox.js). Die Warteschlange liegt in IndexedDB — beim Kaltstart
      // VOR dem Aufbau abwarten (wie tree/catchup.js): sonst gaebe es einen
      // Render ohne die offline angelegten Abschnitte, und sie flackerten.
      await whenStructureQueueReady();
      if (!isSelectedBook(bookId)) return;
      // Reload desselben Buchs: Stand vor dem Neubau merken, um die Umfang-
      // Schaetzwerte serverseitig geaenderter Abschnitte zu verwerfen (unten).
      const before = bookSwitch ? null : new Map(this.$store.nav.pages.map(p => [p.id, p.updated_at]));
      // Tree-Bau (nav.pages + nav.tree + Sortier-Indexe) liegt in tree/build.js.
      this._buildTreeFromResponse(tree, bookId);
      this._overlayPendingStructure?.(bookId);
      if (before) this._dropStaleTokEsts(before); // tree/catchup.js
      this._treeBookId = bookId;
      // Der neue Baum steht — Dimmen + Klick-Sperre des Buchwechsels JETZT
      // aufheben, nicht erst im finally. Plaketten, Figuren, Bewertungen und
      // Komplettlauf laden danach in zwei weiteren Netzrunden; die Sperre bis
      // dorthin kostete auf schwacher Mobilverbindung mehrere Sekunden, obwohl
      // der Baum laengst bedienbar war (Plaketten wurden oben fuer das neue
      // Buch geleert, zeigen also nichts Fremdes). Nur der aktuelle Owner gibt
      // frei — ein neuerer Wechsel besitzt das Flag selbst. `treeLoading`
      // bleibt bis zum Ende stehen (Catch-up-/Stats-Guards lesen es).
      if (this._bookLoadAbort === loadCtrl) this.treeSwitching = false;
      // Neue Baum-Identitaet → Such-Memo ist ohnehin kalt; bei Reload mit
      // aktiver Suche den kbd-Treffer auf den neuen Baum ziehen.
      if (this.pageSearch) this._recomputePageSearchActiveId?.();

      // Gecachte Stats, Lektorats-Alter, Bearbeitungsstand und Plaketten-Zaehler.
      try {
        this._applySidebarBadges(bookId, await badgeReads, signal);
      } catch { /* Cache-Fehler ignorieren, Fallback auf Live-Berechnung */ }

      // sidebarMode + diaryCalendarYearMonth werden bereits synchron vor dem
      // Fetch gesetzt (siehe oben), damit der Kalender nicht erst nach dem
      // Page-Load aus dem Tree aufpoppt.
      this.setStatus('');
      await this._loadAfterTree(bookId, opts, signal);
      // Karten, die einen frischen Tree brauchen (Buchorganizer), reagieren
      // explizit auf diesen Event statt auf einen $watch der Tree-Identität —
      // so können dieselben Karten auch In-Place-Mutationen am Tree machen,
      // ohne sich selbst rekursiv neu zu rendern.
      window.dispatchEvent(new CustomEvent(EVT.PAGES_LOADED, { detail: { bookId } }));
      return true;
    } catch (e) {
      // AbortError = Buchwechsel hat laufenden Load gekillt — kein User-Fehler.
      // Nachfolge-Call managed treeLoading + Tree selbst, hier nichts touchen.
      // Ebenso ein Reload, der den Fetch der alten Seite abbricht.
      if (e?.name === 'AbortError' || signal.aborted || isPageUnloading()) return;
      console.error('[loadPages]', e);
      // Buchwechsel gescheitert (Session expired, Timeout, Netz weg): alten
      // Tree verwerfen. Sonst sieht User Sackgassen-Tree mit Seiten aus dem
      // alten Buch und kann nicht navigieren (Klick → Page aus fremdem Buch).
      // Ein gescheiterter Reload DESSELBEN Buchs (Wake ohne Netz: der frische
      // Read umgeht den SW-Cache und endet im 503) behaelt den Baum — er ist
      // weiterhin der richtige, nur vielleicht nicht der neueste.
      if (bookSwitch) {
        clearTree(this.$store.nav);
        this._treeBookId = null;
      }
      this.setStatus(this.t('common.errorColon') + tFetchError(e));
      // `false` statt Wurf: Aufrufer ohne await (Sync-/Blog-Job) erzeugten
      // sonst unbehandelte Rejections. Wer neu versuchen will (Wake-Refresh,
      // app-view/bookscope.js#_refreshAfterWake), wertet den Rueckgabewert aus.
      return false;
    } finally {
      // treeLoading freigeben, wenn dieser Call der aktuelle Owner ist ODER
      // niemand mehr Owner ist (Handle === null: _resetBookScopedState hat ihn
      // beim Abbruch genullt, ohne dass ein Folge-Load ihn übernommen hat).
      // Ohne diesen Failsafe bleibt der Seitenbaum bei verwaisten Abbrüchen (Wake-
      // Refresh, Buchwechsel-Ketten) dauerhaft gedimmt + klick-blockiert
      // (.tree-card--loading → pointer-events:none). Ein NEUERER Load (Handle
      // zeigt auf einen fremden Controller) besitzt das Flag weiter und setzt
      // es selbst zurück — den Fall bewusst NICHT anfassen.
      if (this._bookLoadAbort === loadCtrl) {
        this._bookLoadAbort = null;
        this.treeLoading = false;
        this.treeSwitching = false;
      } else if (this._bookLoadAbort === null) {
        this.treeLoading = false;
        this.treeSwitching = false;
      }
    }
  },

  // Ein anderes Buch: Suche, Filter, Stats und Plaketten des alten raeumen.
  _resetSidebarForBook() {
    this.pageSearch = '';
    this.treeEditFilter = false;
    this.pageSearchActiveIndex = 0;
    this._pageSearchActiveId = null;
    this.tokEsts = {};
    this.pageLastChecked = null;
    const badges = this.$store.badges;
    badges.ideenCounts = {};
    badges.chapterIdeenCounts = {};
    badges.rechercheCounts = {};
    badges.chapterRechercheCounts = {};
    badges.plotBeatCounts = {};
    badges.chapterPlotBeatCounts = {};
    badges.shareCommentCounts = {};
    badges.shareLinkCounts = {};
    badges.ablage = {};
    this.$store.kontinuitaet?.reset();
    badges.editStatus = {};
    badges.editStatusChain = []; // Kette je Buchtyp: nicht die des alten Buchs zeigen
  },

  _syncSidebarMode(bookSwitch) {
    // Seitenbaum-Mode SYNCHRON vor dem Fetch (Buchtyp steht schon in der books-
    // Liste): Tagebuch → Kalender, sonst Tree. Nur bei Buch- oder Typwechsel —
    // ein Reload desselben Buchs lässt Baum-/Kalender-Wahl und Monat stehen.
    const buchtyp = this.currentBuchtyp();
    if (bookSwitch || this._sidebarModeBuchtyp !== buchtyp) {
      this.sidebarMode = this.isTagebuch() ? 'calendar' : 'tree';
      this.diaryCalendarYearMonth = null;
      this.diaryRangeFrom = '';
      this.diaryRangeTo = '';
    }
    this._sidebarModeBuchtyp = buchtyp;
    this.diaryAnniversaryOpen = this._loadDiaryAnniversaryOpen();
  },

  // Was nach dem stehenden Baum folgt: offene Seite, Kataloge, laufende Jobs,
  // Umfang-Schaetzwerte, Drift-Probe.
  async _loadAfterTree(bookId, opts, signal) {
    // Geöffnete Seite frisch nachziehen (User klickt "Neuladen" → erwartet
    // auch im Editor den aktuellen Server-Stand). Aktive Edits nicht
    // überschreiben — gleiche Regel wie beim Re-Klick auf offene Seite.
    if (this.currentPage
        && String(this.currentPage.book_id) === String(bookId)
        && !this.editMode && !this.editDirty) {
      this._refetchCurrentPage();
    }
    await Promise.all([
      this.loadBookReviewHistory(bookId, { signal }),
      // loadKapitelReviewHistory lebt jetzt in Alpine.data('kapitelReviewCard')
      // und wird beim Öffnen der Karte (bzw. book:changed-Event) geladen.
      this.loadFiguren(bookId, { signal }),
      this.loadLastKomplettRun(bookId, { signal }),
    ]);
    this.checkPendingJobs(bookId); // Reconnect nach Tab-Schliessen, kein await
    this.loadTokenEstimates(this._tokenEstGen, signal); // Hintergrund, kein await
    // War der Read nicht `fresh`, kam der Baum moeglicherweise aus dem
    // SW-Cache — dann ist jetzt der richtige Moment fuer die Frage, ob er noch
    // gilt. Genau dieser Fall ist der Kaltstart, und genau dort faellt der
    // stale Baum auf ("beim Anmelden fehlen Seiten"). Ein `fresh`-Read
    // beantwortet die Frage bereits selbst. Kein await: die Probe darf den
    // Boot nicht verzoegern (tree/catchup.js).
    if (!readsFresh(opts)) this._checkTreeDrift(bookId);
  },

  // Seitenbaum-Empty-Book-CTA: fragt per appPrompt nach dem Namen und legt das
  // Kapitel an. createChapter() selbst liest newChapterTitle (vom Kapitel-Review-
  // Input gespeist) — ohne Input-Feld im Seitenbaum wäre der Direktaufruf ein
  // No-op, darum hier der Prompt-Pfad. Im leeren Buch entsteht der erste
  // Abschnitt gleich mit und öffnet sich zum Schreiben — Text steht nur in
  // Abschnitten, ein leeres Kapitel allein wäre ein Zwischenschritt ohne Wert.
  async createChapterPrompt({ firstInBook = false } = {}) {
    if (!this.canEdit()) return null;
    const name = await this.appPrompt?.({
      message: this.t(firstInBook ? 'sidebar.firstChapterPrompt' : 'bookOrganizer.promptChapterName'),
      placeholder: this.t('bookOrganizer.placeholderChapterName'),
      defaultValue: firstInBook ? this.t('sidebar.firstChapterDefault') : '',
      confirmLabel: this.t('bookOrganizer.create'),
    });
    if (!name) return null;
    this.newChapterTitle = name;
    return this.createChapter({ withFirstSection: firstInBook || undefined });
  },

  // `parentChapterId`: als letztes Unterkapitel dieses Kapitels anlegen
  // (Server haengt es ebenfalls ans Ende der Geschwister).
  // `openFirstSection: false`: der mitangelegte erste Abschnitt kommt nur in den
  // Baum, statt sich zum Schreiben zu oeffnen (Ideen-Board: man plant weiter).
  async createChapter({ afterChapterId, parentChapterId, withFirstSection, openFirstSection = true } = {}) {
    const bookId = this.$store.nav.selectedBookId;
    const title = (this.newChapterTitle || '').trim();
    if (!bookId || !title || this.newChapterCreating) return null;
    this.newChapterCreating = true;
    this.newChapterError = '';
    try {
      const findCh = (id) => findChapterItem(this.$store.nav.tree, id);
      const parentItem = parentChapterId != null ? findCh(parentChapterId) : null;
      if (parentChapterId != null && !parentItem) return null;
      const afterItem = !parentItem && afterChapterId ? findCh(afterChapterId) : null;
      const body = { book_id: parseInt(bookId), name: title };
      // Mit Anker legt der Server das Kapitel als Geschwister direkt dahinter
      // ab — Parent vom Anker, Reihenfolge in book_order (content-store#createChapter).
      if (afterItem) body.after_chapter_id = Number(afterItem.id);
      if (parentItem) body.parent_chapter_id = Number(parentItem.id);
      const parentId = parentItem ? parentItem.id : (afterItem?.parent_id ?? null);
      const withFirstPage = withFirstSection ?? this._bookUsesSingleSectionChapters(); // vor dem Einhaengen messen
      const created = await contentRepo.createChapter(body);
      this.newChapterTitle = '';
      // Buch inzwischen gewechselt: angelegt ist es, in diesen Baum gehört es nicht.
      if (!created?.id || !isSelectedBook(bookId)) return null;
      // Parent im LEBENDEN Baum aufloesen: waehrend des Roundtrips kann der leise
      // Nachzug (tree/catchup.js) ihn ersetzt haben.
      const liveParent = parentItem ? (findCh(parentItem.id) || parentItem) : null;
      const chapterItem = addChapter(this.$store.nav, created, {
        depth: parentItem ? (parentItem.depth || 1) + 1 : (afterItem?.depth || 1),
        parentId,
        // Unterkapitel: hinter den ganzen Unterbaum des Parents = letztes Kind.
        afterChapterId: parentItem?.id ?? afterItem?.id ?? null,
      });
      // Parent-Kette aufklappen, sonst laege das neue Kapitel unsichtbar darunter.
      for (let cur = liveParent; cur; cur = cur.parent_id != null ? findCh(cur.parent_id) : null) {
        cur.open = true;
        if (cur === liveParent) cur.hasChildren = true;
      }
      finishTreeChange(this);
      this._persistTreeOpenState();
      window.dispatchEvent(new CustomEvent(EVT.CHAPTER_ADDED, { detail: { chapterId: created.id } }));
      if (withFirstPage) await this._createFirstSection(created, { open: openFirstSection }); // tree/structure.js
      return chapterItem;
    } catch (e) {
      console.error('[createChapter]', e);
      this.newChapterError = tFetchError(e);
      if (e?.code === 'CHAPTER_MAX_DEPTH') this.setStatus?.(this.t('bookOrganizer.maxDepthReached'), false, 6000);
      else if (parentChapterId != null) this.setStatus?.(this.t('bookOrganizer.createFailed', { detail: tFetchError(e) }), false, 6000);
      return null;
    } finally {
      this.newChapterCreating = false;
    }
  },
};
