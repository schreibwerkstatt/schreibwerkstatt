// Plot-Werkstatt: Beat-CRUD (flach + grid-zellen-granular), Verwerfen-Flag,
// Intensität/Figuren-Draft und Drag-&-Drop-Reordering über beide Pfade.

import { sendJson } from '../../utils.js';
import { mergeBeatRow } from './constants.js';
import { rebaseDraft, changedFields, pickFields } from '../../utils/draft-base.js';

export const beatsMethods = {
  // ── Beat anlegen (flach + Grid-Zelle teilen den Kern) ───────────────────────
  // Ein Weg für flaches Board und Raster: `addingCell` ist der Schlüssel der
  // offenen Zelle (`${actId}:${threadId|null}`), im flachen Board immer ohne Strang.
  // Formular: plot-beat-add.html.
  _cellKey(actId, threadId = null) { return `${actId}:${threadId ?? 'null'}`; },

  _focusAddInput(key) {
    this._plotRoot?.()?.querySelector(`[data-add-beat-cell="${key}"] .plot-add-beat-input`)?.focus();
  },

  startAddBeat(actId, threadId = null) {
    this.addingCell = this._cellKey(actId, threadId);
    this.newBeatTitel = '';
    this.$nextTick(() => this._focusAddInput(this.addingCell));
  },
  cancelAddBeat() { this.addingCell = null; this.newBeatTitel = ''; },

  // keepAdding=true (Enter / „Hinzufügen"): Feld leeren + refokussieren zum
  // schnellen Stapeln. keepAdding=false (Blur): speichern + Add-Modus schliessen.
  // Gesperrt (Doppel-Enter, Undo im Flug) bleibt der Titel im Feld stehen.
  saveNewBeat(actId, threadId = null, { keepAdding = true } = {}) {
    const titel = (this.newBeatTitel || '').trim();
    if (!titel) { this.cancelAddBeat(); return; }
    const key = this._cellKey(actId, threadId);
    return this._runMutation({
      request: (bookId) => sendJson('/plot/beats', 'POST',
        { book_id: bookId, act_id: actId, thread_id: threadId ?? null, titel }),
      apply: (beat) => {
        this.beats = [...this.beats, beat];
        this._memos = {};
        this._recordCreate('beat', beat?.id);
        this.lastNewBeatId = beat?.id ?? null;
        // Inzwischen eine andere Zelle offen: deren Text bleibt.
        if (this.addingCell !== key) return;
        this.newBeatTitel = '';
        if (keepAdding) this.$nextTick(() => this._focusAddInput(key));
        else this.addingCell = null;
      },
    });
  },

  // Zuletzt angelegter Beat, solange ihn Filter oder Ausblend-Schalter verbergen —
  // sonst wirkte das Anlegen wirkungslos (Hinweis mit «Im Board zeigen» in plot.html).
  hiddenNewBeat() {
    const beat = this.lastNewBeatId != null && (this.beats || []).find(b => b.id === this.lastNewBeatId);
    return beat && this._beatHiddenInView(beat) ? beat : null;
  },

  // Auto-Save beim Verlassen des Eingabefelds (analog Akt-Umbenennen). NICHT
  // speichern, wenn der Fokus ins LanguageTool-Badge/-Popover wandert (der User
  // korrigiert gerade). Die Knöpfe des Formulars nehmen dem Feld den Fokus nie
  // (mousedown.prevent im Template): Safari fokussiert Knöpfe beim Klick nicht, ein
  // Blur ohne `relatedTarget` legte sonst den Beat an, den «Abbrechen» verwerfen
  // soll. Leeres Feld → Add-Modus nur schliessen.
  //
  // Der Spellcheck-Dispatcher wickelt das Feld beim Fokus in ein
  // <span class="lt-field-wrap"> — der DOM-Move feuert ein synchrones blur,
  // obwohl der Fokus unmittelbar danach wiederhergestellt wird. Würde blur sofort
  // canceln (leeres Feld beim ersten Klick), blendete das x-if das Input direkt
  // wieder aus und der User kann gar nichts eingeben. Darum eine Frame deferren und
  // nur reagieren, wenn der Fokus das Feld wirklich verlassen hat (analog onActBlur).
  onAddBeatBlur(actId, threadId, ev) {
    const key = this._cellKey(actId, threadId);
    const left = () => !this.busy && this.addingCell === key;
    if (!left()) return;
    if (ev?.relatedTarget?.closest?.('.plot-add-beat-actions, .lt-badge, .lt-popover')) return;
    if (document.querySelector('.lt-popover')) return;
    const input = ev?.target || null;
    requestAnimationFrame(() => {
      if (!left() || (input && document.activeElement === input)) return;
      this.saveNewBeat(actId, threadId, { keepAdding: false });
    });
  },

  // Ein offener ANDERER Beat wird zuerst committet (wie Klick ausserhalb), erst
  // danach überschreibt der neue Draft den alten — sonst gingen dessen Edits still
  // verloren (der @click.outside des alten Panels feuert NACH diesem Handler und
  // sieht editingBeatId schon umgesetzt). Scheitert das Speichern, bleibt der alte
  // Beat offen. Derselbe Beat erneut (z. B. Beziehungs-Chip) → Draft bleibt.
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
    this.beatDraft = this._beatForm(beat);
    this._beatDraftBase = this._beatForm(beat);
    this._focusBeatEdit(beat.id);
    return true;
  },
  _beatForm(beat) {
    const s = this._beatFieldSnapshot(beat);
    return { ...s, chapter_id: s.chapter_id || '', zeit: s.zeit || '' };
  },
  beatDirty() {
    return this.editingBeatId != null && !!this._beatDraftBase
      && Object.keys(changedFields(this.beatDraft, this._beatDraftBase)).length > 0;
  },
  // Board neu geladen, während ein Beat offen ist: Unberührtes zieht nach
  // (utils/draft-base.js), eigene Eingaben bleiben.
  _rebaseBeatDraft() {
    const beat = this.editingBeatId != null && this.beats.find(b => b.id === this.editingBeatId);
    if (!beat || !this._beatDraftBase) return;
    const fresh = this._beatForm(beat);
    this.beatDraft = rebaseDraft(this.beatDraft, this._beatDraftBase, fresh);
    this._beatDraftBase = this._beatForm(beat);
  },
  cancelEditBeat() { this._closeBeatEdit(this._beatEditHasFocus()); },

  _closeBeatEdit(hadFocus) {
    const id = this.editingBeatId;
    this.editingBeatId = null;
    if (this._beatSwitching) return;
    if (window.Alpine) window.Alpine.store('nav').plotBeatId = null;
    if (id != null && hadFocus) this._focusBeatTitle(id);
  },

  // ── Fokus des Beat-Edits ──────────────────────────────────────────────────
  // Der Titel-Knopf weicht beim Öffnen dem Panel: ohne Fokus im Titelfeld griffen
  // Esc und Cmd/Ctrl+S nicht. `preventScroll`, weil ein Sprung von aussen selbst
  // scrollt. Touch: kein Fokus, sonst verdeckt die Bildschirmtastatur die Karte.
  _focusBeatEdit(beatId) {
    if (window.matchMedia?.('(hover: none) and (pointer: coarse)')?.matches) return;
    this.$nextTick(() => {
      if (this.editingBeatId !== beatId) return;
      this._visibleBeatEl?.(beatId)?.querySelector('.plot-beat-edit-titel')?.focus({ preventScroll: true });
    });
  },
  _beatEditHasFocus() {
    return typeof document !== 'undefined' && !!document.activeElement?.closest?.('.plot-beat-edit');
  },
  // Zurück auf die Karte — nur, wenn der Fokus mit dem Panel verschwunden ist und
  // nicht schon anderswo sitzt (Klick in ein anderes Feld).
  _focusBeatTitle(beatId) {
    this.$nextTick(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      this._visibleBeatEl?.(beatId)?.querySelector('.plot-beat-title')?.focus({ preventScroll: true });
    });
  },

  // Zahl der gesetzten Einordnungs-Felder im Entwurf (Kapitel, Zeit, Figuren,
  // Schauplaetze, Motive) — Badge am zugeklappten „Einordnung"-Toggle.
  beatDraftDetailCount() {
    const d = this.beatDraft || {};
    return (d.chapter_id ? 1 : 0) + ((d.zeit || '').trim() ? 1 : 0)
      + (d.figure_ids || []).length + (d.draft_figure_ids || []).length
      + (d.location_ids || []).length + (d.motif_ids || []).length;
  },

  // Klick ausserhalb des Edit-Panels (auch: Wechsel auf einen anderen Beat):
  // Änderungen speichern und schliessen. Leerer Titel → verwerfen. Enter und
  // Cmd/Ctrl+S rufen dagegen `saveEditBeat`: wer ausdrücklich speichert, sieht den
  // Fehler und behält seine übrigen Eingaben.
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
    // Gesendet werden nur Felder, die gegen den Stand beim Öffnen geändert sind:
    // die Zeile kann seither von anderswo neuer sein.
    const base = this._beatDraftBase || this._beatForm(beat);
    const after = changedFields({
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
    }, base);
    // Ausgangsstand VOR dem PATCH festhalten (Undo-Ziel).
    const cur = (this.beats || []).find(b => b.id === beat.id) || beat;
    const before = pickFields(this._beatFieldSnapshot(cur), Object.keys(after));
    const hadFocus = this._beatEditHasFocus();
    const close = () => { if (this.editingBeatId === beat.id) this._closeBeatEdit(hadFocus); };
    // Dirty-Check: nichts geändert → kein PATCH, kein Undo-Record, nur schliessen.
    if (!Object.keys(after).length) { close(); this.errorMessage = ''; return true; }
    // Undo/Redo oder eine andere Mutation im Flug: Panel offen lassen (false),
    // der Entwurf geht nicht verloren.
    return this._runMutation({
      request: () => sendJson(`/plot/beats/${beat.id}`, 'PATCH', after),
      apply: (row) => {
        this._replaceBeat(row);
        this._recordBeatFields(beat.id, before, after);
        close();
        // Kapitel-Zuweisung kann sich geändert haben → Editor-Indikator syncen.
        window.__app.refreshPlotBeatCounts?.();
      },
    });
  },

  // Verwerfen-Flag umschalten (eigene Achse, unabhängig vom Status). Sofort
  // persistiert — funktioniert aus Ansicht und Edit-Panel.
  // busy-Guard: läuft gerade ein Undo/Redo oder eine andere Mutation, würde der
  // Record sonst zwischen Pop und Gegen-Push landen (und den Redo-Stack leeren).
  async toggleBeatVerworfen(beat) {
    if (!beat || this.busy || this._inHistoryFlight) return;
    const was = beat.verworfen ? 1 : 0;
    // Verwerfen schliesst das Edit-Panel (siehe unten) — offene Änderungen am
    // Entwurf zuerst speichern, sonst gingen sie mit dem Panel verloren.
    if (!was && this.editingBeatId === beat.id) {
      if (await this.commitEditBeat(beat) === false) return;
    }
    return this._patchBeatFields(beat, { verworfen: was }, { verworfen: was ? 0 : 1 }, (row) => {
      // Ein verworfener Beat verlässt das Board (pro Akt eingeklappt) — mit ihm
      // verschwindet die Karte samt Edit-Panel. Der Edit-Zustand muss mitgehen,
      // sonst bleibt eine offene Verfassung ohne Karte zurück.
      if (row?.verworfen && this.editingBeatId === beat.id) this.cancelEditBeat();
    });
  },

  // Einzelne Beat-Felder sofort schreiben (Verwerfen, Status): Board, Undo-Record
  // und Kapitel-Indikator ziehen nach. true = gespeichert.
  _patchBeatFields(beat, before, after, apply) {
    return this._runMutation({
      request: () => sendJson(`/plot/beats/${beat.id}`, 'PATCH', after),
      apply: (row) => {
        this._replaceBeat(row);
        this._recordBeatFields(beat.id, before, after);
        window.__app.refreshPlotBeatCounts?.();
        apply?.(row);
      },
    });
  },

  async deleteBeat(beat) {
    const app = window.__app;
    if (!beat || this.busy || this._inHistoryFlight) return;
    if (!await app.appConfirm({
      message: app.t('plot.confirmDeleteBeat', { titel: beat.titel }),
      confirmLabel: app.t('common.delete'),
      danger: true,
    })) return;
    // Snapshot VOR dem Request: danach sind Kanten und Ideen-Links serverseitig weg.
    const snapshot = this._beatDeleteSnapshot(beat);
    return this._runMutation({
      errorKey: 'plot.error.delete',
      request: () => sendJson(`/plot/beats/${beat.id}`, 'DELETE'),
      apply: () => {
        // Rückgängig machbar: Undo legt aus dem Snapshot neu an und schreibt die
        // neue ID in alle Records um (book/plot/beat-restore.js).
        this._recordDeleteBeat(beat, snapshot);
        // Schliesst auch einen offenen Edit auf dieser Karte.
        this._pruneBeatsLocal([beat.id]);
      },
    });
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
      await sendJson('/plot/beats/order', 'PUT', { book_id: scope.bookId, order });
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
