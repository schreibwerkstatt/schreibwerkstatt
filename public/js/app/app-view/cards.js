// Teil von appViewMethods (siehe Facade app-view.js).
import { EVT, EXCLUSIVE_CARDS, _toggleCardGeneric, _withCardTransition, endViewSwitch, fetchJson, generatedToggles, getLastPageId, settleUnsaved, startViewSwitch, unsavedBlocks } from './_shared.js';
import { openCardWith, CARD_REQUEST } from '../../cards/card-request.js';
import { claimNav, openOrClaim, watchNav } from '../nav-intent.js';
import { asidePartial, flushAsideRestore, offerAsideRestore, readAside } from '../page-view-memory.js';
import { isViewSwitchActive } from '../view-switch.js';

export const cardsMethods = {

  // Schliesst die anderen Hauptkarten (nicht Tree – der bleibt immer aktiv).
  // Bewertung, Figuren, Entwicklung und Buch-Chat sind exklusiv.
  // Beim Öffnen einer Buchkarte wird auch die offene Seite geschlossen.
  // Scroll-zur-Karte gehört NICHT hierher: zum Zeitpunkt dieses Aufrufs ist
  // das Ziel-Partial bei Cold-Open meist noch leer (Selector findet nichts).
  // Caller scrollt explizit via `_scrollToCardByKey(key)` nach `await _ensurePartial`
  // + Flag-Set.
  // `resetPage: false` schliesst nur die Kartenflags, ohne den Seiten-State
  // abzuräumen. Einziger Anwendungsfall: `selectPage` re-assertet die
  // Exklusivität nach seinen Partial-Awaits — dort ist `resetPage()` bereits
  // gelaufen und würde die halb aufgebaute Editor-Session wieder abbauen.
  _closeOtherMainCards(keep, { resetPage = true, keepView = false } = {}) {
    for (const c of EXCLUSIVE_CARDS) {
      if (keep !== c.key) this[c.flag] = false;
    }
    this.ablagePanelOpen = false; // klappt zu wie ein Menü (ablage/ablage-panel.js)
    if (resetPage) this.resetPage({ keepView });
  },


  // Close-Button einer Hauptkarte (das `x` im Karten-Header). SSoT für alle
  // solchen Buttons — NICHT `toggleXxxCard()` verdrahten: Karten mit
  // `onReclick: 'refresh'` deuten den zweiten Aufruf als Neuladen, das `x`
  // würde dort nur die Liste refreshen und die Karte offen stehen lassen.
  // Nach dem Schliessen bleibt keine leere Spalte zurück, sondern die
  // Buchübersicht (ohne letzte Seite zu restaurieren — der User wollte die
  // Karte weg, nicht in den Editor).
  async closeCard(key) {
    const entry = EXCLUSIVE_CARDS.find(c => c.key === key);
    if (!entry || !this[entry.flag]) return;
    claimNav(this);
    if (unsavedBlocks() && !(await settleUnsaved())) return;
    // Indikator bis die Übersicht steht (deren Partial ist evtl. noch kalt).
    const sw = await startViewSwitch(['bookoverview']);
    try {
      await _withCardTransition(this, () => { this[entry.flag] = false; });
      await this._maybeOpenBookOverview({ restoreLastPage: false });
    } finally {
      endViewSwitch(sw);
    }
  },

  // Palette «Alles schliessen»: zurück auf die Buchübersicht.
  async closeAllCards() {
    claimNav(this);
    if (unsavedBlocks() && !(await settleUnsaved())) return;
    this._closeOtherMainCards(null);
    await this._maybeOpenBookOverview({ restoreLastPage: false });
  },

  // Sprung in eine exklusive Hauptkarte ohne Toggle (Indikator-Sprünge):
  // `beforeShow` läuft nach dem Partial-Load und vor dem Sichtbar-Schalten
  // (Filter-Events, die der Lifecycle-Load beim Öffnen schon lesen soll).
  async _jumpToMainCard(key, partial, beforeShow = null) {
    const entry = EXCLUSIVE_CARDS.find(c => c.key === key);
    if (!entry) return;
    const current = claimNav(this);
    if (!this[entry.flag] && unsavedBlocks() && !(await settleUnsaved())) return;
    const sw = await startViewSwitch([partial]);
    try {
      if (!(await this._ensurePartial(partial)) || !current()) return;
      beforeShow?.();
      if (!this[entry.flag]) {
        this._closeOtherMainCards(key);
        this[entry.flag] = true;
      }
      this._scrollToCardByKey(key);
    } finally {
      endViewSwitch(sw);
    }
  },


  // Sprung Overview-Rückblick-Heatmap → Tagebuch-Rückblick-Karte mit
  // vorausgewähltem Zeitraum (kein Auto-Run). `$store.nav.pendingRueckblickZeitraum`
  // hält den Wert, bis die Karte ihn beim Öffnen (rueckblickOnOpen) bzw. beim
  // Re-Klick (rueckblickOnRefresh, onReclick 'refresh') übernimmt. Scroll-to +
  // Partial-Load erledigt der generische Toggle-Pfad.
  openRueckblickFor(zeitraum) {
    if (!zeitraum) return;
    this.$store.nav.pendingRueckblickZeitraum = zeitraum;
    // Der zuletzt gezeigte Rückblick ist nicht das Ziel: ohne das stünde er kurz
    // in der Adresse und als eigener Schritt im Verlauf.
    if (!this.showTagebuchRueckblickCard) this.$store.nav.rueckblickEntryId = null;
    this.toggleTagebuchRueckblickCard();
  },


  // Root-Trigger (Welcome-CTA + Buchwahl-Combobox-Footer "+ Neues Buch") → das
  // Buch-Erstellungs-Modal. Der Dialog ist eine eigene Karte (bookCreateCard) und
  // hört auf `book-create:open`; State/Logik leben dort, nicht am Root.
  openCreateBook() {
    window.dispatchEvent(new CustomEvent(EVT.BOOK_CREATE_OPEN));
  },


  // Karten-Toggles für alle Hauptkarten werden aus EXCLUSIVE_CARDS generiert
  // (siehe `_toggleCardGeneric` + `generatedToggles` oben). Hier nur die
  // Bespoke-Toggles, die nicht ins Schema passen:
  // - `_maybeOpenBookOverview` (Default-Landing)
  // - `toggleIdeenCard`/`toggleChatCard` (Mutex im Slot neben Editor)
  // `toggleKapitelReviewCard` lebt in book/kapitel-review.js (eigene Logik).

  // Default-Landing: öffnet Übersicht, wenn Buch gewählt ist und keine andere
  // Hauptkarte/Editor aktiv. Wird beim Buchwechsel + bei `#book/:id`-Deeplink
  // ohne View aufgerufen.
  async _maybeOpenBookOverview({ restoreLastPage = true } = {}) {
    const bookId = this.$store.nav.selectedBookId;
    if (!bookId) return;
    if (this.showEditorCard) return;
    const anyOpen = EXCLUSIVE_CARDS.some(c => this[c.flag]);
    if (anyOpen) return;
    // Re-Entry-Guard (kurzlebig, nur hier gelesen): ein Buchwechsel triggert
    // ZWEI Landing-Pfade — `resetView()` aus der Buchwahl-Combobox
    // (restoreLastPage:false) und den `selectedBookId`-$watch
    // (restoreLastPage:true). Beide prüfen die Exklusivität, bevor sie awaiten;
    // ohne Dedupe entscheidet allein die Netz-Latenz, wer zuerst fertig wird —
    // hängt einer der Awaits (Verbindungsverlust), laufen beide durch und
    // öffnen Übersicht UND letzte Seite gleichzeitig. Erster Aufrufer gewinnt
    // (= Übersicht beim Combobox-Wechsel). Ein Aufruf für ein ANDERES Buch darf
    // durch — der ältere fällt am Re-Check nach dem await raus.
    if (this._bookOverviewLandingBookId != null
        && String(this._bookOverviewLandingBookId) === String(bookId)) return;
    this._bookOverviewLandingBookId = bookId;
    try {
      // Letzte Seite restaurieren, falls vorhanden und im aktuellen Buch noch
      // existiert. Bei explizitem Home-Klick (resetView) übersprungen.
      // Bewusst NUR der lokale Merker, kein Server-Rueckfall: die letzte Seite
      // ist eine Bequemlichkeit dieses Geraets. Serverseitig beantwortet waere
      // sie ein Sprung in den Editor auf einer Seite, die man hier nie geoeffnet
      // hat — auf einem neuen Geraet ist die Uebersicht die richtige Landung.
      // (Das BUCH ist die andere Frage und kommt sehr wohl vom Server, siehe
      // book/tree/load.js#pickStartBook.)
      if (restoreLastPage) {
        const lastId = getLastPageId(this.$store.session.currentUser?.email, bookId);
        if (lastId && Array.isArray(this.$store.nav.pages) && this.$store.nav.pages.length) {
          const page = this.$store.nav.pages.find(p => p.id === lastId);
          if (page) {
            await this.selectPage(page);
            // Editor nicht ladbar: weiter zur Übersicht statt leerer Fläche.
            if (this.showEditorCard || isViewSwitchActive()) return;
          }
        }
      }
      const ok = await this._ensurePartial('bookoverview');
      // Nach dem await erneut prüfen: der Partial-Load ist ein Netz-Fetch und
      // kann bei schlechter Verbindung sekundenlang hängen. In dieser Zeit kann
      // der User eine Seite geöffnet oder eine andere Karte aufgeschlagen haben
      // (oder das Buch gewechselt) — die Übersicht darf dann nicht mehr blind
      // darüber aufgehen. Ohne Partial (Fetch fehlgeschlagen) gar nicht öffnen,
      // sonst steht eine leere Karten-Hülle da.
      if (!ok) return;
      if (String(this.$store.nav.selectedBookId) !== String(bookId)) return;
      if (this.showEditorCard) return;
      if (EXCLUSIVE_CARDS.some(c => this[c.flag])) return;
      this.showBookOverviewCard = true;
    } finally {
      if (String(this._bookOverviewLandingBookId) === String(bookId)) {
        this._bookOverviewLandingBookId = null;
      }
    }
  },


  // Leiste neben Editor bzw. Kapitelbewertung belegen ('chat' | 'ideen' |
  // 'reference' | 'ablage' | 'kontinuitaet' | 'peek' | null). Der Mutex steckt im Feld selbst (`asideSlot`); hier
  // nur, was beim Verlassen des Seiten-Chats passiert: er verbirgt die
  // Lektorat-Befunde, solange er offen ist (Snapshot in chat-card.js#onShow),
  // und gibt sie beim Gehen zurück — egal, welche Leiste ihn ablöst.
  _setAside(slot) {
    if (this.asideSlot === 'chat' && slot !== 'chat'
        && this._checkDoneBeforeChat && this.lektoratFindings?.length > 0) {
      this.checkDone = true;
      this._checkDoneBeforeChat = false;
    }
    this._asideSeq = (this._asideSeq || 0) + 1;
    // Die Ablage ist ein kurzer Griff zur Seite: was sie verdrängt, kommt beim
    // Schliessen zurück (`closeAside`). Jeder andere Wechsel ist eine neue Wahl.
    if (slot !== 'ablage') this._asideUnderAblage = null;
    else if (this.asideSlot !== 'ablage') {
      this._asideUnderAblage = this.asideSlot && { ...readAside(this.asideSlot), pageId: this.currentPage?.id };
    }
    // «Kurz gross» gilt, solange eine Leiste offen ist, auch beim Wechsel zwischen zweien.
    if (!slot || !this.asideSlot) this.asideZoom = false;
    if (slot) this.asideRecent = [...new Set([slot, this.asideSlot, ...this.asideRecent])].filter(Boolean).slice(0, 3);
    this.asideSlot = slot;
  },

  // Leiste öffnen, sobald ihr Partial da ist. false = nicht ladbar, oder der User
  // hat inzwischen eine andere Leiste oder Ansicht gewählt.
  async _openAside(slot, prepare = null) {
    const nr = this._asideSeq = (this._asideSeq || 0) + 1;
    const still = watchNav(this);
    if (!(await this._ensurePartial(asidePartial(slot)))) return false;
    if (nr !== this._asideSeq || !still()) return false;
    prepare?.();
    this._setAside(slot);
    return true;
  },

  // Schliessen-× der Leisten neben dem Editor: ein Weg für alle, kein Toggle
  // (DESIGN.md «Karten»). Hat die Ablage eine andere Leiste verdrängt, steht die
  // danach wieder da wie vorher, ohne den Fokus zu nehmen.
  closeAside() {
    const under = this.showAblageCard ? this._asideUnderAblage : null;
    if (!under || under.pageId !== this.currentPage?.id || !this.canOpenPageAside(under.slot)) {
      this._setAside(null);
      return;
    }
    offerAsideRestore(under.pageId, under);
    this._setAside(under.slot);
    this.$nextTick(() => flushAsideRestore());
  },

  // Seiten-Ideen: lebt parallel zum Editor wie Seiten-Chat, in derselben Leiste.
  async toggleIdeenCard() {
    if (this.showIdeenCard && this.ideenScope === 'page') {
      this._setAside(null);
      return;
    }
    if (!this.currentPage) return;
    await this._openAside('ideen', () => { this.ideenScope = 'page'; this.ideenChapterId = null; });
  },

  // „Ähnliche Stellen zu dieser Figur/Szene/Seite" (semantische Suche): öffnet
  // die Such-Karte und stösst dort die Entity-Ähnlichkeitssuche an. Von den
  // Entity-Karten (Figuren/Szenen) via `$app.findSimilar(...)` gerufen. No-op,
  // wenn das Embedding-Backend nicht konfiguriert ist.
  async findSimilar(kind, id, label) {
    if (!this.$store.config?.semanticSearchEnabled) return;
    await openOrClaim(this, 'showSearchCard', () => this.toggleSearchCard());
    await this.$nextTick();
    window.dispatchEvent(new CustomEvent(EVT.SEARCH_SIMILAR, { detail: { kind, id, label: label || '' } }));
  },

  // Suchkarte mit fertiger Anfrage öffnen (Palette: «Alle Treffer in der Suche» =
  // Volltext, «… sinngemäss suchen» = mode 'semantic'). Die Karte übernimmt Anfrage +
  // Arten und sucht im aktuellen Buch.
  async openSearchWithQuery(q, kinds, mode = 'fts') {
    await openOrClaim(this, 'showSearchCard', () => this.toggleSearchCard());
    await this.$nextTick();
    window.dispatchEvent(new CustomEvent(EVT.SEARCH_QUERY, { detail: { q, kinds, mode } }));
  },

  // Kapitel-Ideen: lebt parallel zur Kapitelreview-Karte (gleicher Slot wie
  // Page-Modus). Kein _closeOtherMainCards — Kapitelreview bleibt offen.
  async toggleChapterIdeenCard(chapterId) {
    const cid = parseInt(chapterId, 10);
    if (!cid) return;
    if (this.showIdeenCard && this.ideenScope === 'chapter' && this.ideenChapterId === cid) {
      this._setAside(null);
      return;
    }
    await this._openAside('ideen', () => { this.ideenScope = 'chapter'; this.ideenChapterId = cid; });
  },

  // Sprung von einem Seiten-Indikator (Sidebar/Editor) in die Recherche-Karte,
  // vorgefiltert auf die verknüpften Schnipsel dieser Seite. Recherche ist eine
  // exklusive Hauptkarte → öffnen schliesst den Editor (anders als Ideen-Slot).
  async openRechercheForPage(pageId) {
    const pid = parseInt(pageId ?? this.currentPage?.id, 10);
    if (!pid) return;
    // Filter-Event VOR dem Sichtbar-Schalten: bei frischem Öffnen liest der
    // Lifecycle-Load (rising edge) den schon gesetzten Filter → ein Fetch.
    await this._jumpToMainCard('recherche', 'recherche', () =>
      window.dispatchEvent(new CustomEvent(EVT.RECHERCHE_FILTER_PAGE, { detail: { pageId: pid } })));
  },

  // Sprung vom Kapitel-Indikator im Pagetree: Recherche-Karte öffnen und auf die
  // mit diesem Kapitel verknüpften Schnipsel filtern (analog openRechercheForPage).
  async openRechercheForChapter(chapterId) {
    const cid = parseInt(chapterId, 10);
    if (!cid) return;
    await this._jumpToMainCard('recherche', 'recherche', () =>
      window.dispatchEvent(new CustomEvent(EVT.RECHERCHE_FILTER_CHAPTER, { detail: { chapterId: cid } })));
  },

  // Sprung vom Plot-Indikator (Editor-Action-Menü + Kapitelansicht): Plot-
  // Werkstatt öffnen. Das Board ist buchweit (kein Seiten-/Kapitel-Filter) →
  // reines Öffnen, kein Toggle.
  async openPlotBoard() {
    await this._jumpToMainCard('plot', 'plot');
  },

  // Sprung vom Ideen-Indikator im Pagetree: Seite öffnen (Page-Ideen sitzen im
  // Editor-Slot) und die Ideen-Karte aufklappen. Kein Toggle — ist sie schon
  // offen, bleibt sie offen.
  async openIdeenForPage(pageId) {
    const pid = parseInt(pageId, 10);
    if (!pid) return;
    if (this.currentPage?.id !== pid) {
      const page = (this.$store.nav.pages || []).find(p => p.id === pid);
      if (!page) return;
      await this.selectPage(page);
      if (this.currentPage?.id !== pid) return; // Wechsel abgelehnt (offene Eingaben)
    }
    if (!(this.showIdeenCard && this.ideenScope === 'page')) {
      await this.toggleIdeenCard();
    }
  },

  // Gegenstueck am Kapitel-Indikator im Pagetree: Kapitel-Ideen sitzen neben
  // der Kapitelbewertung, also erst die Karte auf das Kapitel stellen, dann den
  // Ideen-Slot im Kapitel-Modus öffnen. Kein Toggle — ein zweiter Klick auf die
  // Plakette schliesst nichts.
  async openIdeenForChapter(chapterId) {
    const cid = parseInt(chapterId, 10);
    if (!cid) return;
    this.kapitelReviewChapterId = String(cid);
    if (!this.showKapitelReviewCard) await this.toggleKapitelReviewCard();
    else { claimNav(this); this._closeOtherMainCards('kapitelReview'); }
    if (!this.showKapitelReviewCard) return; // Wechsel abgelehnt (offene Eingaben)
    if (!(this.showIdeenCard && this.ideenScope === 'chapter' && this.ideenChapterId === cid)) {
      await this.toggleChapterIdeenCard(cid);
    }
  },

  // Seiten-Chat: lebt neben dem Editor, schließt NICHT den Editor. Toggle
  // merkt sich checkDone-Snapshot (Chat soll Findings temporär verbergen).
  // checkDoneBeforeChat wird in chat-card.js beim onShow gesetzt.
  // Teilt die Leiste mit Ideen und Referenz (`_setAside`).
  async toggleChatCard() {
    if (this.showChatCard) {
      this._setAside(null);
      return;
    }
    if (!this.currentPage) return false;
    if (!(await this._openAside('chat'))) return false;
    this.logAuditEvent?.('chatOpened', { book: this.$store.nav.selectedBookId, page: this.currentPage.id });
  },

  // Frage in ein neues Gespräch des Abschnitts-Chats legen (Eingabefeld, nicht
  // gesendet): der Autor ergänzt meist eine eigene Idee. Öffnet die Karte, falls zu.
  openPageChatDraft(text) {
    if (!text || !this.currentPage) return;
    return openCardWith(CARD_REQUEST.PAGE_CHAT_DRAFT, text,
      () => (this.showChatCard ? null : this.toggleChatCard()));
  },

  // Dasselbe für den Buch-Chat (Übersicht → «Nächste Schritte»).
  openBookChatDraft(text) {
    if (!text || !this.$store.nav.selectedBookId) return;
    return openCardWith(CARD_REQUEST.BOOK_CHAT_DRAFT, text,
      () => openOrClaim(this, 'showBookChatCard', () => this.toggleBookChatCard()));
  },

  // «Im Chat besprechen» an Szene, Stilanalyse oder Fazit des Lektorats
  // (Knöpfe aus editor/lektorat-analysis.js, Klick am x-html-Container delegiert).
  onLektoratAnalysisClick(e) {
    const btn = e.target.closest?.('[data-chat-discuss]');
    if (!btn) return;
    const { chatDiscuss: kind, text, titel } = btn.dataset;
    const key = { szene: 'chat.discuss.szene', stil: 'chat.discuss.stil', fazit: 'chat.discuss.fazit' }[kind];
    if (!key || !text) return;
    return this.openPageChatDraft(this.t(key, { titel: titel || '', text }));
  },

  // Referenz-Slot: read-only Begleitpanel (Plan/Figuren/Orte/Szenen/
  // Ereignisse/Recherche/Quellen/Verwandt), teilt die Leiste mit Seiten-Chat + Ideen.
  // Kein currentPage-Zwang — der Buch-Scope funktioniert auch ohne offene Seite;
  // erreichbar ist der Toggle ohnehin nur aus der Editor-Toolbar.
  async toggleReferenceCard() {
    if (this.showReferenceCard) {
      this._setAside(null);
      return;
    }
    return this._openAside('reference');
  },

  // Ablage-Slot (docs/ablage.md): abgelegte Passagen des Buchs, «Einfügen» setzt
  // eine an der Cursor-Position des Notebook-Editors ein. Teilt die Leiste mit
  // Seiten-Chat, Ideen und Referenz und gibt sie beim Schliessen zurück.
  async toggleAblageCard() {
    if (this.showAblageCard) {
      this.closeAside();
      return;
    }
    return this._openAside('ablage');
  },

  // Kontinuitäts-Slot: offene Befunde des Abschnitts (book/kontinuitaet-aside.js).
  // Die Hauptkarte mit allen Befunden ist toggleKontinuitaetCard.
  async toggleKontinuitaetAsideCard() {
    if (this.showKontinuitaetAsideCard) {
      this._setAside(null);
      return;
    }
    if (!this.currentPage) return;
    return this._openAside('kontinuitaet');
  },

  // «Abschnitt daneben»: ein zweiter Abschnitt zum Lesen neben dem Text
  // (cards/section-peek-card.js). Bleibt beim Abschnittswechsel stehen.
  async toggleSectionPeekCard() {
    if (this.showSectionPeekCard) {
      this._setAside(null);
      return;
    }
    if (!this.currentPage) return;
    return this._openAside('peek');
  },

  // Bestimmten Abschnitt daneben zeigen (Seitenbaum-Menü, Palette). Der Fokus
  // geht in die Leiste, damit Blättern und Tauschen gleich per Taste gehen.
  async openSectionPeek(pageId) {
    if (!this.canOpenPageAside('peek')) return;
    await openCardWith(CARD_REQUEST.SECTION_PEEK, String(pageId),
      this.showSectionPeekCard ? null : () => this.toggleSectionPeekCard());
    this.focusPageAside('peek');
  },

  // Seitenwechsel: Seiten-Chat resetten (Chat ist pro Seite).
  resetChat() {
    window.dispatchEvent(new CustomEvent(EVT.CHAT_RESET));
  },

  resetBookChat() {
    window.dispatchEvent(new CustomEvent(EVT.BOOK_CHAT_RESET));
  },
};
