// Koordinaten-Änderungen der Geo-Karte (Orte-Karte, View-Mode 'map'): Verlauf
// (Rückgängig/Wiederholen), KI-Verortung, Georeferenz löschen. Gespreadet über
// orteMapMethods (orte-map.js) in Alpine.data('orteCard').
//
// Jede Koordinaten-Mutation läuft über `_setOrtCoords` — sie zählt `_geoRev`
// hoch, an dem die memoisierten Listen (orteMapped, unlocatedOrte, Erb-Positionen)
// hängen; die Orte selbst werden in place geändert, die Array-Referenz bleibt.
//
// Verlauf: ein Eintrag ist eine LISTE von Snapshots [{ id, lat, lng, geo }] (lat/lng
// null = unverortet, geo = KI-Herkunft { query, land, fallback } des Stands) —
// Einzel-Drag, Georeferenz löschen, «Alle löschen» und eine KI-Verortung sind je
// ein Schritt. Manuelle Änderungen persistiert der Koordinaten-Patch
// (app.patchOrtCoords) optimistisch; der Server nullt dabei die KI-Herkunft
// (geo_query/geo_land/geo_fallback), der Browser spiegelt das. Rückgängig und
// Wiederholen schicken den Snapshot samt `geo` — sie stellen einen früheren Stand
// her, keine neue Hand-Entscheidung, und lassen den Resolve-Cache stehen.

import { fetchJson } from '../utils.js';
import { loadLeaflet } from '../lazy-libs.js';
import { startPoll, isCancelledJob } from '../cards/job-helpers.js';
import { isSelectedBook } from '../cards/book-guard.js';
import { trackUsageEvent } from '../usage-event.js';

const GEO_HISTORY_MAX = 10;
// = MAX_ITEMS in routes/jobs/geocode.js: mehr Orte nimmt ein Job nicht an.
export const GEOCODE_BATCH = 200;

function abortError() {
  const e = new Error('aborted');
  e.name = 'AbortError';
  return e;
}

// Zeile eines Orts bzw. Job-Treffers: die loc_id vergibt eine Komplettanalyse neu, auch
// während einer Verortung; die row_id bleibt.
const rowKey = (o) => (o.row_id != null ? `r${o.row_id}` : `i${o.id}`);

export const orteMapEditMethods = {
  // Koordinaten eines Orts in place setzen. `manual` = Hand-Entscheidung (Patch):
  // die KI-Herkunft gilt nicht mehr, wie serverseitig in patchOrtCoords.
  _setOrtCoords(t, lat, lng, { manual = true } = {}) {
    t.lat = lat;
    t.lng = lng;
    if (manual) { t.geo_query = null; t.geo_land = null; t.geo_fallback = null; }
    this._geoRev++;
  },

  _coordState(t) {
    return { lat: t.lat, lng: t.lng, geo_query: t.geo_query ?? null, geo_land: t.geo_land ?? null, geo_fallback: t.geo_fallback ?? null };
  },

  _restoreCoordState(t, s) {
    t.lat = s.lat;
    t.lng = s.lng;
    t.geo_query = s.geo_query;
    t.geo_land = s.geo_land;
    t.geo_fallback = s.geo_fallback ?? null;
    this._geoRev++;
  },

  // Verlaufs-Snapshot eines Orts: Position + KI-Herkunft (für Rückgängig/Wiederholen).
  _geoSnapshot(t) {
    return {
      id: t.id, lat: t.lat ?? null, lng: t.lng ?? null,
      geo: { query: t.geo_query ?? null, land: t.geo_land ?? null, fallback: t.geo_fallback ?? null },
    };
  },

  async _rerenderMarkers(fit = false) {
    if (this.viewMode !== 'map' || !this._map) return;
    const L = await loadLeaflet();
    this._renderOrteMarkers(L, fit);
  },

  // Patches optimistisch anwenden: In-Memory setzen, speichern, bei Fehler den
  // vollständigen Vorzustand (inkl. KI-Herkunft) zurück. Ein Patch mit `geo`
  // (Verlaufs-Snapshot) stellt auch die KI-Herkunft her. Liefert true/false.
  async _patchCoordsOptimistic(patches) {
    const app = window.__app;
    const byId = new Map(app.$store.catalog.orte.map(o => [o.id, o]));
    const live = patches.filter(p => byId.has(p.id));
    if (!live.length) return true;
    const before = live.map(p => [byId.get(p.id), this._coordState(byId.get(p.id))]);
    for (const p of live) {
      const t = byId.get(p.id);
      if (p.geo) {
        const located = p.lat != null && p.lng != null;
        this._restoreCoordState(t, {
          lat: p.lat, lng: p.lng, geo_query: p.geo.query ?? null, geo_land: p.geo.land ?? null,
          geo_fallback: located ? (p.geo.fallback ?? null) : null,
        });
      } else {
        this._setOrtCoords(t, p.lat, p.lng);
      }
    }
    const ok = await app.patchOrtCoords(live.map(p => ({
      id: p.id, lat: p.lat, lng: p.lng, expect_id: byId.get(p.id).row_id, ...(p.geo ? { geo: p.geo } : {}),
    })));
    if (!ok) {
      for (const [t, s] of before) this._restoreCoordState(t, s);
      this.setOrteMapStatus(app.t('orte.map.saveFailed'));
    }
    return ok;
  },

  // --- Verlauf ---------------------------------------------------------------

  // Vorzustand vor einer Änderung sichern (Liste von _geoSnapshot). Neuer Schritt
  // verwirft den Redo-Stack.
  _pushGeoHistory(items) {
    if (!items?.length) return;
    this._geoUndoStack.push(items);
    if (this._geoUndoStack.length > GEO_HISTORY_MAX) this._geoUndoStack.shift();
    this._geoRedoStack = [];
  },

  // Eintrag anwenden; der aktuelle Stand der betroffenen Orte wandert auf den
  // Gegen-Stack. Gelöschte Orte fallen still heraus. false = Speichern scheiterte.
  async _applyGeoSnapshot(items, counterStack) {
    const orte = window.__app.$store.catalog.orte;
    const live = items.filter(s => orte.some(o => o.id === s.id));
    if (!live.length) return true;
    const cur = live.map(s => this._geoSnapshot(orte.find(o => o.id === s.id)));
    if (!await this._patchCoordsOptimistic(live)) return false;
    counterStack.push(cur);
    await this._rerenderMarkers(false);
    return true;
  },

  // Undo/Redo nie verschachtelt: der Knopf ist während des Speicherns gesperrt,
  // ein gescheiterter Schritt kehrt auf seinen Stack zurück.
  async _stepGeoHistory(from, to) {
    if (this.geoHistoryBusy) return;
    const snap = from.pop();
    if (!snap) return;
    this.geoHistoryBusy = true;
    try {
      if (!await this._applyGeoSnapshot(snap, to)) from.push(snap);
    } finally {
      this.geoHistoryBusy = false;
    }
  },

  undoGeoMove() {
    if (this._geoUndoStack.length) trackUsageEvent('orte.map', { action: 'undo' });
    return this._stepGeoHistory(this._geoUndoStack, this._geoRedoStack);
  },
  redoGeoMove() {
    if (this._geoRedoStack.length) trackUsageEvent('orte.map', { action: 'redo' });
    return this._stepGeoHistory(this._geoRedoStack, this._geoUndoStack);
  },

  _resetGeoHistory() {
    this._geoUndoStack = [];
    this._geoRedoStack = [];
  },

  // Marker abgelegt: Position speichern (ein Verlaufsschritt).
  async _onMarkerDropped(id, lat, lng) {
    const t = window.__app.$store.catalog.orte.find(x => x.id === id);
    if (!t) return;
    const prev = this._geoSnapshot(t);
    if (await this._patchCoordsOptimistic([{ id, lat, lng }])) this._pushGeoHistory([prev]);
    await this._rerenderMarkers(false);
  },

  // --- KI-Verortung ----------------------------------------------------------

  // KI-first-Verortung für bis zu GEOCODE_BATCH Orte. Der Server normalisiert
  // jedes Label auf eine präzise reale Anfrage («Badi Olten» → «Olten») und
  // geocodet sie; Koordinaten und KI-Herkunft persistiert der Job selbst, hier
  // werden sie nur gespiegelt. Liefert das Set der Zeilen (rowKey) mit Treffer. Wirft bei
  // Fehler (Netz, Job gescheitert) — «kein Treffer» und «Fehler» sind verschieden —
  // und mit AbortError, wenn Buch gewechselt oder Karte abgeräumt wurde.
  async _geocodeViaAI(items) {
    const app = window.__app;
    const hits = new Set();
    const bookId = Alpine.store('nav').selectedBookId;
    if (!items.length || !bookId) return hits;
    const resp = await fetchJson('/jobs/geocode-resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        book_id: bookId,
        items: items.map(o => ({ id: o.id, row_id: o.row_id, name: (o.name || '').trim() })),
      }),
    });
    if (!resp?.jobId) throw new Error('geocode-resolve: no jobId');
    if (!isSelectedBook(bookId)) throw abortError();

    const results = await new Promise((resolve, reject) => {
      // Teardown (Buchwechsel, Karte zu) räumt den Poll-Timer ab, ohne dass
      // startPoll einen Handler ruft — sonst hinge das Promise für immer.
      this._geocodeCancel = () => reject(abortError());
      startPoll(this, {
        timerProp: '_geocodeJobTimer',
        jobId: resp.jobId,
        onDone: (job) => resolve(Array.isArray(job?.result?.results) ? job.result.results : []),
        onError: () => reject(new Error('geocode-resolve: job failed')),
        onNotFound: () => reject(new Error('geocode-resolve: job not found')),
      });
    }).finally(() => { this._geocodeCancel = null; });
    if (!isSelectedBook(bookId)) throw abortError();

    for (const r of results) {
      // `skipped`: der Ort bekam während des Laufs eine Hand-Position — der Job
      // hat ihn nicht überschrieben, der Browser auch nicht.
      if (!r || r.lat == null || r.lng == null || r.skipped) continue;
      const t = this._ortOfRow(rowKey(r));
      // Startseite während des Laufs: der Katalog ist geleert, der Job hat gespeichert.
      if (!t) { if (!app.$store.catalog.orte.length) hits.add(rowKey(r)); continue; }
      if (t.lat != null && t.lng != null) {
        // Der Katalog kam inzwischen neu und brachte den Treffer schon mit.
        if (t.lat === r.lat && t.lng === r.lng) hits.add(rowKey(r));
        continue;
      }
      this._setOrtCoords(t, r.lat, r.lng, { manual: false });
      t.geo_query = r.ort || null;
      t.geo_land = r.land || null;
      t.geo_fallback = r.fallback || null;
      hits.add(rowKey(r));
    }
    return hits;
  },

  /** Laufenden Job übernehmen (cards/card-job-runs.js): Neuladen, zurück zum Buch, anderer
   *  Tab. Die Treffer hat der Job gespeichert — am Ende nur den Katalog neu laden. */
  _attachGeocode(job) {
    if (this.geocodingId) return; // eigener Start unterwegs
    const app = window.__app;
    const bookId = Alpine.store('nav').selectedBookId;
    const finish = (status = '') => { this.geocodingAll = false; this.setOrteMapStatus(status); };
    this.geocodingAll = true;
    this.setOrteMapStatus(app.t('orte.map.geocoding'), true);
    startPoll(this, {
      timerProp: '_geocodeJobTimer',
      jobId: job.id,
      onDone: async () => { finish(); await app.loadOrte(bookId); await this._rerenderMarkers(true); },
      onError: (j) => finish(app.t(isCancelledJob(j) ? 'job.cancelled' : 'orte.map.geocodeFailed')),
      onNotFound: () => finish(),
    });
  },

  // Verortete Treffer als einen Verlaufsschritt sichern (Rückgängig = wieder
  // unverortet, mit der KI-Herkunft von vor dem Lauf). `before`: Map rowKey →
  // _geoSnapshot, aufgenommen vor dem Job; die Kennung ist die von jetzt.
  _pushGeocodeHistory(hits, before) {
    this._pushGeoHistory([...hits].map(k => ({ ...before.get(k), id: this._ortOfRow(k)?.id })).filter(s => s.id != null));
  },

  _ortOfRow(key) {
    return window.__app.$store.catalog.orte.find(o => rowKey(o) === key) || null;
  },

  _snapshotsOf(items) {
    return new Map(items.map(o => [rowKey(o), this._geoSnapshot(o)]));
  },

  _reportGeocodeError(e) {
    if (e?.name === 'AbortError') { this.setOrteMapStatus(''); return; }
    console.error('[geocode]', e);
    this.setOrteMapStatus(window.__app.t('orte.map.geocodeFailed'));
  },

  // Einen Ort verorten. Bleibt er unverortet (rein fiktiv / kein Treffer), zeigt
  // der Render-Pfad einen roten Pin in der Kartenmitte (User korrigiert per Drag).
  async geocodeOrt(o) {
    if (this.geocodingId || this.geocodingAll) return;
    const app = window.__app;
    this.geocodingId = o.id;
    this.setOrteMapStatus(app.t('orte.map.aiResolving', { name: o.name }), true);
    trackUsageEvent('orte.map', { action: 'geocode' });
    const before = this._snapshotsOf([o]);
    try {
      const hits = await this._geocodeViaAI([o]);
      const hit = hits.has(rowKey(o));
      this._pushGeocodeHistory(hits, before);
      const t0 = this._ortOfRow(rowKey(o));
      const key = !hit ? 'orte.map.unresolved' : (t0?.geo_fallback ? 'orte.map.geocodedApprox' : 'orte.map.geocoded');
      this.setOrteMapStatus(app.t(key, { name: o.name, town: t0?.geo_fallback || '' }));
      await this._rerenderMarkers(false);
      const t = this._ortOfRow(rowKey(o));
      if (hit && t && this._map) this._map.setView([t.lat, t.lng], Math.max(this._map.getZoom(), 6));
    } catch (e) {
      this._reportGeocodeError(e);
    } finally {
      this.geocodingId = null;
    }
  },

  // Alle gefilterten Orte ohne Koordinaten verorten, in Blöcken zu GEOCODE_BATCH
  // (ein Job je Block, nacheinander). Scheitert ein Block, bleiben die Treffer
  // der vorherigen erhalten (der Job hat sie schon gespeichert) und landen im Verlauf.
  async geocodeAllUnlocated() {
    if (this.geocodingId || this.geocodingAll) return;
    const app = window.__app;
    const todo = this.unlocatedOrte();
    if (!todo.length) return;
    this.geocodingAll = true;
    this.setOrteMapStatus(app.t('orte.map.batchAi', { n: todo.length }), true);
    trackUsageEvent('orte.map', { action: 'geocode-all' });
    const before = this._snapshotsOf(todo);
    const hits = new Set();
    let failure = null;
    try {
      for (let i = 0; i < todo.length; i += GEOCODE_BATCH) {
        if (i > 0) this.setOrteMapStatus(app.t('orte.map.batchAiProgress', { done: i, total: todo.length }), true);
        try {
          for (const key of await this._geocodeViaAI(todo.slice(i, i + GEOCODE_BATCH))) hits.add(key);
        } catch (e) { failure = e; break; }
      }
      if (failure?.name === 'AbortError') { this.setOrteMapStatus(''); return; }
      this._pushGeocodeHistory(hits, before);
      // fit=true zeigt bewusst den ganzen frisch verorteten Satz.
      await this._rerenderMarkers(true);
      if (failure) this._reportGeocodeError(failure);
      else this.setOrteMapStatus(app.t('orte.map.batchDone', { hits: hits.size, total: todo.length }));
    } finally {
      this.geocodingAll = false;
    }
  },

  // --- Georeferenz löschen ---------------------------------------------------

  // Falsch gesetzte Georeferenz löschen — Schauplatz bleibt, nur lat/lng raus.
  async clearGeoref(o) {
    const app = window.__app;
    const t = app.$store.catalog.orte.find(x => x.id === o.id);
    if (!t || (t.lat == null && t.lng == null)) return;
    const prev = this._geoSnapshot(t);
    trackUsageEvent('orte.map', { action: 'clear' });
    if (!await this._patchCoordsOptimistic([{ id: t.id, lat: null, lng: null }])) return;
    this._pushGeoHistory([prev]);
    this.setOrteMapStatus(app.t('orte.map.georefCleared', { name: o.name }));
    await this._rerenderMarkers(false);
  },

  // Alle Georeferenzen des Buchs entfernen (nicht nur der aktuelle Filter).
  // Destruktiv → Bestätigung; als ein Verlaufsschritt rückgängig machbar.
  async clearAllGeorefs() {
    if (this.geocodingId || this.geocodingAll) return;
    const app = window.__app;
    const located = app.$store.catalog.orte.filter(o => o.lat != null || o.lng != null);
    if (!located.length) return;
    const ok = await app.appConfirm({
      message: app.t('orte.map.clearAllConfirm', { n: located.length }),
      confirmLabel: app.t('orte.map.clearAll'),
      danger: true,
    });
    if (!ok) return;
    trackUsageEvent('orte.map', { action: 'clear-all' });
    const prev = located.map(o => this._geoSnapshot(o));
    if (!await this._patchCoordsOptimistic(located.map(o => ({ id: o.id, lat: null, lng: null })))) return;
    this._pushGeoHistory(prev);
    this.setOrteMapStatus(app.t('orte.map.allGeorefsCleared', { n: located.length }));
    await this._rerenderMarkers(false);
  },
};
