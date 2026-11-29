import { fetchJson } from '../../utils.js';
import { contentRepo } from '../../repo/content.js';
import { whenStructureQueueReady } from '../../repo/structure-queue.js';
import { EVT } from '../../events.js';
import { getLastBookId } from '../../local-prefs.js';
import { sweepOrphanBookKeys } from '../../storage-sweep.js';
import { compareText, tFetchError } from '../../i18n.js';
import { isSelectedBook } from '../../cards/book-guard.js';
import { isPageUnloading } from '../../page-unload.js';
import { isChapterItem, findChapterItem } from './chapter-items.js';

// Buch-/Seiten-Laden + Tree-Build, Buchwahl-Combobox, Kapitel-Anlage,
// Token-Estimate-Backfill (Server-Push + IntersectionObserver-Lazy).
// `this` = die Alpine-Komponente.

// Ordnungs-Invariante von nav.tree: flach, aber DEPTH-FIRST — Solo-Seiten
// zuerst, dann Kapitel in Lese-Reihenfolge, Sub-Kapitel direkt hinter ihrem
// Parent. Die Sidebar (app.js#filteredTree) filtert nur und rendert in
// Array-Reihenfolge. Deshalb wird der Tree NIE global nach `priority` sortiert:
// priority ist die Position INNERHALB des Parents und wuerde Sub-Kapitel aus
// ihrem Parent herausreissen. Neue Items werden stattdessen an der berechneten
// Stelle eingefuegt.
//
// `afterChapterId` → direkt hinter dieses Kapitel UND seinen kompletten Subtree.
// `beforeChapterId` → an dessen Position (Fallback, wenn es kein Vorgaenger-
// Kapitel gibt). Ohne beides → ans Ende (neues Top-Level-Kapitel ist
// depth-first das letzte Item).
export function insertChapterItem(tree, item, { afterChapterId = null, beforeChapterId = null } = {}) {
  const idxOf = (id) => tree.findIndex(
    i => isChapterItem(i) && String(i.id) === String(id));
  if (afterChapterId != null) {
    const at = idxOf(afterChapterId);
    if (at >= 0) {
      const anchorDepth = tree[at].depth || 1;
      let end = at + 1;
      while (end < tree.length && (tree[end].depth || 1) > anchorDepth) end++;
      const next = [...tree];
      next.splice(end, 0, item);
      return next;
    }
  }
  if (beforeChapterId != null) {
    const at = idxOf(beforeChapterId);
    if (at >= 0) {
      const next = [...tree];
      next.splice(at, 0, item);
      return next;
    }
  }
  return [...tree, item];
}

// Ereignis-getriggerte Reloads lesen frisch, der Kaltstart darf aus dem Cache.
//
// WHY: Der SW liefert /content/*-Listen als Stale-While-Revalidate aus — der
// Cache-Hit kommt sofort, die Netzantwort landet nur im Cache und nicht mehr in
// der schon gerenderten Sidebar. Fuer den KALTSTART ist das genau richtig (die
// Sidebar steht sofort, offline ueberhaupt). Fuer einen Reload, den ein Ereignis
// ausloest, ist es die falsche Antwort auf die gestellte Frage: Wake-Refresh,
// Buchwechsel und "Job fertig" fragen nach dem Serverstand, nicht nach dem, was
// beim letzten Mal galt. Beim Wake-Refresh hob der Cache-Hit den ganzen Zweck
// der Funktion auf; nach einem Import-/Pull-Job (der die Seiten SERVERSEITIG
// anlegt, also ohne Cache-Bust im Browser) blieben die neuen Seiten unsichtbar.
//
// Der Cache bleibt trotzdem warm: der Kaltstart-Read ist SWR und revalidiert im
// Hintergrund. `fresh` umgeht den SW-Cache und FUELLT ihn nicht — deshalb darf
// nicht jeder Read fresh sein, sonst friert die Offline-Kopie auf dem Stand des
// allerersten Loads ein.
// `login` ist der vierte Fall und aus demselben Grund dabei: nach einer
// Anmeldung kann der Cache einer beliebig alten (oder fremden) Sitzung
// gehoeren, und im Browser KANN kein Bust gelaufen sein — der Logout-Griff, der
// ihn leert, setzt einen Klick auf den Logout-Link voraus. Erste Wahl bleibt
// dort, den Cache zu leeren (public/js/app/boot/session-change.js); dieser
// Quellwert ist der Rueckfall, wenn kein SW erreichbar ist.
const FRESH_SOURCES = new Set(['bookSwitch', 'wake', 'job', 'login']);

export function readsFresh(opts = {}) {
  return opts.fresh === true || FRESH_SOURCES.has(opts.source);
}

/**
 * Startbuch waehlen — reine Funktion, damit die Regel testbar ist und nicht in
 * der Ladepipeline versteckt liegt. Greift nur, wenn der Hash kein Buch vorgibt
 * (Aufruf der Stamm-URL) oder das gewaehlte Buch nicht mehr in der Liste steht.
 *
 * Reihenfolge, und jede Stufe hat einen Grund:
 *   1. `serverBookId` — die Antwort von `GET /me/books/last-opened`, also der
 *      groesste `book_shelf.last_opened_at`-Zeitstempel dieses Users. Der Server
 *      ist Schiedsrichter, nicht der letzte Schreiber: genau das kann ein
 *      lokaler Merker nicht leisten, denn `localStorage` ist browserweit und
 *      NICHT pro Tab — bei mehreren offenen Tabs (je ein Buch) gewinnt dort der
 *      zuletzt GELADENE, und nach einem Deploy-Reload aller Tabs entscheidet die
 *      Netz-Latenz.
 *   2. `storedId` — der lokale Rueckfall (`sw:lastBookId`). Fuer den ersten
 *      Besuch auf diesem Geraet und fuer offline. Rueckfall, nie Korrektur der
 *      Server-Antwort.
 *   3. Erstes Buch der Liste (Server-Reihenfolge: alphabetisch). Willkuerlich,
 *      aber nur noch fuer „noch nie ein Buch geoeffnet".
 *
 * Beide Kandidaten werden gegen die Liste geprueft: sie kann inzwischen anders
 * aussehen (Zugriff entzogen, Buch geloescht) — und archivierte Buecher kommen
 * nicht in Frage, weil sie aus der eigenen Liste geraeumt wurden und die
 * Buchwahl-Combobox sie ebenfalls nicht zeigt. Ist ALLES archiviert, wird
 * trotzdem eines gewaehlt: ein Start ohne Buch waere eine leere App.
 */
export function pickStartBook(books, { serverBookId = '', storedId = '' } = {}) {
  const list = Array.isArray(books) ? books : [];
  if (!list.length) return '';
  const candidate = (id) => (id
    ? list.find(b => !b.archived && String(b.id) === String(id))
    : null);
  const chosen = candidate(serverBookId) || candidate(storedId)
    || list.find(b => !b.archived) || list[0];
  return String(chosen.id);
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

  async loadBooks(opts = {}) {
    try {
      this.setStatus(this.t('tree.connecting'), true);
      // Steht noch kein Buch (Boot auf der Stamm-URL), wird gleich ein Startbuch
      // gewaehlt — dafuer braucht es den Serverstand. PARALLEL zur Buchliste
      // anstossen, nicht danach: in Serie legte sich der Roundtrip auf den
      // Boot-Pfad, und bis zur Wahl waere kein Buch gewaehlt (leere Buchwahl im
      // ersten Frame). Beides landet, bevor entschieden wird.
      const lastOpenedPromise = this.$store.nav.selectedBookId
        ? null
        : this._serverLastOpenedBookId?.();
      this.$store.nav.books = await contentRepo.listBooks({ fresh: readsFresh(opts) });
      // Einmal pro Sitzung: Ansichts-Prefs gelöschter/entzogener Bücher räumen.
      const sweepEmail = this.$store.session.currentUser?.email;
      if (!this._bookPrefsSwept && sweepEmail) {
        this._bookPrefsSwept = true;
        sweepOrphanBookKeys(sweepEmail, this.$store.nav.books);
      }
      // Wake-Refresh: Caller (_refreshAfterWake) triggert loadPages selbst mit source='wake'.
      // Hier weiterzureichen würde Tree erneut clearen (loadPages ohne source) → Flicker.
      // skipPages: für Metadaten-only-Refreshes (Kategorie/Tag/Rename) — Pagetree bleibt stehen.
      const skipLoadPages = opts.source === 'wake' || opts.skipPages === true;
      // Pool fuer Filter-Pills aus aktuellem Bestand ableiten.
      const catIds = new Set();
      for (const b of this.$store.nav.books) {
        if (b.category_id) catIds.add(b.category_id);
      }
      // Kategorie-Namen aus globalem Pool nachladen (kein Snapshot pro Buch).
      if (catIds.size > 0 && this.bookFilterCategoryPool.length === 0) {
        try {
          const r = await fetch('/local/categories');
          if (r.ok) this.bookFilterCategoryPool = (await r.json()).categories || [];
        } catch (_) {}
      }
      if (!this.$store.nav.selectedBookId || !this.$store.nav.books.some(b => String(b.id) === String(this.$store.nav.selectedBookId))) {
        // Serverstand awaiten: die Wahl muss deterministisch sein. Ein
        // Hintergrund-Fetch, der nach der Entscheidung landet, wuerde entweder
        // nichts bewirken oder das Buch unter dem User wegziehen.
        // Der Fall ohne vorab angestossenes Promise ist der seltene zweite:
        // ein Buch WAR gewaehlt, steht aber nicht mehr in der Liste (Zugriff
        // entzogen, geloescht) — dort ist der Roundtrip in Serie in Ordnung.
        const serverBookId = await (lastOpenedPromise || this._serverLastOpenedBookId?.());
        this.$store.nav.selectedBookId = pickStartBook(this.$store.nav.books, {
          serverBookId,
          storedId: getLastBookId(this.$store.session.currentUser?.email),
        });
      }
      this.showBookCard = true;
      this.booksLoaded = true;
      this.setStatus(this.t('tree.booksFound', { n: this.$store.nav.books.length }), false, 4000);
      if (this.$store.nav.selectedBookId) this._loadBookRole(this.$store.nav.selectedBookId);
      // Quelle weiterreichen: sonst laedt `loadBooks({ source })` die Buchliste
      // frisch und den Baum trotzdem aus dem Cache — die halbe Antwort auf die
      // gestellte Frage. (Der Wake-Pfad ist oben ausgenommen und ruft
      // `loadPages` selbst, um den Tree nicht zweimal zu bauen.)
      if (!skipLoadPages) {
        const pageOpts = opts.source ? { source: opts.source }
          : opts.fresh === true ? { fresh: true }
          : {};
        await this.loadPages(pageOpts);
      }
    } catch (e) {
      console.error('[loadBooks]', e);
      this.setStatus(this.t('common.errorColon') + tFetchError(e));
    }
  },

  // Optionen fuer die Buchwahl-Combobox. Existieren Kategorien, kriegt jedes Buch
  // ein `group`-Feld (= Kategoriename) → die Combobox rendert Gruppen-Header
  // (siehe combobox.js#groupedRows). Reihenfolge: kategorisierte Buecher zuerst
  // (alphabetisch nach Kategorie, dann Titel), unkategorisierte unter einer
  // eigenen "Ohne Kategorie"-Gruppe am Ende. Hat kein Buch eine Kategorie, bleibt
  // `group` leer → flache Liste (byte-gleich zum ungruppierten Verhalten).
  // Liest this.$store.nav.books + this.bookFilterCategoryPool im x-effect → reaktiv getrackt.
  bookComboOptions() {
    const names = new Map(this.bookFilterCategoryPool.map(c => [String(c.id), c.name]));
    const selected = String(this.$store.nav.selectedBookId || '');
    // Regal-Zustand aus der Karte „Meine Buecher" (book_shelf, pro User):
    // Archiviertes verschwindet aus der Buchwahl — genau dafuer archiviert man.
    // Ausnahme ist das aktuell gewaehlte Buch: es aus seiner eigenen Auswahl zu
    // entfernen liesse die Combobox leer aussehen, obwohl ein Buch offen ist.
    const source = this.$store.nav.books.filter(b => !b.archived || String(b.id) === selected);
    const hasCategories = source.some(b => b.category_id && names.has(String(b.category_id)));
    const uncategorized = hasCategories ? this.t('book.filter.uncategorized') : '';
    const opts = source.map(b => {
      const cat = b.category_id ? names.get(String(b.category_id)) : null;
      return { value: String(b.id), label: b.name, group: cat || uncategorized, pinned: !!b.pinned };
    });
    // Angeheftete zuerst — in beiden Varianten (mit und ohne Kategorien), sonst
    // haengt die Wirkung des Pins daran, ob Kategorien gepflegt sind. Ohne
    // Kategorien bleibt die Server-Reihenfolge darunter erhalten (stabil ueber
    // den Index): eine Alphabetisierung waere eine Verhaltensaenderung fuer
    // jeden, der nichts angeheftet hat.
    const byPin = (a, b) => (a.pinned === b.pinned ? 0 : a.pinned ? -1 : 1);
    if (!hasCategories) {
      const idx = new Map(opts.map((o, i) => [o, i]));
      return opts.sort((a, b) => byPin(a, b) || idx.get(a) - idx.get(b));
    }
    return opts.sort((a, b) => {
      const p = byPin(a, b);
      if (p) return p;
      const au = a.group === uncategorized, bu = b.group === uncategorized;
      if (au !== bu) return au ? 1 : -1; // Unkategorisierte ans Ende
      if (a.group !== b.group) return compareText(a.group, b.group);
      return compareText(a.label, b.label);
    });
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
    // nur der Wechsel raeumt buchgebundenen Sidebar-Zustand (Suche, Plaketten,
    // Stats), dimmt den alten Baum und verwirft ihn bei einem Fehler. Ein Reload
    // laesst Suche und Baum stehen — ein fertiger Sync-Job darf dem User nicht
    // den Suchbegriff unter den Fingern loeschen. `login` zaehlt als Wechsel:
    // der Baum davor kann einer fremden Sitzung gehoeren.
    const bookSwitch = String(this._treeBookId ?? '') !== String(bookId) || opts.source === 'login';
    this.treeLoading = true;
    this.treeSwitching = bookSwitch;
    // Sidebar-Mode SYNCHRON vor dem Fetch (Buchtyp steht schon in der books-
    // Liste): Tagebuch → Kalender, sonst Tree. Nur bei Buch- oder Typwechsel —
    // ein Reload desselben Buchs lässt Baum-/Kalender-Wahl und Monat stehen.
    const buchtyp = this.currentBuchtyp();
    if (bookSwitch || this._sidebarModeBuchtyp !== buchtyp) {
      this.sidebarMode = this.isTagebuch() ? 'calendar' : 'tree';
      this.diaryCalendarYearMonth = null;
    }
    this._sidebarModeBuchtyp = buchtyp;
    this.diaryAnniversaryOpen = this._loadDiaryAnniversaryOpen();
    try {
      this.setStatus(this.t('tree.loadingPages'), true);
      // Tree/Pages werden NICHT vorab geleert — alter Tree bleibt sichtbar
      // (beim Buchwechsel gedimmt + klick-blockiert via .tree-card--loading),
      // bis der neue Tree da ist. Scheitert der Fetch beim Buchwechsel, raeumt
      // der catch-Block auf, statt einen Sackgassen-Tree mit Seiten aus dem
      // alten Buch stehen zu lassen.
      if (bookSwitch) {
        this.pageSearch = '';
        this.treeEditFilter = false;
        this.pageSearchActiveIndex = 0;
        this._pageSearchActiveId = null;
        this.tokEsts = {};
        this.pageLastChecked = {};
        const badges = this.$store.badges;
        badges.ideenCounts = {};
        badges.chapterIdeenCounts = {};
        badges.rechercheCounts = {};
        badges.chapterRechercheCounts = {};
        badges.plotBeatCounts = {};
        badges.chapterPlotBeatCounts = {};
        badges.shareCommentCounts = {};
        badges.shareLinkCounts = {};
        badges.editStatus = {};
        badges.editStatusChain = []; // Kette je Buchtyp: nicht die des alten Buchs zeigen
      }
      this._tokenEstGen++;
      // Frische-Entscheidung: readsFresh (siehe FRESH_SOURCES oben).
      const tree = await contentRepo.bookTree(bookId, { fresh: readsFresh(opts), signal });

      // Buch wurde gewechselt während die Anfrage lief → veraltete Daten verwerfen.
      if (!isSelectedBook(bookId)) return;

      // pages-Cache im Hintergrund aktualisieren (fire-and-forget)
      const qs = opts.source ? `?source=${encodeURIComponent(opts.source)}` : '';
      fetch('/sync/pages/' + bookId + qs, { method: 'POST', signal }).catch(() => {});

      // Tree-Bau (nav.pages + nav.tree + Sortier-Indexe) liegt in tree/build.js.
      this._buildTreeFromResponse(tree, bookId);
      // Offline vorgemerkte Abschnitte/Namen über den Server-Baum legen (app-outbox.js).
      // Die Warteschlange liegt in IndexedDB — beim Kaltstart erst geladen abwarten.
      await whenStructureQueueReady();
      if (!isSelectedBook(bookId)) return;
      this._overlayPendingStructure?.(bookId);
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

      // Gecachte Stats + Lektorats-Alter + die sechs Plaketten-Zaehler.
      try {
        await this._loadSidebarBadges(bookId, signal);
      } catch { /* Cache-Fehler ignorieren, Fallback auf Live-Berechnung */ }

      this.showTreeCard = true;
      // sidebarMode + diaryCalendarYearMonth werden bereits synchron vor dem
      // Fetch gesetzt (siehe oben), damit der Kalender nicht erst nach dem
      // Page-Load aus dem Tree aufpoppt.
      this.setStatus('');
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
        this.$store.nav.tree = [];
        this.$store.nav.pages = [];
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
      // Ohne diesen Failsafe bleibt die Sidebar bei verwaisten Abbrüchen (Wake-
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

  // Sidebar-Empty-Book-CTA: fragt per appPrompt nach dem Namen und legt das
  // Kapitel an. createChapter() selbst liest newChapterTitle (vom Kapitel-Review-
  // Input gespeist) — ohne Input-Feld in der Sidebar wäre der Direktaufruf ein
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
      if (!created?.id) return null;
      const localPriority = created.position ?? Number.MAX_SAFE_INTEGER;
      const chapterItem = {
        type: 'chapter',
        id: created.id,
        name: created.name,
        priority: localPriority,
        depth: parentItem ? (parentItem.depth || 1) + 1 : (afterItem?.depth || 1),
        parent_id: parentId,
        hasChildren: false,
        open: true,
        solo: false,
        pages: [],
      };
      // Unterkapitel: hinter den ganzen Unterbaum des Parents = letztes Kind.
      this.$store.nav.tree = insertChapterItem(this.$store.nav.tree, chapterItem, {
        afterChapterId: parentItem?.id ?? afterItem?.id ?? null,
      });
      // Parent-Kette aufklappen, sonst laege das neue Kapitel unsichtbar darunter.
      for (let cur = parentItem; cur; cur = cur.parent_id != null ? findCh(cur.parent_id) : null) {
        cur.open = true;
        if (cur === parentItem) cur.hasChildren = true;
      }
      this._rebuildTreeOrderMaps();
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

  // Token-Estimates befüllen die Sidebar-Badges + Σ-Totals. Strategie:
  //   1) Server-Backfill (`POST /sync/page-stats/:bookId`) — ein einzelner
  //      Request, Server berechnet fehlende Stats aus den Seiten und
  //      persistiert sie in `page_stats`. Erspart 429 Browser-Roundtrips bei
  //      einem grossen Buch.
  //   2) IntersectionObserver auf den Sidebar-Items — fehlende Stats für
  //      sichtbare Seiten werden bevorzugt nachgereicht (ids-Lazy-Pfad
  //      derselben Route), damit Badges ohne Warten auf den Vollabgleich
  //      erscheinen, sobald der User scrollt.
  // Beide Pfade sind idempotent; der Generations-Counter `_tokenEstGen`
  // verwirft Resultate aus alten Buch-Läufen.
  async loadTokenEstimates(gen, signal) {
    if (this._tokenEstGen !== gen) return;
    if (signal?.aborted) return;
    const bookId = this.$store.nav.selectedBookId;
    if (!bookId || !this.$store.nav.pages.length) return;
    const missing = this.$store.nav.pages.some(p => !this.tokEsts[p.id]);
    // Alles da: auch den Observer eines frueheren Laufs abbauen (Buchwechsel).
    if (!missing) { this._teardownStatsObserver(); return; }

    this._setupStatsObserver(bookId, gen);

    try {
      const r = await fetch('/sync/page-stats/' + bookId, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal,
      });
      if (!r.ok) return;
      const data = await r.json();
      if (this._tokenEstGen !== gen) return;
      if (data && data.stats) this.tokEsts = { ...this.tokEsts, ...data.stats };
      // Bulk hat alles gefüllt → der Observer hat nichts mehr nachzureichen.
      if (!this.$store.nav.pages.some(p => !this.tokEsts[p.id])) this._teardownStatsObserver();
    } catch { /* Observer-Pfad übernimmt sukzessive */ }
  },

  _setupStatsObserver(bookId, gen) {
    this._teardownStatsObserver();
    if (typeof IntersectionObserver === 'undefined' || typeof MutationObserver === 'undefined') return;

    const state = { queue: new Set(), flushTimer: null };

    const flush = async () => {
      state.flushTimer = null;
      if (this._tokenEstGen !== gen) return;
      if (!state.queue.size) return;
      const ids = [...state.queue];
      state.queue.clear();
      try {
        const r = await fetch('/sync/page-stats/' + bookId, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids }),
        });
        if (!r.ok) return;
        const data = await r.json();
        if (this._tokenEstGen !== gen) return;
        if (data && data.stats) this.tokEsts = { ...this.tokEsts, ...data.stats };
      } catch { /* einzelner Batch-Fail ist nicht kritisch */ }
    };

    const io = new IntersectionObserver((entries) => {
      if (this._tokenEstGen !== gen) return;
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const id = parseInt(e.target.dataset.pageId, 10);
        if (!id || this.tokEsts[id]) { io.unobserve(e.target); continue; }
        state.queue.add(id);
        io.unobserve(e.target);
      }
      if (state.queue.size && !state.flushTimer) state.flushTimer = setTimeout(flush, 200);
    }, { rootMargin: '200px 0px' });

    const observe = (node) => {
      if (!(node instanceof Element)) return;
      if (node.matches?.('.page-item[data-page-id]')) io.observe(node);
      node.querySelectorAll?.('.page-item[data-page-id]').forEach(n => io.observe(n));
    };
    // Auf `#partial-sidebar` einengen, damit der MutationObserver nicht auf
    // Editor-/Karten-Renderings reagiert. Fallback document.body falls Mount
    // (noch) nicht existiert.
    const root = document.getElementById('partial-sidebar') || document.body;
    observe(root);

    const mo = new MutationObserver(muts => {
      for (const m of muts) for (const node of m.addedNodes) observe(node);
    });
    mo.observe(root, { childList: true, subtree: true });

    this._statsObserver = io;
    this._statsObserverMutation = mo;
    this._statsObserverState = state;
  },

  _teardownStatsObserver() {
    if (this._statsObserver) { this._statsObserver.disconnect(); this._statsObserver = null; }
    if (this._statsObserverMutation) { this._statsObserverMutation.disconnect(); this._statsObserverMutation = null; }
    if (this._statsObserverState?.flushTimer) clearTimeout(this._statsObserverState.flushTimer);
    this._statsObserverState = null;
  },

};
