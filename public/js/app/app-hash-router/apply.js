// Teil von appHashRouterMethods (siehe Facade app-hash-router.js).
// Lese-Richtung: URL → State. Parst den Hash und stellt den beschriebenen
// Zustand her.
//
// `_applyHash` setzt `_inHashApply` + `_applyingHash`, damit waehrend der
// Anwendung getriggerte Watcher keinen Rueck-Schreibzyklus starten.
import { EVT } from '../../events.js';
import { ADMIN_CARDS, EXCLUSIVE_CARDS } from '../../cards/feature-registry.js';
import { openCardWith, CARD_REQUEST, URL_TABS } from '../../cards/card-request.js';
import { FIGUREN_TABS } from '../../graph/constants.js';
import { openShareLinkCommentsByToken } from '../../cards/share-link-comments.js';

// Hash-Views, deren Anwendung mechanisch identisch ist: „Karte oeffnen, falls sie
// nicht offen ist". Nur die Zuordnung Hash-Name → Registry-Key steht hier; Flag und
// Toggle-Methode kommen aus EXCLUSIVE_CARDS (SSoT) — sie werden bewusst NICHT
// zusaetzlich aufgelistet, sonst driftet diese Datei gegen die Registry.
// Views mit Eigenlogik (Argument, Store-Spiegel, Event, Scroll-bei-offen) bleiben
// als eigener `case` im switch stehen.
const SIMPLE_HASH_VIEWS = {
  // 'ereignisse' fehlt hier bewusst: die Karte kennt seit dem Einzel-Permalink
  // (`ereignis/<id>`) einen Auswahl-Zustand und braucht darum denselben
  // Zwei-Fall-Zweig wie szenen/orte — Liste ohne Argument nullt die Auswahl.
  'kontinuitaet': 'kontinuitaet',
  'erzaehlprofil':'erzaehlprofil',
  'bewertung':    'bookReview',
  'chat':         'bookChat',
  'uebersicht':   'bookOverview',
  'stats':        'bookStats',
  'stil':         'stil',
  'fehler':       'fehlerHeatmap',
  'redundanz':    'buchlandkarte',
  'landkarte':    'buchlandkarte',
  'buchverlauf':  'buchlandkarte',
  'wortschatz':   'wortschatz',
  'struktur':     'struktur',
  'titel':        'titelwerkstatt',
  'einstellungen':'bookSettings',
  'finetune':     'finetuneExport',
  'fassungen':    'snapshots',
  'export':       'export',
  'pdf':          'pdfExport',
  'epub':         'epubExport',
  'docx':         'docxExport',
  'organize':     'bookOrganizer',
  'bucheditor':   'bookEditor',
  'share':        'shareLinks',
  'einreichungen':'submissions',
  'druckreife':   'druckreife',
};

// Hash-Views, die denselben Karten-Key mit einem anderen Tab oeffnen: der Tab
// (Root-Feld → Wert) wird vor dem Oeffnen gesetzt.
const HASH_VIEW_TABS = {
  'landkarte': ['buchlandkarteTab', 'map'],
  'redundanz': ['buchlandkarteTab', 'redundanz'],
  'buchverlauf': ['buchlandkarteTab', 'matrix'],
};

// Einzel-Permalinks der Katalog-Karten: `open` öffnet Karte + Zeile, `load` holt
// die Liste, `list` ist ihr Schlüssel im Katalog-Store, `row` die Listenzeile.
const ENTRY_HASH = {
  figur:    { open: 'openFigurById', load: 'loadFiguren', list: 'figuren', selected: 'selectedFigurId', flag: 'showFiguresCard', row: 'data-figid' },
  ort:      { open: 'openOrtById', load: 'loadOrte', list: 'orte', selected: 'selectedOrtId', flag: 'showOrteCard', row: 'data-ortid' },
  song:     { open: 'openSongById', load: 'loadSongs', list: 'songs', selected: 'selectedSongId', flag: 'showSongsCard', row: 'data-song-id' },
  szene:    { open: 'openSzeneById', load: 'loadSzenen', list: 'szenen', selected: 'selectedSzeneId', flag: 'showSzenenCard', row: 'data-szeneid' },
  ereignis: { open: 'openEreignisById', load: '_reloadZeitstrahl', list: 'globalZeitstrahl', selected: 'selectedEreignisId', flag: 'showEreignisseCard', row: 'data-event-id' },
};

// Listen-Views, deren Zeilen eine eigene Adresse haben → Flag ihrer Karte.
const ENTRY_LIST_FLAGS = {
  figuren: 'showFiguresCard', orte: 'showOrteCard', songs: 'showSongsCard',
  szenen: 'showSzenenCard', ereignisse: 'showEreignisseCard',
  plot: 'showPlotCard', recherche: 'showRechercheCard',
};

export const hashApplyMethods = {
  // Karte mit Reiter-Permalink (URL_TABS) öffnen: der Reiter aus der URL geht
  // als Reiter-Wunsch hinein, ohne Reiter der Grund-Reiter — sonst bliebe die
  // Karte bei Zurück von `…/einstellungen/expose` auf `…/einstellungen` im
  // Exposé stehen. Ein unbekannter Reiter fällt im Lifecycle weg.
  async _openCardOnUrlTab(cardKey, tab) {
    const entry = EXCLUSIVE_CARDS.find(c => c.key === cardKey);
    const spec = URL_TABS[cardKey];
    const open = async () => {
      if (!this[entry.flag]) await this[entry.toggle]();
      else { this._closeOtherMainCards(cardKey); this._scrollToCardByKey(cardKey); }
    };
    if (!spec) return open();
    const known = !tab || spec.tabs.includes(tab);
    await openCardWith(spec.request, known && tab ? tab : spec.default, open);
    // Unbekannter Reiter: die URL nach dem Apply auf den echten Stand ziehen
    // (während des Apply sind Hash-Writes gesperrt, darum nach dem Task).
    if (!known) setTimeout(() => this._updateHash(), 0);
  },

  // Figuren-Karte auf einem Reiter öffnen. Der Reiter geht als Karten-Wunsch
  // (card-request.js) rein: die Karte ist beim Deep-Link evtl. noch nicht gemountet.
  async _applyFigurenTab(tab) {
    this.$store.catalogUi.selectedFigurId = null;
    await openCardWith(CARD_REQUEST.FIGUREN_TAB, tab, async () => {
      if (!this.showFiguresCard) await this.toggleFiguresCard();
      else { this._closeOtherMainCards('figures'); this._scrollToCardByKey('figures'); }
    });
  },

  // Abschnitt aus der URL öffnen. false = der User ist in der Rückfrage zum
  // ungespeicherten Abschnitt geblieben (`_onHashChange` zieht die URL nach).
  async _applyPageHash(pageId) {
    const { pages } = this.$store.nav;
    const page = pages.find(p => String(p.id) === pageId);
    if (page) {
      const target = location.hash;
      if ((await this.selectPage(page)) === false) return false;
      this._resyncAfterApply(target);
      return;
    }
    // Leere Liste = Baum nicht geladen: kein Beleg, dass der Abschnitt fehlt.
    if (!pages.length) return;
    this.setStatus(this.t('app.sectionGone'), false, 6000);
    const dead = location.hash;
    await this._maybeOpenBookOverview();
    this._replaceDeadHash(dead);
  },

  // Katalog-Eintrag (Figur, Ort, Song, Szene, Ereignis) aus der URL öffnen.
  async _applyEntryHash(view, id) {
    const spec = ENTRY_HASH[view];
    const ui = this.$store.catalogUi;
    const target = location.hash;
    const find = () => this.$store.catalog?.[spec.list]?.find(e => String(e.id) === id);
    // Steht die Zeile schon da, nur auswählen: `open` setzt die Listenfilter
    // zurück, und Zurück innerhalb einer gefilterten Liste verlöre sie.
    const row = this[spec.flag] && typeof document !== 'undefined'
      ? [...document.querySelectorAll(`[${spec.row}]`)].find(el => el.getAttribute(spec.row) === id && el.offsetParent)
      : null;
    if (row && find()) {
      ui[spec.selected] = find().id;
      row.scrollIntoView({ block: 'nearest' });
    } else {
      await this[spec.open](id);
    }
    // Nicht in der Liste: erst frisch laden (Deep-Link, anderswo angelegt).
    if (this[spec.flag] && !find()) {
      const ok = await this[spec.load]?.(this.$store.nav.selectedBookId);
      const list = this.$store.catalog?.[spec.list];
      // Leer oder nicht ladbar ist kein Beleg, dass der Eintrag fehlt; ohne
      // Server-Zeitstrahl tragen Ereignisse keine IDs.
      const known = ok !== false && list?.length
        && (view !== 'ereignis' || this.$store.catalog.zeitstrahlServerLoaded);
      if (known && !find() && location.hash === target && String(ui[spec.selected]) === id) {
        this.setStatus(this.t('app.entryGone'), false, 6000);
        ui[spec.selected] = null;
        this._replaceDeadHash(target);
        return;
      }
    }
    this._resyncAfterApply(target);
  },

  _openMainCardKey() { return EXCLUSIVE_CARDS.find(c => this[c.flag])?.key || null; },

  // Klickt der User während des Ladens weiter, war der URL-Write gesperrt: nach
  // dem Apply nachholen. Ein weiterer Hash-Sprung hat die URL schon.
  _resyncAfterApply(target) {
    setTimeout(() => { if (location.hash === target) this._updateHash(); }, 0);
  },

  // Toter Link: replace statt push, damit der Eintrag aus dem Verlauf
  // verschwindet — sonst führte Zurück immer wieder auf ihn.
  _replaceDeadHash(dead) {
    if (location.hash === dead) this._syncUrlNow();
  },

  async _applyHash() {
    const hash = (location.hash || '').replace(/^#/, '');
    if (!hash) {
      // Leerer Hash = Admin-Landing (Tile-Grid hat keinen eigenen Hash). Beim
      // Zurück-Navigieren aus einer Admin-Karte schliessen, sonst bleibt die
      // Karte trotz URL-Wechsel offen und der Browser-Zurück-Button wirkt tot.
      if (this.isAdminOnly) {
        this._applyingHash = true;
        this._inHashApply = true;
        try { this._closeOtherMainCards('none'); }
        finally { this._applyingHash = false; this._inHashApply = false; }
      }
      return;
    }
    const parts = hash.split('/').filter(Boolean);

    if (parts[0] === 'profil') {
      this._applyingHash = true;
      this._inHashApply = true;
      try {
        await this._openCardOnUrlTab('userSettings', parts[1]);
      } finally {
        this._applyingHash = false;
        this._inHashApply = false;
      }
      return;
    }

    if (parts[0] === 'meine-buecher') {
      this._applyingHash = true;
      this._inHashApply = true;
      try {
        await this._openCardOnUrlTab('myBooks', parts[1]);
      } finally {
        this._applyingHash = false;
        this._inHashApply = false;
      }
      return;
    }

    if (parts[0] === 'meine-statistik') {
      this._applyingHash = true;
      this._inHashApply = true;
      try {
        if (!this.showMyStatsCard) await this.toggleMyStatsCard();
      } finally {
        this._applyingHash = false;
        this._inHashApply = false;
      }
      return;
    }

    if (parts[0] === 'autorenprofil') {
      this._applyingHash = true;
      this._inHashApply = true;
      try {
        if (!this.showAutorenprofilCard) await this.toggleAutorenprofilCard();
        else this._scrollToCardByKey('autorenprofil');
      } finally {
        this._applyingHash = false;
        this._inHashApply = false;
      }
      return;
    }

    if (parts[0] === 'hilfe') {
      this._applyingHash = true;
      this._inHashApply = true;
      try {
        await this._openCardOnUrlTab('help', parts[1]);
      } finally {
        this._applyingHash = false;
        this._inHashApply = false;
      }
      return;
    }

    if (parts[0] === 'search') {
      this._applyingHash = true;
      this._inHashApply = true;
      try {
        // #search = buchübergreifend: Scope-Spiegel auf 'all' setzen, bevor die
        // Karte öffnet (onShow liest ihn), sonst kippt der Default 'book' die URL
        // sofort auf #book/:id/suche zurück.
        this.$store.nav.searchScope = 'all';
        if (!this.showSearchCard) await this.toggleSearchCard();
      } finally {
        this._applyingHash = false;
        this._inHashApply = false;
      }
      return;
    }

    if (parts[0] === 'erste-schritte') {
      this._applyingHash = true;
      this._inHashApply = true;
      try {
        if (!this.showOnboardingCard) await this.toggleOnboardingCard();
      } finally {
        this._applyingHash = false;
        this._inHashApply = false;
      }
      return;
    }

    if (parts[0] === 'import') {
      this._applyingHash = true;
      this._inHashApply = true;
      try {
        if (!this.showFolderImportCard) await this.toggleFolderImportCard();
      } finally {
        this._applyingHash = false;
        this._inHashApply = false;
      }
      return;
    }

    if (parts[0] === 'admin') {
      this._applyingHash = true;
      this._inHashApply = true;
      try {
        // `#admin/<slug>[/<reiter>]` — Slug aus der Registry (`admin.slug`).
        const card = ADMIN_CARDS.find(c => c.admin.slug === (parts[1] || 'users'));
        if (card?.key === 'adminUsage') {
          // Tab VOR dem Oeffnen setzen: `adminUsageEnter` laedt beim Oeffnen den
          // aktuellen Tab — sonst holte es zuerst den alten Tab umsonst.
          const tab = parts[2];
          const valid = ['users', 'jobs', 'chat', 'summary', 'features', 'time', 'behavior', 'billing'];
          if (tab && valid.includes(tab)) this.adminUsageTab = tab;
          else if (!tab) this.adminUsageTab = 'users';
          if (!this.showAdminUsageCard) await this.toggleAdminUsageCard();
        } else if (card && URL_TABS[card.key]) {
          await this._openCardOnUrlTab(card.key, parts[2]);
        } else if (card && !this[card.flag]) {
          await this[card.toggle]();
        }
      } finally {
        this._applyingHash = false;
        this._inHashApply = false;
      }
      return;
    }

    if (parts[0] !== 'book' || !parts[1]) return;
    const targetBookId = parts[1];
    if (!this.$store.nav.books.some(b => String(b.id) === targetBookId)) return;

    this._applyingHash = true;
    this._inHashApply = true;
    try {
      // Beim ersten _applyHash (Deep-Link / Reload) ist selectedBookId in init()
      // bereits aus dem Hash gesetzt und `loadBooks()` hat `loadPages()` schon
      // ausgeführt – nur `book:changed` dispatchen, damit Sub-Karten sich
      // synchronisieren. Kein _resetBookScopedState (würde tokEsts/_tokenEstGen
      // killen → Page-Stats blieben leer) und kein zweites loadPages (Flicker).
      const isInitialApply = !this._initialApplyDone;
      this._initialApplyDone = true;
      if (String(this.$store.nav.selectedBookId) !== targetBookId) {
        // Volle Buchwechsel-Kette (Rolle, Flags, Collab-Poll, touchBookOpened,
        // sichtbare Karten neu laden) wie beim Combobox-Wechsel. `_applyingHash`
        // hält den selectedBookId-Watcher still, sonst liefe die Kette doppelt
        // und landete auf der Übersicht statt auf der Hash-Ansicht. `awaitRole`:
        // die Ansicht danach kann eine Karte mit Rollen-Schranke öffnen.
        const target = location.hash;
        const before = this._openMainCardKey();
        this.$store.nav.selectedBookId = targetBookId;
        await this._enterSelectedBook(targetBookId, { awaitRole: true });
        // Der User hat während des Ladens schon eine Karte geöffnet: die gilt,
        // die Landung schlösse sie ihm wieder.
        const opened = this._openMainCardKey();
        if (opened && opened !== before) { this._resyncAfterApply(target); return; }
      } else if (isInitialApply) {
        window.dispatchEvent(new CustomEvent(EVT.BOOK_CHANGED, {
          detail: { bookId: this.$store.nav.selectedBookId },
        }));
        // Initialer Bootstrap: _resetBookScopedState wird hier nicht gerufen,
        // also Filter-Restore explizit. View-Argumente (Figur-Kapitel etc.)
        // überschreiben Filter danach gezielt — Reihenfolge wichtig.
        this._restoreBookPrefs?.(this.$store.nav.selectedBookId);
      }

      const view = parts[2];
      const arg = parts[3];
      const listTarget = location.hash;
      if (!view) {
        this._closeOtherMainCards('none');
        this._maybeOpenBookOverview();
        return;
      }

      const simpleKey = SIMPLE_HASH_VIEWS[view];
      if (simpleKey) {
        const tab = HASH_VIEW_TABS[view];
        if (tab) this[tab[0]] = tab[1];
        if (URL_TABS[simpleKey]) { await this._openCardOnUrlTab(simpleKey, arg); return; }
        const entry = EXCLUSIVE_CARDS.find(c => c.key === simpleKey);
        if (entry && !this[entry.flag]) await this[entry.toggle]();
        return;
      }
      switch (view) {
        case 'page':
          if (arg) return await this._applyPageHash(arg);
          break;
        case 'figur':
          if (arg) await this._applyEntryHash('figur', arg);
          else await this._applyFigurenTab('liste');
          break;
        case 'ort':
          if (arg) await this._applyEntryHash('ort', arg);
          else {
            this.$store.catalogUi.selectedOrtId = null;
            if (!this.showOrteCard) await this.toggleOrteCard();
            else { this._closeOtherMainCards('orte'); this._scrollToCardByKey('orte'); }
          }
          break;
        case 'song':
          if (arg) await this._applyEntryHash('song', arg);
          else {
            this.$store.catalogUi.selectedSongId = null;
            if (!this.showSongsCard) await this.toggleSongsCard();
            else { this._closeOtherMainCards('songs'); this._scrollToCardByKey('songs'); }
          }
          break;
        case 'songs':
          this.$store.catalogUi.selectedSongId = null;
          if (!this.showSongsCard) await this.toggleSongsCard();
          else { this._closeOtherMainCards('songs'); this._scrollToCardByKey('songs'); }
          break;
        case 'figuren':
          // Optionaler Reiter (#…/figuren/<reiter>); ohne Argument die Liste.
          await this._applyFigurenTab(FIGUREN_TABS.includes(arg) ? arg : 'liste');
          break;
        case 'werkstatt':
          // Spiegel vor dem Öffnen auf das Ziel: bis die Karte geladen hat, darf
          // kein URL-Write die alte Figur über die Adresse schreiben. Ohne ID
          // bleibt die Auswahl einer offenen Karte stehen.
          if (arg) this.$store.nav.werkstattDraftId = parseInt(arg) || null;
          else if (!this.showFigurWerkstattCard) this.$store.nav.werkstattDraftId = null;
          if (!this.showFigurWerkstattCard) await this.toggleFigurWerkstattCard();
          if (arg) {
            // Sub übernimmt Draft-Wechsel via `figur-werkstatt:select`-Event.
            // Bei Deep-Link `#book/X/werkstatt/Y` ist die Sub evtl. noch nicht
            // gemountet — Event wird dann nach loadDrafts via _pendingDraftId
            // verarbeitet.
            window.dispatchEvent(new CustomEvent(EVT.FIGUR_WERKSTATT_SELECT, { detail: { draftId: parseInt(arg) } }));
          } else {
            this._resyncAfterApply(location.hash);
          }
          break;
        case 'orte':
          this.$store.catalogUi.selectedOrtId = null;
          if (!this.showOrteCard) await this.toggleOrteCard();
          else { this._closeOtherMainCards('orte'); this._scrollToCardByKey('orte'); }
          break;
        case 'szene':
          if (arg) await this._applyEntryHash('szene', arg);
          else {
            this.$store.catalogUi.selectedSzeneId = null;
            if (!this.showSzenenCard) await this.toggleSzenenCard();
            else { this._closeOtherMainCards('szenen'); this._scrollToCardByKey('szenen'); }
          }
          break;
        case 'szenen':
          this.$store.catalogUi.selectedSzeneId = null;
          if (!this.showSzenenCard) await this.toggleSzenenCard();
          else { this._closeOtherMainCards('szenen'); this._scrollToCardByKey('szenen'); }
          break;
        case 'ereignis':
          if (arg) await this._applyEntryHash('ereignis', arg);
          else {
            this.$store.catalogUi.selectedEreignisId = null;
            if (!this.showEreignisseCard) await this.toggleEreignisseCard();
            else { this._closeOtherMainCards('ereignisse'); this._scrollToCardByKey('ereignisse'); }
          }
          break;
        case 'ereignisse':
          this.$store.catalogUi.selectedEreignisId = null;
          if (!this.showEreignisseCard) await this.toggleEreignisseCard();
          else { this._closeOtherMainCards('ereignisse'); this._scrollToCardByKey('ereignisse'); }
          break;
        case 'plot':
          // Optionaler Beat-Permalink (#…/plot/<beatId>). Root-SSoT vor dem Toggle
          // setzen; die plotCard fokussiert den Beat nach dem Board-Load (bzw.
          // sofort, falls schon geladen) via `plot:focus-beat` + _pendingFocusBeatId.
          this.$store.nav.plotBeatId = arg ? String(arg) : null;
          if (!this.showPlotCard) await this.togglePlotCard();
          else { this._closeOtherMainCards('plot'); this._scrollToCardByKey('plot'); }
          // Ohne ID: die Karte schliesst den offenen Beat.
          window.dispatchEvent(new CustomEvent(EVT.PLOT_FOCUS_BEAT, { detail: { beatId: arg || null } }));
          break;
        case 'motiv':
          await this._openCardOnUrlTab('motiv', arg);
          break;
        case 'ideen':
          if (!this.showIdeenBoardCard) await this.toggleIdeenBoardCard();
          else { this._closeOtherMainCards('ideenBoard'); this._scrollToCardByKey('ideenBoard'); }
          break;
        case 'fakten':
          if (!this.showWorldFactsCard) await this.toggleWorldFactsCard();
          else { this._closeOtherMainCards('weltfakten'); this._scrollToCardByKey('weltfakten'); }
          break;
        case 'recherche':
          // Optionaler Item-Permalink (#…/recherche/<itemId>). Root-SSoT vor dem
          // Toggle setzen; die rechercheCard fokussiert das Item nach dem Board-
          // Load (bzw. sofort, falls schon geladen) via `recherche:focus-item` +
          // _pendingFocusItemId.
          this.$store.nav.rechercheItemId = arg ? String(arg) : null;
          if (!this.showRechercheCard) await this.toggleRechercheCard();
          else { this._closeOtherMainCards('recherche'); this._scrollToCardByKey('recherche'); }
          // Ohne ID: die Karte klappt das offene Fundstück zu.
          window.dispatchEvent(new CustomEvent(EVT.RECHERCHE_FOCUS_ITEM, { detail: { itemId: arg || null } }));
          break;
        case 'quellen':
          // Optionaler Quellen-Permalink (#…/quellen/<sourceId>, Sprung aus dem
          // Referenz-Slot). Kein Store-Spiegel: der Fokus ist ein einmaliger Zeiger
          // auf eine Zeile, kein Kartenzustand — `_updateHash` normalisiert zurück.
          if (!this.showSourcesCard) await this.toggleSourcesCard();
          else { this._closeOtherMainCards('sources'); this._scrollToCardByKey('sources'); }
          if (arg) window.dispatchEvent(new CustomEvent(EVT.SOURCES_FOCUS_SOURCE, { detail: { sourceId: arg } }));
          break;
        case 'rueckblick':
          // Optionaler History-Eintrag-Permalink (#…/rueckblick/<entryId>). Root-
          // SSoT vor Toggle setzen; die Sub-Card öffnet den Eintrag im onOpen-Hook
          // bzw. via $watch auf Alpine.store('nav').rueckblickEntryId.
          this.$store.nav.rueckblickEntryId = arg ? String(arg) : null;
          if (!this.showTagebuchRueckblickCard) await this.toggleTagebuchRueckblickCard();
          else { this._closeOtherMainCards('tagebuchRueckblick'); this._scrollToCardByKey('tagebuchRueckblick'); }
          if (!arg) this._resyncAfterApply(location.hash);
          break;
        case 'kapitel':
          // Root-SSoT vor Toggle setzen — `_openKapitelReview` validiert nach
          // dem Partial-Load via `stillValid`. Ein Event wäre race-anfällig:
          // bei Deep-Link ist die Sub-Komponente erst nach `_ensurePartial`
          // gemountet, ein vorher dispatchtes Event ginge verloren.
          if (arg) this.kapitelReviewChapterId = String(arg);
          if (!this.showKapitelReviewCard) await this.toggleKapitelReviewCard();
          break;
        case 'kommentare':
          // Direktlink aus der Benachrichtigungs-Mail: Kommentare eines
          // Share-Links in der passenden Leiste öffnen (lib/notify.js#shareCommentsUrl).
          // Nur Lese-Richtung — danach schreibt der Router den Hash der Zielansicht.
          if (arg) await openShareLinkCommentsByToken(this, targetBookId, decodeURIComponent(arg));
          break;
        case 'suche':
          // Buch-skopierte Volltextsuche. Scope-Spiegel auf 'book' setzen, bevor
          // die Karte öffnet (onShow liest ihn), sonst bliebe der zuletzt genutzte
          // Scope stehen und die URL kippte auf #search.
          this.$store.nav.searchScope = 'book';
          if (!this.showSearchCard) await this.toggleSearchCard();
          else { this._closeOtherMainCards('search'); this._scrollToCardByKey('search'); }
          break;
      }
      // Die Karte steht, bevor ihre Nebenlisten geladen sind (`loadDeps`): eine
      // Zeile, die der User in dieser Zeit wählt, bekommt ihre Adresse hier.
      if (!arg && this[ENTRY_LIST_FLAGS[view]]) this._resyncAfterApply(listTarget);
    } finally {
      this._applyingHash = false;
      this._inHashApply = false;
    }
  },
};
