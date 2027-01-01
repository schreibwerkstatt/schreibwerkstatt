// Alpine.data('tagebuchRueckblickCard') — Sub-Komponente des Tagebuch-Rückblicks.
// Nur bei Buchtyp 'tagebuch' (Gate via feature-registry requiresBuchtyp).
//
// Eigener State: Zeitraum, Ergebnis, Lade-/Fortschritts-State, History
//   (Metadaten aller Läufe, Ergebnisse lazy in _rbResults), Coverage (Datums-
//   SSoT vom Server), aktuelles Modell, Suche, aktive Belege.
// Root behält: showTagebuchRueckblickCard (Hash-Router + Exklusivität).
// Job-Polling/run/onVisible: createCardJobFeature. Struktur-Ergebnis wird in
// onDone gespeichert und im Partial via x-for/x-text gerendert (auto-escaped).

import { CARD_REQUEST } from './card-request.js';
import { tagebuchRueckblickMethods } from '../book/tagebuch-rueckblick.js';
import { rueckblickVerlaufMethods } from '../book/rueckblick-verlauf.js';
import { rueckblickCalendarMethods } from '../book/rueckblick-calendar.js';
import { rueckblickPermalinkMethods } from '../book/rueckblick-permalink.js';
import { createCardJobFeature } from './job-feature-card.js';
import { setupCardLifecycle } from './card-lifecycle.js';

// Massgeblich ist der Zeitraum DES LAUFS (job.result.zeitraum), nicht der
// gerade gewählte: nach einem Reconnect (Karte neu geöffnet → Default-
// Zeitraum) oder einem Zeitraum-Wechsel während des Laufs stünde das
// Ergebnis sonst unter dem falschen Monat, mit falschem Permalink.
export async function rueckblickOnDone(job) {
  const zeitraum = job.result?.zeitraum || this.rueckblickZeitraum;
  if (job.result?.empty) {
    this._applyRueckblickZeitraum(zeitraum);
    await this.$nextTick(); // Zeitraum-Watcher zuerst, sonst räumt er den Leerzustand
    // Keine Auswahl: ein Alt-Rückblick, den der Zeitraum-Wechsel zu laden begann,
    // verwirft seine Antwort (openRueckblickHistory prüft die Auswahl).
    this.selectedRueckblickId = null;
    this.rueckblickResult = null;
    this.rueckblickEmpty = true;
    this.rueckblickStatus = '';
    // Die Einträge des Zeitraums sind weg — Kalender und Zahlen nachziehen.
    await Promise.all([this.loadRueckblickHistory(), this.loadRueckblickCoverage()]);
    return;
  }
  const result = job.result?.rueckblick || null;
  this.rueckblickEmpty = false;
  this.rueckblickStatus = '';
  // Das Ergebnis erscheint im Hauptbereich; der Verlauf lädt beim nächsten
  // Öffnen neu (rbMainView-Watcher).
  this.rbVerlauf = null;
  this.rbMainView = 'period';
  // History + Coverage wurden serverseitig fortgeschrieben → neu laden, dann
  // den neu entstandenen (oder bestehenden) Eintrag des Zeitraums öffnen —
  // openRueckblickHistory setzt Auswahl vor Zeitraum, der Zeitraum-Watcher
  // öffnet darum nichts Älteres darüber.
  await Promise.all([this.loadRueckblickHistory(), this.loadRueckblickCoverage()]);
  const fresh = (this.rueckblickHistory || []).find(en => en.zeitraum === zeitraum);
  if (fresh) {
    if (result) this._rbResults[fresh.id] = result;
    await this.openRueckblickHistory(fresh);
  } else {
    this.selectedRueckblickId = null;
    this.clearBeleg();
    this.rueckblickZeitraum = zeitraum;
    await this.$nextTick(); // Zeitraum-Watcher zuerst, sonst räumt er das Ergebnis
    this.rueckblickResult = result;
  }
}

// Zustand, den Buchwechsel und view:reset zurücksetzen — auch der Zeitraum:
// sonst öffnete ein anderes Tagebuch auf dem Monat des vorigen. Factory, weil
// `_rbResults` in-place beschrieben wird (card-lifecycle.js#applyReset).
export const rueckblickResetState = () => ({
  rueckblickZeitraum: '',
  rueckblickResult: null,
  rueckblickEmpty: false,
  rueckblickLoading: false,
  rueckblickProgress: 0,
  rueckblickStatus: '',
  rueckblickHistory: [],
  rbHistoryLoaded: false,
  rbCoverage: null,
  rbCurrentModel: '',
  selectedRueckblickId: null,
  rbHistorySearch: '',
  rbSearchIds: [],
  rbHistoryView: 'cal',
  rbMainView: 'period',
  rbError: '',
  _rbResults: {},
  rbBeleg: { key: null, label: '', belege: [], aliase: [] },
  rbFacetMore: {},
  rbVerlauf: null,
  rbVerlaufFacet: 'personen',
  rbVerlaufSearch: '',
});

// Einblenden der Karte (createCardJobFeature#onVisible, vor dem Reconnect-Check).
// Ein Zeitraum-Wunsch aus der Übersicht gewinnt vor dem Permalink, der vor dem
// Default (jüngster Monat). Läuft ein Lauf, gehören Zeitraum und Anzeige ihm —
// sein onDone öffnet das Ergebnis.
export async function rueckblickOnOpen() {
  const nav = window.Alpine.store('nav');
  const pending = nav.pendingRueckblickZeitraum;
  nav.pendingRueckblickZeitraum = null;
  const [listLoaded, covLoaded] = await Promise.all([this.loadRueckblickHistory(), this.loadRueckblickCoverage()]);
  // Ohne Coverage fehlen Kalender und Vorauswahl — ebenso ein Ladefehler der Karte.
  const loaded = listLoaded !== false && covLoaded !== false;
  if (this.rueckblickLoading) return;
  if (pending) { this._applyRueckblickZeitraum(pending); return loaded; }
  if (!this.rueckblickZeitraum) this.rueckblickZeitraum = this.defaultZeitraum();
  // Verlauf per Adresse geöffnet: Vorauswahl treffen, aber im Verlauf bleiben (sie
  // schaltet auf den Zeitraum). Ohne zwei Monatsrückblicke gibt es ihn nicht.
  if (this.rbMainView === 'verlauf' && !this.rbHasVerlauf()) this.rbMainView = 'period';
  if (this.rbMainView === 'verlauf') {
    const latest = this.selectedRueckblickId == null && this._latestEntryFor(this.rueckblickZeitraum);
    if (latest) this.openRueckblickHistory(latest);
    this.rbMainView = 'verlauf';
    if (!this.rbVerlauf) this.loadRueckblickVerlauf();
    this._mirrorRueckblickId();
    return loaded;
  }
  // Erst jetzt lesen: während des Ladens kann die Adresse gewechselt haben.
  const entryId = nav.rueckblickEntryId;
  if (entryId && this._openRueckblickEntryById(entryId)) return loaded;
  // Schon ein Lauf dieses Zeitraums offen (Karte nur aus- und eingeblendet): bleibt.
  const sel = this.rbViewedEntry();
  if (!sel || sel.zeitraum !== this.rueckblickZeitraum) {
    const existing = this._latestEntryFor(this.rueckblickZeitraum);
    if (existing) this.openRueckblickHistory(existing);
  }
  if (!entryId) this._mirrorRueckblickId();
  else if (listLoaded !== false) this._dropRueckblickId(entryId, { notify: true });
  return loaded;
}

// Erneuter Klick (sichtbar) bzw. Tab-Rückkehr (`silent`): Liste, Coverage und
// einen geladenen Verlauf mit dem Server abgleichen — ein anderes Gerät oder ein
// anderer Tab kann Einträge oder Rückblicke geändert haben. Fehler lassen den
// alten Stand stehen (der Re-Klick meldet sie über cardLoadFailed), gleiche
// Antworten werden nicht neu zugewiesen.
export async function rueckblickOnRefresh({ silent = false } = {}) {
  const nav = window.Alpine.store('nav');
  const pending = silent ? null : nav.pendingRueckblickZeitraum;
  if (pending) nav.pendingRueckblickZeitraum = null;
  const [listLoaded, covLoaded] = await Promise.all([
    this.loadRueckblickHistory(),
    this.loadRueckblickCoverage(),
    this.rbVerlauf ? this.loadRueckblickVerlauf({ silent }) : null,
  ]);
  const loaded = listLoaded !== false && covLoaded !== false;
  // Anderswo gelöscht, unter zwei Monatsrückblicken: den Verlauf gibt es nicht mehr.
  if (this.rbMainView === 'verlauf' && !this.rbHasVerlauf()) this.rbMainView = 'period';
  if (this.rueckblickLoading) return loaded;
  if (pending) { this._applyRueckblickZeitraum(pending); return loaded; }
  // Angezeigter Lauf anderswo gelöscht: zurück auf den Zustand des Zeitraums.
  const gone = this.selectedRueckblickId;
  if (!silent && gone != null && !this.rbViewedEntry()) {
    this.closeRueckblick();
    this._dropRueckblickId(gone);
  }
  return loaded;
}

export function registerTagebuchRueckblickCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('tagebuchRueckblickCard', () => ({
    rueckblickZeitraum: '',
    rueckblickResult: null,
    rueckblickEmpty: false,
    rueckblickLoading: false,
    rueckblickProgress: 0,
    rueckblickStatus: '',
    rueckblickHistory: [],
    rbHistoryLoaded: false,
    rbCoverage: null,
    rbCurrentModel: '',
    selectedRueckblickId: null,
    rbHistorySearch: '',
    rbSearchIds: [],
    // Leiste: Kalender | Liste. Hauptbereich: Zeitraum | Verlauf.
    rbHistoryView: 'cal',
    rbMainView: 'period',
    // i18n-Key einer fehlgeschlagenen Aktion (Laden, Löschen, Verlauf) oder ''.
    rbError: '',
    rbBeleg: { key: null, label: '', belege: [], aliase: [] },
    // Aufgeklappte Einzelnennungen je Facette ({ personen: true, … }).
    rbFacetMore: {},
    // Verlauf über die Monate (Ansicht «Verlauf», lazy beim ersten Öffnen).
    rbVerlauf: null,
    rbVerlaufFacet: 'personen',
    rbVerlaufSearch: '',
    // Geladene Ergebnisse je History-id (die Liste trägt nur Metadaten).
    _rbResults: {},
    // Ein beendeter Lauf räumt noch auf: Adresse erst am Schluss spiegeln.
    _rbSettling: false,
    _rueckblickPollTimer: null,
    _rbSearchTimer: null,
    _lifecycle: null,
    // Memo-Speicher von tagebuch-rueckblick.js#_memo. MUSS hier deklariert
    // sein: legt ihn erst der Helper per `this._memos = {}` an, schreibt
    // Alpines Scope-Merge die unbekannte Eigenschaft an die aeusserste
    // Komponente (die Root) — dann teilen sich fremde Karten einen Topf,
    // und ein gleichnamiger Schluessel liefert deren Eintrag zurueck.
    _memos: {},

    init() {
      this._lifecycle = setupCardLifecycle(this, {
        name: 'tagebuchRueckblick',
        showFlag: 'showTagebuchRueckblickCard',
        tabRequest: { key: CARD_REQUEST.RUECKBLICK_TAB, apply: (tab) => { this.rbMainView = tab; }, current: () => this.rbMainView },
        subTabRequest: { key: CARD_REQUEST.RUECKBLICK_LIST_TAB, apply: (tab) => { this.rbHistoryView = tab; }, current: () => this.rbHistoryView },
        filterUsage: [{ scope: 'tagebuchRueckblick', defaults: {
          rbHistorySearch: '', rbHistoryView: 'cal', rbVerlaufFacet: 'personen', rbVerlaufSearch: '',
        } }],
        timerKeys: ['_rueckblickPollTimer', '_rbSearchTimer'],
        onShow: () => this._onVisibleRueckblick(),
        resetState: rueckblickResetState,
        onCardRefresh: () => rueckblickOnRefresh.call(this),
        wake: () => rueckblickOnRefresh.call(this, { silent: true }),
      });

      // Permalink-Spiegel (book/rueckblick-permalink.js).
      this.$watch('selectedRueckblickId', () => this._mirrorRueckblickId());
      this.$watch('rueckblickLoading', (on) => {
        if (!on && !this._rbSettling) this._settleRueckblickId();
      });
      // Permalink-Eingang: Klick auf #…/rueckblick/<id> bei offener Karte.
      // Wird die id null (Browser-Zurück auf die Kalender-Übersicht #…/rueckblick),
      // den offenen Eintrag schliessen, damit die Anzeige der URL folgt. Solange
      // die Liste zum ersten Mal lädt, übernimmt rueckblickOnOpen.
      this.$watch(() => window.Alpine?.store('nav').rueckblickEntryId, (id) => {
        if (!window.__app?.showTagebuchRueckblickCard || !this.rbHistoryLoaded) return;
        if (id && String(id) !== String(this.selectedRueckblickId)) this._followRueckblickId(id);
        else if (!id && this.selectedRueckblickId) this.closeRueckblick();
      });
      // Zeitraum-Wechsel (Kalender, Liste, ‹ ›, Permalink): vorhandenen Rückblick des Zeitraums anzeigen
      // (kein Auto-Run), sonst den Erstellen-Aufruf. Ist bereits ein Eintrag
      // desselben Zeitraums offen (z. B. per History-Klick auf einen älteren
      // Lauf), nicht auf den jüngsten umschalten.
      this.$watch('rueckblickZeitraum', (z) => {
        if (this.rueckblickLoading) return;
        const sel = (this.rueckblickHistory || []).find(e => e.id === this.selectedRueckblickId);
        if (sel && sel.zeitraum === z) return;
        const entry = (this.rueckblickHistory || []).find(e => e.zeitraum === z);
        if (entry) { this.openRueckblickHistory(entry); return; }
        this.rueckblickResult = null;
        this.rueckblickEmpty = false;
        this.selectedRueckblickId = null;
        this.clearBeleg();
      });
      // Verlauf lädt beim ersten Öffnen der Ansicht (und nach jedem neuen Lauf,
      // der rbVerlauf auf null setzt).
      this.$watch('rbMainView', (v) => {
        if (v === 'verlauf' && !this.rbVerlauf) this.loadRueckblickVerlauf();
      });
      // Inhaltssuche der History: serverseitig, entprellt.
      this.$watch('rbHistorySearch', (q) => {
        clearTimeout(this._rbSearchTimer);
        if (!String(q || '').trim()) { this.searchRueckblicke(''); return; }
        this._rbSearchTimer = setTimeout(() => this.searchRueckblicke(q), 250);
      });
    },

    destroy() { this._lifecycle?.destroy(); },

    ...tagebuchRueckblickMethods,
    ...rueckblickCalendarMethods,
    ...rueckblickVerlaufMethods,
    ...rueckblickPermalinkMethods,

    ...createCardJobFeature({
      name: 'rueckblick',
      endpoint: '/jobs/rueckblick',
      timerProp: '_rueckblickPollTimer',
      methodNames: {
        start:     'startTagebuchRueckblickPoll',
        run:       'runTagebuchRueckblick',
        onVisible: '_onVisibleRueckblick',
      },
      fields: {
        show:     'showTagebuchRueckblickCard',
        loading:  'rueckblickLoading',
        progress: 'rueckblickProgress',
        status:   'rueckblickStatus',
      },
      i18n: {
        starting:       'rueckblick.starting',
        interrupted:    'job.interrupted',
        alreadyRunning: 'common.analysisAlreadyRunning',
      },
      progressResetDelay: 400,
      // Angezeigten Rückblick räumen (auch einen älteren Lauf), Zeitraum bleibt.
      beforeRun() {
        this.rbError = '';
        this.rueckblickResult = null;
        this.rueckblickEmpty = false;
        this.selectedRueckblickId = null;
        this.clearBeleg();
      },
      buildPayload() {
        return {
          book_id: parseInt(Alpine.store('nav').selectedBookId),
          zeitraum: this.rueckblickZeitraum,
        };
      },
      async onDone(job) {
        this._rbSettling = true;
        try { await rueckblickOnDone.call(this, job); } finally {
          this._rbSettling = false;
          this._settleRueckblickId();
        }
      },
      onOpen: rueckblickOnOpen,
    }),
  }));
}
