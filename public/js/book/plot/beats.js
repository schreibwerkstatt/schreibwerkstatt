// Plot-Werkstatt: Beat-CRUD (flach + grid-zellen-granular), Verwerfen-Flag,
// Intensität/Figuren-Draft und Drag-&-Drop-Reordering über beide Pfade.

import { fetchJson } from '../../utils.js';
import { mergeBeatRow, beatFieldsEqual } from './constants.js';

export const beatsMethods = {
  // ── Beat anlegen (flach + Grid-Zelle teilen den Kern) ───────────────────────
  // Flach: akt-only (thread_id null), Selektor `[data-add-beat-act]`, Add-Modus
  // über `addingActId`. Grid: zell-granular (thread_id gesetzt), Selektor
  // `[data-add-beat-cell]`, Add-Modus über `addingCell`. Die öffentlichen Methoden
  // (von den Partials referenziert) bleiben dünn und delegieren an die Kerne.

  // Das Eingabefeld einer Add-Zone refokussieren (nach dem Stapeln eines Beats).
  _focusAddInput(scopeSelector) {
    this.$root?.querySelector(`${scopeSelector} .plot-add-beat-input`)?.focus();
  },

  // Gemeinsamer Speicherpfad. cancel/refocus/close kapseln den einzigen
  // Unterschied (addingActId vs addingCell). threadId === null im flachen Pfad.
  async _createBeatInline({ actId, threadId, keepAdding, cancel, refocus, close }) {
    const titel = (this.newBeatTitel || '').trim();
    if (!titel) { cancel(); return; }
    // Doppel-Enter / Undo im Flug: kein zweiter POST, kein verschluckter Record
    // (der Titel bleibt im Feld stehen).
    const m = this._beginMutation();
    if (!m) return;
    try {
      const beat = await fetchJson('/plot/beats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: m.bookId, act_id: actId, thread_id: threadId ?? null, titel }),
      });
      if (!m.ok()) return;
      this.beats = [...this.beats, beat];
      this._memos = {};
      this._recordCreate('beat', beat?.id);
      this.newBeatTitel = '';
      this.errorMessage = '';
      if (keepAdding) this.$nextTick(refocus); else close();
    } catch (e) {
      if (m.ok()) this.errorMessage = this._plotErrorText(e);
    } finally { m.end(); }
  },

  // Auto-Save beim Verlassen des Eingabefelds (analog Akt-Umbenennen). NICHT
  // speichern, wenn der Fokus auf die Add-Buttons (Hinzufügen/Abbrechen) oder ins
  // LanguageTool-Badge/-Popover wandert — die behandeln den Klick selbst bzw. der
  // User korrigiert gerade Rechtschreibung. Leeres Feld → Add-Modus nur schliessen.
  //
  // Der Spellcheck-Dispatcher wickelt das Feld beim Fokus in ein
  // <span class="lt-field-wrap"> — der DOM-Move feuert ein synchrones blur,
  // obwohl der Fokus unmittelbar danach wiederhergestellt wird. Würde blur sofort
  // canceln (leeres Feld beim ersten Klick), blendete das x-if das Input direkt
  // wieder aus und der User kann gar nichts eingeben. Darum eine Frame deferren und
  // nur reagieren, wenn der Fokus das Feld wirklich verlassen hat (analog onActBlur).
  _deferAddBeatBlur(ev, isActive, cancel, save) {
    if (this.busy || !isActive()) return;
    const to = ev?.relatedTarget;
    if (to?.closest?.('.plot-add-beat-actions, .lt-badge, .lt-popover')) return;
    if (document.querySelector('.lt-popover')) return;
    const input = ev?.target || null;
    requestAnimationFrame(() => {
      if (this.busy || !isActive()) return;
      if (input && document.activeElement === input) return;
      if (!(this.newBeatTitel || '').trim()) { cancel(); return; }
      save();
    });
  },

  // ── Flaches Board (akt-only) ────────────────────────────────────────────────
  startAddBeat(actId) {
    this.addingActId = actId;
    this.newBeatTitel = '';
    this.$nextTick(() => this._focusAddInput(`[data-add-beat-act="${actId}"]`));
  },
  cancelAddBeat() { this.addingActId = null; this.newBeatTitel = ''; },

  // keepAdding=true (Enter / „Hinzufügen"): Feld leeren + refokussieren zum
  // schnellen Stapeln. keepAdding=false (Blur): speichern + Add-Modus schliessen.
  saveNewBeat(actId, { keepAdding = true } = {}) {
    return this._createBeatInline({
      actId, threadId: null, keepAdding,
      cancel: () => this.cancelAddBeat(),
      refocus: () => this._focusAddInput(`[data-add-beat-act="${actId}"]`),
      close: () => { this.addingActId = null; },
    });
  },

  onAddBeatBlur(actId, ev) {
    this._deferAddBeatBlur(ev,
      () => this.addingActId === actId,
      () => this.cancelAddBeat(),
      () => this.saveNewBeat(actId, { keepAdding: false }));
  },

  // ── Grid-Zelle (Akt × Strang) ───────────────────────────────────────────────
  // addingCell ist der Zell-Schlüssel `${actId}:${threadId|null}`.
  _cellKey(actId, threadId) { return `${actId}:${threadId == null ? 'null' : threadId}`; },

  startAddBeatCell(actId, threadId) {
    this.addingCell = this._cellKey(actId, threadId);
    this.newBeatTitel = '';
    this.$nextTick(() => this._focusAddInput(`[data-add-beat-cell="${this.addingCell}"]`));
  },
  cancelAddBeatCell() { this.addingCell = null; this.newBeatTitel = ''; },

  saveNewBeatCell(actId, threadId, { keepAdding = true } = {}) {
    return this._createBeatInline({
      actId, threadId: threadId ?? null, keepAdding,
      cancel: () => this.cancelAddBeatCell(),
      refocus: () => this._focusAddInput(`[data-add-beat-cell="${this._cellKey(actId, threadId)}"]`),
      close: () => { this.addingCell = null; },
    });
  },

  onAddBeatCellBlur(actId, threadId, ev) {
    const key = this._cellKey(actId, threadId);
    this._deferAddBeatBlur(ev,
      () => this.addingCell === key,
      () => this.cancelAddBeatCell(),
      () => this.saveNewBeatCell(actId, threadId, { keepAdding: false }));
  },

  // Ein offener ANDERER Beat wird zuerst committet (wie Klick ausserhalb), erst
  // danach überschreibt der neue Draft den alten — sonst gingen dessen Edits still
  // verloren (der @click.outside des alten Panels feuert NACH diesem Handler und
  // sieht editingBeatId schon umgesetzt). Scheitert das Speichern, bleibt der alte
  // Beat offen. Derselbe Beat erneut (z. B. Spannungsbogen-Punkt) → Draft bleibt.
  async startEditBeat(beat) {
    if (!beat) return false;
    if (this.editingBeatId === beat.id) return true;
    if (this.editingBeatId != null) {
      const prev = (this.beats || []).find(b => b.id === this.editingBeatId);
      if (prev) {
        // Der Permalink wechselt direkt von Beat zu Beat: ohne den Merker nullte
        // das Schliessen ihn dazwischen und legte einen Verlaufsschritt an.
        this._beatSwitching = true;
        let ok;
        try { ok = await this.commitEditBeat(prev); } finally { this._beatSwitching = false; }
        if (ok === false) return false;
      } else {
        this.cancelEditBeat();
      }
    }
    this.editingBeatId = beat.id;
    this.relDraftTyp = '';
    this.relDraftTarget = '';
    // Permalink-Spiegel für den Beat (#book/X/plot/<beatId>): Hash-Router liest
    // Alpine.store('nav').plotBeatId. editingBeatId bleibt SSoT in der Karte.
    if (window.Alpine) window.Alpine.store('nav').plotBeatId = beat.id;
    this.beatDraft = {
      titel: beat.titel || '',
      beschreibung: beat.beschreibung || '',
      status: beat.status || 'geplant',
      chapter_id: beat.chapter_id || '',
      intensitaet: beat.intensitaet || null,
      zeit: beat.zeit || '',
      figure_ids: [...(beat.fig_ids || [])],
      draft_figure_ids: [...(beat.draft_fig_ids || [])],
      motif_ids: (beat.motifs || []).map(m => m.id),
      location_ids: (beat.locations || []).map(l => l.id),
    };
    return true;
  },
  cancelEditBeat() {
    this.editingBeatId = null;
    if (window.Alpine && !this._beatSwitching) window.Alpine.store('nav').plotBeatId = null;
  },

  // Zahl der gesetzten Einordnungs-Felder im Entwurf (Kapitel, Zeit, Figuren,
  // Schauplaetze, Motive) — Badge am zugeklappten „Einordnung"-Toggle.
  beatDraftDetailCount() {
    const d = this.beatDraft || {};
    return (d.chapter_id ? 1 : 0) + ((d.zeit || '').trim() ? 1 : 0)
      + (d.figure_ids || []).length + (d.draft_figure_ids || []).length
      + (d.location_ids || []).length + (d.motif_ids || []).length;
  },

  // Klick ausserhalb des Edit-Panels und Cmd/Ctrl+S (`$editKeys` im Template):
  // Änderungen committen (wie Save) und dann schliessen. Leerer Titel → nichts Sinnvolles zu speichern, einfach verwerfen
  // (saveEditBeat würde sonst mit Fehler offen bleiben).
  // true = gespeichert/verworfen (Panel zu), false = Speichern gescheitert.
  async commitEditBeat(beat) {
    if (!(this.beatDraft.titel || '').trim()) { this.cancelEditBeat(); return true; }
    return this.saveEditBeat(beat);
  },

  // Deep-Link-Ziel öffnen: Beat suchen → Edit + zentriert ins Bild. Noch nicht
  // geladenes Board → ID merken, loadBoard() ruft uns danach mit fromLoad erneut
  // auf. Fehlt die ID auch im frisch geladenen Board (gelöscht, fremder Link),
  // wird sie verworfen statt endlos neu geparkt. Ohne ID (Zurück auf das Board)
  // schliesst der offene Beat; ungespeicherte Eingaben hat der Hash-Router da
  // schon geklärt (unsaved.js).
  _focusBeatById(rawId, { fromLoad = false } = {}) {
    if (rawId == null) {
      this._pendingFocusBeatId = null;
      if (this.editingBeatId != null) this.cancelEditBeat();
      return;
    }
    const id = parseInt(rawId);
    if (!Number.isInteger(id)) return;
    // Der Router hat die ID schon in den Store gelegt: zurück auf den Beat, der
    // wirklich offen ist.
    const restoreNav = () => {
      const nav = window.Alpine?.store('nav');
      if (nav && String(nav.plotBeatId) === String(id)) nav.plotBeatId = this.editingBeatId ?? null;
    };
    const beat = (this.beats || []).find(b => b.id === id);
    if (!beat) {
      if (!fromLoad) {
        this._pendingFocusBeatId = id;
        // Board steht schon: frisch laden, sonst bliebe die ID geparkt.
        if (!this.loading) this.loadBoard();
        return;
      }
      restoreNav();
      window.__app?._hashEntryGone?.('plot', id);
      return;
    }
    // Über denselben Weg wie jeder Sprung von aussen: Filter/Faltung/Archiv
    // aufmachen, dann öffnen (board-ui.js#openBeatFromOutside).
    Promise.resolve(this.openBeatFromOutside(beat)).then((ok) => { if (ok === false) restoreNav(); });
  },

  intensitaetScale() { return [1, 2, 3, 4, 5]; },

  // Intensität setzen — erneuter Klick auf den aktiven Wert löscht ihn (null).
  setBeatDraftIntensitaet(n) {
    this.beatDraft.intensitaet = (this.beatDraft.intensitaet === n) ? null : n;
  },

  // Kombinierte Figuren-Combobox (zwei Quellen als opt-Gruppen, wie in der
  // Motiv-Werkstatt): Präfix fig: → Katalog-Figur (TEXT-fig_id), draft: →
  // Werkstatt-Figur (INTEGER draft_figures.id). Fügt nur hinzu (Set-dedupe);
  // Entfernen läuft über die Chip-Buttons (toggleBeatDraft*Figure).
  addBeatFigureLink(val) {
    if (val == null || val === '') return;
    const s = String(val);
    if (s.startsWith('draft:')) {
      const id = parseInt(s.slice(6));
      if (Number.isInteger(id) && !this.beatDraft.draft_figure_ids.includes(id)) {
        this.beatDraft.draft_figure_ids = [...this.beatDraft.draft_figure_ids, id];
      }
    } else {
      const id = s.startsWith('fig:') ? s.slice(4) : s;
      if (!this.beatDraft.figure_ids.includes(id)) {
        this.beatDraft.figure_ids = [...this.beatDraft.figure_ids, id];
      }
    }
  },

  toggleBeatDraftFigure(figId) {
    const set = new Set(this.beatDraft.figure_ids);
    if (set.has(figId)) set.delete(figId); else set.add(figId);
    this.beatDraft.figure_ids = [...set];
  },

  // Werkstatt-Figur (draft_figures.id, INTEGER) im Beat an-/abwählen.
  toggleBeatDraftWerkstattFigure(draftId) {
    const set = new Set(this.beatDraft.draft_figure_ids);
    if (set.has(draftId)) set.delete(draftId); else set.add(draftId);
    this.beatDraft.draft_figure_ids = [...set];
  },

  // Motiv (motifs.id, INTEGER) im Beat an-/abwählen — schreibt in dieselbe
  // motif_beats-Brücke wie die Motiv-Werkstatt (Beat-Achse, Full-Replace beim Save).
  toggleBeatDraftMotif(motifId) {
    const set = new Set(this.beatDraft.motif_ids);
    if (set.has(motifId)) set.delete(motifId); else set.add(motifId);
    this.beatDraft.motif_ids = [...set];
  },

  // Schauplatz (locations.loc_id, TEXT) im Beat an-/abwählen.
  toggleBeatDraftOrt(locId) {
    const set = new Set(this.beatDraft.location_ids);
    if (set.has(locId)) set.delete(locId); else set.add(locId);
    this.beatDraft.location_ids = [...set];
  },

  // Reentrance-sicher: Commit-Wege (Enter, Cmd+S, Klick ausserhalb, Wechsel auf
  // einen anderen Beat via startEditBeat) können im selben Klick zusammenfallen —
  // ein zweiter Aufruf während des Flights teilt dessen Ergebnis statt doppelt
  // zu PATCHen. Liefert true (gespeichert bzw. nichts zu speichern) / false.
  saveEditBeat(beat) {
    if (this._beatSavePromise) return this._beatSavePromise;
    const p = this._saveEditBeatCore(beat);
    this._beatSavePromise = p;
    const clear = () => { if (this._beatSavePromise === p) this._beatSavePromise = null; };
    p.then(clear, clear);
    return p;
  },

  async _saveEditBeatCore(beat) {
    const titel = (this.beatDraft.titel || '').trim();
    if (!titel) { this.errorMessage = window.__app.t('plot.error.titelRequired'); return false; }
    // Ausgangsstand VOR dem PATCH festhalten (Undo-Ziel) — der Draft ist das
    // After, der aktuelle Beat-Row-Snapshot das Before.
    const cur = (this.beats || []).find(b => b.id === beat.id) || beat;
    const before = this._beatFieldSnapshot(cur);
    const after = {
      titel,
      beschreibung: this.beatDraft.beschreibung || '',
      status: this.beatDraft.status,
      chapter_id: this.beatDraft.chapter_id ? parseInt(this.beatDraft.chapter_id) : null,
      intensitaet: this.beatDraft.intensitaet || null,
      // Leerer Text heisst „keine Angabe" → null, nicht '': die Zeit-Messung
      // fragt auf `Number.isFinite(jahr)`, und ein Leerstring waere ein
      // datierter Beat ohne Datum.
      zeit: (this.beatDraft.zeit || '').trim() || null,
      figure_ids: [...this.beatDraft.figure_ids],
      draft_figure_ids: [...this.beatDraft.draft_figure_ids],
      motif_ids: [...this.beatDraft.motif_ids],
      location_ids: [...this.beatDraft.location_ids],
    };
    const close = () => {
      if (this.editingBeatId !== beat.id) return;
      this.editingBeatId = null;
      if (window.Alpine && !this._beatSwitching) window.Alpine.store('nav').plotBeatId = null;
    };
    // Dirty-Check: nichts geändert → kein PATCH, kein Undo-Record, nur schliessen.
    if (beatFieldsEqual(before, after)) { close(); this.errorMessage = ''; return true; }
    // Undo/Redo oder eine andere Mutation im Flug: Panel offen lassen (false),
    // der Entwurf geht nicht verloren.
    const m = this._beginMutation();
    if (!m) return false;
    try {
      const updated = await fetchJson(`/plot/beats/${beat.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(after),
      });
      if (!m.ok()) return false;
      this._replaceBeat(updated);
      this._recordBeatFields(beat.id, before, after);
      close();
      this.errorMessage = '';
      // Kapitel-Zuweisung kann sich geändert haben → Editor-Indikator syncen.
      window.__app.refreshPlotBeatCounts?.();
      return true;
    } catch (e) {
      if (m.ok()) this.errorMessage = this._plotErrorText(e);
      return false;
    } finally { m.end(); }
  },

  // Verwerfen-Flag umschalten (eigene Achse, unabhängig vom Status). Sofort
  // persistiert — funktioniert aus Ansicht und Edit-Panel.
  // busy-Guard: läuft gerade ein Undo/Redo oder eine andere Mutation, würde der
  // Record sonst zwischen Pop und Gegen-Push landen (und den Redo-Stack leeren).
  async toggleBeatVerworfen(beat) {
    const app = window.__app;
    if (!beat || this.busy || this._inHistoryFlight) return;
    const was = beat.verworfen ? 1 : 0;
    // Verwerfen schliesst das Edit-Panel (siehe unten) — offene Änderungen am
    // Entwurf zuerst speichern, sonst gingen sie mit dem Panel verloren.
    if (!was && this.editingBeatId === beat.id) {
      if (await this.commitEditBeat(beat) === false) return;
    }
    const m = this._beginMutation();
    if (!m) return;
    try {
      const updated = await fetchJson(`/plot/beats/${beat.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ verworfen: was ? 0 : 1 }),
      });
      if (!m.ok()) return;
      this._replaceBeat(updated);
      this._recordBeatFields(beat.id, { verworfen: was }, { verworfen: was ? 0 : 1 });
      // Verwerfen ändert, ob der Beat in den Page-Count zählt → Indikator syncen.
      app.refreshPlotBeatCounts?.();
      // Ein verworfener Beat verlässt das Board (pro Akt eingeklappt) — mit ihm
      // verschwindet die Karte samt Edit-Panel. Der Edit-Zustand muss mitgehen,
      // sonst bleibt eine offene Verfassung ohne Karte zurück.
      if (updated?.verworfen && this.editingBeatId === beat.id) this.cancelEditBeat();
    } catch (e) { if (m.ok()) this.errorMessage = this._plotErrorText(e); }
    finally { m.end(); }
  },

  async deleteBeat(beat) {
    const app = window.__app;
    if (!beat || this.busy || this._inHistoryFlight) return;
    if (!await app.appConfirm({
      message: app.t('plot.confirmDeleteBeat', { titel: beat.titel }),
      confirmLabel: app.t('common.delete'),
      danger: true,
    })) return;
    // Nach dem Dialog neu prüfen: inzwischen kann eine andere Mutation laufen.
    const m = this._beginMutation();
    if (!m) return;
    // Snapshot VOR dem Request: danach sind Kanten und Ideen-Links serverseitig weg.
    const snapshot = this._beatDeleteSnapshot(beat);
    try {
      await fetchJson(`/plot/beats/${beat.id}`, { method: 'DELETE' });
      if (!m.ok()) return;
      // Rückgängig machbar: Undo legt aus dem Snapshot neu an und schreibt die
      // neue ID in alle Records um (book/plot/beat-restore.js).
      this._recordDeleteBeat(beat, snapshot);
      this._pruneBeatsLocal([beat.id]);
      // Die Karte ist weg — ein offener Edit-Zustand darauf darf nicht zurückbleiben.
      if (this.editingBeatId === beat.id) this.cancelEditBeat();
      this.errorMessage = '';
    } catch (e) {
      if (m.ok()) this.errorMessage = this._plotErrorText(e, 'plot.error.delete');
    } finally { m.end(); }
  },

  // Server-Antwort eines Beat-PATCH über den bisherigen Board-Beat legen: die
  // nur von GET /plot gelieferten Felder (occ_count/occ_top) bleiben erhalten,
  // wenn die Antwort sie nicht trägt (pure: constants.js#mergeBeatRow).
  _mergeBeatRow(updated) {
    if (!updated || updated.id == null) return updated;
    const cur = (this.beats || []).find(b => b.id === updated.id);
    return mergeBeatRow(cur, updated);
  },

  // Einziger Weg, einen PATCH-Rückgabewert ins Board zu legen — merged immer
  // über _mergeBeatRow, damit kein Pfad das Anker-Badge auf 'drift' kippt.
  _replaceBeat(row) {
    if (!row || row.id == null) return;
    const merged = this._mergeBeatRow(row);
    this.beats = this.beats.map(b => (b.id === merged.id ? merged : b));
    this._memos = {};
    // Zeit, Figuren oder Verworfen-Flag können sich geändert haben.
    this.loadTimeChecks();
  },

  // Gemeinsamer lokaler Nachzug, wenn Beats serverseitig verschwunden sind
  // (Beat-/Akt-Löschen, Undo eines Create): Beats + ihre ein-/ausgehenden Kanten
  // raus, offener Edit/Permalink/Fundstellen-Popover zurücksetzen, Memos leeren,
  // Kapitel-Indikator + Zeit-Messung nachladen. Historie fasst er NICHT an — das
  // entscheidet der Aufrufer (Löschen leert, ein Undo-Applier darf es nicht).
  _pruneBeatsLocal(ids) {
    const gone = new Set(ids || []);
    if (gone.size) {
      this.beats = (this.beats || []).filter(b => !gone.has(b.id));
      this.relations = (this.relations || []).filter(r => !gone.has(r.from_beat_id) && !gone.has(r.to_beat_id));
      if (gone.has(this.editingBeatId)) this.cancelEditBeat();
      const nav = window.Alpine?.store('nav');
      if (nav && gone.has(nav.plotBeatId)) nav.plotBeatId = null;
      if (gone.has(this.beatOccPopoverBeatId)) this.closeBeatOccPopover?.();
      if (gone.has(this._pendingFocusBeatId)) this._pendingFocusBeatId = null;
    }
    this._memos = {};
    window.__app?.refreshPlotBeatCounts?.();
    this.loadTimeChecks?.();
  },

  // ── Beat-zu-Beat-Beziehungen (Kausalität + Setup/Payoff) ────────────────────
  // Kante vom aktuell bearbeiteten Beat (`from`) auf den im Picker gewählten
  // Ziel-Beat (`to`) mit dem gewählten Typ. Server validiert Selbst-Kante +
  // Fremd-Verweise; UNIQUE macht Doppel-Kanten idempotent. Sofort persistiert
  // (wie toggleBeatVerworfen — eigene Achse neben dem Beat-Draft-Save).
  async addBeatRelation(fromBeat) {
    const app = window.__app;
    if (!fromBeat) return;
    const toId = this.relDraftTarget ? parseInt(this.relDraftTarget) : null;
    const typ = this.relDraftTyp || '';
    if (!toId || !typ) { this.errorMessage = app.t('plot.relation.incomplete'); return; }
    const m = this._beginMutation();
    if (!m) return;
    try {
      const rel = await fetchJson('/plot/beat-relations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: m.bookId, from_beat_id: fromBeat.id, to_beat_id: toId, typ }),
      });
      if (!m.ok()) return;
      // Idempotent: bei bestehender Kante liefert der Server die vorhandene zurück —
      // nur einreihen, wenn sie noch nicht in der Liste ist.
      if (rel && !this.relations.some(r => r.id === rel.id)) {
        this.relations = [...this.relations, rel];
        this._recordCreate('relation', rel.id);
      }
      this._memos = {};
      this.relDraftTarget = '';
      this.relDraftTyp = '';
      this.errorMessage = '';
    } catch (e) {
      if (m.ok()) this.errorMessage = this._plotErrorText(e, 'plot.relation.error');
    } finally { m.end(); }
  },

  async deleteBeatRelationById(relId) {
    if (!relId) return;
    const m = this._beginMutation();
    if (!m) return;
    try {
      await fetchJson(`/plot/beat-relations/${relId}`, { method: 'DELETE' });
      if (!m.ok()) return;
      // Wie jedes Löschen: nicht reversibel (Wiederanlegen vergibt eine neue ID).
      this._clearHistory();
      this.relations = this.relations.filter(r => r.id !== relId);
      this._memos = {};
      this.errorMessage = '';
    } catch (e) {
      if (m.ok()) this.errorMessage = this._plotErrorText(e, 'plot.relation.error');
    } finally { m.end(); }
  },

  // ── Drop-Mechanik (von SortableJS via dnd.js#onBeatSortEnd aufgerufen) ──────
  // Verschiebt den gezogenen Beat (this._dragBeatId) in die Ziel-Zelle (Akt ×
  // Strang; threadId null = „ohne Strang"), nummeriert Ziel- und Quell-Zelle neu
  // und persistiert nur die betroffenen Zellen. SortableJS' physischer DOM-Move
  // ist vor dem Aufruf bereits revertet — hier mutiert allein das Modell, Alpine
  // x-for rendert daraus neu.
  //
  // Position: `beforeBeatId` = vor diesem Beat einfügen; sonst `afterBeatId` =
  // direkt hinter diesem Beat; beides leer = ans Zell-Ende. Beide sind SICHTBARE
  // Nachbarn (Filter, eingeklappte Verworfene): ein Drop ans sichtbare Ende landet
  // hinter dem letzten sichtbaren Beat, nicht hinter ausgeblendeten.
  async _dropBeat(targetActId, targetThreadId, beforeBeatId = null, { afterBeatId = null } = {}) {
    const beatId = this._dragBeatId;
    if (beatId == null) return;
    const beat = this.beats.find(b => b.id === beatId);
    if (!beat || beforeBeatId === beatId || afterBeatId === beatId) { this._endBeatDrag(); return; }
    // Kein Drop während Undo/Redo oder einer anderen Mutation (Record-Verlust).
    const m = this._beginMutation();
    if (!m) { this._endBeatDrag(); return; }
    const origActId = beat.act_id;
    const origThreadId = beat.thread_id ?? null;
    const tid = targetThreadId ?? null;
    // Undo-Ausgangsstand VOR der Mutation — die Beat-Objekte werden unten in place
    // verändert, ein Snapshot danach wäre wertlos.
    const placeBefore = this._snapshotPlacements();

    const target = this.beatsForCell(targetActId, tid).filter(b => b.id !== beatId);
    let insertIdx = target.length;
    if (beforeBeatId != null) {
      const i = target.findIndex(b => b.id === beforeBeatId);
      if (i >= 0) insertIdx = i;
    } else if (afterBeatId != null) {
      const i = target.findIndex(b => b.id === afterBeatId);
      if (i >= 0) insertIdx = i + 1;
    }
    beat.act_id = targetActId;
    beat.thread_id = tid;
    target.splice(insertIdx, 0, beat);
    target.forEach((b, i) => { b.sort_order = i; });
    // Quell-Zelle (falls verschieden) neu durchnummerieren.
    const sameCell = origActId === targetActId && origThreadId === tid;
    if (!sameCell) {
      this.beats
        .filter(b => b.act_id === origActId && (b.thread_id ?? null) === origThreadId && b.id !== beatId)
        .sort((a, b) => a.sort_order - b.sort_order)
        .forEach((b, i) => { b.sort_order = i; });
    }
    this.beats = [...this.beats];
    this._memos = {};
    this._dragBeatId = null;

    const cells = sameCell
      ? [{ actId: targetActId, threadId: tid }]
      : [{ actId: origActId, threadId: origThreadId }, { actId: targetActId, threadId: tid }];
    try {
      const ok = await this._persistCells(cells);
      if (ok && m.ok()) this._recordBeatPlace(placeBefore);
    } finally { m.end(); }
  },

  // Drag ohne Drop beendet (abgebrochen, gesperrt): Drag-Zustand räumen und einen
  // währenddessen aufgeschobenen stillen Reload nachholen.
  _endBeatDrag() {
    this._dragBeatId = null;
    this._flushPendingWake();
  },

  // true = persistiert (Aufrufer darf den Undo-Record schreiben), false = Fehler,
  // Board wird aus dem Server-Stand neu geladen (das leert auch die Historie);
  // die Fehlermeldung bleibt über den Reload hinweg stehen.
  async _persistCells(cells) {
    const scope = this._mutationScope();
    const order = cells.map(({ actId, threadId }) => ({
      actId,
      threadId: threadId ?? null,
      beatIds: this.beatsForCell(actId, threadId ?? null).map(b => b.id),
    }));
    try {
      await fetchJson('/plot/beats/order', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: scope.bookId, order }),
      });
      if (!scope.ok()) return false;
      // Die Reihenfolge ist die Achse der Chronologie-Prüfung.
      this.loadTimeChecks();
      return true;
    } catch (e) {
      if (!scope.ok()) return false;
      this.errorMessage = this._plotErrorText(e);
      await this.loadBoard({ keepError: true }); // Server-Stand wiederherstellen
      return false;
    }
  },
};
