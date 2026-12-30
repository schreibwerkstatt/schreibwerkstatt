// Alpine.data('sourcesCard') — Sub-Komponente des Quellenverzeichnisses.
// Die Karte zeigt die Quellen DIESES Buchs; die Quelle selbst lebt in der
// persoenlichen Bibliothek ihres Besitzers (`owner_email`) und ist ueber die
// Bruecke `book_source_links` beliebig vielen Arbeiten zugeordnet. Daher zwei
// getrennte Aktionen: aus der Arbeit entfernen (jeder Editor) vs. aus der
// Bibliothek loeschen (nur der Besitzer, wirkt ueberall).
// Fachlicher State + Lifecycle hier, `showSourcesCard` + `toggleSourcesCard`
// im Root.
//
// Methoden in public/js/sources/manage.js, Feld-Inventar + Draft-Umrechnung in
// public/js/sources/fields.js (pure, testbar ohne Alpine). Die Quellen-Erkennung
// (Job `source-detect`, Vorschlagsliste) liegt in public/js/sources/detect.js.

import { EVT } from '../events.js';
import { scrollToWhenReady } from '../utils/scroll-when-ready.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { sourcesMethods } from '../sources/manage.js';
import { sourcesDocMethods } from '../sources/doc.js';
import { sourcesDetectMethods } from '../sources/detect.js';
import { sourcesTagMethods } from '../sources/tags.js';
import { sourcesExportMethods } from '../sources/export-panel.js';
import { sourcesImportMethods } from '../sources/import-panel.js';
import { sourcesPdfDraftMethods } from '../sources/pdf-draft.js';
import { draftFromSource } from '../sources/fields.js';
import { actionMenuState, actionMenuMethods } from '../action-menu.js';

// Filterleiste pro Buch im localStorage (siehe public/js/filter-persist.js).
// Bewusst NUR die Filterleiste: `srcPoolFilter` (Bibliotheks-Picker) und
// `srcLibQuery` (semantische Suche) sind Eingaben eines offenen Panels, kein
// Blick auf die Liste — sie sollen beim naechsten Oeffnen leer sein.
const SRC_FILTER_SCOPES = [
  { scope: 'sources', defaults: { srcFilterText: '', srcFilterType: '', srcFilterTag: '', srcShowArchived: false } },
];

export function registerSourcesCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('sourcesCard', () => ({
    // Aktionsmenü je Quellenzeile (action-menu.js); Ziel = sources.id.
    ...actionMenuState(),
    sources: [],
    sourcesLoading: false,
    // Refetch bei bereits geladener Liste: die Tabelle bleibt stehen und wird nur
    // gedimmt, statt aufs Skeleton umzuschalten — kein Flackern beim Re-Klick.
    sourcesRefreshing: false,
    sourcesBusy: false,
    sourcesError: '',
    sourcesNotice: '',
    sourcesSaved: false,

    // Filter-Bar.
    srcFilterText: '',
    srcFilterType: '',
    srcFilterTag: '',
    srcShowArchived: false,

    // Schlagworte der eigenen Bibliothek ([{ tag, count }], GET /sources/tags)
    // und die laufende Eingabe im Formular (sources/tags.js).
    srcPoolTags: [],

    // Detail-Formular. `srcEditingId`: null = zu, 'new' = Anlage, sonst die id.
    srcEditingId: null,
    srcEditingReadonly: false,
    srcDraft: draftFromSource(null),
    srcFormError: '',

    // PDF-Anhang der Quelle. `srcDocBusy` während Upload/Löschen, `srcDocIndexing`
    // solange der Embedding-Job nach dem Upload läuft (die Karte pollt ihn, s.
    // sources/doc.js). Fehler zeigt das Form direkt unter dem Feld statt in der
    // Karten-Statuszeile. `_srcIndexTimer` ist der Poll-Handle — kurzlebiger
    // Re-Entry-Guard, kein fachlicher State.
    srcDocBusy: false,
    srcDocError: '',
    srcDocIndexing: false,
    _srcIndexTimer: null,

    // Quelle aus PDF (Job `source-pdf-draft`, sources/pdf-draft.js). Die Datei
    // selbst liegt ausserhalb des reaktiven State; hier nur Lauf + Anzeige.
    // `srcPdfInfo`: Herkunft des Entwurfs im offenen Formular (null = von Hand).
    srcPdfBusy: false,
    srcPdfProgress: 0,
    srcPdfStatus: '',
    srcPdfError: '',
    srcPdfInfo: null,
    srcPdfPendingName: '',
    srcPdfReadyName: '', // erkannt, aber ein anderes Formular ist offen
    _srcPdfPollTimer: null,

    // Semantische Bibliothekssuche (Pool-Scope): Sucht die PDF-Volltexte der
    // eigenen Quellen nach Sinn. UI ist ein Collapsible in der Quellen-Karte.
    srcLibQuery: '',
    srcLibHits: [],
    srcLibSearching: false,
    srcLibRan: false,
    srcLibError: '',

    // Zitat-Kennzahlen des Buchs (GET /sources/stats). null = noch nicht/nicht
    // ermittelbar; die Leiste bleibt dann weg statt eine 0 zu behaupten.
    quoteStats: null,

    // Fundstellen-Panel („n× zitiert" aufgeklappt).
    srcCitationsId: null,
    srcCitations: [],
    srcCitationsLoading: false,
    srcCitationsError: '',

    // Bibliotheks-Picker: die eigene Bibliothek minus dem, was diesem Buch
    // schon zugeordnet ist. Lebt nur solange das Panel offen ist.
    srcPickerOpen: false,
    srcPool: [],
    srcPoolLoading: false,
    srcPoolError: '',
    srcPoolFilter: '',
    srcPoolTag: '',

    // Export-Panel (sources/export-panel.js). `srcExportBooks` sind Buch-IDs
    // als Strings (Combobox-Werte); leer = ganze eigene Bibliothek.
    // `srcExportRows` ist die ungefilterte Rohliste der Buchauswahl.
    srcExportOpen: false,
    srcExportBooks: [],
    srcExportTags: [],
    srcExportCitedOnly: false,
    srcExportArchived: false,
    srcExportFormat: 'list',
    srcExportStyle: 'apa7',
    srcExportLang: 'de',
    srcExportRows: [],
    srcExportLoading: false,
    srcExportError: '',
    _srcExportSeq: 0,

    // Import-Panel (sources/import-panel.js): BibTeX/RIS-Text aus Datei oder
    // eingefügt, Ergebnis des letzten Laufs ({ total, imported, skipped, linked, errors }).
    srcImportOpen: false,
    srcImportText: '',
    srcImportFileName: '',
    srcImportFormat: 'bibtex',
    srcImportBusy: false,
    srcImportResult: null,
    srcImportError: '',

    // Quellen-Erkennung (Job `source-detect`): Panel, Lauf, Funde. `srcDetected`
    // lebt nur im Client — ein Fund wird erst zur Quelle, wenn er uebernommen
    // wird, und ein verworfener Lauf soll spurlos verschwinden.
    srcDetectOpen: false,
    srcDetectRunning: false,
    srcDetectProgress: 0,
    srcDetectStatus: '',
    srcDetectError: '',
    srcDetectChapterId: '',     // '' = ganzes Buch
    srcDetected: [],
    srcDetectRan: false,        // trennt „noch nie gelaufen" von „nichts gefunden"
    srcDetectMeta: null,        // { verified, lookupSkipped, scopeName, registerFailed, registerUnavailable }
    // Lauf-Historie (source_detect_runs). `srcDetectRunId` markiert, welcher
    // Lauf gerade im Vorschlagsfeld steht — frisch gelaufener wie wieder-
    // geoeffneter, beides derselbe Zustand.
    srcDetectRuns: [],
    srcDetectRunId: null,

    // Deep-Link-Ziel (#book/X/quellen/<sourceId>) aus dem Quellen-Tab des
    // Referenz-Slots: gemerkt, bis die Liste geladen ist — loadSources
    // fokussiert es danach (_focusSourceById in sources/manage.js).
    _pendingFocusSourceId: null,

    // Memo-Speicher der Aggregat-Methoden (sourceRows/srcVisibleFields).
    // Wird bei jedem loadSources geleert.
    _memos: {},
    _sourcesSavedTimer: null,
    _sourcesNoticeTimer: null,
    _srcDetectPollTimer: null,
    _lifecycle: null,

    init() {
      this._srcRootEl = this.$el;
      this._lifecycle = setupCardLifecycle(this, {
        name: 'sources',
        showFlag: 'showSourcesCard',
        // Buchwechsel/View-Reset stoppen die Poller mit — sonst tickt der
        // Index-Poll gegen ein Formular weiter, das es nicht mehr gibt, und die
        // Quellen-Erkennung schreibt die Funde von Buch A in die Karte von Buch B.
        timerKeys: ['_srcIndexTimer', '_srcPdfPollTimer', '_srcDetectPollTimer'],
        filterScopes: SRC_FILTER_SCOPES,
        load: () => { this.loadSources(); this.loadSourceTags(); },
        wake: () => { this.loadSources({ silent: true }); this.loadSourceTags(); },
        extraListeners: [
          // Permalink #book/X/quellen/<sourceId>: der Hash-Router dispatcht das
          // Event, _focusSourceById hebt die Zeile hervor (bzw. merkt sie bis
          // zum Load vor).
          { type: EVT.SOURCES_FOCUS_SOURCE, handler: (e) => this._focusSourceById(e.detail?.sourceId) },
          // Quellen-Erkennung lief beim Reload noch → Panel oeffnen und
          // weiterpollen, statt den Lauf ins Leere laufen zu lassen.
          { type: EVT.JOB_RECONNECT, handler: (e) => {
            if (e.detail?.type !== 'source-detect') return;
            this.reconnectSourceDetect(e.detail.job, e.detail.jobId);
          } },
        ],
        resetState: () => ({
          sources: [],
          sourcesBusy: false,
          sourcesError: '',
          sourcesNotice: '',
          srcEditingId: null,
          srcEditingReadonly: false,
          srcDraft: draftFromSource(null),
          srcFormError: '',
          // Der Index-Poll faellt mit timerKeys weg, ohne _stopSourceIndexPoll —
          // die Anzeige muss der Reset selbst zuruecksetzen.
          srcDocBusy: false,
          srcDocError: '',
          srcDocIndexing: false,
          quoteStats: null,
          srcCitationsId: null,
          srcCitations: [],
          srcCitationsLoading: false,
          srcCitationsError: '',
          srcPickerOpen: false,
          srcPool: [],
          srcPoolError: '',
          srcPoolFilter: '',
          srcPoolTag: '',
                srcExportOpen: false,
          srcExportRows: [],
          srcExportError: '',
          srcImportOpen: false,
          srcImportText: '',
          srcImportResult: null,
          srcImportError: '',
          // Buchwechsel verwirft die Funde: sie beziehen sich auf den Text des
          // alten Buchs und waeren im neuen sinnlos (und uebernehmbar!).
          srcDetectOpen: false,
          srcDetectRunning: false,
          srcDetectProgress: 0,
          srcDetectStatus: '',
          srcDetectError: '',
          srcDetectChapterId: '',
          srcDetected: [],
          srcDetectRan: false,
          srcDetectMeta: null,
          srcDetectRuns: [],
          srcDetectRunId: null,
          srcPdfBusy: false,
          srcPdfProgress: 0,
          srcPdfStatus: '',
          srcPdfError: '',
          srcPdfInfo: null,
          srcPdfPendingName: '',
          srcPdfReadyName: '',
          _pendingFocusSourceId: null,
          _memos: {},
        }),
        resetStateView: () => ({
          sourcesError: '',
          sourcesNotice: '',
          srcEditingId: null,
          srcEditingReadonly: false,
          srcDraft: draftFromSource(null),
          srcFormError: '',
          srcDocBusy: false,
          srcDocError: '',
          srcDocIndexing: false,
          srcLibQuery: '',
          srcLibHits: [],
          srcLibSearching: false,
          srcLibRan: false,
          srcLibError: '',
          srcCitationsId: null,
          srcCitations: [],
          srcPickerOpen: false,
          srcPool: [],
          srcExportOpen: false,
          srcExportRows: [],
          srcImportOpen: false,
          srcImportResult: null,
          srcDetectError: '',
          srcPdfError: '',
        }),
      });
    },

    destroy() {
      if (this._sourcesSavedTimer) { clearTimeout(this._sourcesSavedTimer); this._sourcesSavedTimer = null; }
      if (this._sourcesNoticeTimer) { clearTimeout(this._sourcesNoticeTimer); this._sourcesNoticeTimer = null; }
      // startPoll fährt setInterval — beim Kartenabbau stoppen, sonst pollt der
      // Lauf weiter gegen eine Komponente, die es nicht mehr gibt.
      if (this._srcDetectPollTimer) { clearInterval(this._srcDetectPollTimer); this._srcDetectPollTimer = null; }
      if (this._srcPdfPollTimer) { clearInterval(this._srcPdfPollTimer); this._srcPdfPollTimer = null; }
      this._stopSourceIndexPoll();
      this.closeActionMenu();
      this._lifecycle?.destroy();
    },

    // Im Formular dieser Quelle bleibt der native Rechtsklick (Textfelder).
    srcOpenMenu(ev, s) {
      if (ev?.type === 'contextmenu' && this.srcEditingId === s.id) return;
      this.openActionMenu(ev, 'src:' + s.id, s.id);
    },
    srcMenuSource() {
      return this.sources.find(s => s.id === this.actionMenuTarget) || null;
    },

    // Entwurf für x-unsaved: «archiviert» zählt nur, wenn es vom Stand der Zeile
    // abweicht. Archivieren aus dem Menü ist schon gespeichert, keine Eingabe.
    srcUnsavedDraft() {
      const row = this.sources.find(s => s.id === this.srcEditingId);
      return { ...this.srcDraft, archived: !!this.srcDraft.archived === !!row?.archived };
    },

    // Formular und Fundstellen stehen ausserhalb der Tabellenzeile: von weiter unten
    // geöffnet, sähe man sonst nicht, dass etwas aufging.
    _srcReveal(selector) {
      scrollToWhenReady(() => {
        const el = this._srcRootEl?.querySelector(selector);
        return el && el.offsetParent !== null ? el : null;
      }, { block: 'nearest' });
    },

    ...sourcesMethods,
    ...sourcesDocMethods,
    ...sourcesDetectMethods,
    ...sourcesTagMethods,
    ...sourcesExportMethods,
    ...sourcesImportMethods,
    ...sourcesPdfDraftMethods,
    ...actionMenuMethods,
  }));
}
