// Alpine.data('figurenCard') — Sub-Komponente der Figurenübersicht.
//
// Eigener State:
//   - Reiter (figurenGraphModus: Liste, drei Graphen, drei Tabellen) und
//     Graph-State (figurenGraphLetzter, figurenGraphFullscreen)
//   - Alterstabelle (figurenAlterData/-Filters/-Loading/-Progress/-Status,
//     figurenAlterOpenId) — der Index wird erst beim Oeffnen des Reiters geholt
//   - Lebenslauf (figurenLebenslaufIds/-Filters) — reine Anzeige-Wahl; die Daten
//     kommen aus dem Katalog, der Alters-Index liefert nur bessere Geburtsjahre
//   - vis-network-Internals (_figurenNetwork, _figurenHash, _figurenNodes, _figurenEdges)
//   - aufgelöste Canvas-Farben (_graphTheme) + Theme-Observer (_themeObserver)
//
// Geteilt:
//   - `figuren` (Alpine.store('catalog'))
//   - `figurenFilters` (Typ und Kapitel gelten in allen Reitern)/`selectedFigurId`/`figurenLoading/Progress/Status`
//     (Alpine.store('catalogUi') — app-navigation/Hash-Router/checkPendingJobs
//     schreiben darauf)
// Root behält:
//   - `loadFiguren` (von vielen Modulen gerufen)

import { graphMethods, soziogrammState } from '../graph.js';
import { presenceMethods } from '../book/figuren-presence.js';
import { figurenAlterMethods } from '../book/figuren-alter.js';
import { figurenTabDatenMethods } from '../book/figuren-tab-daten.js';
import { figurenLebenslaufMethods } from '../book/figuren-lebenslauf.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { catalogListToken } from './catalog-store.js';
import { CARD_REQUEST } from './card-request.js';
import { EVT } from '../events.js';
import { attachFullscreenSync } from '../fullscreen.js';
import { observeThemeChange } from '../graph-kit.js';
// Datums-Anzeige der Lebensereignisse: dieselbe reine Funktion wie in der
// Ereignisse-Karte. Der Figuren-Detailbereich zeigt dieselben `figure_events` —
// mit einer zweiten Formatierung liest derselbe Datensatz sich je Karte anders
// (und ein Ereignis, dessen Datum NUR strukturiert vorliegt, bliebe ohne Datum).
import { formatEventDateParts } from './ereignisse/date.js';
import { subtypIcon } from './ereignisse/subtyp.js';
import { typRank, compareNames } from '../book/figur-typen.js';
import { memoMethods } from './card-memo.js';
import { chapterGroupViewMethods } from './chapter-group-view.js';
import { activeFilterId, sameId } from '../chapter-filter.js';
import { plotBacklinkMethods } from '../book/plot-backlinks.js';
import { figurPflegeMethods } from '../book/figuren-pflege.js';
import { entityMergePickerState, entityMergePickerMethods } from '../book/entity-merge-picker.js';
import { figurenRelCheckState, figurenRelCheckMethods } from '../book/figuren-relcheck.js';
import { figurenSchulwegMethods } from '../book/figuren-schulweg.js';
import { figurenStationenMethods } from '../book/figuren-stationen.js';
import { figurenInnenlebenState, figurenInnenlebenMethods } from '../book/figuren-innenleben.js';
import { figurenVorschlaegeMethods } from '../book/figuren-vorschlaege.js';
import { figurenRandMethods, ohneRandfiguren } from '../book/figuren-randfiguren.js';
import { listWindowState, listWindowMethods } from '../list-window.js';
import { actionMenuState, actionMenuMethods } from '../action-menu.js';
import { tLive } from '../i18n.js';
import { rankByQuery } from '../search-rank.js';

// Job-Typ → Nachlader der Karte und Feld mit der Job-ID des Laufs, den die Karte
// selbst pollt. Läufe, die die Komplettanalyse einreiht, enden ohne Poller der
// Karte: ihr Ende (`job:finished` aus der Job-Queue) lädt nach. Den eigenen Lauf
// lädt das onDone des Pollers — der Listener überspringt ihn, sonst lüde er doppelt.
// `onlyIfLoaded`: der Alters-Index wird erst beim Öffnen des Reiters geholt; ohne
// geladenen Stand holt ihn ensureFigurenAlter ohnehin frisch.
const FIGUREN_JOB_RELOAD = {
  'figur-alter': { load: 'loadFigurenAlter', ownJob: '_figurenAlterJobId', onlyIfLoaded: '_figurenAlterLoadedBookId' },
  'schulweg-vorschlag': { load: 'loadFigurenSchulwege', ownJob: '_figurSchulJobId' },
  'stationen-vorschlag': { load: 'loadFigurenStationen', ownJob: '_figurStationJobId' },
  'figur-innenleben': { load: 'loadFigurenInnenleben', ownJob: '_figurInnenlebenJobId' },
  'figuren-naehe': { load: 'loadFiguren', ownJob: '_soziogrammNaeheJobId' },
};

// Felder, die die Listensuche trifft. Der Typ zählt mit seinem angezeigten
// Label (`typLabel`), nicht dem Persistenz-Key — gesucht wird, was man liest.
const SEARCH_FIELDS = ['name', 'kurzname', 'beschreibung', 'rolle', 'beruf'];

function matchesSuche(f, q, typLabel) {
  for (const k of SEARCH_FIELDS) if ((f[k] ?? '').toLowerCase().includes(q)) return true;
  if ((f.eigenschaften ?? []).some(e => String(e).toLowerCase().includes(q))) return true;
  return !!typLabel && (typLabel(f.typ) ?? '').toLowerCase().includes(q);
}

// Auftritte im ganzen Buch: Summe der Kapitel-Häufigkeiten (wie die Präsenz-Heatmap).
const auftritte = (f) => (f.kapitel ?? []).reduce((s, k) => s + (k.haeufigkeit || 1), 0);

// Pure Filter+Sort der Figurenliste. Aus dem memoized Wrapper extrahiert, damit
// sie ohne Alpine-Root testbar bleibt. `chapterIdx(id)` = Lese-Reihenfolge einer
// Kapitel-ID (root._chapterIdIdx). `kapitelId`/`seiteId` sind die bereits
// wirksamen Filterwerte (activeFilterId); Kapitel und Abschnitte per ID
// (chapter-filter.js), Abschnitte aus den Szenen der Figur (f.seiten).
// `sort`: '' (Buchreihenfolge) | 'name' | 'typ' | 'haeufigkeit'; jede Sortierung
// fällt bei Gleichstand auf die Buchreihenfolge zurück. Mit Suche: bester Treffer zuerst.
export function computeFilteredFiguren(figuren, chapterIdx, { suche = '', kapitelId = '', seiteId = '', typ = '', sort = '', typLabel = null } = {}) {
  let result = figuren ?? [];
  const q = (suche || '').trim().toLowerCase();
  if (q) result = result.filter(f => matchesSuche(f, q, typLabel));
  if (typ) result = result.filter(f => f.typ === typ);
  if (kapitelId) result = result.filter(f => (f.kapitel ?? []).some(k => sameId(k.chapter_id, kapitelId)));
  if (kapitelId && seiteId) result = result.filter(f =>
    (f.seiten ?? []).some(s => sameId(s.chapter_id, kapitelId) && sameId(s.page_id, seiteId)));

  // minChapterIdx pro Figur einmal vorab berechnen (kein Math.min(...spread) im Comparator).
  const minIdx = new Map();
  const idxOf = (f) => {
    let m = minIdx.get(f);
    if (m !== undefined) return m;
    m = 9999;
    const ks = f.kapitel;
    if (ks && chapterIdx) for (let i = 0; i < ks.length; i++) {
      const v = chapterIdx(ks[i].chapter_id) ?? 9999;
      if (v < m) m = v;
    }
    minIdx.set(f, m);
    return m;
  };
  const buchFolge = (a, b) => {
    const aK = idxOf(a);
    const bK = idxOf(b);
    if (aK !== bK) return aK - bK;
    const aT = typRank(a.typ);
    const bT = typRank(b.typ);
    if (aT !== bT) return aT - bT;
    return compareNames(a.name, b.name);
  };
  const cmp = {
    name: (a, b) => compareNames(a.name, b.name) || buchFolge(a, b),
    typ: (a, b) => (typRank(a.typ) - typRank(b.typ)) || buchFolge(a, b),
    haeufigkeit: (a, b) => (auftritte(b) - auftritte(a)) || buchFolge(a, b),
  }[sort] ?? buchFolge;
  return rankByQuery([...result].sort(cmp), q, f => [
    [f.name, f.kurzname], [f.rolle, f.beruf, typLabel?.(f.typ)], [...(f.eigenschaften ?? []), f.beschreibung],
  ]);
}

// Pure: Abschnitts-IDs eines Kapitels über alle Figuren (Filter-Combobox).
export function computeFigurenSeiten(figuren, kapitelId) {
  const ids = new Set();
  for (const f of (figuren || [])) {
    for (const s of (f.seiten || [])) {
      if (sameId(s.chapter_id, kapitelId) && s.page_id != null) ids.add(s.page_id);
    }
  }
  return ids;
}

export function registerFigurenCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('figurenCard', () => ({
    // Map fig_id → Beats der Plot-Werkstatt (Detail „Im Plot“); non-fatal geladen.
    plotBacklinks: {},
    // Anzeige-Datum eines Lebensereignisses (Figuren-Detail, Zeitstrahl-Block).
    formatEventDate(ev) {
      return formatEventDateParts(ev, (k, p) => window.__app.t(k, p));
    },
    subtypIcon,
    // Aktiver Reiter. 'liste' (Figurenliste) ist der Einstieg; die übrigen sind
    // Graph- (GRAPH_MODES in graph/constants.js) oder Tabellen-Ansichten.
    figurenGraphModus: 'liste',
    // Zuletzt gezeigter Graph: dorthin führt der Reiter «Beziehungen».
    figurenGraphLetzter: 'figur',
    figurenGraphFullscreen: false,
    // Alterstabelle (5. Reiter). `figurenAlterData` = { figuren, scan } aus
    // GET /figures/:id/alter; null heisst „noch nicht geladen", nicht „leer".
    figurenAlterData: null,
    figurenAlterFilters: { suche: '', nur: '' },
    // Stichtag der Alterstabelle: Jahr (Zahl) + Monat ('1'..'12' oder '' = ganzes Jahr).
    figurenAlterStichtag: { jahr: null, monat: '' },
    figurenAlterLoading: false,
    figurenAlterProgress: 0,
    figurenAlterStatus: '',
    figurenAlterOpenId: null,
    _figurenAlterPollTimer: null,
    // Job-ID des Laufs, den die Karte selbst pollt (FIGUREN_JOB_RELOAD).
    _figurenAlterJobId: null,
    _figurenAlterLoadedBookId: null,
    // Letztes Nachladen gescheitert — der Reiter versucht es beim Öffnen erneut.
    _figurenAlterRetry: false,
    _figurenAlterPending: null, // { bookId, promise } — laufendes Laden (ensureFigurenAlter)
    // Lebenslauf (6. Reiter): NUR die Anzeige-Wahl. Die Matrix selbst faellt aus
    // `catalog.figuren` — kein eigener Fetch, kein eigener Index, kein Job.
    // Leeres `figurenLebenslaufIds` heisst „noch nichts gewaehlt"; die erste
    // Oeffnung fuellt es mit den praesentesten Figuren.
    figurenLebenslaufIds: [],
    figurenLebenslaufFilters: { suche: '' },
    // Katalog-Pflege (book/figuren-pflege.js): Steckbrief-Formular einer Figur
    // (`figurEditId` = fig_id der Figur in Bearbeitung, `figurEditRowId` ihre
    // Zeilen-ID beim Öffnen = Vorbedingung `expect_id`, `figurEditOrig` der Stand
    // beim Öffnen = Vergleichsbasis des Speicherns); «zusammenführen mit…»
    // einer ausgemusterten Figur über den geteilten Zeilen-Picker (mergePick).
    figurEditId: null,
    figurEditRowId: null,
    figurEditOrig: {},
    figurEditDraft: {},
    figurEditBusy: false,
    figurEditError: '',
    ...entityMergePickerState(),
    figurPflegeMessage: '',
    figurRestoreBusy: false,
    // Hinweis, wenn ein Formular schliessen musste, weil die Komplettanalyse die
    // fig_id der Figur neu vergeben hat (book/figuren-pflege.js «Kennungswechsel»).
    figurIdentityNotice: '',
    // Zuordnung fig_id → row_id des zuletzt gesehenen Katalogs und ihr Buch;
    // null = noch kein Katalog gesehen (_figurIdentitaetAbgleich).
    _figurRowIds: null,
    _figurRowIdsBookId: null,
    // Nach dem Umbenennen: [{ old, new }] für «Auch im Text ersetzen».
    figurRenameOffers: [],
    // Sammel-Löschen der verwaisten Figuren läuft (sperrt den Knopf).
    figurStaleDeleting: false,
    // Aktionsmenü je Figurenzeile (action-menu.js); Ziel = fig_id.
    ...actionMenuState(),
    // Schullaufbahn (book/figuren-schulweg.js): `figurSchulData` = { schulsystem,
    // wege, geburten, handlungsjahr } aus GET /figures/:id/schulwege; null = nicht
    // geladen. Bearbeiten wie die Katalog-Pflege (eine Figur zur Zeit), dazu der
    // Vorschlags-Job und die Jahr-Abfrage im Lebenslauf.
    figurSchulData: null,
    figurSchulBereit: false, // erste Antwort da (auch Fehlschlag) — figurenAlterBereit
    figurSchulEditId: null,
    figurSchulDraft: {},
    figurSchulBusy: false,
    figurSchulError: '',
    figurSchulMessage: '',
    figurSchulAbfrageJahr: null,
    figurSchulJobLoading: false,
    figurSchulJobProgress: 0,
    figurSchulJobStatus: '',
    _figurSchulPollTimer: null,
    _figurSchulJobId: null,
    // Berufsweg und Hobbys (book/figuren-stationen.js): `figurStationenData` =
    // { berufe, hobbys } je fig_id aus GET /figures/:id/stationen; null = nicht
    // geladen. `figurStationEdit` = { figId, kind, id|null } der offenen Zeile.
    figurStationenData: null,
    figurStationenBereit: false, // wie figurSchulBereit — figurenLebenslaufBereit
    figurStationEdit: null,
    figurStationDraft: {},
    figurStationBusy: false,
    figurStationError: '',
    figurStationJobLoading: false,
    figurStationJobProgress: 0,
    figurStationJobStatus: '',
    _figurStationPollTimer: null,
    _figurStationJobId: null,
    ...figurenInnenlebenState(),
    _figurenNetwork: null,
    _figurenHash: null,
    _figurenNodes: null,
    _figurenEdges: null,
    // Aufgelöste Canvas-Farben (Hell/Dunkel). Wird pro Render in renderFigurGraph
    // gesetzt; Overlays + Kapitel-Filter lesen daraus, statt selbst zu messen.
    _graphTheme: null,
    _themeObserver: null,
    // Ein Memo-Helper pro Modul (CLAUDE.md): filteredFiguren()/figurenKapitelOptionen()/
    // figurenSeitenOptionen() werden im Template (inkl. Combobox-x-effect) mehrfach pro
    // Render gelesen → Cache mit shallow-Array-Deps. Reset via this._memos = {} im load-Pfad.
    _memos: {},
    // Liste rendert schrittweise (list-window.js), wie Orte und Ereignisse.
    ...listWindowState(),
    // Beziehungsprüfung (book/figuren-relcheck.js): Hinweisliste + Markierung im Detail.
    ...figurenRelCheckState(),
    // Soziogramm-Schalter + Nähe-Job (graph/soziogramm-controls.js).
    ...soziogrammState(),
    _lifecycle: null,

    init() {
      const destroyNet = () => {
        if (this._figurenNetwork) { this._figurenNetwork.destroy(); this._figurenNetwork = null; }
        // vis-network DataSets halten Referenzen aufs alte Buch; ohne null
        // bleiben sie bis zum nächsten view:reset im Speicher.
        this._figurenNodes = null;
        this._figurenEdges = null;
        this._figurenHash = null;
      };

      const laden = async (root) => {
        this.loadPlotBacklinks('figure');
        this.loadFigurenSchulwege();
        this.loadFigurenStationen();
        this.loadFigurenInnenleben();
        const alter = this._figurenAlterVorab();
        // Beziehungsprüfung: ändert der Reload den Katalog, lädt der Katalog-
        // Watcher sie; bleibt er gleich (schon geladen), feuert der nicht.
        const vorher = Alpine.store('catalog').figuren;
        await root.loadFiguren(Alpine.store('nav').selectedBookId);
        if (Alpine.store('catalog').figuren === vorher) this.loadFigurenRelCheck();
        // Reiter-Daten nach dem Katalog: die Lebenslauf-Vorauswahl liest ihn.
        this._ensureFigurenTabDaten(alter);
        await this.$nextTick();
        this.renderFigurGraph();
      };

      this._lifecycle = setupCardLifecycle(this, {
        name: 'figuren',
        showFlag: 'showFiguresCard',
        filterUsage: [
          { scope: 'figurenAlter', key: 'figurenAlterFilters', defaults: { suche: '', nur: '' } },
          { scope: 'figurenLebenslauf', key: 'figurenLebenslaufFilters', defaults: { suche: '' } },
        ],
        load: (root) => { this._memos = {}; return laden(root); },
        // Tab-Rückkehr: gleicher Abgleich, die Memos bleiben — ihre Deps und die
        // Nachlader verwerfen sie bei geänderten Daten. Ein Reset hier rechnete
        // Liste und Präsenz-Matrix für einen unveränderten Katalog neu.
        wake: (e, ctx, root) => laden(root),
        // book:changed: Netzwerk wegwerfen, dann neu
        // rendern. loadFiguren läuft zwar parallel aus
        // _resetBookScopedState (loadPages), ist aber ein Netz-Fetch — book:changed
        // feuert synchron davor. Ein blosses $nextTick würde rendern, solange
        // figuren noch [] ist → Leer-Platzhalter + gecachter Leer-Hash, und der
        // Reactive-Update löst keinen erneuten Render aus. Darum hier den Load
        // explizit awaiten (idempotent zum loadPages-Load) und erst dann rendern.
        onBookChanged: async (e, ctx, root) => {
          destroyNet();
          ctx._memos = {};
          Object.assign(ctx, listWindowState());
          ctx._resetFigurenAlter();
          ctx._resetFigurPflege();
          ctx._resetFigurSchulweg();
          ctx._resetFigurStationen();
          ctx._resetFigurInnenleben();
          ctx._resetFigurenRelCheck();
          ctx._resetSoziogramm();
          ctx.plotBacklinks = {};
          if (!root.showFiguresCard) return;
          const bookId = Alpine.store('nav').selectedBookId;
          if (!bookId) return;
          ctx.loadPlotBacklinks('figure');
          ctx.loadFigurenSchulwege();
          ctx.loadFigurenStationen();
          ctx.loadFigurenInnenleben();
          const alter = ctx._figurenAlterVorab();
          await root.loadFiguren(bookId);
          // Schneller Folge-Buchwechsel: Ergebnis verwerfen, der neue
          // book:changed-Handler rendert.
          if (String(Alpine.store('nav').selectedBookId) !== String(bookId)) return;
          // Buchwechsel ohne resetView (Hash-Navigation, Browser-Zurück): die Karte
          // bleibt offen, der Reiter auch — dessen Daten fürs neue Buch nachladen.
          ctx._ensureFigurenTabDaten(alter);
          await ctx.$nextTick();
          ctx.renderFigurGraph();
        },
        onViewReset: (e, ctx) => {
          destroyNet();
          Object.assign(ctx, listWindowState());
          ctx._resetFigurenAlter({ keepJob: true });
          ctx._resetFigurPflege();
          ctx._merkeFigurRowIds();
          ctx._resetFigurSchulweg({ keepJob: true });
          ctx._resetFigurStationen({ keepJob: true });
          ctx._resetFigurInnenleben({ keepJob: true });
          ctx._resetFigurenRelCheck();
          ctx._resetSoziogramm({ keepJob: true });
          ctx.figurenGraphModus = 'liste';
          ctx.figurenGraphLetzter = 'figur';
          ctx.figurenGraphFullscreen = false;
        },
        // Sprung auf einen Reiter (Figur in der Liste, Job-Queue: figur-alter → «Alter»).
        tabRequest: { key: CARD_REQUEST.FIGUREN_TAB, apply: (mode) => this.setFigurenGraphModus(mode) },
        // Läufe, die die Komplettanalyse eingereiht hat, enden ohne Poller der
        // Karte: Daten des aktuellen Buchs nachladen (FIGUREN_JOB_RELOAD).
        extraListeners: [{
          type: EVT.JOB_FINISHED,
          handler: (ev) => {
            const d = ev.detail || {};
            const spec = FIGUREN_JOB_RELOAD[d.type];
            if (!spec || d.job?.status !== 'done') return;
            const bookId = String(Alpine.store('nav').selectedBookId);
            if (String(d.bookId) !== bookId) return;
            if (d.jobId != null && String(d.jobId) === String(this[spec.ownJob])) return;
            if (spec.onlyIfLoaded && this[spec.onlyIfLoaded] !== bookId) return;
            this[spec.load](bookId);
          },
        }],
      });

      // Reiter „Alter" ist der einzige, der Daten nachlaedt (der Alters-Index
      // gehoert nicht in den heissen Katalog-Fetch). Darum hier und nicht in
      // graph/core.js#setFigurenGraphModus — die Methode teilt sich die Karte mit
      // dem Graph-Modul und weiss nichts von der Tabelle.
      // Spiegel für den Reiter-Permalink. Einmal sofort: beim Mount durch einen
      // Deep-Link hat setupCardLifecycle den Reiter schon gesetzt, bevor der
      // Watcher hängt.
      Alpine.store('catalogUi').figurenTab = this.figurenGraphModus;
      // Ausgewählte Figur muss im gerenderten Fenster stehen (Deep-Link, Palette,
      // Graph-Klick); beobachtet wird der Index, weil die Auswahl oft vor der Liste steht.
      this.$watch(() => {
        const id = Alpine.store('catalogUi').selectedFigurId;
        return id == null ? -1 : this.kapitelListe().findIndex(f => f.id === id);
      }, (idx) => this.listWindowReveal(idx));
      this.$watch('figurenGraphModus', (mode) => {
        Alpine.store('catalogUi').figurenTab = mode;
        this._ensureFigurenTabDaten();
      });

      // Vorauswahl erst mit allen Antworten: Stationen bestimmen mit, wer wählbar ist.
      this.$watch(() => this.figurenGraphModus === 'lebenslauf' && this.figurenLebenslaufBereit(),
        (bereit) => { if (bereit) this.figurenLebenslaufEnsureAuswahl(); });

      // Kapitel-Filter gilt in allen Reitern: Wechsel (Combobox, Kopfzeilen-Klick,
      // Sprung) färbt das stehende Netz um.
      this.$watch(() => this._figurenKapitelFilter(), () => this._figurenGraphApplyKapitel());

      // Stichtag geleert (× oder leeres Jahresfeld): Filter «am Stichtag» fällt mit.
      this.$watch(() => this.figurenAlterStichtagAktiv(), () => this._figurenAlterNurOhneStichtag());

      // Sprachwechsel → Graph-Labels neu rendern (uiLocale Teil des Hash).
      this.$watch(() => Alpine.store('shell').uiLocale, () => {
        if (window.__app.showFiguresCard && Alpine.store('catalog').figuren?.length) {
          this.renderFigurGraph();
        }
      });

      // Figuren-Daten aendern sich auch bei OFFENER Karte: Einzel-Delete einer
      // stale-Figur (root#deleteStaleFigur) und jeder loadFiguren nach einem Job,
      // der Figuren neu abgleicht. Ohne diesen Watcher rendert der Graph nur beim
      // Oeffnen/Buchwechsel/Modus-/Sprachwechsel — die geloeschte Figur bleibt als
      // Knoten stehen, obwohl ihre Listenzeile weg ist. Die Render-Signatur in
      // core.js#renderFigurGraph faengt den No-op-Fall ab, ein Watcher-Lauf ohne
      // layout-relevante Aenderung kostet also nichts.
      // Leeres Array bewusst uebersprungen (wie beim uiLocale-Watcher): waehrend
      // book:changed steht figuren kurz auf [] — rendern wuerde dort nur den
      // Leer-Platzhalter aufblitzen lassen. Faellt die letzte Figur weg, blendet
      // das Partial den ganzen Graph-Block ohnehin aus (figuren.length > 0).
      // Dieselbe Änderung kann Beziehungen betreffen (Katalog-PUT, Analyse-Lauf,
      // Merge) — die Beziehungsprüfung rechnet ohne KI und lädt darum mit.
      // Kennungswechsel (Komplettanalyse vergibt fig_ids neu): auch bei verborgener
      // Karte — sie bleibt warm, ein offenes Formular mit ihr.
      // Beobachtet wird die Identität der Liste (catalogListToken), nicht die Liste:
      // Alpines Watch läse sonst jede Figur tief und klonte den Katalog je Lauf.
      this._merkeFigurRowIds();
      this.$watch(() => catalogListToken('figuren'), () => {
        const figuren = Alpine.store('catalog').figuren;
        this._figurIdentitaetAbgleich(figuren);
        if (!window.__app.showFiguresCard) return;
        if (figuren?.length) {
          this.loadFigurenRelCheck();
          this.renderFigurGraph();
        } else {
          this._resetFigurenRelCheck();
        }
      });

      // Kapitel umsortiert/umbenannt (tree/build.js setzt beide Maps neu) → Achse
      // des Figurengraphen neu; die Kapitelachse steht in der Render-Signatur.
      this.$watch(() => [window.__app._chapterIdOrderMap, window.__app._chapterLabelMap], () => {
        if (window.__app.showFiguresCard && Alpine.store('catalog').figuren?.length) {
          this.renderFigurGraph();
        }
      });

      // Theme-Wechsel (Hell/Dunkel) → neu zeichnen. Die Canvas-Farben stecken im
      // gezeichneten Bild; ein CSS-Wechsel erreicht sie nicht.
      this._themeObserver = observeThemeChange(() => {
        if (window.__app.showFiguresCard && Alpine.store('catalog').figuren?.length) {
          this.renderFigurGraph();
        }
      });

      // Native Fullscreen-API: State spiegeln, Canvas neu fitten, beim Verlassen
      // (Esc / Browser-UI) Toggle-Flag sauber zurücksetzen.
      attachFullscreenSync({
        resolveWrap: () => document.getElementById('figuren-graph')?.closest('.figuren-graph-wrap'),
        signal: this._lifecycle.signal,
        onChange: (active) => {
          this.figurenGraphFullscreen = active;
          if (this._figurenNetwork) {
            // vis-network hört auf window.resize → Canvas an neuen Container anpassen.
            window.dispatchEvent(new Event('resize'));
            requestAnimationFrame(() => this.fitGraph(200));
          }
        },
      });
    },

    destroy() {
      // Falls Karte im Vollbild abgebaut wird (Buchwechsel etc.): zuerst Browser-Fullscreen verlassen.
      if (document.fullscreenElement?.classList?.contains?.('figuren-graph-wrap')) {
        try { document.exitFullscreen?.(); } catch {}
      }
      this._lifecycle?.destroy();
      if (this._figurenAlterPollTimer) { clearInterval(this._figurenAlterPollTimer); this._figurenAlterPollTimer = null; }
      if (this._figurSchulPollTimer) { clearInterval(this._figurSchulPollTimer); this._figurSchulPollTimer = null; }
      if (this._figurStationPollTimer) { clearInterval(this._figurStationPollTimer); this._figurStationPollTimer = null; }
      if (this._soziogrammNaehePollTimer) { clearInterval(this._soziogrammNaehePollTimer); this._soziogrammNaehePollTimer = null; }
      this._themeObserver?.disconnect();
      this._themeObserver = null;
      if (this._figurenNetwork) { this._figurenNetwork.destroy(); this._figurenNetwork = null; }
      this._figurenNodes = null;
      this._figurenEdges = null;
      this._figurenHash = null;
      this._graphTheme = null;
      this.closeActionMenu();
    },

    // Memo-Helper (cards/card-memo.js); Reset über this._memos = {} (load-Pfad / book:changed).
    ...memoMethods,

    // UI-Helper: aus Comboboxen via x-effect mehrfach pro Render gerufen
    // (für _disabled + options), ausserdem Spaltenachse von Präsenz-Heatmap und
    // Graph-Swimlane. Memo auf Identität der Quell-Daten + Label-/Reihenfolge-Map
    // (tree/build.js setzt beide bei jedem Build neu) — ohne sie bliebe nach
    // Umsortieren oder Umbenennen die alte Kapitelfolge stehen.
    figurenKapitelOptionen() {
      const root = window.__app;
      const figuren = Alpine.store('catalog').figuren;
      return this._memo('kapitel', [figuren, root._chapterLabelMap, root._chapterIdOrderMap],
        () => root._kapitelOptionen((figuren || []).flatMap(f => (f.kapitel || []).map(k => k.chapter_id))));
    },

    _figurenKapitelFilter() {
      return activeFilterId(Alpine.store('catalogUi').figurenFilters.kapitelId, this.figurenKapitelOptionen());
    },

    figurenSeitenOptionen() {
      const root = window.__app;
      const figuren = Alpine.store('catalog').figuren;
      const kapitelId = this._figurenKapitelFilter();
      return this._memo('seiten', [figuren, kapitelId, root._pageIdOrderMap, root.$store.nav.pages], () => {
        if (!kapitelId) return [];
        return root._seitenOptionen([...computeFigurenSeiten(figuren, kapitelId)]);
      });
    },

    filteredFiguren() {
      const root = window.__app;
      const f = Alpine.store('catalogUi').figurenFilters;
      const figuren = root.$store.catalog.figuren;
      const orderMap = root._chapterIdOrderMap;
      const suche = f.suche ?? '';
      const typ = f.typ ?? '';
      const sort = f.sort ?? '';
      const locale = Alpine.store('shell').uiLocale;
      const kapitelId = this._figurenKapitelFilter();
      const seiteId = kapitelId ? activeFilterId(f.seiteId, this.figurenSeitenOptionen()) : '';
      // Die aufgeklappte Figur bleibt stehen, auch wenn ihr letzter Vorschlag
      // gerade erledigt wurde — sonst verschwände sie unter dem Klick.
      const mitVorschlag = this.figurenVorschlagFilterAktiv() ? this._figurenVorschlaege() : null;
      const ohneRand = this._figurenOhneRand();
      const offen = mitVorschlag || ohneRand ? Alpine.store('catalogUi').selectedFigurId : null;
      return this._memo('filtered', [figuren, orderMap, suche, typ, sort, locale, kapitelId, seiteId, mitVorschlag, ohneRand, offen], () => {
        let liste = figuren;
        if (mitVorschlag) liste = liste.filter(x => mitVorschlag.has(x.id) || x.id === offen);
        if (ohneRand) liste = ohneRandfiguren(liste, offen);
        return computeFilteredFiguren(liste, id => orderMap?.get(id), {
          suche, typ, sort, kapitelId, seiteId,
          typLabel: (t) => (t ? root.t('figuren.type.' + t) : ''),
        });
      });
    },

    // i18n aus einer Sub-Methode: `t` haengt am Root, die Karte greift ueber
    // window.__app darauf zu. Ein Helfer statt `window.__app?.t?.(…)` an jeder
    // Aufrufstelle — die Optional-Chaining-Kette verleitete zu hartcodierten
    // Fallback-Strings ("Fehler"), und die stehen dann ausserhalb der Locale-
    // Dateien (harte Regel „UI-Strings nur in i18n"). Alle drei gespreadeten
    // Reiter-Module (alter/lebenslauf/presence) nutzen ihn.
    _t(key, params) { return tLive(key, params); },

    // Buchwechsel/View-Reset: geladener Index gehoert zum alten Buch, ein
    // laufender Poll zu einem Job, dessen Ergebnis niemand mehr anzeigt.
    // `keepJob` (View-Reset, das Buch bleibt): der eigene Lauf pollt weiter, damit
    // Fortschritt und Ergebnis beim Zurückkommen da sind. Gilt gleich für Schulweg
    // und Stationen.
    _resetFigurenAlter({ keepJob = false } = {}) {
      if (!keepJob || !this.figurenAlterLoading) {
        if (this._figurenAlterPollTimer) { clearInterval(this._figurenAlterPollTimer); this._figurenAlterPollTimer = null; }
        this._figurenAlterJobId = null;
        this.figurenAlterLoading = false;
        this.figurenAlterProgress = 0;
        this.figurenAlterStatus = '';
      }
      this.figurenAlterData = null;
      this._figurenAlterRetry = false; // die Meldung galt dem alten Buch
      this._figurenAlterLoadedBookId = null;
      this._figurenAlterPending = null;
      this.figurenAlterOpenId = null;
      this.figurenAlterFilters = { suche: '', nur: '' };
      this.figurenAlterStichtag = { jahr: null, monat: '' };
      // Die Spaltenwahl zeigt auf Figuren des alten Buchs — sie muss mit, sonst
      // steht die Matrix beim naechsten Oeffnen leer da, ohne zu sagen warum.
      this.figurenLebenslaufIds = [];
      this.figurenLebenslaufFilters = { suche: '' };
    },

    ...graphMethods,
    ...presenceMethods,
    ...figurenAlterMethods,
    ...figurenTabDatenMethods,
    ...figurenLebenslaufMethods,
    ...plotBacklinkMethods,
    ...figurPflegeMethods,
    ...entityMergePickerMethods,
    ...figurenRelCheckMethods,
    ...figurenSchulwegMethods,
    ...figurenStationenMethods,
    ...figurenInnenlebenMethods,
    ...figurenVorschlaegeMethods,
    ...figurenRandMethods,
    ...chapterGroupViewMethods('figurenView', card => card.filteredFiguren(), () => Alpine.store('catalogUi').figurenFilters.suche),
    ...listWindowMethods,
    ...actionMenuMethods,
  }));
}
