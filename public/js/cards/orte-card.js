// Alpine.data('orteCard') — Sub-Komponente der Schauplatz-Karte.
//
// Eigener State: Meta-Flags (Loading/Progress/Status/PollTimer).
// Geteilt:
//   - `orte` (Alpine.store('catalog'))
//   - `orteFilters`/`selectedOrtId` (Alpine.store('catalogUi') —
//     app-navigation/Hash-Router schreiben darauf)
// Root behält:
//   - `loadOrte` (Root-Spread; von komplett-Job und Szenen-Trigger genutzt)
//   - `patchOrtCoords` (Koordinaten-Patch für Geo-Edits) und die Pflege-Calls
//     `createOrt`/`updateOrt`/`deleteOrt` (book/orte.js)
import { CARD_REQUEST } from './card-request.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { memoMethods } from './card-memo.js';
import { chapterGroupViewMethods } from './chapter-group-view.js';
import { isSelectedBook } from './book-guard.js';
import { activeFilterId, sameId } from '../chapter-filter.js';
import { orteMapMethods } from '../book/orte-map.js';
import { orteEditMethods, closedOrtEdit } from '../book/orte-edit.js';
import { orteInsightMethods } from '../book/orte-insights.js';
import { orteIdentityState, orteIdentityMethods } from '../book/orte-identity.js';
import { ORTE_AUFRAEUM_KEYS, orteFilterMethods, ortTiefenInGruppen } from '../book/orte-filter.js';
import { catalogListToken } from './catalog-store.js';
import { lsGet, lsSet } from '../safe-storage.js';
import { fetchJson } from '../utils/net.js';
import { plotBacklinkMethods } from '../book/plot-backlinks.js';
import { LIST_WINDOW_STEP_HEAVY, listWindowState, listWindowMethods } from '../list-window.js';
import { entityMergePickerState, entityMergePickerResetState, entityMergePickerMethods } from '../book/entity-merge-picker.js';
import { compareText } from '../i18n.js';
import { isSearching, rankByQuery } from '../search-rank.js';
import { actionMenuState, actionMenuMethods } from '../action-menu.js';
import { EVT } from '../events.js';

export function registerOrteCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  // Laufnummer je Katalog-Array (Referenz): macht «Katalog neu geladen» als
  // primitiver Wert beobachtbar. WeakMap auf das rohe Array — kein reaktiver Schreibzugriff.
  const catalogTicks = new WeakMap();
  let catalogSeq = 0;
  const catalogTick = (arr) => {
    const raw = window.Alpine.raw(arr);
    if (!raw || typeof raw !== 'object') return 0;
    if (!catalogTicks.has(raw)) catalogTicks.set(raw, ++catalogSeq);
    return catalogTicks.get(raw);
  };

  window.Alpine.data('orteCard', () => ({
    orteError: '',
    staleDeleting: false,
    viewMode: lsGet('orte.viewMode') === 'grid' ? 'grid' : 'list', // 'list' | 'grid' | 'map'
    // Geo-Karte (View-Mode 'map') — siehe book/orte-map.js.
    orteRealEnabled: false,   // book_settings.orte_real → blendet Karten-Tab ein
    geocodingId: null,        // loc-id, fuer die gerade ein Geocode laeuft
    geocodingAll: false,      // Batch-Geocode laeuft (sperrt Einzel-Buttons)
    highlightOrtId: null,     // Cross-Highlight Marker ↔ Locate-Liste
    orteMapStatus: '',
    geoLocked: lsGet('orte.geoLocked') !== '0', // verortete Marker gegen versehentliches Ziehen sperren (Default an)
    _geoUndoStack: [],        // Koordinaten-Verlauf (max 10 Schritte) — siehe orte-map-edit.js
    _geoRedoStack: [],
    geoHistoryBusy: false,    // Undo/Redo speichert gerade (sperrt die Knöpfe)
    // Manuelles Platzieren (book/orte-map-place.js).
    placingOrtId: null,       // Ort im Platzier-Modus: nächster Karten-Klick setzt ihn
    mapSearchQuery: '',       // Ortssuche auf der Karte (GET /geocode)
    mapSearchResults: null,   // null = keine Suche gelaufen, [] = nichts gefunden
    mapSearchActive: null,    // aktuell angezeigter Treffer
    mapSearchBusy: false,
    mapLayer: lsGet('orte.mapLayer') === 'satellite' ? 'satellite' : 'map', // Kartenhintergrund
    _placeEscHandler: null,   // Esc-Listener (Capture) während des Platzier-Modus
    _searchHitLayer: null,    // Leaflet-Kreis am Suchtreffer (Runtime-Handle)
    _mapOpenTurn: 0,          // zählt ensureOrteMap-Aufrufe; nur der letzte wartende baut
    _zoomAnchor: null,        // Zoom-Anker nach Drag/Platzieren (orte-map.js#_installZoomAnchor)
    _geoRev: 0,               // zählt Koordinaten-Änderungen in place → Memo-Dep der Karten-Listen
    _memos: {},               // Memo-Speicher (card-memo.js)
    _geoLang: 'de',
    _bookLand: null,          // book_settings.schauplatz_land → Startansicht der Karte ohne verorteten Ort
    _map: null,               // Leaflet-Instanz (transienter Runtime-Handle)
    _markers: null,           // Leaflet-LayerGroup
    _tileLayer: null,         // Leaflet-TileLayer (Runtime-Handle)
    _tileUrl: null,           // URL, mit der _tileLayer gebaut wurde
    _geocodeCancel: null,     // bricht eine laufende KI-Verortung beim Teardown ab
    _markerById: {},          // ort-id → Leaflet-Marker (Cross-Highlight-Lookup)
    _unlocatedLatLng: {},     // ort-id → { lat, lng }: stabile Raster-Position unverorteter Pins
    _expandedStacks: new Set(), // aufgefächerte Pin-Stapel (stackKey) — orte-map.js#_renderOrteMarkers
    _stackOf: {},             // ort-id → stackKey, solange der Stapel zugeklappt ist
    // Elternort-Vorschläge (book/orte-map-parents.js).
    parentSuggestBusy: false,
    _parentDismissRev: 0,     // zählt Verwerfen → Memo-Dep der Vorschlagsliste
    _gridRowsCache: null,     // Memo fuer orteGridRows() (Land-Label-Sort im Grid)
    // Memo für den orteFiltered-Getter: { sig, val }. Der Getter wird pro Render
    // mehrfach gelesen (Liste, Grid, Karte) und filtert + sortiert je voll —
    // Cache liefert bei unveränderten Eingaben dieselbe Array-Referenz zurück
    // (stabile Keys, kein Doppel-Compute in der Karte).
    _orteFilteredCache: null,
    _geocodeJobTimer: null,   // transienter Poll-Timer fuer den KI-Geocode-Fallback-Job
    _orteMapStatusTimer: null,// Auto-Clear-Timer fuer orteMapStatus
    // Liste rendert schrittweise (list-window.js): bei ~1000 Orten sonst Sekunden Main-Thread.
    ...listWindowState(LIST_WINDOW_STEP_HEAVY),
    _lifecycle: null,
    // Kennungswechsel nach einem Analyse-Lauf (book/orte-identity.js).
    ...orteIdentityState(),
    // Pflege-Formular (book/orte-edit.js): { mode: null|'new'|'edit', id, rowId, draft, orig, busy, error }.
    ortEdit: closedOrtEdit(),
    plotBacklinks: {},        // loc_id → Beats der Plot-Werkstatt (Detail „Im Plot“), non-fatal
    // «Zusammenführen mit …» (Menü, Zeilen-Knopf verwaister Orte): geteilter Merge-Picker.
    ...entityMergePickerState(),
    // Aktionsmenü je Schauplatz-Zeile (action-menu.js); Ziel = loc_id.
    ...actionMenuState(),

    init() {
      this.$watch('viewMode', (v) => {
        // 'map' nicht persistieren — Tab existiert nur bei orte_real.
        if (v === 'list' || v === 'grid') lsSet('orte.viewMode', v);
        if (v === 'map') this.ensureOrteMap();
        else this.cancelPlaceOrt();
        // Das Bearbeiten-Formular steht nur in der Liste: beim Verlassen speichern wie
        // beim Klick daneben, sonst bliebe es unsichtbar offen.
        if (v !== 'list') this.commitOrtEdit();
      });
      // Vor allen anderen Katalog-Beobachtern: erst die Kennungen nachziehen.
      this._merkeOrtRowIds();
      this.$watch(() => catalogListToken('orte'), () => this._ortIdentitaetAbgleich(Alpine.store('catalog').orte));
      // Karten-Marker reaktiv an den Filter koppeln. orteFiltered ist die
      // Marker-Quelle, aber Leaflet zeichnet imperativ — ohne Watch bleiben die
      // Marker nach Such-/Filteraenderung (inkl. Reset) stehen, waehrend die
      // Locate-Liste schon gefiltert ist. Signatur ueber die gefilterten ids
      // feuert nur bei echter Mengenaenderung (Drag/Geocode rendern selbst).
      // Ausgewählter Ort (Deep-Link, Palette, Sprung aus einer anderen Karte) muss im
      // gerenderten Fenster stehen, sonst findet scrollToWhenReady seine Zeile nie.
      // Beobachtet wird der Index, nicht die ID: beim Kaltstart steht die Auswahl
      // oft schon, bevor die Liste geladen ist.
      this.$watch(() => {
        const id = Alpine.store('catalogUi').selectedOrtId;
        return id == null ? -1 : this.kapitelListe().findIndex(o => o.id === id);
      }, (idx) => this.listWindowReveal(idx));
      // Neben der Orts-Menge zählt auch ein neu geladener Katalog (Live-Abgleich
      // aus anderem Tab/Gerät, Pflege, Komplettanalyse): gleiche IDs, aber neue
      // Positionen/Namen. Dann frisch zeichnen, ohne den Ausschnitt einzupassen.
      // Signatur bleibt ein String: ein zurückgegebenes Array würde Alpine tief
      // beobachten und bei jeder Koordinaten-Änderung in place feuern.
      this.$watch(
        () => `${catalogTick(this.$store.catalog.orte)}|${this.orteFiltered.map(o => o.id).join(',')}`,
        (sig, prev) => {
          const ids = (v) => String(v ?? '').slice(String(v ?? '').indexOf('|'));
          this.refreshOrteMarkersForFilter(ids(sig) !== ids(prev));
        },
      );
      this._lifecycle = setupCardLifecycle(this, {
        name: 'orte',
        showFlag: 'showOrteCard',
        tabRequest: { key: CARD_REQUEST.ORTE_TAB, apply: (tab) => { this.viewMode = tab; }, current: () => this.viewMode },
        timerKeys: ['_orteMapStatusTimer'],
        jobRuns: [{
          type: 'geocode-resolve', timer: '_geocodeJobTimer',
          idle: { geocodingId: null, geocodingAll: false, orteMapStatus: '' },
          attach: (job) => this._attachGeocode(job),
        }],
        resetState: { plotBacklinks: {}, orteError: '', staleDeleting: false, orteRealEnabled: false, geoHistoryBusy: false, parentSuggestBusy: false, highlightOrtId: null, ...entityMergePickerResetState(), ...listWindowState(LIST_WINDOW_STEP_HEAVY) },
        onHide: () => this.cancelPlaceOrt(),
        load: (root) => { this.loadPlotBacklinks('location'); return root.loadOrte(Alpine.store('nav').selectedBookId); },
        onShow: async (root) => {
          const tasks = [root.loadOrte(Alpine.store('nav').selectedBookId), this.loadOrteReal(), this.loadPlotBacklinks('location')];
          if (!root.$store.catalog.szenen.length) tasks.push(root.loadSzenen(Alpine.store('nav').selectedBookId));
          return (await Promise.all(tasks))[0];
        },
        extraListeners: [
          // Buchwechsel: Map verwerfen + auf Liste zuruecksetzen — neues Buch ist
          // evtl. nicht orte_real, und Marker-Daten stammen vom alten Buch.
          { type: EVT.BOOK_CHANGED, handler: () => { this._teardownMap(); this.ortEdit = closedOrtEdit(); this.ortIdentityNotice = ''; if (this.viewMode === 'map') this.viewMode = 'list'; } },
          { type: EVT.VIEW_RESET, handler: () => { this._teardownMap({ keepJob: true }); if (this.viewMode === 'map') this.viewMode = 'list'; } },
        ],
      });
    },

    destroy() {
      this.closeActionMenu();
      this._teardownMap();
      this._lifecycle?.destroy();
    },

    // Gefilterte + sortierte Orte für Liste/Grid/Karte. Filter-State + Kapitel-/
    // Seiten-Order leben am Root, darum via window.__app gelesen; der Cache ist
    // Karten-State (eine Referenz pro unveränderter Eingabe → stabile Keys).
    get orteFiltered() {
      const root = window.__app;
      const f = Alpine.store('catalogUi').orteFilters;
      const sig = [root.$store.catalog.orte, root.$store.catalog.szenen, root.$store.catalog.figuren, f.suche || '', f.figurId || '', f.kapitelId || '', f.szeneId || '', ...ORTE_AUFRAEUM_KEYS.map(k => f[k] || ''), root._chapterLabelMap, root._chapterIdOrderMap];
      const c = this._orteFilteredCache;
      if (c && c.sig.length === sig.length && c.sig.every((v, i) => v === sig[i])) return c.val;
      const { val, depth } = this._nestByParent(this._computeOrteFiltered(), isSearching(f.suche));
      this._orteFilteredCache = { sig, val, depth };
      return val;
    },

    // Einrücktiefe eines Orts in der gefilterten Liste (0 = Wurzel). Tiefe zählt nur
    // über Elternorte, die selbst in der Liste stehen — sonst hinge das Kind
    // eingerückt unter einem fremden Nachbarn. Nach Kapitel gruppiert gilt das je Gruppe.
    ortDepth(id) {
      if (this.kapitelGruppiert()) {
        const { groups } = this._kapitelAnsicht();
        return this._memo('gruppenTiefe', [groups], () => ortTiefenInGruppen(groups)).get(id) || 0;
      }
      this.orteFiltered;
      return this._orteFilteredCache?.depth.get(id) || 0;
    },

    // Verwaiste Orte («nicht mehr im Text»): sie stehen mit Stale-Badge in der
    // Liste und sind einzeln löschbar; die Sammelzeile darunter räumt sie auf.
    // Selbst angelegte Orte sind nie stale und bleiben unangetastet.
    get staleCount() {
      const orte = window.__app.$store.catalog.orte;
      return this._memo('stale', [orte], () => orte.filter(o => o.stale).length);
    },

    // Alle verwaisten Schauplätze des Buchs auf einmal (derselbe Endpunkt wie die
    // Danger-Zone der Bucheinstellungen). Danach wird der Katalog neu geladen
    // statt lokal gefiltert: Kinder eines gelöschten Ortes fallen per SET NULL
    // auf die Wurzel zurück und stehen sonst unter einem nicht mehr existierenden
    // Elternort.
    async deleteAllStale() {
      const n = this.staleCount;
      if (!n || this.staleDeleting) return;
      const app = window.__app;
      const bookId = Alpine.store('nav').selectedBookId;
      if (!await app.appConfirm({
        message: app.tn('orte.confirmDeleteAllStale', n),
        confirmLabel: app.t('common.delete'), danger: true,
      })) return;
      if (!isSelectedBook(bookId)) return;
      this.staleDeleting = true;
      this.orteError = '';
      try {
        await fetchJson(`/locations/${bookId}/stale`, { method: 'DELETE' });
        if (isSelectedBook(bookId)) await app.loadOrte(bookId);
      } catch (e) {
        console.error('[orte.deleteAllStale]', e);
        if (isSelectedBook(bookId)) this.orteError = app.t('orte.deleteFailed');
      } finally {
        if (isSelectedBook(bookId)) this.staleDeleting = false;
      }
    },

    // Unterorte direkt unter ihren Elternort ziehen (Tiefensuche, Geschwister in
    // der Reihenfolge der Sortierung). `ranked` (Suche): ein Ast steht so weit oben wie
    // sein bester Treffer, auch wenn den ein Unterort trägt. Zyklen aus Altbeständen brechen über `seen`.
    _nestByParent(list, ranked = false) {
      const ids = new Set(list.map(o => o.id));
      const kids = new Map();
      const roots = [];
      for (const o of list) {
        if (o.parent && o.parent !== o.id && ids.has(o.parent)) {
          if (!kids.has(o.parent)) kids.set(o.parent, []);
          kids.get(o.parent).push(o);
        } else roots.push(o);
      }
      if (ranked) {
        const byId = new Map(list.map(o => [o.id, o]));
        const best = new Map();
        list.forEach((o, i) => {
          for (let p = o; p && !(best.get(p.id) <= i); p = byId.get(p.parent)) best.set(p.id, i);
        });
        for (const branch of [roots, ...kids.values()]) branch.sort((a, b) => best.get(a.id) - best.get(b.id));
      }
      const val = [];
      const depth = new Map();
      const seen = new Set();
      const walk = (o, d) => {
        if (seen.has(o.id)) return;
        seen.add(o.id);
        val.push(o);
        depth.set(o.id, d);
        for (const k of (kids.get(o.id) || [])) walk(k, Math.min(d + 1, 3));
      };
      for (const r of roots) walk(r, 0);
      for (const o of list) if (!seen.has(o.id)) walk(o, 0);
      return { val, depth };
    },
    _computeOrteFiltered() {
      const root = window.__app;
      const f = Alpine.store('catalogUi').orteFilters;
      const q = f.suche ? f.suche.toLowerCase() : '';
      const kapitelId = activeFilterId(f.kapitelId, root.orteKapitelOptionen());
      // Die Suche trifft auch über die Elternkette: «Olten» findet «Hotel Krone › Zimmer 12».
      const byId = new Map(root.$store.catalog.orte.map(o => [o.id, o]));
      const ancestorNames = (o) => {
        const out = [];
        for (let p = byId.get(o.parent), n = 0; p && n < 8; p = byId.get(p.parent), n++) out.push(p.name);
        return out;
      };
      // … und über die Namen der Figuren am Ort: «Anna» findet ihre Schauplätze.
      const figNames = q
        ? new Map((root.$store.catalog.figuren || []).map(x => [x.id, `${x.name || ''} ${x.kurzname || ''}`]))
        : null;
      const matchText = (o) => !q || [o.name, o.typ, o.stimmung, o.beschreibung, o.land, ...ancestorNames(o),
        ...(o.figuren || []).map(id => figNames.get(id))]
        .some(v => v && String(v).toLowerCase().includes(q));
      const treffer = ORTE_AUFRAEUM_KEYS.filter(k => f[k]).map(k => [k, this._orteAufraeum()[k]])
        // Ohne Szenen im Buch sagt «ohne Szene» nichts (oder sie laden noch).
        .filter(([k]) => k !== 'ohneSzene' || root.$store.catalog.szenen.length).map(([, ids]) => ids);
      const orte = root.$store.catalog.orte.filter(o =>
        treffer.every(ids => ids.has(o.id)) &&
        matchText(o) &&
        (!f.figurId || (o.figuren || []).includes(f.figurId)) &&
        (!kapitelId || (o.kapitel || []).some(k => sameId(k.chapter_id, kapitelId))) &&
        (!f.szeneId || root.$store.catalog.szenen.some(s => String(s.id) === String(f.szeneId) && (s.ort_ids || []).includes(o.id)))
      ).sort((a, b) => {
        const aK = Math.min(...(a.kapitel || []).map(k => root._chapterIdIdx(k.chapter_id)), 9999);
        const bK = Math.min(...(b.kapitel || []).map(k => root._chapterIdIdx(k.chapter_id)), 9999);
        if (aK !== bK) return aK - bK;
        const aP = root._pageIdIdx(a.erste_erwaehnung_page_id);
        const bP = root._pageIdIdx(b.erste_erwaehnung_page_id);
        if (aP !== bP) return aP - bP;
        return compareText(a.name, b.name);
      });
      return rankByQuery(orte, f.suche, o => [
        [o.name], [o.typ, o.land, ...ancestorNames(o), ...(o.figuren || []).map(id => figNames.get(id))], [o.stimmung, o.beschreibung],
      ]);
    },

    ...memoMethods,
    ...orteMapMethods,
    ...orteEditMethods,
    ...orteInsightMethods,
    ...orteIdentityMethods,
    ...orteFilterMethods,
    ...plotBacklinkMethods,
    // Grid und Karte haben ihre eigene Ordnung, darum nur in der Liste.
    ...chapterGroupViewMethods('orteView', card => card.orteFiltered,
      () => Alpine.store('catalogUi').orteFilters.suche, card => card.viewMode === 'list'),
    ...listWindowMethods,
    ...entityMergePickerMethods,
    ...actionMenuMethods,
  }));
}
