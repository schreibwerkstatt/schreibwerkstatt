// UI-Slice der PDF-Export-Karte: ungespeicherte Änderungen, Einfach-/Experten-
// Modus, Satzspiegel-Vorschau, Seitenzahl-Schätzung, Export-Befunde, Probeseiten.
// Per Spread in `Alpine.data('pdfExportCard')` gemischt (pdf-export-card.js);
// ausgelagert, weil die Karte sonst über das 600-LOC-Limit liefe. Die
// Rechnungen selbst liegen pur in pdf-export-geometry.js / -warnings.js.

import { getUserPref, setUserPref } from '../local-prefs.js';
import * as geometry from './pdf-export-geometry.js';
import { buildRenderWarnings } from './pdf-export-warnings.js';
import { HYPHEN_BROKEN_FAMILIES } from './pdf-export-templates.js';
import * as presets from './pdf-export-presets.js';

const UI_MODE_PREF = 'pdfExport.uiMode';
// Tabs, die nur der Experten-Modus zeigt: Fussnotenapparat/Tabellensatz und
// Umschlag sind Feinsatz, nicht die Grundentscheidung über ein Buch.
export const EXPERT_ONLY_TABS = ['apparat', 'cover'];

function _email() {
  try { return window.Alpine?.store('session')?.currentUser?.email || ''; } catch { return ''; }
}

export function pdfExportUiSlice() {
  return {
    // 'simple' | 'expert' — per Betrachter im localStorage (local-prefs →
    // safe-storage, werfensfrei). Neue Nutzer starten einfach.
    uiMode: 'simple',
    // JSON-Stand der zuletzt geladenen/gespeicherten Profil-Config. Vergleichs-
    // basis für isDirty(); '' = kein Profil geladen.
    _savedSnapshot: '',
    // Befunde des letzten Exports (pdf-export-warnings.js), bleiben stehen bis
    // zum Wegklicken oder zum nächsten Export.
    exportWarnings: [],
    exportWarningsSample: false,
    // Zuletzt gewählter Trim-Preset-Wert: mehrere Dienste teilen ein Format,
    // die Combobox soll den gewählten Dienst zeigen, solange er noch passt.
    _trimPicked: '',

    _initUiMode() {
      const saved = getUserPref(_email(), UI_MODE_PREF, 'simple');
      this.uiMode = saved === 'expert' ? 'expert' : 'simple';
    },
    setUiMode(mode) {
      this.uiMode = mode === 'expert' ? 'expert' : 'simple';
      setUserPref(_email(), UI_MODE_PREF, this.uiMode);
      if (this.uiMode === 'simple' && EXPERT_ONLY_TABS.includes(this.activeTab)) this.activeTab = 'layout';
    },
    tabVisible(tab) {
      return this.uiMode === 'expert' || !EXPERT_ONLY_TABS.includes(tab);
    },
    // Reiter-Wunsch anwenden (tabRequest im Lifecycle der Karte). Ein Experten-
    // Reiter schaltet nur für diese Sitzung in den Experten-Modus; die gemerkte
    // Wahl bleibt.
    _applyTab(tab) {
      if (EXPERT_ONLY_TABS.includes(tab)) this.uiMode = 'expert';
      this.activeTab = tab;
    },

    // ── Ungespeicherte Änderungen ─────────────────────────────────────────
    _takeSnapshot() {
      this._savedSnapshot = this.activeProfile ? JSON.stringify(this.activeProfile.config) : '';
    },
    isDirty() {
      if (!this.activeProfile || !this._savedSnapshot) return false;
      return JSON.stringify(this.activeProfile.config) !== this._savedSnapshot;
    },
    // Profil oder Umschlag-Rücken des Buchs (coverPub) ungespeichert — für
    // Speichern-Knopf, Ungespeichert-Marke und Schliessen. Der Profilwechsel
    // fragt nur nach dem Profil: die Buchdaten gehen dabei nicht verloren.
    anyDirty() {
      return this.isDirty() || !!this.coverPubDirty?.();
    },
    // Vor einem Buchwechsel verworfen: der Reset räumt Profil und Buchdaten ab.
    discardAllDirty() {
      this._savedSnapshot = '';
      this._setCoverPub(null, null);
    },
    // true = weitermachen (nichts offen oder Verwerfen bestätigt).
    async _confirmDiscard() {
      if (!this.isDirty()) return true;
      const app = window.__app;
      if (typeof app?.appConfirm !== 'function') return true;
      return !!(await app.appConfirm({
        message: app.t('pdfExport.dirty.confirmDiscard'),
        confirmLabel: app.t('pdfExport.dirty.discard'),
        danger: true,
      }));
    },
    // Für Aktionen aus geteilten Slices (Duplizieren, Import), die vom Wechsel
    // des aktiven Profils leben: erst fragen, dann ausführen.
    async withDirtyGuard(fn) {
      if (!(await this._confirmDiscard())) return;
      await fn();
    },
    async onProfilePick(id) {
      if (this.activeProfile && String(id) === String(this.activeProfile.id)) return;
      // Während des Speicherns kein Wechsel: die Antwort gehört dem alten Profil.
      if (this.saving || !(await this._confirmDiscard())) {
        // x-model hat activeProfileId schon umgestellt — zurückdrehen.
        this.activeProfileId = this.activeProfile?.id ?? null;
        return;
      }
      await this.selectProfile(id);
    },
    // Karte wird geschlossen: der State bleibt im Speicher (die Karte ist nur
    // ausgeblendet), aber das Offene soll nicht unbemerkt liegen bleiben.
    async _onHiddenWhileDirty() {
      if (!this.anyDirty()) return;
      const app = window.__app;
      if (typeof app?.appConfirm !== 'function') return;
      const save = await app.appConfirm({
        message: app.t('pdfExport.dirty.confirmOnClose'),
        confirmLabel: app.t('common.save'),
        cancelLabel: app.t('pdfExport.dirty.keep'),
      });
      if (save) await this.saveActiveProfile();
    },

    // ── Satzspiegel / Geometrie ───────────────────────────────────────────
    satzspiegel() { return geometry.satzspiegelPreview(this.activeProfile?.config); },
    geometryWarnings() {
      const cfg = this.activeProfile?.config;
      return cfg ? geometry.geometryWarnings(cfg, window.__app.t) : [];
    },
    headingWarnings() {
      const app = window.__app;
      return geometry.headingChainViolations(this.activeProfile?.config).map(v => app.t('pdfExport.font.warnHeadingChain', {
        upper: app.t('pdfExport.font.headingSize.' + v.upper),
        lower: v.lower === 'body' ? app.t('pdfExport.font.body') : app.t('pdfExport.font.headingSize.' + v.lower),
      }));
    },
    // Getrennt wird nur in Fliesstext und Quellenverzeichnis (lib/pdf-render/fonts.js).
    isHyphenBroken(role, family) {
      return (role === 'body' || role === 'bibliography') && HYPHEN_BROKEN_FAMILIES.includes(family);
    },

    // ── Seitenzahl: gezählt (letzter Ganzbuch-Export) oder geschätzt ──────
    // Schätzung aus Navigationsbaum + Live-Seitenstats (ohne ausgeschlossene
    // Kapitel); null, solange die Stats nicht das ganze Buch abdecken.
    estimatedPageRange() {
      const cfg = this.activeProfile?.config;
      if (!cfg) return null;
      const inp = geometry.estimateInputs(cfg, window.Alpine?.store('nav')?.tree, window.__app?.tokEsts);
      return inp ? geometry.estimatePageRange(cfg, inp) : null;
    },
    _kdpPages() {
      return { counted: this.coverPub?.interior_page_count || 0, estimate: this.estimatedPageRange() };
    },
    // Zeile unter der Satzspiegel-Vorschau: gezählte Zahl bevorzugt, sonst Spanne.
    pageCountLabel() {
      const t = window.__app.t;
      const counted = this.coverPub?.interior_page_count;
      if (counted > 0) return t('pdfExport.layout.preview.counted', { n: counted });
      const r = this.estimatedPageRange();
      return r ? t('pdfExport.layout.preview.estimateRange', { min: r.min, max: r.max }) : '';
    },
    kdpMarginWarnings() {
      const cfg = this.activeProfile?.config;
      return cfg ? presets.kdpMarginWarnings(cfg, window.__app.t, this._kdpPages()) : [];
    },
    applyKdpPreset() {
      if (this.activeProfile) presets.applyKdpPreset(this.activeProfile.config, this._kdpPages());
    },

    // ── Einfach-Modus: wirksame, aber ausgeblendete Experten-Werte ────────
    // Kurzliste für den Hinweis «Expertenwerte aktiv» (Klick schaltet in den
    // Experten-Modus). Gemeldet wird nur, was das PDF sichtbar verändert.
    hiddenExpertSettings() {
      const cfg = this.activeProfile?.config;
      if (!cfg || this.uiMode !== 'simple') return [];
      const t = window.__app.t;
      const out = [];
      if (cfg.cover?.enabled) out.push(t('pdfExport.mode.hidden.innerCover'));
      if (Number(cfg.print?.bleedMm) > 0) out.push(t('pdfExport.mode.hidden.bleed', { mm: cfg.print.bleedMm }));
      if (cfg.print?.cropMarks && Number(cfg.print?.bleedMm) > 0) out.push(t('pdfExport.mode.hidden.cropMarks'));
      if (Number(cfg.layout?.columns) === 2) out.push(t('pdfExport.mode.hidden.columns'));
      const hf = cfg.layout?.hfStyle || {};
      const styled = Object.values(hf).some(zone => Object.values(zone || {}).some(side =>
        Object.values(side || {}).some(cell => cell && (cell.bold || cell.italic || cell.upper))));
      if (styled) out.push(t('pdfExport.mode.hidden.hfStyle'));
      return out;
    },
    // Verso-Zeile der Kopf-/Fusszeile: im Einfach-Modus nur sichtbar, wenn sie
    // etwas anderes druckt als die Recto-Zeile — dann ist sie wirksam und darf
    // nicht versteckt sein (Vorlagen setzen links den Buchtitel, rechts das Kapitel).
    versoDiffers(zone) {
      const lay = this.activeProfile?.config?.layout;
      if (!lay) return false;
      return ['Left', 'Center', 'Right'].some(pos => {
        const v = lay[zone + 'Verso' + pos];
        return v != null && String(v) !== '' && String(v) !== String(lay[zone + pos] ?? '');
      });
    },

    // ── Trim-Preset-Combobox spiegelt den Zustand ─────────────────────────
    trimPresetOptions() {
      const t = window.__app.t;
      return [{ value: 'custom', label: t('pdfExport.layout.trimCustom') }, ...presets.trimPresetOptions(t)];
    },
    currentTrimPreset() { return presets.matchTrimPreset(this.activeProfile?.config, this._trimPicked); },
    applyTrimPreset(value) {
      if (!this.activeProfile || !value || value === 'custom') return;
      this._trimPicked = value;
      presets.applyTrimPreset(this.activeProfile.config, value);
    },

    // ── Export-Befunde ────────────────────────────────────────────────────
    _collectWarnings(result) {
      this.exportWarnings = buildRenderWarnings(result, window.__app.t);
      this.exportWarningsSample = !!result?.sample;
    },
    dismissWarnings() {
      this.exportWarnings = [];
      this.exportWarningsSample = false;
    },

    // Probeseiten: nur das erste Kapitel, gleicher Poll-/Download-Weg wie der
    // volle Export (Server hängt «-probe» an den Dateinamen).
    async exportSample() { await this.exportPdf('interior', { sample: true }); },

    // Slot-Auszeichnung (bold/italic/upper) einer Kopf-/Fusszeilen-Zelle
    // umschalten bzw. abfragen. Die Struktur wird beim ersten Toggle lazy
    // angelegt (ältere Profile ohne layout.hfStyle crashen so nicht; Server-
    // Validierung ergänzt den Rest beim Speichern), Alpine wrappt sie reaktiv.
    hfStyleActive(zone, side, pos, attr) {
      return !!this.activeProfile?.config?.layout?.hfStyle?.[zone]?.[side]?.[pos]?.[attr];
    },
    toggleHfStyle(zone, side, pos, attr) {
      const lay = this.activeProfile?.config?.layout;
      if (!lay) return;
      const hf = lay.hfStyle || (lay.hfStyle = {});
      const zo = hf[zone] || (hf[zone] = {}), si = zo[side] || (zo[side] = {});
      const cell = si[pos] || (si[pos] = { bold: false, italic: false, upper: false });
      cell[attr] = !cell[attr];
    },

    // ── PDF-eigene Picker (Seitenzähler-Skip) ─────────────────────────────
    // Picker fuer Seitenzaehler-Skip: gleicher Tree-Lookup wie bei
    // unnumberedChapterPickOptions; Kapitel-Auswahl ohne Numbering-Mode-Gate
    // (gilt auch wenn Kapitel-Titel-Nummern aus sind).
    skipPageCounterChapterPickOptions() {
      return this.unnumberedChapterPickOptions();
    },
    skipPageCounterChapterChips() {
      const ids = this.activeProfile?.config?.chapter?.skipPageCounterChapterIds || [];
      const opts = this.skipPageCounterChapterPickOptions();
      return ids.map(id => {
        const o = opts.find(x => x.value === id);
        return o ? { id, label: o.label } : { id, label: '#' + id };
      });
    },
    removeSkipPageCounterChapter(id) {
      if (!this.activeProfile) return;
      const arr = this.activeProfile.config.chapter.skipPageCounterChapterIds || [];
      this.activeProfile.config.chapter.skipPageCounterChapterIds = arr.filter(v => v !== id);
    },
    // Seiten-Picker: Pages mit Kapitel-Prefix gruppiert (Label "Kapitel — Seite").
    skipPageCounterPagePickOptions() {
      const app = window.__app;
      if (!app || !Array.isArray(Alpine.store('nav').pages)) return [];
      const chapterById = new Map();
      if (Array.isArray(Alpine.store('nav').tree)) {
        for (const c of Alpine.store('nav').tree) {
          if (c.type === 'chapter') chapterById.set(c.id, c.name);
        }
      }
      return Alpine.store('nav').pages.map(p => {
        const chName = p.chapter_id ? chapterById.get(p.chapter_id) : null;
        return {
          value: p.id,
          label: chName ? `${chName} — ${p.name}` : p.name,
        };
      });
    },
    skipPageCounterPageChips() {
      const ids = this.activeProfile?.config?.chapter?.skipPageCounterPageIds || [];
      const opts = this.skipPageCounterPagePickOptions();
      return ids.map(id => {
        const o = opts.find(x => x.value === id);
        return o ? { id, label: o.label } : { id, label: '#' + id };
      });
    },
    removeSkipPageCounterPage(id) {
      if (!this.activeProfile) return;
      const arr = this.activeProfile.config.chapter.skipPageCounterPageIds || [];
      this.activeProfile.config.chapter.skipPageCounterPageIds = arr.filter(v => v !== id);
    },
  };
}
