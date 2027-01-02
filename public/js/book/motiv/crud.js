// Motiv-Werkstatt — CRUD für Themen, Motive, Beziehungen und Soll-Verknüpfungen,
// plus Auswahl + Fundstellen-Laden. Nach jeder Mutation lokalen State + Graph
// aktualisieren (loadBoard) statt Teil-Patches — die Boards sind klein. Jede
// Mutation legt nach dem Server-OK einen Undo-Record ab (motiv/history.js).

import { fetchJson, sendJson } from '../../utils.js';
import { bookStill, isSelectedBook } from '../../cards/book-guard.js';
import { rebaseDraft, changedFields, pickFields, sameField } from '../../utils/draft-base.js';
import { singleLineName } from '../../utils/text-clip.js';
import { focusWhenVisible } from '../../utils/focus-when-visible.js';
import { syncFilterUsage } from '../../filter-usage.js';
import { THEME_COLOR_KEYS, defaultThemeColorKey } from './graph.js';
import { splitTriggerInput, mergeTriggerTerms } from './detail.js';

export const crudMethods = {
  _bookId() { return this.$store.nav.selectedBookId; },

  // Tastatur: beide Editoren (Motiv, Thema) hängen am eigenen Container
  // `$editKeys` (Cmd/Ctrl+S speichert, Esc → die esc*-Methoden unten). Comboboxen
  // konsumieren Esc selbst, solange ihr Dropdown offen ist.
  // Escape im Motiv-Editor: ungespeicherte Änderungen verwerfen, sonst Editor schliessen.
  async escMotifEdit() {
    if (this.motifDirty()) { this.cancelMotifEdit(); return; }
    await this.selectMotif(null);
  },
  // Escape im Themen-Editor: analog (verwerfen → sonst zurück zur Themen-Liste).
  async escThemeEdit() {
    if (this.themeDirty()) { this.cancelThemeEdit(); return; }
    await this.deselectTheme();
  },

  // ── Themen ─────────────────────────────────────────────────────────────
  // Neu Angelegtes darf nicht hinter der Suche verschwinden.
  _revealCreated(name) {
    const q = (this.motivQuery || '').trim().toLowerCase();
    if (!q || String(name || '').toLowerCase().includes(q)) return;
    this.motivQuery = '';
    syncFilterUsage('motiv');
  },
  // Namensfeld des Themen-Editors fokussieren (nach Anlegen) — der Editor ist erst
  // nach dem Reflow (selectTheme → x-if) im DOM; sonst No-Op.
  _focusThemeNameInput() {
    if (this._motivRootEl) focusWhenVisible('.motiv-theme-name-input', 2000, { root: this._motivRootEl, select: true });
  },
  async addTheme() {
    const still = bookStill();
    const name = (this.newThemeName || '').trim();
    // busy-Guard: Enter + Klick (oder Doppel-Enter) legten sonst zwei Themen an.
    if (!name || this.busy) return;
    this.busy = true;
    try {
      const theme = await sendJson('/motifs/themes', 'POST', { book_id: this._bookId(), name });
      if (!still()) return;
      this._pushUndo({ kind: 'create-theme', id: theme?.id });
      this.newThemeName = '';
      await this.loadBoard();
      if (!still()) return;
      this._revealCreated(theme.name);
      await this.selectTheme(theme.id);
      this._focusThemeNameInput();
    } catch (e) { if (still()) this.errorMessage = window.__app.t('motiv.error.save'); }
    finally { this.busy = false; }
  },
  async deleteTheme(theme) {
    const still = bookStill();
    if (!await window.__app.appConfirm({ message: window.__app.t('motiv.theme.confirmDelete', { name: theme.name }), danger: true })) return;
    // Snapshot VOR dem Request — Undo legt daraus neu an (motiv/history.js).
    const snapshot = this._themeDeleteSnap(theme);
    try {
      await sendJson(`/motifs/themes/${theme.id}`, 'DELETE');
      if (!still()) return;
      this._pushUndo({ kind: 'delete-theme', id: theme.id, snapshot });
      if (this.selectedThemeId === theme.id) { this.selectedThemeId = null; this._loadThemeBuffer(null); }
      // loadBoard räumt Thema-Auswahlen, die auf das gelöschte Thema zeigen.
      await this.loadBoard();
    } catch (e) { if (still()) this.errorMessage = window.__app.t('motiv.error.save'); }
  },

  // Themen-Editor: Kern-Felder (Name/Beschreibung) mit explizitem Save/Cancel wie der
  // Motiv-Editor. Farbe bleibt Sofort-Aktion (setThemeColor), unabhängig vom Puffer.
  _loadThemeBuffer(t) {
    this.editThemeName = t ? (t.name || '') : '';
    this.editThemeBeschreibung = t ? (t.beschreibung || '') : '';
  },
  themeDirty() {
    const t = this.selectedTheme();
    if (!t) return false;
    return (this.editThemeName || '').trim() !== (t.name || '')
      || (this.editThemeBeschreibung || '') !== (t.beschreibung || '');
  },
  _themeForm(t) { return { editThemeName: t.name || '', editThemeBeschreibung: t.beschreibung || '' }; },
  _rebaseThemeEdit(base, fresh) {
    if (!fresh) return;
    const was = { ...this._themeForm(base), ...(this._editSent?.themeId === base.id ? this._editSent.form : null) };
    Object.assign(this, rebaseDraft(pickFields(this, Object.keys(was)), was, this._themeForm(fresh)));
  },
  cancelThemeEdit() { this._loadThemeBuffer(this.selectedTheme()); },
  // Wie saveMotifEdit: ein laufender Save wird geteilt (Klick daneben + Auswahl-
  // wechsel, Cmd+S doppelt) — kein zweiter PATCH, kein zweiter Undo-Record.
  saveThemeEdit() {
    if (this._themeSaving) return this._themeSaving;
    this._themeSaving = this._saveThemeEditNow().finally(() => { this._themeSaving = null; });
    return this._themeSaving;
  },
  async _saveThemeEditNow() {
    const t = this.selectedTheme();
    if (!t || !this.themeDirty()) return;
    const name = singleLineName(this.editThemeName).trim();
    if (!name) { this.errorMessage = window.__app.t('motiv.error.nameRequired'); return; }
    this.busy = true;
    const form = { editThemeName: this.editThemeName, editThemeBeschreibung: this.editThemeBeschreibung };
    try {
      const was = { name: t.name, beschreibung: t.beschreibung || '' };
      const after = changedFields({ name, beschreibung: this.editThemeBeschreibung || '' }, was);
      await sendJson(`/motifs/themes/${t.id}`, 'PATCH', after);
      // Buchwechsel committet offene Puffer: dann gehören Historie und Nachladen
      // dem neuen Buch (onBookChanged lädt selbst), nicht diesem Save.
      if (!isSelectedBook(t.book_id)) return;
      this._pushUndo({ kind: 'theme-fields', id: t.id, before: pickFields(was, Object.keys(after)), after });
      // Zieht das Formular nach (_rebaseThemeEdit); seither Getipptes bleibt stehen.
      this._editSent = { themeId: t.id, form };
      await this.loadBoard();
      this.errorMessage = '';
    } catch (e) { if (isSelectedBook(t.book_id)) this.errorMessage = window.__app.t('motiv.error.save'); }
    finally { this.busy = false; this._editSent = null; }
  },
  // Ausstehende Puffer-Änderungen des gewählten Themas committen (Wechsel/Schliessen =
  // Save, kein stilles Verwerfen). Leerer Name verwirft nur die Umbenennung.
  async _commitPendingThemeEdit() {
    const t = this.selectedTheme();
    if (!t || !this.themeDirty()) return;
    if (!(this.editThemeName || '').trim()) this.editThemeName = t.name;
    await this.saveThemeEdit();
  },
  // Vor jedem Auswahl-Wechsel BEIDE Panel-Editoren (Motiv + Thema) committen. Gibt
  // false zurück, wenn ein Save fehlschlug (Puffer bleibt dirty) → der Aufrufer bricht
  // ab und behält die aktuelle Auswahl, statt Änderungen still zu verwerfen. Motiv-
  // und Themen-Editor sind im Panel exklusiv (nur einer ist je dirty); beide zu
  // committen ist billig und macht die Reihenfolge egal. SSoT für selectMotif/
  // selectTheme/deselectTheme.
  async _commitPendingEdits() {
    await this._commitPendingMotifEdit();
    if (this.motifDirty()) return false;
    await this._commitPendingThemeEdit();
    if (this.themeDirty()) return false;
    return true;
  },
  // Thema auswählen → Editor im Panel. Gegenseitig exklusiv zur Motiv-Auswahl.
  // Re-Select derselben ID lädt den Puffer nicht neu (Edits überleben).
  async selectTheme(id) {
    const sameId = !!id && id === this.selectedThemeId;
    if (!sameId && !(await this._commitPendingEdits())) return;
    this.selectedMotifId = null;
    this.selectedThemeId = id;
    // Der Schnellweg-Draft gehört zum geöffneten Thema — beim Wechsel leeren,
    // damit ein Name nicht im nächsten Thema landet.
    if (!sameId) { this.newThemeMotifName = ''; this._loadThemeBuffer(this.themeById(id)); }
  },
  // Themen-Editor schliessen → zurück zur Themen-Liste (committet ausstehende Edits).
  async deselectTheme() {
    if (!(await this._commitPendingEdits())) return;
    this.selectedThemeId = null;
  },
  // Palette-Schlüssel für den Farbwähler (theme-aware --palette-*-Tokens).
  themeColorKeys() { return THEME_COLOR_KEYS; },
  // Effektiver Palette-Schlüssel eines Themas (gewählt oder Auto nach Index) —
  // SSoT für die Swatch-Leiste, deckungsgleich mit der Graph-Farbe.
  themeSwatchKey(theme) {
    return theme.farbe || defaultThemeColorKey(this.themes.findIndex(t => t.id === theme.id));
  },
  // Thema-Farbe setzen (key aus der Palette oder null = Auto nach Index). Optimistisch
  // lokal spiegeln, damit Graph + Swatch ohne Reload umfärben; loadBoard bestätigt.
  async setThemeColor(theme, key) {
    const still = bookStill();
    const farbe = THEME_COLOR_KEYS.includes(key) ? key : null;
    if (farbe === (theme.farbe || null)) return;
    const before = theme.farbe || null;
    theme.farbe = farbe;
    try {
      await sendJson(`/motifs/themes/${theme.id}`, 'PATCH', { farbe });
    } catch (e) {
      // Server hat die alte Farbe — Swatch und Graph zurück auf den gespeicherten Stand.
      theme.farbe = before;
      if (!still()) return;
      this.errorMessage = window.__app.t('motiv.error.save');
      if (this.motivView === 'graph') this.$nextTick(() => this.renderMotivGraph());
      return;
    }
    if (!still()) return;
    this._pushUndo({ kind: 'theme-fields', id: theme.id, before: { farbe: before }, after: { farbe } });
    try { await this.loadBoard(); } catch (e) { /* loadBoard meldet selbst */ }
  },

  // ── Motive ─────────────────────────────────────────────────────────────
  // Namensfeld nach dem Anlegen. In der Gliederung steht es im Reiter «Details»;
  // hinter einem anderen Reiter nähme es keinen Fokus an.
  _focusMotifName({ select = false } = {}) {
    if (this.motivView === 'outline') this.motivDetailTab = 'details';
    if (this._motivRootEl) focusWhenVisible('.motiv-name-input', 2000, { root: this._motivRootEl, select });
  },
  async addMotif() {
    const still = bookStill();
    const name = (this.newMotifName || '').trim();
    if (!name || this.busy) return;
    this.busy = true;
    try {
      const body = { book_id: this._bookId(), name };
      if (this.newMotifThemeId) body.theme_id = Number(this.newMotifThemeId);
      const m = await sendJson('/motifs', 'POST', body);
      if (!still()) return;
      this._pushUndo({ kind: 'create-motif', id: m?.id });
      this.newMotifName = '';
      await this.loadBoard();
      if (!still()) return;
      this._revealCreated(m.name);
      await this.selectMotif(m.id);
      this._focusMotifName();
    } catch (e) { if (still()) this.errorMessage = window.__app.t('motiv.error.save'); }
    finally { this.busy = false; }
  },
  // Schnellweg aus dem geöffneten Themen-Editor: Motiv mit getipptem Namen anlegen
  // und sofort diesem Thema zuordnen — spart den Umweg über die Toolbar samt
  // nachträglicher Thema-Zuweisung. Danach löst der Motiv-Editor den Themen-Editor
  // im Panel ab; ausstehende Themen-Edits committet selectMotif via
  // _commitPendingEdits (kein stilles Verwerfen).
  async addMotifToTheme() {
    const still = bookStill();
    const theme = this.selectedTheme();
    const name = (this.newThemeMotifName || '').trim();
    if (!theme || !name || this.busy) return;
    this.busy = true;
    try {
      const m = await sendJson('/motifs', 'POST', { book_id: this._bookId(), name, theme_id: theme.id });
      if (!still()) return;
      this._pushUndo({ kind: 'create-motif', id: m?.id });
      this.newThemeMotifName = '';
      await this.loadBoard();
      if (!still()) return;
      this._revealCreated(m.name);
      await this.selectMotif(m.id);
    } catch (e) { if (still()) this.errorMessage = window.__app.t('motiv.error.save'); }
    finally { this.busy = false; }
  },
  // Motiv direkt anlegen (aus dem Graph-Kontextmenü) — mit Default-Namen, optional
  // einem Thema zugeordnet, danach im Panel selektiert + Namensfeld fokussiert zum
  // sofortigen Umbenennen.
  async createMotifAt(themeId) {
    const still = bookStill();
    // busy-Guard: ein Doppelklick auf «+» legte sonst zwei Motive an.
    if (this.busy) return;
    this.busy = true;
    try {
      const body = { book_id: this._bookId(), name: window.__app.t('motiv.motif.newName') };
      if (themeId) body.theme_id = Number(themeId);
      const m = await sendJson('/motifs', 'POST', body);
      if (!still()) return;
      this._pushUndo({ kind: 'create-motif', id: m?.id });
      await this.loadBoard();
      if (!still()) return;
      this._revealCreated(m.name);
      await this.selectMotif(m.id);
      this._focusMotifName({ select: true });
    } catch (e) { if (still()) this.errorMessage = window.__app.t('motiv.error.save'); }
    finally { this.busy = false; }
  },
  // Thema direkt anlegen (aus dem Graph-Kontextmenü) — mit Default-Namen; danach im
  // Panel-Editor selektiert + Namensfeld fokussiert zum sofortigen Umbenennen.
  async createThemeQuick() {
    const still = bookStill();
    if (this.busy) return;
    this.busy = true;
    try {
      const theme = await sendJson('/motifs/themes', 'POST', { book_id: this._bookId(), name: window.__app.t('motiv.theme.newName') });
      if (!still()) return;
      this._pushUndo({ kind: 'create-theme', id: theme?.id });
      await this.loadBoard();
      if (!still()) return;
      this._revealCreated(theme.name);
      await this.selectTheme(theme.id);
      this._focusThemeNameInput();
    } catch (e) { if (still()) this.errorMessage = window.__app.t('motiv.error.save'); }
    finally { this.busy = false; }
  },

  // Edit-Puffer der Kern-Felder aus dem Motiv füllen (bei Auswahl/Cancel/Reload).
  _loadMotifBuffer(m) {
    this.editName = m ? (m.name || '') : '';
    this.editThemeId = m && m.theme_id ? String(m.theme_id) : '';
    this.editBeschreibung = m ? (m.beschreibung || '') : '';
    this.editTriggerTerms = m ? (m.trigger_terms || []).slice() : [];
    this.newTriggerTerm = '';
  },
  // Neuer Bestand unter dem offenen Editor (utils/draft-base.js). Der noch nicht
  // übernommene Trigger-Text (`newTriggerTerm`) bleibt immer stehen.
  _motifForm(m) {
    return {
      editName: m.name || '',
      editThemeId: m.theme_id ? String(m.theme_id) : '',
      editBeschreibung: m.beschreibung || '',
      editTriggerTerms: (m.trigger_terms || []).slice(),
      editFigures: (m.figures || []).map(x => ({ ...x })),
      editDraftFigures: (m.draftFigures || []).map(x => ({ ...x })),
      editBeats: (m.beats || []).map(x => ({ ...x })),
      editChapters: (m.chapters || []).map(x => ({ ...x })),
      editPages: (m.pages || []).map(x => ({ ...x })),
    };
  },
  _rebaseMotifEdit(base, fresh) {
    if (!fresh) return;
    // Nach dem eigenen Save zählt der gesendete Stand: sonst gälte ein seither
    // zurückgenommenes Feld als unberührt und zöge auf den gespeicherten nach.
    const was = { ...this._motifForm(base), ...(this._editSent?.motifId === base.id ? this._editSent.form : null) };
    Object.assign(this, rebaseDraft(pickFields(this, Object.keys(was)), was, this._motifForm(fresh)));
  },
  // Trigger-Puffer (Chips + noch nicht übernommener Eingabe-Draft) als Term-Liste.
  _bufferTriggerTerms() {
    return mergeTriggerTerms(this.editTriggerTerms, splitTriggerInput(this.newTriggerTerm));
  },
  // Ungespeicherte Änderungen an den Kern-Feldern (Name/Thema/Beschreibung/Trigger)?
  _coreDirty() {
    const m = this.selectedMotif();
    if (!m) return false;
    const tid = this.editThemeId ? Number(this.editThemeId) : null;
    return (this.editName || '').trim() !== (m.name || '')
      || tid !== (m.theme_id || null)
      || (this.editBeschreibung || '') !== (m.beschreibung || '')
      || !sameField(this._bufferTriggerTerms(), m.trigger_terms || []);
  },
  // Ungespeicherte Änderungen am Motiv gesamt (Kern-Felder ODER Soll-Verknüpfungen)?
  // Steuert Sichtbarkeit des einen Save/Cancel-Icons in der Titelzeile — es erscheint
  // also auch, sobald eine Combobox-Auswahl eine Verknüpfung in den Puffer legt.
  motifDirty() {
    return this._coreDirty() || this.linksDirty();
  },
  // Alle Puffer (Kern-Felder + Verknüpfungen) auf den gespeicherten Motivstand zurücksetzen.
  cancelMotifEdit() {
    const m = this.selectedMotif();
    this._loadMotifBuffer(m);
    this._loadLinkBuffer(m);
  },
  // Motiv speichern: geänderte Kern-Felder als PATCH und/oder geänderte Soll-Links
  // als Full-Replace-PUT — ein Save-Button für beides, danach ein loadBoard.
  // Läuft schon ein Save (Klick daneben + Zeilenwechsel, Cmd+S + Knopf), warten
  // alle weiteren Aufrufe auf DENSELBEN Lauf: kein zweiter PATCH, und der
  // Auswahlwechsel sieht danach einen sauberen Puffer statt eines halben Stands.
  saveMotifEdit() {
    if (this._motifSaving) return this._motifSaving;
    this._motifSaving = this._saveMotifEditNow().finally(() => { this._motifSaving = null; });
    return this._motifSaving;
  },
  async _saveMotifEditNow() {
    const m = this.selectedMotif();
    if (!m || !this.motifDirty()) return;
    const coreDirty = this._coreDirty();
    const linksDirty = this.linksDirty();
    const name = singleLineName(this.editName).trim();
    if (coreDirty && !name) { this.errorMessage = window.__app.t('motiv.error.nameRequired'); return; }
    const triggers = this._bufferTriggerTerms();
    const triggersChanged = !sameField(triggers, m.trigger_terms || []);
    // Was gesendet wird — nach dem Save werden nur Felder aus dem Server-Stand
    // nachgeladen, die seither unverändert sind. Wer während des Requests weiter-
    // tippt, behält seine Eingabe (sie ist danach wieder „ungespeichert").
    const sent = this._motifBufferSnapshot();
    const CORE = ['editName', 'editThemeId', 'editBeschreibung', 'editTriggerTerms'];
    const LINKS = ['editFigures', 'editDraftFigures', 'editBeats', 'editChapters', 'editPages'];
    const form = JSON.parse(JSON.stringify(pickFields(this, [...CORE, ...LINKS])));
    // Undo-Record: vorher/nachher je geänderter Achse (motiv/history.js).
    const rec = { kind: 'motif-edit', id: m.id, before: {}, after: {} };
    this.busy = true;
    try {
      if (coreDirty) {
        const was = this._motifCoreSnap(m);
        const core = changedFields({
          name,
          theme_id: this.editThemeId ? Number(this.editThemeId) : null,
          beschreibung: this.editBeschreibung || '',
          trigger_terms: triggers,
        }, was);
        await sendJson(`/motifs/${m.id}`, 'PATCH', core);
        rec.before.core = pickFields(was, Object.keys(core));
        rec.after.core = structuredClone(core);
        this._editSent = { motifId: m.id, form: pickFields(form, CORE) };
        // Neue Trigger wirken erst nach einem Scan — die Fundstellen bieten ihn an.
        if (triggersChanged) this.triggerRescanMotifId = m.id;
      }
      if (linksDirty) {
        const was = this._motifLinkSnap(m);
        const links = changedFields({
          figures: this.editFigures.map(f => f.figId),
          draftFigures: this.editDraftFigures.map(f => f.id),
          beats: this.editBeats.map(b => b.id),
          chapters: this.editChapters.map(c => c.id),
          pages: this.editPages.map(p => p.id),
        }, was);
        await sendJson(`/motifs/${m.id}/links`, 'PUT', links);
        rec.before.links = pickFields(was, Object.keys(links));
        rec.after.links = links;
        this._editSent = { motifId: m.id, form: { ...this._editSent?.form, ...pickFields(form, LINKS) } };
      }
      if (!isSelectedBook(m.book_id)) return; // Buchwechsel-Commit: s. _saveThemeEditNow
      this._pushUndo(rec);
      await this.loadBoard();
      // Inzwischen ein anderes Motiv gewählt (Buchwechsel, Reset): dessen Puffer
      // gehören nicht diesem Save.
      if (this.selectedMotifId === m.id) this._reloadUnchangedBuffers(this.selectedMotif(), sent);
      this.errorMessage = '';
    } catch (e) {
      if (isSelectedBook(m.book_id)) this.errorMessage = window.__app.t('motiv.error.save');
      // Teilerfolg (PATCH durch, Links-PUT gescheitert): der Kern liegt schon auf
      // dem Server — rückgängig machbar halten und den Kern-Puffer nachziehen. Die
      // Verknüpfungen bleiben ungespeichert im Puffer, der nächste Save schickt
      // nur noch sie.
      if (rec.after.core && isSelectedBook(m.book_id)) {
        this._pushUndo(rec);
        try {
          await this.loadBoard();
          if (this.selectedMotifId === m.id) this._reloadUnchangedBuffers(this.selectedMotif(), sent, { links: false });
        } catch (_) { /* loadBoard meldet selbst */ }
      }
    }
    finally { this.busy = false; this._editSent = null; }
  },
  // Momentaufnahme aller Puffer als Vergleichsschlüssel (Kern-Felder einzeln,
  // Verknüpfungen je Brücke als ID-Liste).
  _motifBufferSnapshot() {
    const ids = (arr, k) => (arr || []).map(x => String(x[k])).join(',');
    return {
      editName: this.editName,
      editThemeId: this.editThemeId,
      editBeschreibung: this.editBeschreibung,
      triggers: this._bufferTriggerTerms().join('\u0000'),
      editFigures: ids(this.editFigures, 'figId'),
      editDraftFigures: ids(this.editDraftFigures, 'id'),
      editBeats: ids(this.editBeats, 'id'),
      editChapters: ids(this.editChapters, 'id'),
      editPages: ids(this.editPages, 'id'),
    };
  },
  // Nach dem Save: jedes Feld, das seit dem Senden unverändert ist, aus dem
  // Server-Stand neu füllen; geänderte Felder (weitergetippt) stehen lassen.
  // links:false — nur die Kern-Felder nachziehen (Teilerfolg: Verknüpfungen sind
  // nicht gespeichert und bleiben im Puffer).
  _reloadUnchangedBuffers(m, sent, { links = true } = {}) {
    if (!m) { this._loadMotifBuffer(null); this._loadLinkBuffer(null); return; }
    const now = this._motifBufferSnapshot();
    if (now.editName === sent.editName) this.editName = m.name || '';
    if (now.editThemeId === sent.editThemeId) this.editThemeId = m.theme_id ? String(m.theme_id) : '';
    if (now.editBeschreibung === sent.editBeschreibung) this.editBeschreibung = m.beschreibung || '';
    if (now.triggers === sent.triggers) {
      this.editTriggerTerms = (m.trigger_terms || []).slice();
      this.newTriggerTerm = '';
    }
    if (!links) return;
    const fresh = { editFigures: 'figures', editDraftFigures: 'draftFigures', editBeats: 'beats', editChapters: 'chapters', editPages: 'pages' };
    for (const [buf, src] of Object.entries(fresh)) {
      if (now[buf] === sent[buf]) this[buf] = (m[src] || []).map(x => ({ ...x }));
    }
  },
  async deleteMotif(motif) {
    const still = bookStill();
    if (!await window.__app.appConfirm({ message: window.__app.t('motiv.motif.confirmDelete', { name: motif.name }), danger: true })) return;
    const snapshot = this._motifDeleteSnap(motif);
    try {
      await sendJson(`/motifs/${motif.id}`, 'DELETE');
      if (!still()) return;
      this._pushUndo({ kind: 'delete-motif', id: motif.id, snapshot });
      if (this.selectedMotifId === motif.id) { this.selectedMotifId = null; this.occurrences = []; }
      await this.loadBoard();
    } catch (e) { if (still()) this.errorMessage = window.__app.t('motiv.error.save'); }
  },

  // ── Auswahl + Fundstellen ────────────────────────────────────────────────
  // Plot-Beats fürs Verknüpfungs-Combobox (lazy, einmal pro Board-Load).
  // Akte werden mitgeladen, damit die Beats im Combobox nach Akt gruppiert
  // erscheinen (opt.group) statt als flache Liste.
  // Das Flag steht VOR dem Fetch (kein Doppel-Request bei schnellem Motivwechsel)
  // und fällt bei einem Fehler zurück, damit die nächste Auswahl es erneut versucht.
  // loadBoard setzt es zurück (in der Plot-Werkstatt neu angelegte Beats).
  async _ensureBeats() {
    if (this._beatsLoaded) return;
    this._beatsLoaded = true;
    const bookId = this._bookId();
    try {
      const data = await fetchJson(`/plot?book_id=${bookId}`);
      if (!isSelectedBook(bookId)) return;
      this.allBeats = (data.beats || []).map(b => ({ id: b.id, titel: b.titel, actId: b.act_id }));
      this.allActs = (data.acts || []).map(a => ({ id: a.id, name: a.name }));
    } catch (e) { if (isSelectedBook(bookId)) this._beatsLoaded = false; }
  },
  // Werkstatt-Figuren (draft_figures) fürs Figuren-Combobox (Gruppe „Plotwerkstatt").
  async _ensureDraftFiguren() {
    if (this._draftFigurenLoaded) return;
    this._draftFigurenLoaded = true;
    const bookId = this._bookId();
    try {
      const data = await fetchJson(`/draft-figures/${bookId}`);
      if (!isSelectedBook(bookId)) return;
      this.allDraftFiguren = (Array.isArray(data) ? data : []).map(d => ({ id: d.id, name: d.name }));
    } catch (e) { if (isSelectedBook(bookId)) this._draftFigurenLoaded = false; }
  },

  // Ausstehende Puffer-Änderungen des aktuell gewählten Motivs committen (wie das
  // Beat-Edit-Panel der Plot-Werkstatt: Wechsel/Schliessen = Save, kein stilles
  // Verwerfen). Leerer Name verwirft nur die Umbenennung statt den Save zu blocken.
  async _commitPendingMotifEdit() {
    const m = this.selectedMotif();
    if (!m || !this.motifDirty()) return;
    if (!(this.editName || '').trim()) this.editName = m.name;
    await this.saveMotifEdit();
  },

  async selectMotif(id) {
    // Re-Klick auf das bereits gewählte Motiv (z.B. sein Graph-Knoten): Edit-Puffer
    // NICHT neu laden — sonst verwirft der Klick ungespeicherte Änderungen (Name/
    // Thema/Verknüpfungen) kommentarlos und der Graph behält den alten Stand.
    // Save fehlgeschlagen → Auswahl behalten, nichts verwerfen. Motiv-Auswahl ist
    // gegenseitig exklusiv zur Themen-Auswahl (ein Editor im Panel).
    const sameId = !!id && id === this.selectedMotifId;
    if (!sameId && !(await this._commitPendingEdits())) return;
    this.selectedThemeId = null;
    this.selectedMotifId = id;
    if (!sameId) {
      this.occurrences = [];
      this.occSourceFilter = '';
      syncFilterUsage('motiv');
      this._loadMotifBuffer(this.motifById(id));
      this._loadLinkBuffer(this.motifById(id));
    }
    // Graph sofort spiegeln (auch das Aufheben bei null), nicht erst nach dem Fetch.
    this._highlightNode(id);
    if (!id) return;
    this._ensureBeats();
    this._ensureDraftFiguren();
    // Lade-Token: bei schnellem Wechsel A→B darf die spätere Antwort für A die
    // Fundstellen von B nicht überschreiben.
    const seq = ++this._occSeq;
    this.occLoading = true;
    try {
      // hidden=1: auch die vom Lernmodell ausgeblendeten (eigene, eingeklappte Liste).
      const data = await fetchJson(`/motifs/${id}/occurrences?hidden=1`);
      if (seq !== this._occSeq || this.selectedMotifId !== id) return;
      this.occurrences = data.occurrences || [];
    } catch (e) { /* Fundstellen sind optional; kein harter Fehler */ }
    finally { if (seq === this._occSeq) this.occLoading = false; }
  },

  // Anzahl Soll-Verknüpfungen über alle fünf Brücken (Badge in der Sektion) —
  // aus dem Puffer, damit der Zähler den ungespeicherten Bearbeitungsstand zeigt.
  linkCount() {
    if (!this.selectedMotif()) return 0;
    return this.editFigures.length + this.editDraftFigures.length
      + this.editBeats.length + this.editChapters.length + this.editPages.length;
  },

  gotoOccurrence(occ) {
    // Seiten-Fund trägt page_id direkt; Szenen-Fund (page_id null) fällt auf die
    // Seite zurück, an der die Szene verankert ist (figure_scenes.page_id).
    const pageId = occ.page_id || occ.scene_page_id;
    if (!pageId) return;
    // Passage wird im Abschnittstext hervorgehoben (book/passage-highlight.js).
    window.__app.gotoPageById(pageId, { snippet: occ.snippet });
  },
};
