// Teil von appHashRouterMethods (siehe Facade app-hash-router.js).
// Lese-Richtung: URL → State. Parst den Hash und stellt den beschriebenen
// Zustand her.
//
// `_applyHash` hält die URL-Sperre (nav-intent.js#lockHash), damit waehrend der
// Anwendung getriggerte Watcher keinen Rueck-Schreibzyklus starten.
import { EVT } from '../../events.js';
import { isVisited } from './visited.js';
import { claimNav, lockHash, unlockHash, watchNav } from '../nav-intent.js';
import { isViewSwitchActive } from '../view-switch.js';
import { ADMIN_CARDS, EXCLUSIVE_CARDS } from '../../cards/feature-registry.js';
import { openCardWith, CARD_REQUEST, URL_TABS, URL_SUB_TABS } from '../../cards/card-request.js';
import { FIGUREN_TABS } from '../../graph/constants.js';
import { revealOpenRow } from '../../utils/scroll-when-ready.js';
import { scrollToOpenReview } from '../../book/review-permalink.js';
import { openShareLinkCommentsByToken } from '../../cards/share-link-comments.js';

// Ein abgeschnittener Link («…%E4») ist nicht dekodierbar: dann gilt der Rohwert.
function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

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

// Katalog-Listen mit Zeilen-Auswahl: Hash-Name → Karte + Auswahl im Store. Der
// Name des Einzel-Permalinks ohne ID meint dieselbe Liste.
const LIST_HASH = {
  orte:       { card: 'orte', selected: 'selectedOrtId' },
  songs:      { card: 'songs', selected: 'selectedSongId' },
  szenen:     { card: 'szenen', selected: 'selectedSzeneId' },
  ereignisse: { card: 'ereignisse', selected: 'selectedEreignisId' },
};
const LIST_OF_ENTRY = { ort: 'orte', song: 'songs', szene: 'szenen', ereignis: 'ereignisse' };

export const hashApplyMethods = {
  // Karte mit Reiter-Permalink (URL_TABS) öffnen: der Reiter aus der URL geht
  // als Reiter-Wunsch hinein, ohne Reiter der Grund-Reiter — sonst bliebe die
  // Karte bei Zurück von `…/einstellungen/expose` auf `…/einstellungen` im
  // Exposé stehen. Ein unbekannter Reiter fällt im Lifecycle weg.
  async _openCardOnUrlTab(cardKey, tab) {
    const entry = EXCLUSIVE_CARDS.find(c => c.key === cardKey);
    const spec = URL_TABS[cardKey];
    const target = location.hash;
    const open = async () => {
      if (!this[entry.flag]) return this[entry.toggle]();
      this._closeOtherMainCards(cardKey); this._scrollToCardByKey(cardKey);
    };
    if (!spec) return open();
    const known = !tab || spec.tabs.includes(tab);
    const opened = await openCardWith(spec.request, known && tab ? tab : spec.default, open);
    // Unbekannter Reiter, oder einer, den die Karte beim Laden verwirft (Landkarte
    // ohne reale Orte): die URL auf den echten Stand ziehen.
    if (tab) this._resyncAfterApply(target);
    return opened;
  },

  // Dasselbe für eine Karte mit Unter-Reiter (URL_SUB_TABS): sein Wunsch liegt
  // bereit, bevor die Karte öffnet. Ohne Angabe der Grund-Reiter.
  async _openCardOnUrlSubTab(cardKey, tab, subTab) {
    const spec = URL_SUB_TABS[cardKey];
    const target = location.hash;
    const known = !subTab || spec.tabs.includes(subTab);
    await openCardWith(spec.request, known && subTab ? subTab : spec.default,
      () => this._openCardOnUrlTab(cardKey, tab));
    if (!known) this._resyncAfterApply(target);
  },

  // Katalog-Liste ohne gewählte Zeile, optional auf einem Reiter (Tabelle, Karte).
  async _applyListHash(list, tab) {
    const { card, selected } = LIST_HASH[list];
    this.$store.catalogUi[selected] = null;
    await this._openCardOnUrlTab(card, tab);
  },

  // `#…/motiv[/<ansicht>][/<motivId>[/<reiter>]]`. Der Spiegel steht vor dem
  // Öffnen auf dem Ziel; die Karte wählt das Motiv, sobald ihr Board geladen ist.
  async _applyMotivHash(args) {
    const id = args.find(a => /^\d+$/.test(a)) || null;
    const view = args[0] !== id ? args[0] : null;
    const detail = id ? args[args.indexOf(id) + 1] : null;
    const withDetail = !view || view === 'outline';
    const target = location.hash;
    if (withDetail) this.$store.nav.motivId = id;
    if (id) await this._openCardOnUrlSubTab('motiv', view, detail);
    else await this._openCardOnUrlTab('motiv', view);
    // Hat der User während des Öffnens selbst ein Motiv gewählt, gilt seine Auswahl.
    const current = String(this.$store.nav.motivId ?? '') === String(id ?? '');
    if (withDetail && !current) this._resyncAfterApply(target);
    else if (withDetail) window.dispatchEvent(new CustomEvent(EVT.MOTIV_SELECT, { detail: { motifId: id, fromHash: true } }));
  },

  // Figuren-Karte auf einem Reiter öffnen. Der Reiter geht als Karten-Wunsch
  // (card-request.js) rein: die Karte ist beim Deep-Link evtl. noch nicht gemountet.
  async _applyFigurenTab(tab) {
    this.$store.catalogUi.selectedFigurId = null;
    await openCardWith(CARD_REQUEST.FIGUREN_TAB, tab, async () => {
      if (!this.showFiguresCard) return this.toggleFiguresCard();
      else { this._closeOtherMainCards('figures'); this._scrollToCardByKey('figures'); }
    });
  },

  // Abschnitt aus der URL öffnen. false = der User ist in der Rückfrage zum
  // ungespeicherten Abschnitt geblieben (`_onHashChange` zieht die URL nach),
  // true = ohne Abschnitt abgeschlossen, keine weitere Landung.
  async _applyPageHash(pageId, start = 0) {
    const { pages } = this.$store.nav;
    const page = pages.find(p => String(p.id) === pageId);
    if (page) {
      const target = location.hash;
      // Beim Start gab es noch keinen Sprung: dann zählt der Eintrag selbst.
      const restoreView = this._hashRevisit ?? isVisited();
      if ((await this.selectPage(page, { restoreView })) === false) return false;
      this._resyncAfterApply(target);
      return;
    }
    // Leere Liste = Baum nicht geladen: kein Beleg, dass der Abschnitt fehlt. Der
    // Eintrag bleibt im Verlauf, gezeigt wird die Übersicht.
    if (!pages.length) {
      if (!(this._navOvertaken > start) && !isViewSwitchActive()) await this._maybeOpenBookOverview({ restoreLastPage: false });
      return true;
    }
    const dead = location.hash;
    // Nicht den zuletzt offenen Abschnitt: er sähe wie das gesuchte Ziel aus.
    await this._maybeOpenBookOverview({ restoreLastPage: false });
    this._replaceDeadHash(dead);
    this._notifyGone('app.sectionGone');
    return true;
  },

  // Katalog-Eintrag (Figur, Ort, Song, Szene, Ereignis) aus der URL öffnen.
  // false = die Karte ging nicht auf.
  async _applyEntryHash(view, id) {
    const spec = ENTRY_HASH[view];
    const ui = this.$store.catalogUi;
    const target = location.hash;
    const find = () => this.$store.catalog?.[spec.list]?.find(e => String(e.id) === id);
    // Steht die Zeile schon da, nur auswählen: `open` setzt die Listenfilter
    // zurück, und Zurück innerhalb einer gefilterten Liste verlöre sie.
    // Die Ereignisliste steht unter beiden Ansichten der Grafik.
    const inList = view === 'ereignis' || !URL_TABS[LIST_OF_ENTRY[view]] || !this._urlTabPart(LIST_OF_ENTRY[view]).length;
    const row = this[spec.flag] && inList && typeof document !== 'undefined'
      ? [...document.querySelectorAll(`[${spec.row}]`)].find(el => el.getAttribute(spec.row) === id && el.offsetParent)
      : null;
    if (row && find()) {
      ui[spec.selected] = find().id;
      this.$nextTick(() => revealOpenRow(row));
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
        this._notifyGone('app.entryGone');
        ui[spec.selected] = null;
        this._replaceDeadHash(target);
        return;
      }
    }
    this._resyncAfterApply(target);
    if (!this[spec.flag]) return false;
  },

  // Bewertungs-Karte öffnen, mit `reviewId` samt aufgeklappter Bewertung
  // (book/review-permalink.js). `scope`: ihr Buch bzw. Kapitel.
  async _applyReviewHash(cardKey, field, cardSelector, scope, reviewId) {
    const entry = EXCLUSIVE_CARDS.find(c => c.key === cardKey);
    const open = scope && reviewId ? { scope: String(scope), id: String(reviewId), fromHash: true } : null;
    this.$store.nav[field] = open;
    if (this[entry.flag]) return;
    await this[entry.toggle]();
    if (!open) return;
    // Karte ging nicht auf: nicht für das nächste Öffnen liegen lassen.
    if (!this[entry.flag]) this.$store.nav[field] = null;
    // Das Öffnen scrollt zum Kartenkopf; war die Karte schneller geladen, gälte sonst er.
    else this.$nextTick?.(() => scrollToOpenReview(cardSelector));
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

  // Adresse während des Starts gewechselt (Link, Lesezeichen): der Listener hängt
  // noch nicht. Was die eigene Landung geschrieben hat, steht schon da; nochmals
  // angewendet überholte es einen Klick, den der User inzwischen gemacht hat.
  async _applyHashChangesSince(applied, apply) {
    while (location.hash !== applied && location.hash !== this._ownHash) {
      applied = location.hash;
      this._ownHash = null;
      await apply();
    }
  },

  async _applyHash() {
    lockHash(this);
    const target = location.hash;
    const booting = !this._hashInitialized;
    // Auch wenn die Zielkarte schon offen ist: ein Wechsel, der noch lädt, ist überholt.
    if (!booting) claimNav(this);
    const start = this._navSeq || 0;
    try {
      const applied = await this._applyHashTarget(start);
      // Der Start landet selbst (app-init.js).
      if (!booting && applied === undefined) await this._landIfEmpty(target, start);
      return applied;
    } finally { unlockHash(this); }
  },

  // Ziel nicht verfügbar (Karte für diesen Buchtyp gesperrt, Partial nicht ladbar)
  // und die alte Ansicht mit dem Buchwechsel schon zu: Übersicht statt leerer Fläche.
  async _landIfEmpty(target, start) {
    if (!target.startsWith('#book/') || this._navOvertaken > start || this.showEditorCard || this._openMainCardKey() || isViewSwitchActive()) return;
    await this._maybeOpenBookOverview({ restoreLastPage: false });
    if (this.showBookOverviewCard) this._replaceDeadHash(target);
  },

  async _applyHashTarget(start = 0) {
    const booting = !this._hashInitialized;
    const hash = (location.hash || '').replace(/^#/, '');
    if (!hash) {
      // Leerer Hash = Admin-Landing (Tile-Grid hat keinen eigenen Hash). Beim
      // Zurück-Navigieren aus einer Admin-Karte schliessen, sonst bleibt die
      // Karte trotz URL-Wechsel offen und der Browser-Zurück-Button wirkt tot.
      if (this.isAdminOnly) {
        this._closeOtherMainCards('none');
      }
      return;
    }
    const parts = hash.split('/').filter(Boolean);

    if (parts[0] === 'profil') {
      await this._openCardOnUrlTab('userSettings', parts[1]);
      return;
    }

    if (parts[0] === 'meine-buecher') {
      await this._openCardOnUrlTab('myBooks', parts[1]);
      return;
    }

    if (parts[0] === 'meine-statistik') {
      if (!this.showMyStatsCard) await this.toggleMyStatsCard();
      return;
    }

    if (parts[0] === 'autorenprofil') {
      if (!this.showAutorenprofilCard) await this.toggleAutorenprofilCard();
      else this._scrollToCardByKey('autorenprofil');
      return;
    }

    if (parts[0] === 'hilfe') {
      await this._openCardOnUrlTab('help', parts[1]);
      return;
    }

    if (parts[0] === 'search') {
      // #search = buchübergreifend: Scope-Spiegel auf 'all' setzen, bevor die
      // Karte öffnet (onShow liest ihn), sonst kippt der Default 'book' die URL
      // sofort auf #book/:id/suche zurück.
      this.$store.nav.searchScope = 'all';
      if (!this.showSearchCard) await this.toggleSearchCard();
      return;
    }

    if (parts[0] === 'erste-schritte') {
      if (!this.showOnboardingCard) await this.toggleOnboardingCard();
      return;
    }

    if (parts[0] === 'import') {
      if (!this.showFolderImportCard) await this.toggleFolderImportCard();
      return;
    }

    if (parts[0] === 'admin') {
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
      } else if (card && URL_SUB_TABS[card.key] && parts[3]) {
        await this._openCardOnUrlSubTab(card.key, parts[2], parts[3]);
      } else if (card && URL_TABS[card.key]) {
        await this._openCardOnUrlTab(card.key, parts[2]);
      } else if (card && !this[card.flag]) {
        await this[card.toggle]();
      }
      return;
    }

    if (parts[0] !== 'book' || !parts[1]) return;
    const targetBookId = parts[1];
    if (!this.$store.nav.books.some(b => String(b.id) === targetBookId)) return;

    // Beim ersten _applyHash (Deep-Link / Reload) ist selectedBookId in init()
    // bereits aus dem Hash gesetzt und `loadBooks()` hat `loadPages()` schon
    // ausgeführt – nur `book:changed` dispatchen, damit Sub-Karten sich
    // synchronisieren. Kein _resetBookScopedState (würde tokEsts/_tokenEstGen
    // killen → Page-Stats blieben leer) und kein zweites loadPages (Flicker).
    const isInitialApply = !this._initialApplyDone;
    this._initialApplyDone = true;
    if (String(this.$store.nav.selectedBookId) !== targetBookId) {
      // Volle Buchwechsel-Kette (Rolle, Flags, Collab-Poll, touchBookOpened,
      // sichtbare Karten neu laden) wie beim Combobox-Wechsel. Der
      // selectedBookId-Watcher sieht danach ein schon betretenes Buch
      // (`_enteredBookId`) und lässt sie nicht doppelt laufen. `awaitRole`:
      // die Ansicht danach kann eine Karte mit Rollen-Schranke öffnen.
      const target = location.hash;
      const before = this._openMainCardKey();
      this.$store.nav.selectedBookId = targetBookId;
      const entered = this._enterSelectedBook(targetBookId, { awaitRole: true });
      const still = watchNav(this);
      await entered;
      // Inzwischen ein anderes Buch gewählt, etwas angeklickt, das noch lädt, oder
      // die Adresse gewechselt (ihr `hashchange` folgt erst): der Sprung ist überholt.
      if (!still() || location.hash !== target || String(this.$store.nav.selectedBookId) !== targetBookId) { this._resyncAfterApply(target); return; }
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
      // Eine beim Start durch eine geöffnete Datei bereits angestossene Karte
      // gehört zur jüngeren Absicht als die Buch-Landung und bleibt stehen.
      // Nur während des Starts: der erste Weg in ein Buch kann auch später kommen
      // (Start auf «Meine Statistik»), dann ist die offene Karte die alte Ansicht.
      if (!(booting && isInitialApply)) this._closeOtherMainCards('none');
      // Erst nach der Landung ist der Sprung fertig: `#book/:id` und die Ansicht,
      // auf der er endet, sind ein Schritt im Verlauf.
      await this._maybeOpenBookOverview({ restoreLastPage: isInitialApply });
      this._replaceDeadHash(listTarget);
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
        if (arg) return await this._applyPageHash(arg, start);
        break;
      case 'figur':
        if (arg) await this._applyEntryHash('figur', arg);
        else await this._applyFigurenTab('liste');
        break;
      case 'ort':
      case 'song':
      case 'szene':
        if (arg) await this._applyEntryHash(view, arg);
        else await this._applyListHash(LIST_OF_ENTRY[view]);
        break;
      // `ereignis/<id>[/<ansicht>]`: Auswahl und Ansicht der Grafik gelten zusammen.
      case 'ereignis': {
        if (!arg) { await this._applyListHash('ereignisse'); break; }
        const spec = URL_TABS.ereignisse;
        await openCardWith(spec.request, spec.tabs.includes(parts[4]) ? parts[4] : spec.default,
          () => this._applyEntryHash('ereignis', arg));
        break;
      }
      case 'orte':
      case 'songs':
      case 'szenen':
      case 'ereignisse':
        await this._applyListHash(view, arg);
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
          this._resyncAfterApply(listTarget);
        }
        break;
      case 'plot': {
        // Reiter-Permalink (#…/plot/links) oder Beat-Permalink (#…/plot/<beatId>). Root-SSoT vor dem Toggle
        // setzen; die plotCard fokussiert den Beat nach dem Board-Load (bzw.
        // sofort, falls schon geladen) via `plot:focus-beat` + _pendingFocusBeatId.
        const beatId = /^\d+$/.test(arg || '') ? String(arg) : null;
        this.$store.nav.plotBeatId = beatId;
        await this._openCardOnUrlTab('plot', beatId ? null : arg);
        // Ohne ID: die Karte schliesst den offenen Beat.
        window.dispatchEvent(new CustomEvent(EVT.PLOT_FOCUS_BEAT, { detail: { beatId } }));
        break;
      }
      case 'motiv':
        await this._applyMotivHash(parts.slice(3));
        break;
      case 'ideen':
        await this._openCardOnUrlTab('ideenBoard', arg);
        break;
      case 'fakten':
        if (!this.showWorldFactsCard) await this.toggleWorldFactsCard();
        else { this._closeOtherMainCards('weltfakten'); this._scrollToCardByKey('weltfakten'); }
        break;
      case 'recherche': {
        // Reiter-Permalink (#…/recherche/status) oder Fundstück (#…/recherche/<itemId>).
        // Root-SSoT vor dem Toggle setzen; die rechercheCard fokussiert das Item
        // nach dem Board-Load (bzw. sofort, falls schon geladen) via
        // `recherche:focus-item` + _pendingFocusItemId.
        const itemId = arg && !URL_TABS.recherche.tabs.includes(arg) ? String(arg) : null;
        this.$store.nav.rechercheItemId = itemId;
        await this._openCardOnUrlTab('recherche', itemId ? null : arg);
        // Ohne ID: die Karte klappt das offene Fundstück zu.
        window.dispatchEvent(new CustomEvent(EVT.RECHERCHE_FOCUS_ITEM, { detail: { itemId } }));
        break;
      }
      case 'quellen':
        // Optionaler Quellen-Permalink (#…/quellen/<sourceId>, Sprung aus dem
        // Referenz-Slot). Kein Store-Spiegel: der Fokus ist ein einmaliger Zeiger
        // auf eine Zeile, kein Kartenzustand — `_updateHash` normalisiert zurück.
        if (!this.showSourcesCard) await this.toggleSourcesCard();
        else { this._closeOtherMainCards('sources'); this._scrollToCardByKey('sources'); }
        if (arg) window.dispatchEvent(new CustomEvent(EVT.SOURCES_FOCUS_SOURCE, { detail: { sourceId: arg } }));
        break;
      case 'rueckblick': {
        // #…/rueckblick[/<entryId>|/verlauf][/list]. Root-SSoT vor Toggle setzen;
        // die Sub-Card öffnet den Eintrag im onOpen-Hook bzw. via $watch auf
        // Alpine.store('nav').rueckblickEntryId. Der Verlauf lässt den gewählten
        // Rückblick stehen, er gehört nicht zu seiner Adresse.
        const args = parts.slice(3);
        const entryId = args.find(a => /^\d+$/.test(a)) || null;
        const verlauf = args[0] === 'verlauf';
        if (!verlauf) this.$store.nav.rueckblickEntryId = entryId;
        await this._openCardOnUrlSubTab('tagebuchRueckblick', verlauf ? 'verlauf' : null, args[verlauf || entryId ? 1 : 0]);
        if (!entryId) this._resyncAfterApply(listTarget);
        break;
      }
      case 'kapitel':
        // Root-SSoT vor Toggle setzen — `_openKapitelReview` validiert nach
        // dem Partial-Load via `stillValid`. Ein Event wäre race-anfällig:
        // bei Deep-Link ist die Sub-Komponente erst nach `_ensurePartial`
        // gemountet, ein vorher dispatchtes Event ginge verloren.
        // Offene Karte: sie prüft nur beim Öffnen — ein gelöschtes Kapitel meldet
        // sich hier, das gezeigte bleibt stehen.
        if (arg && this.showKapitelReviewCard && this.$store.nav.tree?.length
          && !this.$store.nav.tree.some(i => i.type === 'chapter' && String(i.id) === arg)) {
          this._notifyGone('app.entryGone');
          this._replaceDeadHash(listTarget);
          break;
        }
        if (arg) this.kapitelReviewChapterId = String(arg);
        // Geöffnete Bewertung (#…/kapitel/<chapterId>/<reviewId>), ohne ID zugeklappt.
        await this._applyReviewHash('kapitelReview', 'kapitelReviewOpen', '.card--kapitel', arg, parts[4]);
        break;
      case 'bewertung':
        await this._applyReviewHash('bookReview', 'bookReviewOpen', '.card--review', this.$store.nav.selectedBookId, arg);
        break;
      case 'kommentare':
        // Direktlink aus der Benachrichtigungs-Mail: Kommentare eines
        // Share-Links in der passenden Leiste öffnen (lib/notify.js#shareCommentsUrl).
        // Nur Lese-Richtung — danach schreibt der Router den Hash der Zielansicht.
        if (arg) await openShareLinkCommentsByToken(this, targetBookId, safeDecode(arg));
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
  },
};
