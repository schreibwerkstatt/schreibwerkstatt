// Teil von appHashRouterMethods (siehe Facade app-hash-router.js).
import { VISITED, markVisited } from './visited.js';
import { exitFullscreenOnNavigation } from '../../fullscreen.js';
import { URL_TABS, URL_SUB_TABS } from '../../cards/card-request.js';
import { ADMIN_CARDS } from '../../cards/feature-registry.js';
// Schreib-Richtung: State → URL. Baut den Hash aus dem aktuellen State und
// schreibt ihn per push/replace in die History.
//
// - push vs. replace entscheidet `_hashCategory`: Wechsel der Kategorie → push.
//   Jeder Abschnitt und jeder Eintrag einer Karte (Figur, Ort, Beat, Fundstück …
//   — `ENTRY_VIEWS`) ist eine eigene Kategorie: Zurück geht Eintrag für Eintrag.
// - Gleiche Kategorie (Reiter, Kapitel, geöffnete Bewertung): push, wenn der User
//   seit dem letzten Schreiben geklickt oder getippt hat (`_hashUserActed`), sonst
//   replace. Eine Karte, die beim Öffnen ihren gemerkten Reiter oder eine
//   Vorauswahl einstellt, bekommt so keinen zweiten Schritt.
// - `_updateHash` buendelt mehrere synchrone Alpine-Watcher-Feuer per Microtask
//   zu EINEM History-Eintrag.
// Einzel-Ansicht → Ansicht, zu der sie gehört. Jede ID ist eine eigene
// History-Kategorie.
const ENTRY_VIEWS = {
  page: 'page', figur: 'figuren', ort: 'orte', song: 'songs', szene: 'szenen',
  ereignis: 'ereignisse', rueckblick: 'rueckblick',
  plot: 'plot', recherche: 'recherche', werkstatt: 'werkstatt', motiv: 'motiv',
};

// Segment nach der Ansicht ist ein Reiter dieser Karte, kein Eintrag. «Verlauf»
// des Rückblicks fehlt hier: er ist ein eigener Schritt, sonst ersetzte ihn der
// nächste Rückblick (Vorauswahl-Regel in `_writeHash`).
const TAB_SEGMENTS = {
  plot: URL_TABS.plot.tabs, recherche: URL_TABS.recherche.tabs,
  motiv: [...URL_TABS.motiv.tabs, ...URL_SUB_TABS.motiv.tabs],
  rueckblick: URL_SUB_TABS.tagebuchRueckblick.tabs,
};

export const hashBuildMethods = {
  _computeHash() {
    if (this.showUserSettingsCard) return '#profil' + this._urlTabSuffix('userSettings');
    if (this.showMyStatsCard) return '#meine-statistik';
    if (this.showMyBooksCard) return '#meine-buecher' + this._urlTabSuffix('myBooks');
    if (this.showAutorenprofilCard) return '#autorenprofil';
    if (this.showHelpCard) return '#hilfe' + this._urlTabSuffix('help');
    if (this.showOnboardingCard) return '#erste-schritte';
    // Volltextsuche: buch-skopiert (#book/:id/suche) wenn ein Buch gewählt ist
    // und der effektive Scope 'book' ist; sonst buchübergreifend (#search).
    if (this.showSearchCard) {
      const bid = this.$store.nav.selectedBookId;
      if (bid && this.$store.nav.searchScope === 'book') return '#book/' + bid + '/suche';
      return '#search';
    }
    // Folder-Import ist book-unabhaengig (new-book oder merge).
    if (this.showFolderImportCard) return '#import';
    // Admin-Karten: `#admin/<slug>` aus der Registry (`admin.slug`), Reiter
    // per URL_TABS; die Auslastung haengt ihren Reiter selbst an.
    const adminCard = ADMIN_CARDS.find(c => this[c.flag]);
    if (adminCard) return '#admin/' + adminCard.admin.slug + this._adminHashSuffix(adminCard.key);
    if (!this.$store.nav.selectedBookId) return '';
    const parts = ['book', this.$store.nav.selectedBookId];
    if (this.showEditorCard && this.currentPage?.id) {
      parts.push('page', String(this.currentPage.id));
    } else if (this.showFiguresCard && this.$store.catalogUi.selectedFigurId
      && (this.$store.catalogUi.figurenTab || 'liste') === 'liste') {
      // Figur-Permalink nur im Listen-Reiter: nur dort klappt die Figur auf.
      // In einem anderen Reiter gewinnt der Reiter-Permalink (unten).
      parts.push('figur', String(this.$store.catalogUi.selectedFigurId));
    } else if (this.showOrteCard && this.$store.catalogUi.selectedOrtId && !this._urlTabPart('orte').length) {
      parts.push('ort', String(this.$store.catalogUi.selectedOrtId));
    } else if (this.showSongsCard && this.$store.catalogUi.selectedSongId) {
      parts.push('song', String(this.$store.catalogUi.selectedSongId));
    } else if (this.showSzenenCard && this.$store.catalogUi.selectedSzeneId && !this._urlTabPart('szenen').length) {
      parts.push('szene', String(this.$store.catalogUi.selectedSzeneId));
    } else if (this.showEreignisseCard && this.$store.catalogUi.selectedEreignisId) {
      parts.push('ereignis', String(this.$store.catalogUi.selectedEreignisId), ...this._urlTabPart('ereignisse'));
    } else if (this.showKapitelReviewCard && this.kapitelReviewChapterId) {
      const chapterId = String(this.kapitelReviewChapterId);
      const open = this.$store.nav.kapitelReviewOpen;
      parts.push('kapitel', chapterId, ...(open?.scope === chapterId ? [String(open.id)] : []));
    } else if (this.showFigurWerkstattCard && this.$store.nav.werkstattDraftId) {
      parts.push('werkstatt', String(this.$store.nav.werkstattDraftId));
    } else if (this.showTagebuchRueckblickCard) {
      const id = this.$store.nav.rueckblickEntryId;
      const tab = this._urlTabPart('tagebuchRueckblick');
      parts.push('rueckblick', ...(tab.length || !id ? tab : [String(id)]), ...this._urlTabPart('tagebuchRueckblick', URL_SUB_TABS));
    } else if (this.showPlotCard && this.$store.nav.plotBeatId) {
      parts.push('plot', String(this.$store.nav.plotBeatId));
    } else if (this.showRechercheCard && this.$store.nav.rechercheItemId) {
      parts.push('recherche', String(this.$store.nav.rechercheItemId));
    } else if (this.showFiguresCard) {
      parts.push('figuren');
      const tab = this.$store.catalogUi.figurenTab;
      if (tab && tab !== 'liste') parts.push(tab);
    }
    else if (this.showFigurWerkstattCard) parts.push('werkstatt');
    else if (this.showOrteCard) parts.push('orte', ...this._urlTabPart('orte'));
    else if (this.showSongsCard) parts.push('songs');
    else if (this.showSzenenCard) parts.push('szenen', ...this._urlTabPart('szenen'));
    else if (this.showEreignisseCard) parts.push('ereignisse', ...this._urlTabPart('ereignisse'));
    else if (this.showPlotCard) parts.push('plot', ...this._urlTabPart('plot'));
    else if (this.showMotivCard) parts.push('motiv', ...this._motivHashParts());
    else if (this.showWorldFactsCard) parts.push('fakten');
    else if (this.showRechercheCard) parts.push('recherche', ...this._urlTabPart('recherche'));
    else if (this.showIdeenBoardCard) parts.push('ideen', ...this._urlTabPart('ideenBoard'));
    else if (this.showSourcesCard) parts.push('quellen');
    else if (this.showKontinuitaetCard) parts.push('kontinuitaet');
    else if (this.showErzaehlprofilCard) parts.push('erzaehlprofil');
    else if (this.showBookReviewCard) {
      const open = this.$store.nav.bookReviewOpen;
      parts.push('bewertung', ...(open?.scope === String(this.$store.nav.selectedBookId) ? [String(open.id)] : []));
    }
    else if (this.showKapitelReviewCard) parts.push('kapitel');
    else if (this.showBookChatCard) parts.push('chat');
    else if (this.showBookOverviewCard) parts.push('uebersicht');
    else if (this.showBookStatsCard) parts.push('stats');
    else if (this.showStilCard) parts.push('stil');
    else if (this.showFehlerHeatmapCard) parts.push('fehler');
    else if (this.showBuchlandkarteCard) parts.push(
      { redundanz: 'redundanz', matrix: 'buchverlauf' }[this.buchlandkarteTab] || 'landkarte');
    else if (this.showWortschatzCard) parts.push('wortschatz', ...this._urlTabPart('wortschatz'));
    else if (this.showStrukturCard) parts.push('struktur');
    else if (this.showTitelwerkstattCard) parts.push('titel');
    else if (this.showBookSettingsCard) parts.push('einstellungen', ...this._urlTabPart('bookSettings'));
    else if (this.showFinetuneExportCard) parts.push('finetune');
    else if (this.showSnapshotsCard) parts.push('fassungen');
    else if (this.showExportCard) parts.push('export');
    else if (this.showPdfExportCard) parts.push('pdf', ...this._urlTabPart('pdfExport'));
    else if (this.showEpubExportCard) parts.push('epub', ...this._urlTabPart('epubExport'));
    else if (this.showDocxExportCard) parts.push('docx', ...this._urlTabPart('docxExport'));
    else if (this.showBookOrganizerCard) parts.push('organize');
    else if (this.showBookEditorCard) parts.push('bucheditor');
    else if (this.showShareLinksCard) parts.push('share');
    else if (this.showSubmissionsCard) parts.push('einreichungen');
    else if (this.showDruckreifeCard) parts.push('druckreife');
    return '#' + parts.join('/');
  },

  // Reiter-Permalink (URL_TABS): aktiver Reiter der Karte als letztes Segment,
  // der Grund-Reiter bleibt weg. Reiter-Wechsel = gleiche Kategorie.
  _urlTabPart(cardKey, registry = URL_TABS) {
    const spec = registry[cardKey];
    const tab = spec && this.$store.nav.cardTab[spec.request];
    return tab && tab !== spec.default && spec.tabs.includes(tab) ? [tab] : [];
  },

  // `[<ansicht>]/[<motivId>[/<reiter>]]`: das gewählte Motiv steht nur in den
  // Ansichten mit Detail (Konstellation, Gliederung) in der Adresse.
  _motivHashParts() {
    const tab = this._urlTabPart('motiv');
    const id = this.$store.nav.motivId;
    if (!id || (tab.length && tab[0] !== 'outline')) return tab;
    return [...tab, String(id), ...this._urlTabPart('motiv', URL_SUB_TABS)];
  },

  _adminHashSuffix(cardKey) {
    if (cardKey === 'adminUsage') {
      const tab = this.adminUsageTab;
      return tab && tab !== 'users' ? '/' + tab : '';
    }
    const suffix = URL_TABS[cardKey] ? this._urlTabSuffix(cardKey) : '';
    if (suffix !== '/provider') return suffix;
    return [suffix, ...this._urlTabPart(cardKey, URL_SUB_TABS)].join('/');
  },

  _urlTabSuffix(cardKey) {
    const part = this._urlTabPart(cardKey);
    return part.length ? '/' + part[0] : '';
  },

  _hashCategory(hash) {
    if (!hash) return null;
    const parts = hash.replace(/^#/, '').split('/').filter(Boolean);
    if (parts[0] === 'profil') return 'profil';
    if (parts[0] === 'meine-statistik') return 'meine-statistik';
    if (parts[0] === 'autorenprofil') return 'autorenprofil';
    if (parts[0] === 'meine-buecher') return 'meine-buecher';
    if (parts[0] === 'hilfe') return 'hilfe';
    if (parts[0] === 'erste-schritte') return 'erste-schritte';
    if (parts[0] === 'search') return 'search';
    if (parts[0] === 'admin') return 'admin:' + (parts[1] || '');
    if (parts[0] !== 'book' || !parts[1]) return null;
    const bookId = parts[1];
    const view = parts[2] || 'book';
    // Ein Buch ohne Ansicht landet auf der Übersicht: ein Schritt, nicht zwei.
    const kind = view === 'uebersicht' ? 'book' : (ENTRY_VIEWS[view] || view);
    const entry = ENTRY_VIEWS[view] && parts.slice(3).find(p => !TAB_SEGMENTS[view]?.includes(p));
    return bookId + ':' + kind + (entry ? ':' + entry : '');
  },

  _writeHash(newHash) {
    // Mitten in einem Browser-Sprung zeigt die URL schon das Ziel, der State noch
    // die alte Ansicht: ein Write überschriebe das Ziel und kappte «Vorwärts».
    if (this._hashJumpPending || this._hashJumps > 0) return;
    this._syncAnalyticsProps();
    // Jede Navigation (Abschnitt, Karte, Übersicht) schliesst die mobile
    // Seitenleisten-Schublade — sie hat ihren Zweck erfüllt.
    if (newHash !== location.hash) this.closeSidebarDrawer?.();
    const cleanUrl = location.pathname + location.search;
    const firstWrite = !this._hashInitialized;
    this._hashInitialized = true;
    if (location.hash === newHash) return;
    const userActed = this._hashUserActed;
    this._hashUserActed = false;
    if (!newHash) {
      // Alle Karten zu → zurueck auf die Uebersicht. Das ist eine Navigation wie
      // jede andere, und replaceState feuert kein hashchange: ohne den Aufruf
      // hier bliebe der Heimweg in der Reichweitenmessung unsichtbar.
      if (location.hash) { exitFullscreenOnNavigation(); history.replaceState(VISITED, '', cleanUrl); this._trackPageview(); }
      return;
    }
    if (firstWrite) { history.replaceState(VISITED, '', newHash); return; }
    const oldCat = this._hashCategory(location.hash);
    const newCat = this._hashCategory(newHash);
    const viewOf = (cat) => (cat || '').split(':').slice(0, 2).join(':');
    const sameView = viewOf(oldCat) === viewOf(newCat);
    // Die Werkstatt wählt immer eine Figur vor: ihre Adresse ohne Figur ist nur
    // der Moment davor, kein eigener Schritt. Der Rückblick wählt den jüngsten
    // vor, kennt aber auch Zeiträume ohne Rückblick: dort gilt es nur für das,
    // was auf die Adresse ohne ID folgt — ein Klick auf «Verlauf» bleibt ein Schritt.
    const preselect = sameView && ([oldCat, newCat].some(c => /^[^:]+:werkstatt$/.test(c || ''))
      || (/^[^:]+:rueckblick$/.test(oldCat) && !(userActed && newCat.endsWith(':rueckblick:verlauf'))));
    if (oldCat && ((oldCat === newCat && !userActed) || preselect)) {
      history.replaceState(VISITED, '', newHash);
    } else {
      // Sprung in eine andere Ansicht → Vollbild verlassen. Ein anderer Eintrag
      // derselben Ansicht (Abschnitt → Abschnitt, Figur → Figur) bleibt darin.
      if (!sameView) exitFullscreenOnNavigation();
      history.pushState(VISITED, '', newHash);
    }
    // pushState/replaceState feuern kein hashchange → Plausible manuell triggern.
    // Der Tracker selbst haengt bei hashBasedRouting ausschliesslich an
    // hashchange (Zurueck/Vorwaerts), zaehlt hier also nicht doppelt mit.
    this._trackPageview();
  },

  // Derselbe Eintrag hat eine neue ID bekommen (Analyse-Lauf): Adresse
  // nachziehen, ohne dass der alte Eintrag als eigener Schritt stehen bleibt.
  _renameHashEntry(view, oldId, newId) {
    const parts = location.hash.split('/');
    if (parts[2] !== view || parts[3] !== String(oldId)) return;
    parts[3] = String(newId);
    history.replaceState(VISITED, '', parts.join('/'));
  },

  // Eine Karte kann den Eintrag aus der URL nicht zeigen (gelöscht, fremder
  // Link): Adresse per replace auf ihren Stand ziehen, sonst führte Zurück immer
  // wieder dorthin. Aufrufer stellen vorher ihren Store-Spiegel richtig. `id` darf
  // mehrere Segmente haben (`<chapterId>/<reviewId>`).
  _hashEntryGone(view, id, { notify = true } = {}) {
    const parts = location.hash.split('/');
    if (parts[2] !== view || !`${parts.slice(3).join('/')}/`.startsWith(`${id}/`)) return;
    if (notify) this._notifyGone('app.entryGone');
    this._syncUrlNow();
  },

  // Ziel der Adresse gibt es nicht mehr. Als Toast: die Statuszeile (`setStatus`)
  // steht nur im Notebook-Editor, auf jeder anderen Karte bliebe die Meldung unsichtbar.
  _notifyGone(key) {
    this._showJobToast({ message: this.t(key), severity: 'warn', jobType: null, bookId: this.$store.nav.selectedBookId ?? null });
  },

  _trackPageview() {
    try { window.plausible?.('pageview'); } catch { /* noop */ }
  },

  // Properties fuer die Reichweitenmessung, die nur die App kennt. Der Bootstrap
  // (server.js#/js/plausible-init.js) liest das Objekt beim Senden aus und
  // ergaenzt daraus jede Meldung — auch die, die der Tracker selbst ausloest.
  //
  // Bewusst ohne IDs: Buch- und Entitaets-IDs beantworten keine Frage, die man
  // an eine Reichweitenmessung stellt, und die URL-Normalisierung wirft sie auf
  // der Gegenseite ohnehin weg. Bleiben drei Achsen, die erklaeren, WER gerade
  // arbeitet: Werktyp, eigene Rolle im Buch und Modellklasse.
  _syncAnalyticsProps() {
    try {
      const p = {};
      const typ = this.currentBuchtyp?.();
      if (typ) p.buchtyp = typ;
      if (this.currentBookRole) p.rolle = this.currentBookRole;
      const klasse = this.$store?.config?.effectiveProviderClass;
      if (klasse) p.modell = klasse;
      window.__plausibleProps = p;
    } catch { /* noop */ }
  },

  // Synchroner URL-Sync ohne neuen History-Eintrag (initial + nach Hash-Apply).
  _syncUrlNow() {
    this._syncAnalyticsProps();
    const newHash = this._computeHash();
    const cleanUrl = location.pathname + location.search;
    if (!newHash) {
      if (location.hash) history.replaceState(VISITED, '', cleanUrl);
    } else if (location.hash !== newHash) {
      history.replaceState(VISITED, '', newHash);
      this._ownHash = newHash;
    }
    markVisited();
    this._hashInitialized = true;
  },

  // Mehrere synchrone State-Änderungen werden per Microtask zu einem
  // einzigen URL-Update zusammengefasst.
  _updateHash() {
    if (this._applyingHash) return;
    if (this._hashUpdatePending) return;
    this._hashUpdatePending = true;
    queueMicrotask(() => {
      this._hashUpdatePending = false;
      if (this._applyingHash) return;
      this._writeHash(this._computeHash());
    });
  },
};
