import { settleUnsaved, unsavedBlocks } from '../unsaved.js';
import { EVT } from '../events.js';
import { highlightOccurrenceOnPage } from '../book/passage-highlight.js';
import { openCardWith, CARD_REQUEST } from '../cards/card-request.js';
import { firstPageInChapter } from '../book/tree/first-page.js';
import { scrollToWhenReady } from '../utils/scroll-when-ready.js';
import { dropJumpFilterMark, markJumpFilter } from '../filter-persist.js';
import { claimNav, lockHash, openOrClaim, unlockHash, watchNav } from './nav-intent.js';
import { isChapterItem } from '../book/tree/chapter-items.js';

// Figuren/Orte/Szenen-IDs sind INTEGER-PKs; aus Volltext-Treffern (FTS5
// liefert entity_id als String) und aus Deep-Link-Hashes kommen sie als
// String. Der Listen-Expand vergleicht strikt (`selectedFigurId === f.id`,
// f.id = Number), darum hier auf Number normalisieren — sonst scrollt die
// Liste zwar (data-attr ist String), klappt das Element aber nie auf.
function _coerceId(id) {
  return (typeof id === 'string' && /^\d+$/.test(id)) ? Number(id) : id;
}


// Zielkarte ging nicht auf: der eigene Sprungfilter fällt wieder weg, aber nur
// wenn kein jüngerer Sprung seine Filter inzwischen ersetzt hat.
function jumpFailed(app, flag, opened, mark) {
  if (opened !== false) return false;
  if (!app[flag]) dropJumpFilterMark(mark);
  return true;
}

// Interne Navigation zwischen Buch-Views. `_beginNavigation/_endNavigation`
// klammern zusammengesetzte Karten-Öffnungen (z.B. openFigurById →
// toggleFiguresCard → scrollIntoView), damit der Hash-Router nur EINEN
// History-Eintrag pro logischer Navigation schreibt statt pro Zwischenschritt.
export const appNavigationMethods = {
  // Buchwechsel-Kette: was ein frisch gewähltes Buch zum aktuellen macht.
  // Geteilt vom selectedBookId-Watcher (app-init.js) und den Sprüngen in ein
  // anderes Buch (`_switchToBook`), damit Rolle, Flags und Collab-Poll auf
  // jedem Weg mitwechseln. `awaitRole`: der Sprung öffnet danach eine Karte
  // mit Rollen-Schranke, die Rolle muss dann feststehen.
  async _enterSelectedBook(bookId, { awaitRole = false } = {}) {
    this._enteredBookId = String(bookId);
    claimNav(this);
    // Der offene Abschnitt gehört zum alten Buch (Ungespeichertes bleibt Entwurf).
    if (this.showEditorCard) this.resetPage();
    this._touchBookOpened(bookId, { force: true });
    this._resetBookScopedState();
    const role = this._loadBookRole(bookId);
    this._loadBookFlagsForCurrentBook(bookId);
    await this.loadPages({ source: 'bookSwitch' });
    // Währenddessen weitergewechselt: die Kette des neuen Buchs läuft schon.
    if (String(this.$store.nav.selectedBookId) !== String(bookId)) return;
    this._startCollabPoll(bookId);
    if (awaitRole) await role;
  },

  // Watcher auf das gewählte Buch: lädt es und landet auf der Übersicht. Wer die
  // Kette selbst angestossen hat (Hash-Sprung, `_switchToBook`), öffnet danach
  // seine Zielansicht, hier passiert dann nichts. Gefragt wird nach dem Buch, nicht
  // nach der URL-Sperre: eine Buchwahl während eines Sprungs bliebe sonst ungeladen.
  async _onSelectedBookChanged(bookId) {
    if (!bookId) { this._enteredBookId = null; return; }
    if (String(bookId) === String(this._enteredBookId)) return;
    const entered = this._enterSelectedBook(bookId);
    const still = watchNav(this);
    await entered;
    if (still()) this._maybeOpenBookOverview();
  },

  // Sprung in ein anderes Buch, bevor eine Zielkarte aufgeht (Job-Queue, Meine
  // Statistik). false = Buch nicht (mehr) in der Liste, der User bleibt bei seinen
  // offenen Eingaben oder hat inzwischen etwas anderes gewählt.
  async _switchToBook(bookId) {
    const id = String(bookId);
    if (id === String(this.$store.nav.selectedBookId)) return true;
    if (!this.$store.nav.books.some(b => String(b.id) === id)) return false;
    if (unsavedBlocks({ reset: true }) && !(await settleUnsaved({ reset: true }))) return false;
    lockHash(this);
    try {
      this.$store.nav.selectedBookId = id;
      const entered = this._enterSelectedBook(id, { awaitRole: true });
      const still = watchNav(this);
      await entered;
      return still();
    } finally {
      unlockHash(this);
    }
  },

  async openFigurById(figId) {
    return this._openFigurInListe(figId, '');
  },

  // Kapitel per ID (chapter-filter.js): gleichnamige Kapitel sind zwei Kapitel.
  async openFigurMitKapitel(figId, chapterId) {
    return this._openFigurInListe(figId, chapterId ?? '');
  },

  // Figur in der Liste aufklappen und hinscrollen. Die Liste ist ein Reiter der
  // Karte: der Sprung (Verweis, Palette, Graph-Knoten, Hash) muss ihn erst
  // anwählen, sonst klappt die Zeile in einer ausgeblendeten Liste auf.
  async _openFigurInListe(figId, kapitelId) {
    this._beginNavigation();
    try {
      const fid = _coerceId(figId);
      // Alle Filter zuruecksetzen wie bei Ort/Szene/Ereignis: eine stehende
      // Suche oder ein Typ-Filter schneidet die Zielfigur aus `filteredFiguren()`,
      // die Zeile wird nie gerendert und der Sprung endet sichtbar im Nichts.
      // Die Sortierung bleibt — sie blendet nichts aus.
      const filters = this.$store.catalogUi.figurenFilters;
      filters.suche = '';
      filters.typ = '';
      filters.vorschlaege = '';
      filters.ohneRand = '';
      filters.kapitelId = kapitelId;
      filters.seiteId = '';
      const mark = markJumpFilter('figurenFilters', this.$store.catalogUi);
      const opened = await openCardWith(CARD_REQUEST.FIGUREN_TAB, 'liste',
        () => openOrClaim(this, 'showFiguresCard', () => this.toggleFiguresCard({ skipCardScroll: true })));
      if (jumpFailed(this, 'showFiguresCard', opened, mark)) return;
      this.$store.catalogUi.selectedFigurId = fid;
      await this.$nextTick();
      // Nur eine sichtbare Zeile: bis der Reiterwechsel gerendert ist, steht die
      // Zeile in der ausgeblendeten Liste (offsetParent null, Position 0).
      scrollToWhenReady(() => {
        const el = document.querySelector(`[data-figid="${fid}"]`);
        return el?.offsetParent ? el : null;
      });
    } finally {
      this._endNavigation();
    }
  },

  // Figuren-Karte auf dem Reiter «Präsenz» (Verweis aus dem Erzählprofil).
  openFigurenPraesenz() {
    return openCardWith(CARD_REQUEST.FIGUREN_TAB, 'praesenz',
      () => openOrClaim(this, 'showFiguresCard', () => this.toggleFiguresCard()));
  },

  async openOrtById(ortId) {
    return this._openOrtInListe(ortId, '');
  },

  async openOrtMitKapitel(ortId, chapterId) {
    return this._openOrtInListe(ortId, chapterId ?? '');
  },

  // Schauplatz in der Liste aufklappen und hinscrollen (nur sie zeigt die gewählte
  // Zeile). Erst alle Filter nullen: ein stehender schnitte das Ziel aus der Liste.
  async _openOrtInListe(ortId, kapitelId) {
    this._beginNavigation();
    try {
      const oid = _coerceId(ortId);
      const f = this.$store.catalogUi.orteFilters;
      for (const k of Object.keys(f)) f[k] = '';
      f.kapitelId = kapitelId;
      const mark = markJumpFilter('orteFilters', this.$store.catalogUi);
      const opened = await openCardWith(CARD_REQUEST.ORTE_TAB, 'list',
        () => openOrClaim(this, 'showOrteCard', () => this.toggleOrteCard({ skipCardScroll: true })));
      if (jumpFailed(this, 'showOrteCard', opened, mark)) return;
      this.$store.catalogUi.selectedOrtId = oid;
      await this.$nextTick();
      scrollToWhenReady(`[data-ortid="${oid}"]`);
    } finally {
      this._endNavigation();
    }
  },

  async openWerkstattDraftById(draftId) {
    this._beginNavigation();
    try {
      await openOrClaim(this, 'showFigurWerkstattCard', () => this.toggleFigurWerkstattCard());
      // Sub übernimmt Draft-Wechsel via figur-werkstatt:select. Drafts evtl.
      // noch nicht geladen → Sub parkt _pendingDraftId und löst nach loadDrafts.
      window.dispatchEvent(new CustomEvent(EVT.FIGUR_WERKSTATT_SELECT, {
        detail: { draftId },
      }));
      this.$store.nav.werkstattDraftId = draftId;
    } finally {
      this._endNavigation();
    }
  },

  // Cross-Feature: aus dem Plot-Board (Beat-Motiv-Badge) in die Motiv-Werkstatt
  // springen und dort das Motiv auswählen. Die Motiv-Karte hört `motiv:select`
  // und parkt die ID, falls das Board noch nicht geladen ist.
  async openMotifById(motifId) {
    this._beginNavigation();
    try {
      const mid = _coerceId(motifId);
      // Spiegel zuerst aufs Ziel: die Adresse entsteht vor der Auswahl in der
      // Karte und zeigte sonst auf das zuletzt gewählte Motiv (eigener Schritt).
      this.$store.nav.motivId = mid;
      // Ein Motiv zeigen nur Konstellation und Gliederung.
      const tab = this.$store.nav.cardTab?.[CARD_REQUEST.MOTIV_TAB];
      await openCardWith(CARD_REQUEST.MOTIV_TAB, tab === 'outline' ? tab : 'graph',
        () => openOrClaim(this, 'showMotivCard', () => this.toggleMotivCard()));
      window.dispatchEvent(new CustomEvent(EVT.MOTIV_SELECT, {
        detail: { motifId: mid },
      }));
    } finally {
      this._endNavigation();
    }
  },

  // Cross-Feature: aus der Figuren-Werkstatt ins Plot-Board springen, gefiltert auf
  // die Beats dieser Werkstatt-Figur. Die Plot-Karte hört `plot:filter-draft-figure`
  // und parkt das Ziel, falls das Board noch nicht geladen ist.
  async openPlotForDraftFigure(draftId) {
    this._beginNavigation();
    try {
      await openCardWith(CARD_REQUEST.PLOT_TAB, 'board',
        () => openOrClaim(this, 'showPlotCard', () => this.togglePlotCard()));
      window.dispatchEvent(new CustomEvent(EVT.PLOT_FILTER_DRAFT_FIGURE, {
        detail: { draftId },
      }));
    } finally {
      this._endNavigation();
    }
  },

  async openSzeneById(szeneId) {
    this._beginNavigation();
    try {
      const sid = _coerceId(szeneId);
      this.$store.catalogUi.szenenFilters.suche = '';
      this.$store.catalogUi.szenenFilters.wertung = '';
      this.$store.catalogUi.szenenFilters.figurId = '';
      this.$store.catalogUi.szenenFilters.kapitelId = '';
      this.$store.catalogUi.szenenFilters.seiteId = '';
      this.$store.catalogUi.szenenFilters.ortId = '';
      const mark = markJumpFilter('szenenFilters', this.$store.catalogUi);
      const opened = await openCardWith(CARD_REQUEST.SZENEN_TAB, 'list',
        () => openOrClaim(this, 'showSzenenCard', () => this.toggleSzenenCard({ skipCardScroll: true })));
      if (jumpFailed(this, 'showSzenenCard', opened, mark)) return;
      this.$store.catalogUi.selectedSzeneId = sid;
      await this.$nextTick();
      scrollToWhenReady(`[data-szeneid="${sid}"]`);
    } finally {
      this._endNavigation();
    }
  },

  // Ereignis-Filter setzen: erst ALLE nullen, dann `patch` anwenden.
  // Ein Einstieg in die Ereignisse-Karte kommt immer mit einer Absicht („dieses
  // Ereignis", „dieses Kapitel", „diese Figur") — ein stehender Filter aus einem
  // frueheren Besuch schneidet das Ziel aus `filteredEreignisse()`, die Zeile
  // wird nie gerendert und der Sprung endet sichtbar im Nichts. Genau darum ist
  // das ein Helper und keine Liste von Zuweisungen je Einstieg: die drei
  // Einstiege hatten drei verschiedene Teilmengen genullt.
  _setEreignisseFilter(patch = {}) {
    const f = this.$store.catalogUi.ereignisseFilters;
    f.figurId = ''; f.kapitelId = ''; f.seiteId = ''; f.typ = ''; f.subtyp = ''; f.suche = ''; f.jahrVon = ''; f.jahrBis = '';
    Object.assign(f, patch);
    return markJumpFilter('ereignisseFilters', this.$store.catalogUi);
  },

  // Einzelnes Ereignis oeffnen (Palette-Treffer, Deep-Link `#…/ereignis/<id>`).
  async openEreignisById(ereignisId) {
    this._beginNavigation();
    try {
      const eid = _coerceId(ereignisId);
      const mark = this._setEreignisseFilter();
      const opened = await openOrClaim(this, 'showEreignisseCard', () => this.toggleEreignisseCard({ skipCardScroll: true }));
      if (jumpFailed(this, 'showEreignisseCard', opened, mark)) return;
      this.$store.catalogUi.selectedEreignisId = eid;
      await this.$nextTick();
      scrollToWhenReady(`[data-event-id="${eid}"]`);
    } finally {
      this._endNavigation();
    }
  },

  async openEreignisseMitFigur(figurId) {
    this._beginNavigation();
    try {
      const opened = await openOrClaim(this, 'showEreignisseCard', () => this.toggleEreignisseCard());
      if (jumpFailed(this, 'showEreignisseCard', opened, null)) return;
      this.$store.catalogUi.selectedEreignisId = null; // die Adresse meint jetzt die Liste
      this._setEreignisseFilter({ figurId });
    } finally {
      this._endNavigation();
    }
  },

  // Löst Kapitel+Seite (Namen) zu einem Page-Objekt auf. Mehrdeutigkeit in
  // dieser Reihenfolge: Kapitel exakt → exakte Seite → Teilstring-Seite →
  // erste Kapitelseite; ohne Kapitel: globaler Seiten-Fallback.
  _resolvePage(kapitel, seite) {
    const kName = Array.isArray(kapitel) ? kapitel[0] : kapitel;
    if (!kName && !seite) return null;
    const chapters = (this.$store.nav.tree || []).filter(t => isChapterItem(t));
    const sLower = seite ? String(seite).toLowerCase() : '';
    if (!kName) {
      return this.$store.nav.pages.find(p => p.name === seite)
        || this.$store.nav.pages.find(p => p.name.toLowerCase() === sLower)
        || null;
    }
    const chapter = chapters.find(c => c.name === kName);
    const pages = chapter?.pages || [];
    if (!pages.length) return null;
    if (seite) {
      const exact = pages.find(p => p.name === seite)
        || pages.find(p => p.name.toLowerCase() === sLower);
      if (exact) return exact;
      const sub = pages.find(p => {
        const n = p.name.toLowerCase();
        return n && (n.includes(sLower) || sLower.includes(n));
      });
      if (sub) return sub;
    }
    return pages[0];
  },

  gotoStelle(kapitel, seite) {
    const page = this._resolvePage(kapitel, seite);
    if (page) this.selectPage(page);
  },

  // `snippet`: Textstelle, an die gesprungen wird (Fundstellen aus Suche,
  // Motiven, Figurenbogen, Plot, Buchlandkarte) — sonst landete der Sprung in
  // einem langen Abschnitt immer an dessen Anfang. Markierung + Scroll in
  // book/passage-highlight.js; ohne Treffer bleibt es beim Abschnittsanfang.
  // `loose`: Snippet aus Wortschatz-Token (passage-highlight.js#snippetPattern).
  // `exact`: wörtliches Zitat, ganz oder gar nicht (shared/text-search/quotes.js).
  async gotoPageById(pageId, { snippet = '', loose = false, exact = false } = {}) {
    if (!pageId) return;
    const page = this.$store.nav.pages.find(p => String(p.id) === String(pageId));
    if (!page) return;
    // Mit Fundstelle scrollt nur die Markierung (zur Textstelle, die Karte
    // kommt dabei mit ins Bild); findet sie die Stelle nicht, springt sie
    // ersatzweise an den Anfang des Abschnitts — aber nur, solange der User
    // seit dem Sprung nichts selbst getan hat: der Fehlschlag steht erst nach
    // den Ladeschritten von selectPage fest (Sekunden), und ein Hochscrollen
    // dann risse ihn aus dem Text, den er inzwischen liest.
    let userMoved = false;
    const onUser = () => { userMoved = true; };
    const USER_EVENTS = ['wheel', 'touchmove', 'pointerdown', 'keydown'];
    if (snippet) for (const t of USER_EVENTS) window.addEventListener(t, onUser, { capture: true, passive: true });
    const stopWatch = () => { for (const t of USER_EVENTS) window.removeEventListener(t, onUser, { capture: true }); };
    try {
      await this.selectPage(page, { skipCardScroll: !!snippet });
    } catch (e) { stopWatch(); throw e; }
    if (snippet && String(this.currentPage?.id) === String(page.id)) {
      highlightOccurrenceOnPage(snippet, {
        pageId: page.id,
        loose,
        exact,
        onHit: stopWatch,
        onMiss: () => { stopWatch(); if (!userMoved) this._scrollToEditorCard(); },
      });
    } else stopWatch();
  },

  // Erster Abschnitt im Teilbaum: ein Kapitel, das nur Unterkapitel trägt,
  // springt in deren ersten Abschnitt statt ins Leere.
  gotoChapterById(chapterId) {
    if (!chapterId) return;
    const first = firstPageInChapter(this.$store.nav.tree, chapterId);
    if (first) this.selectPage(first);
  },

  // Zusammengesetzte Navigationen (z.B. openFigurById → toggleFiguresCard
  // → loadFiguren) erzeugen sonst mehrere History-Einträge. Mit diesem
  // Wrapper werden Zwischen-States unterdrückt, am Ende genau einmal gepusht.
  // Innerhalb von `_applyHash` (oder einer zweiten Klammer) hält deren Sperre
  // weiter: erst die letzte schreibt die URL.
  _beginNavigation() {
    lockHash(this);
  },
  _endNavigation() {
    unlockHash(this);
    if (this._applyingHash) return;
    this._writeHash(this._computeHash());
  },
};
