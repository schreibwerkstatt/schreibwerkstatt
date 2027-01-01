// Teil von appHashRouterMethods (siehe Facade app-hash-router.js).
// Lifecycle: haengt die Watcher auf, die den Hash schreiben, und raeumt sie ab.
import { exitFullscreenOnNavigation } from '../../fullscreen.js';
import { settleUnsaved, unsavedBlocks } from '../../unsaved.js';
import { rememberPageView } from '../page-view-memory.js';
import { VISITED, isVisited, markVisited } from './visited.js';
import { lockHash, settleOvertaken, unlockHash } from '../nav-intent.js';
import { EXCLUSIVE_CARDS } from '../../cards/feature-registry.js';
export const hashSetupMethods = {
  _setupHashRouting() {
    // Re-init sammelt sonst mehrfache $watch — bei jedem Property-Change feuern
    // dann doppelte URL-Writes mit doppeltem History-Eintrag. Existierende
    // Teardowns vorab abräumen.
    this._teardownHashRouting();
    // Browser-Sprung läuft: Adresse gewechselt, `hashchange` steht noch aus, bzw.
    // Zahl der laufenden Anwendungen. Solange schreibt `_writeHash` nichts.
    this._hashJumpPending = false;
    this._hashJumps = 0;
    this._hashOverlap = false;
    // Karten-Flags aus EXCLUSIVE_CARDS (SSoT des Karten-Inventars) — eine neue
    // Karte schreibt so ohne Hand-Pflege ihre URL. Dazu die Nicht-Karten-
    // Quellen des Hashes (Editor, Seite, Kapitel-/Reiter-Wahl am Root).
    const watchers = [
      'currentPage', 'showEditorCard',
      'kapitelReviewChapterId', 'buchlandkarteTab', 'adminUsageTab',
      ...EXCLUSIVE_CARDS.map(c => c.flag),
    ];
    this._hashWatcherTeardowns = [];
    for (const prop of watchers) {
      const off = this.$watch(prop, () => this._updateHash());
      if (typeof off === 'function') this._hashWatcherTeardowns.push(off);
    }
    // selectedBookId + selectedXxxId leben in Stores (nav / catalogUi, keine
    // Root-Properties mehr) → Getter-Watch statt String-Pfad, sonst feuert der
    // Hash-Update nie.
    const storeWatched = [
      () => this.$store.nav.selectedBookId,
      () => this.$store.catalogUi.selectedFigurId,
      // Figuren-Reiter-Permalink: #…/figuren/<reiter> (gleiche Kategorie).
      () => this.$store.catalogUi.figurenTab,
      () => this.$store.catalogUi.selectedOrtId,
      () => this.$store.catalogUi.selectedSongId,
      () => this.$store.catalogUi.selectedSzeneId,
      () => this.$store.catalogUi.selectedEreignisId,
      // Beat-Permalink: Edit öffnen setzt plotBeatId → #…/plot/<beatId> (push, je
      // Beat ein Schritt), Schliessen/Esc/Verwerfen nullt ihn → zurück auf #…/plot.
      () => this.$store.nav.plotBeatId,
      // Recherche-Item-Permalink: Öffnen/Fokussieren setzt rechercheItemId →
      // #…/recherche/<itemId> (push, je Fundstück ein Schritt), Schliessen nullt ihn.
      () => this.$store.nav.rechercheItemId,
      // Werkstatt-Figur: Auswahl → #…/werkstatt/<draftId> (push, je Figur ein Schritt).
      () => this.$store.nav.werkstattDraftId,
      // Rückblick: Auswahl → #…/rueckblick/<entryId> (push, je Rückblick ein Schritt).
      () => this.$store.nav.rueckblickEntryId,
      // Motiv: Auswahl → #…/motiv/<motivId> (push, je Motiv ein Schritt).
      () => this.$store.nav.motivId,
      // Bewertung aufklappen → #…/bewertung/<reviewId>, #…/kapitel/<chapterId>/<reviewId>
      // (push per Klick).
      () => this.$store.nav.bookReviewOpen,
      () => this.$store.nav.kapitelReviewOpen,
      () => this.$store.nav.searchScope,
      // Reiter-Permalinks (URL_TABS): ein Eintrag je Karte, Wert = aktiver Reiter.
      () => Object.entries(this.$store.nav.cardTab).join('|'),
    ];
    for (const getter of storeWatched) {
      const off = this.$watch(getter, () => this._updateHash());
      if (typeof off === 'function') this._hashWatcherTeardowns.push(off);
    }
    // Für `_writeHash`: kam der Reiterwechsel vom User oder von der Karte selbst?
    // Capture, damit auch Klicks mit `.stop` zählen.
    this._hashUserActed = false;
    for (const type of ['click', 'keydown']) {
      window.addEventListener(type, () => { this._hashUserActed = true; }, { capture: true, signal: this._abortCtrl?.signal });
    }
    window.addEventListener('popstate', () => this._onPopState(), { signal: this._abortCtrl?.signal });
    // Neuladen: `resetPage` läuft dabei nicht.
    window.addEventListener('pagehide', () => rememberPageView(this), { signal: this._abortCtrl?.signal });
    window.addEventListener('hashchange', (e) => this._onHashChange(e), { signal: this._abortCtrl?.signal });
  },

  // `popstate` kommt mit dem Adresswechsel, `hashchange` erst Millisekunden
  // später: bis dahin keine URL-Writes. Zwischen zwei Einträgen mit gleicher
  // Adresse bleibt `hashchange` aus, darum die Frist.
  _onPopState() {
    this._hashJumpPending = true;
    clearTimeout(this._hashJumpTimer);
    this._hashJumpTimer = setTimeout(() => {
      if (!this._hashJumpPending) return;
      this._hashJumpPending = false;
      this._updateHash();
    }, 250);
  },

  // Browser-Zurück/Vorwärts und Hash-Sprünge: die URL ist schon gewechselt, die
  // Ansicht noch nicht — der letzte Moment, offene Eingaben zu klären.
  // `revisit`: Nachlauf eines Sprungs, der seine Rückkehr-Marke schon gelesen hat.
  async _onHashChange(e, { revisit = isVisited() } = {}) {
    this._hashJumpPending = false;
    // Vor allem Weiteren lesen: gleich danach gilt auch ein neuer Link als besucht.
    this._hashRevisit = revisit;
    markVisited();
    // Ein weiterer Sprung, während die Rückfrage offen ist: _applyHash liest
    // danach ohnehin die aktuelle URL.
    if (this._hashSettling) return;
    const book = /^#book\/([^/]+)/.exec(location.hash)?.[1];
    const reset = !!book && book !== String(this.$store.nav.selectedBookId || '');
    if (unsavedBlocks({ reset })) {
      // Das Speichern schliesst Formulare, und deren Watcher schrieben sonst den
      // Hash der alten Ansicht über das Ziel.
      this._hashSettling = true;
      lockHash(this);
      let ok = false;
      try { ok = await settleUnsaved({ reset }); } finally {
        this._hashSettling = false;
        unlockHash(this);
      }
      // Hier bleiben: die URL zeigt wieder die Ansicht, die noch dasteht.
      if (!ok) { if (e?.oldURL) history.pushState(VISITED, '', e.oldURL); return; }
    }
    exitFullscreenOnNavigation();
    // Der Editor fragt selbst (selectPage). Abgelehnt: URL zurück auf die Ansicht,
    // die noch dasteht — ausser ein weiterer Sprung hat sie inzwischen gewechselt.
    const target = location.hash;
    // Was die Karte ab hier selbst einstellt (Rückfall auf einen anderen Reiter),
    // ist kein Schritt des Users: ein push kappte «Vorwärts».
    this._hashUserActed = false;
    let applied;
    if (this._hashJumps > 0) this._hashOverlap = true;
    else { this._hashTargets = []; this._hashStartCard = this._openMainCardKey(); }
    this._hashTargets.push(target);
    this._hashJumps = (this._hashJumps || 0) + 1;
    try { applied = await this._applyHash(); } finally { this._hashJumps -= 1; }
    if (applied === false && location.hash === target) {
      history.pushState(VISITED, '', this._computeHash());
    }
    settleOvertaken(this);
    // Haben sich Sprünge überlappt, kann der überholte zuletzt umgeschaltet
    // haben: steht am Ende nicht das Ziel der URL da, nochmals anwenden.
    if (this._hashOverlap && this._hashJumps === 0) {
      this._hashOverlap = false;
      const shown = this._computeHash();
      if (!location.hash || shown === location.hash) return;
      // Rückblick ohne ID: nochmals angewendet hiesse «keiner offen» und räumte
      // die eben getroffene Vorauswahl. Er steht schon da, nur die URL fehlt.
      const cat = this._hashCategory(location.hash);
      if (/^[^:]+:rueckblick$/.test(cat || '') && this._hashCategory(shown)?.startsWith(cat + ':')) this._updateHash();
      // Karte, die der User während der Sprünge geöffnet hat: sie gilt, ein
      // nochmaliges Anwenden schlösse sie ihm wieder.
      else if (this._openedByUserDuringJumps(shown)) this._updateHash();
      else await this._onHashChange(e, { revisit: this._hashRevisit });
    }
  },

  // Steht eine Karte da, die weder vor den überlappenden Sprüngen offen war noch
  // das Ziel eines von ihnen ist? Übersicht und Abschnitt zählen nie dazu: dort
  // landen auch Sprünge auf `#book/:id` und auf tote Einträge.
  _openedByUserDuringJumps(shown) {
    const card = this._openMainCardKey();
    if (!card || card === this._hashStartCard) return false;
    // Ohne Buch-ID: der überholte Sprung schaltet seine Karte im neuen Buch um.
    const kind = (hash) => (this._hashCategory(hash) || '').replace(/^\d+:([^:]+).*$/, '$1');
    const own = kind(shown);
    return own !== 'book' && own !== 'page' && !this._hashTargets.some(t => kind(t) === own);
  },

  _teardownHashRouting() {
    if (Array.isArray(this._hashWatcherTeardowns)) {
      for (const off of this._hashWatcherTeardowns) {
        try { off(); } catch { /* noop */ }
      }
    }
    this._hashWatcherTeardowns = [];
  },
};
