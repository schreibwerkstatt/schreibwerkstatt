// Alpine.data('pdfExportCard') — Custom-PDF-Export-Konfiguration + Trigger.
//
// State: profiles[], aktives Profil, aktiver Tab, Font-Liste, Job-Status.
// `showPdfExportCard` bleibt im Root (Hash-Router + Exklusivität).
//
// Lifecycle (setupCardLifecycle):
//   - Einblenden → loadFonts + loadProfiles + Fassungen; Ausblenden mit
//     ungespeichertem Profil → Rückfrage.
//   - book:changed: laufenden Export, Befunde + Fassungsauswahl resetten,
//     Umschlag-Rücken des neuen Buchs laden.
//   - view:reset: alles leeren.
//
// Render-Job läuft über die Standard-Job-Queue (/jobs/pdf-export). Sobald done,
// wird das PDF-File via /jobs/pdf-export/:id/file als Download geholt.
// Scope-Auswahl, Job-Polling/Download und Kapitel-Chips kommen aus
// export-card-base.js (geteilt mit EPUB + DOCX).

import { EVT } from '../events.js';
import { headingStyleSlice } from './export-heading-style.js';
import { exportProfileSlice } from './export-profile-slice.js';
import { exportScopeSlice, exportJobSlice, unnumberedChipsSlice, exportSnapshotSlice, exportSavedFlashSlice, profileTransferSlice, uniqueProfileName } from './export-card-base.js';
import * as templates from './pdf-export-templates.js';
import { pdfExportUiSlice } from './pdf-export-ui.js';
import { CARD_REQUEST } from './card-request.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { pdfExportCoverSlice } from './pdf-export-card/cover.js';
import { pdfErrorText, downloadErrorCode } from './pdf-export-card/errors.js';
import { pluralKey } from '../i18n.js';
import { downloadHref } from '../utils.js';

export function registerPdfExportCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('pdfExportCard', () => ({
    ...exportScopeSlice({ leseprobe: true }),
    ...exportProfileSlice({
      base: '/pdf-export',
      prefix: 'pdfExport',
      errorText: (self, d, fallbackKey) => pdfErrorText(window.__app.t, d, fallbackKey),
    }),
    ...exportSnapshotSlice(),
    ...exportSavedFlashSlice(),
    ...exportJobSlice({
      jobPath: '/jobs/pdf-export',
      defaultFilename: 'book.pdf',
      i18nPrefix: 'pdfExport',
      // PDF mappt Fehler-Codes zuerst in den karteneigenen Namespace
      // `pdfExport.error.*`, dann `error.*`, sonst die allgemeine Meldung.
      errorFor: (self, d) => pdfErrorText(window.__app.t, d, 'pdfExport.error.startFailed'),
      resolveDone: (self, result) => self._resolveDone(result),
    }),
    ...unnumberedChipsSlice({
      getIds: (s) => s.activeProfile?.config?.chapter?.unnumberedChapterIds || [],
      setIds: (s, arr) => { s.activeProfile.config.chapter.unnumberedChapterIds = arr; },
    }),
    ...profileTransferSlice({
      basePath: '/pdf-export', type: 'pdf-export-profile', i18nPrefix: 'pdfExport',
      // Import/Duplizieren/Umbenennen: Server-Code samt Schrift + Rolle.
      errorText: (self, d, fallbackKey) => pdfErrorText(window.__app.t, d, fallbackKey),
    }),
    ...pdfExportUiSlice(),
    ...pdfExportCoverSlice(),
    ...headingStyleSlice(),

    profiles: [],
    activeProfileId: null,
    activeProfile: null,        // { id, name, config, has_cover, ... }
    // Form-Mount-Gate: getrennt von activeProfile, damit Alpine die x-if-DOM
    // sicher unmounten kann, BEVOR activeProfile auf null/neuen Wert wechselt.
    // Sonst feuern x-model/x-effect-Closures (combobox-x-data) noch ein Mal mit
    // null-activeProfile und werfen "Cannot read properties of null (reading 'config')".
    _formMounted: false,
    _selectSeq: 0,
    // Buch, für das der laufende Export gestartet wurde (resolveDone).
    _exportBookId: null,
    activeTab: 'layout',

    fontList: [],
    fontPreviewLoaded: new Set(),

    creating: false,
    newProfileName: '',
    cloneFromId: null,

    // Gestaltungs-Vorlage (pdf-export-templates.js). Sie legt immer ein NEUES
    // Profil an statt das aktive zu überschreiben — eine Vorlage anzusehen darf
    // die eigene Einrichtung nicht kosten.
    templateSel: '',

    saving: false,

    exportLowRes: 0,
    exportHyphenOff: [],
    trimPresetSel: '',

    _lifecycle: null,

    init() {
      this._initUiMode();
      this._initScopeWatches();
      this._bindPreset(EVT.EXPORT_PRESET, '__exportPreset');

      this._lifecycle = setupCardLifecycle(this, {
        showFlag: 'showPdfExportCard',
        showNeedsBookId: false,
        onShow: async () => {
          await this.loadFonts();
          // Profile sind user-scoped → einmal geladen reicht; selectedBookId-
          // Wechsel triggert KEINE Neuladung.
          if (!this.profiles.length) await this.loadProfiles();
          // Fassungen + Umschlag-Rücken sind buch-scoped → bei jedem Öffnen frisch.
          await Promise.all([this._loadExportSnapshots(), this.loadCoverPub()]);
        },
        onHide: () => this._onHiddenWhileDirty(),
        // book:changed räumt nur den laufenden Export-State (Buchwechsel = neuer
        // Render-Kontext). Profile-Liste bleibt erhalten.
        onBookChanged: () => this._onBookChangedPdf(),
        // view:reset (Logout / User-Settings-Danger-Reset) räumt ALLES inkl.
        // Profile-Liste — könnte anderer User sein nach Re-Login.
        onViewReset: async () => {
          this._resetExportRun();
          this.exportSnapshots = [];
          this.exportSnapshotId = '';
          await this._unmountFormThen(() => {
            this.profiles = [];
            this.activeProfile = null;
            this.activeProfileId = null;
            this.savedAt = null;
            this._savedSnapshot = '';
            this.exportWarnings = [];
            this._setCoverPub(null, null);
          });
        },
        // Reload/Tab-Close mit ungespeichertem Profil: nativer Prompt (appConfirm
        // geht in beforeunload nicht — Browser blockiert Modals dort).
        extraListeners: [{ type: 'beforeunload', handler: (e) => {
          if (!this.anyDirty()) return;
          e.preventDefault();
          e.returnValue = '';
        } }],
        // Sprung auf einen Reiter (Command-Palette). Ein Experten-Reiter schaltet
        // nur für diese Sitzung in den Experten-Modus; die gemerkte Wahl bleibt.
        tabRequest: { key: CARD_REQUEST.PDF_EXPORT_TAB, apply: (tab) => this._applyTab(tab), current: () => this.activeTab },
      });
    },

    // Buchwechsel: der laufende Export (Run-Token in exportJobSlice) und die
    // Befunde gehören dem alten Buch. Umschlag-Rücken des neuen Buchs laden.
    _onBookChangedPdf() {
      this._resetExportRun();
      this.dismissWarnings();
      this.exportLowRes = 0;
      this.exportHyphenOff = [];
      this.exportSnapshotId = '';
      this._setCoverPub(null, null);
      if (window.__app?.showPdfExportCard) {
        this._loadExportSnapshots();
        this.loadCoverPub();
      } else {
        this.exportSnapshots = [];
      }
    },

    destroy() {
      this._stopPoll();
      this._clearSavedFlash();
      if (this._exportStatusTimer) { clearTimeout(this._exportStatusTimer); this._exportStatusTimer = null; }
      this._lifecycle?.destroy();
      this._unbindPreset();
    },

    // Done-Status eines Exports (exportJobSlice ruft das über resolveDone).
    _resolveDone(result) {
      this.exportLowRes = result.lowResImages || 0;
      this.exportHyphenOff = Array.isArray(result.hyphenationDisabled) ? result.hyphenationDisabled : [];
      // Alle Befunde als bleibende, wegklickbare Liste (pdf-export-warnings.js).
      this._collectWarnings(result);
      // Ganzbuch-Innenteil: der Job hat die gezählte Seitenzahl (ohne Innen-
      // Cover, inkl. manueller Umbrüche/Leerseiten) schon in book_publication
      // geschrieben (`pagesCounted` nur bei Änderung, nie bei Probe/Fassung).
      // Die Karte zieht nur ihre Anzeige nach — für das Buch des Laufs.
      const interior = result.interiorPageCount;
      const pagesCounted = !!result.pagesCounted && Number.isInteger(interior) && interior > 0;
      if (pagesCounted) this._applyCountedPages(interior, this._exportBookId);
      const nWarn = this.exportWarnings.length;
      const statusKey = result.sample ? 'pdfExport.sampleDone'
        : nWarn ? pluralKey('pdfExport.doneWithWarnings', nWarn)
        : pagesCounted ? 'pdfExport.donePagesCounted'
        : 'pdfExport.done';
      return {
        statusKey,
        statusParams: pagesCounted ? { n: interior } : { n: nWarn },
        ttl: pagesCounted ? 8000 : 3500,
      };
    },

    // ── Profile-Liste / Auswahl ──────────────────────────────────────────
    async loadFonts() {
      if (this.fontList.length) return;
      try {
        const r = await fetch('/pdf-export/fonts');
        if (!r.ok) return;
        const d = await r.json();
        this.fontList = d.fonts || [];
      } catch {}
    },

    fontsByCategory(cat) {
      return this.fontList.filter(f => f.category === cat);
    },

    // Hooks des Profil-Slices (export-profile-slice.js).
    async _onProfileSelected() {
      this.coverPreviewVersion++;
      // Vergleichsbasis erst nach dem Mount: Felder, die beim Einhängen ihren
      // Wert normalisieren, sollen nicht als „ungespeichert" zählen.
      await this.$nextTick();
      this._takeSnapshot();
    },
    _onProfileCleared() { this._savedSnapshot = ''; },

    // ── Gestaltungs-Vorlagen ──────────────────────────────────────────────
    templateOptions() { return templates.templateOptions(window.__app.t); },
    templateDescription() { return templates.templateDescription(this.templateSel, window.__app.t); },

    // Vorlage als neues Profil anlegen. Der Name wird gegen die vorhandenen
    // Profile eindeutig gemacht, damit ein zweiter Klick nicht auf
    // PROFILE_NAME_TAKEN läuft — umbenennen kann der User danach.
    async applyTemplate() {
      const cfg = templates.templateConfig(this.templateSel);
      if (!cfg || this.creating) return;
      if (!(await this._confirmDiscard())) return;
      this.exportError = '';
      const base = templates.templateName(this.templateSel, window.__app.t);
      const name = uniqueProfileName(base, this.profiles);
      await this._createProfileNamed(name, null, cfg);
      if (this.exportError) return;
      this._profileRow = null;
      this.templateSel = '';
    },

    // Profil + (falls offen) Umschlag-Rücken des Buchs speichern. Die Antwort
    // gilt nur, solange dasselbe Profil aktiv ist — der Profilwechsel ist
    // während `saving` gesperrt (onProfilePick), ein anderer Weg (Löschen,
    // Reset) darf das neue Profil trotzdem nicht überschreiben.
    async saveActiveProfile() {
      if (!this.activeProfile) return;
      const profile = this.activeProfile;
      this.saving = true;
      this.savedAt = null;
      // Eine alte Meldung gilt nicht für diesen Versuch — exportPdf liest
      // exportError danach als «Speichern fehlgeschlagen».
      this.exportError = '';
      try {
        const r = await fetch(`/pdf-export/profiles/${profile.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: profile.name, config: profile.config }),
        });
        if (this.activeProfile?.id !== profile.id) return;
        if (!r.ok) {
          const d = await r.json().catch(() => ({}));
          this.exportError = pdfErrorText(window.__app.t, d, 'pdfExport.error.saveFailed');
          return;
        }
        const saved = await r.json();
        if (this.activeProfile?.id !== profile.id) return;
        this.exportError = '';
        this.activeProfile = saved;
        this._takeSnapshot();
        if (!(await this.saveCoverPub())) return;
        this._flashSaved();
      } catch {
        // Kein Netz: ohne Meldung bliebe der Klick auf Speichern oder Export
        // wirkungslos. exportPdf bricht an exportError ab.
        if (this.activeProfile?.id === profile.id) this.exportError = window.__app.t('pdfExport.error.saveFailed');
      } finally {
        this.saving = false;
      }
    },

    // Umschlag-Bilder, Rückenbreite, Papier-Presets: pdf-export-card/cover.js.

    // ── Font-Preview ──────────────────────────────────────────────────────
    loadFontPreview(family, weight) {
      const key = `${family}:${weight}`;
      if (this.fontPreviewLoaded.has(key)) return;
      const url = `/pdf-export/fonts/${encodeURIComponent(family)}/${weight}/preview.css`;
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = url;
      document.head.appendChild(link);
      this.fontPreviewLoaded.add(key);
    },

    fontPreviewStyle(role) {
      if (!this.activeProfile) return '';
      const f = this.activeProfile.config.font[role];
      if (!f) return '';
      this.loadFontPreview(f.family, f.weight || 400);
      const color = f.color && /^#[0-9a-fA-F]{6}$/.test(f.color) ? f.color : '';
      const italic = f.italic ? ' font-style: italic;' : '';
      return `font-family: '${f.family}', serif; font-weight: ${f.weight || 400};${color ? ` color: ${color};` : ''}${italic}`;
    },

    onFontPick(role, family) {
      if (!this.activeProfile) return;
      this.activeProfile.config.font[role].family = family;
      // Vorhandenes Weight-Setting beibehalten, aber gegen Allowed-Liste prüfen.
      const meta = this.fontList.find(f => f.family === family);
      if (meta && !meta.weights.includes(this.activeProfile.config.font[role].weight)) {
        this.activeProfile.config.font[role].weight = meta.weights.includes(400) ? 400 : meta.weights[0];
      }
    },

    // Schriftfamilie einer Rolle auf alle übrigen Font-Rollen übertragen. Nur die
    // Familie wird gesetzt — Grösse/Zeilenhöhe/Farbe/Kursiv bleiben rollenspezifisch
    // (typografische Einheitlichkeit ohne die Feinheiten zu plätten). Das Weight
    // jeder Rolle wird gegen die Allowed-Liste der neuen Familie geclamped.
    applyFamilyToAll(fromRole) {
      if (!this.activeProfile) return;
      const fonts = this.activeProfile.config.font;
      const family = fonts[fromRole]?.family;
      if (!family) return;
      const meta = this.fontList.find(f => f.family === family);
      for (const role of Object.keys(fonts)) {
        const f = fonts[role];
        if (!f || typeof f !== 'object' || !('family' in f)) continue;
        // Code bleibt Monospace — eine Buchschrift dort bräche die Spalten.
        if (role === 'code' && role !== fromRole) continue;
        f.family = family;
        if (meta && !meta.weights.includes(f.weight)) {
          f.weight = meta.weights.includes(400) ? 400 : meta.weights[0];
        }
      }
    },

    // ── Export-Trigger ────────────────────────────────────────────────────
    // target: 'interior' (Standard) oder 'cover' (separates Umschlag-PDF).
    // opts.sample: Probeseiten — der Server rendert nur das erste Kapitel.
    async exportPdf(target = 'interior', opts = {}) {
      if (!this.activeProfile) return;
      // Doppelklick: der zweite Klick käme während des awaited Saves durch und
      // startete einen zweiten Job.
      if (this.exporting || this.saving) return;
      // Eine Meldung aus einem früheren Versuch darf den neuen nicht sperren.
      this.exportError = '';
      // Vor Export speichern (Config könnte ungespeichert sein).
      await this.saveActiveProfile();
      if (this.exportError) return;
      // Umschlag-PDF immer Buch-scoped; sonst der gewählte Scope.
      const ref = target === 'cover'
        ? (Alpine.store('nav').selectedBookId ? { scope: 'book', id: parseInt(Alpine.store('nav').selectedBookId) } : null)
        : this._exportEntity();
      if (!ref) { this.exportError = window.__app.t('pdfExport.error.startFailed'); return; }
      // Fassungs-Quelle nur für den Innenteil des ganzen Buchs (Umschlag + Live-Cover
      // kommen weiterhin aus book_publication).
      const snapId = target === 'interior' ? this._exportSnapshotIdForSubmit() : null;
      this.exportLowRes = 0;
      this.exportHyphenOff = [];
      this.dismissWarnings();
      const sample = target === 'interior' && !!opts.sample;
      this._exportBookId = Alpine.store('nav').selectedBookId;
      await this._runExportJob({
        ...(sample ? { sample: true } : {}),
        scope: ref.scope,
        entityId: ref.id,
        profile_id: this.activeProfile.id,
        target,
        ...(snapId ? { snapshot_id: snapId } : {}),
        ...(target === 'interior' && ref.scope === 'chapter' ? { include_subchapters: !!this.exportIncludeSubchapters } : {}),
        // Leseprobe nur für den Innenteil, nicht zusammen mit Probeseiten.
        ...(target === 'interior' && !sample && ref.leseprobe ? { leseprobe: ref.leseprobe } : {}),
      });
    },

    // Download erst nach einer HEAD-Prüfung: ein abgelaufenes Ergebnis (410
    // RESULT_EXPIRED) käme über <a download> nur als stiller Fehldownload an.
    // Überschreibt _triggerDownload aus exportJobSlice nur für diese Karte.
    async _triggerDownload(jobId, filename) {
      const href = `/jobs/pdf-export/${jobId}/file`;
      try {
        const r = await fetch(href, { method: 'HEAD' });
        if (!r.ok) {
          this.exportStatus = '';
          this.exportProgress = 0;
          this.exportError = pdfErrorText(window.__app.t, { error_code: downloadErrorCode(r.status) }, 'pdfExport.error.generic');
          return;
        }
      } catch { /* Netzfehler bei der Prüfung: den Download trotzdem versuchen */ }
      downloadHref(href, filename || 'book.pdf');
    },

    // ── Helpers fürs Template ────────────────────────────────────────────
    // Tab-State (activeTab) lebt über die `tabs`-Komponente im Markup
    // (x-modelable an activeTab gekoppelt) — kein setTab/isTab mehr hier.

    // Combobox-Options sind als Inline-Expressions im Template (siehe DESIGN.md
    // "Reaktivitaet bei Datenquelle aus Karten-Scope"). Nested x-data der Combobox
    // trackt this.xxx aus Card-Methods nicht zuverlaessig — deshalb Arrays inline
    // im x-effect aufbauen.
  }));
}
