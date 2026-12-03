// Alpine.data('pdfExportCard') — Custom-PDF-Export-Konfiguration + Trigger.
//
// State: profiles[], aktives Profil, aktiver Tab, Font-Liste, Job-Status.
// `showPdfExportCard` bleibt im Root (Hash-Router + Exklusivität).
//
// Lifecycle (setupCardLifecycle):
//   - Einblenden → loadFonts + loadProfiles + Fassungen; Ausblenden mit
//     ungespeichertem Profil → Rückfrage.
//   - book:changed: laufenden Export + Fassungsauswahl resetten.
//   - view:reset: alles leeren.
//
// Render-Job läuft über die Standard-Job-Queue (/jobs/pdf-export). Sobald done,
// wird das PDF-File via /jobs/pdf-export/:id/file als Download geholt.
// Scope-Auswahl, Job-Polling/Download und Kapitel-Chips kommen aus
// export-card-base.js (geteilt mit EPUB + DOCX).

import { EVT } from '../events.js';
import { headingStyleSlice } from './export-heading-style.js';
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
    ...exportScopeSlice(),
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
    ...profileTransferSlice({ basePath: '/pdf-export', type: 'pdf-export-profile', i18nPrefix: 'pdfExport' }),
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
    // Profil, mit dem der laufende Export gestartet wurde (resolveDone).
    _exportProfileId: null,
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
          // Fassungen sind buch-scoped → bei jedem Öffnen frisch ziehen.
          await this._loadExportSnapshots();
        },
        onHide: () => this._onHiddenWhileDirty(),
        // book:changed räumt nur den laufenden Export-State (Buchwechsel = neuer
        // Render-Kontext). Profile-Liste bleibt erhalten.
        onBookChanged: () => {
          this._resetExportRun();
          this.exportSnapshotId = '';
          if (window.__app?.showPdfExportCard) this._loadExportSnapshots();
          else { this.exportSnapshots = []; }
        },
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
          });
        },
        // Reload/Tab-Close mit ungespeichertem Profil: nativer Prompt (appConfirm
        // geht in beforeunload nicht — Browser blockiert Modals dort).
        extraListeners: [{ type: 'beforeunload', handler: (e) => {
          if (!this.isDirty()) return;
          e.preventDefault();
          e.returnValue = '';
        } }],
        // Sprung auf einen Reiter (Command-Palette). Ein Experten-Reiter schaltet
        // nur für diese Sitzung in den Experten-Modus; die gemerkte Wahl bleibt.
        tabRequest: { key: CARD_REQUEST.PDF_EXPORT_TAB, apply: (tab) => this._applyTab(tab), current: () => this.activeTab },
      });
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
      // Ganzes-Buch-Innenteil gerendert → die echte Seitenzahl des gebundenen
      // Innenteils (inkl. manueller Umbrüche/Leerseiten) in die Cover-
      // Innenteil-Seitenzahl spiegeln, die Rückenbreite + KDP-Bundsteg treibt.
      // `interiorPageCount` zählt ein Innen-Cover nicht mit (das Umschlagbild
      // wird nicht mitgebunden); ältere Server liefern nur `interiorPages`.
      // Nur bei Abweichung schreiben+persistieren, damit ein unveränderter
      // Re-Export nicht speichert. Probeseiten (sample) zählen nur das erste
      // Kapitel — nie übernehmen. Nur ins Profil, mit dem exportiert wurde:
      // hat der User während des Laufs ein anderes gewählt, bleibt die Zahl liegen.
      const cs = this.activeProfile?.id === this._exportProfileId ? this.activeProfile?.config?.coverSpec : null;
      const interior = Number.isInteger(result.interiorPageCount) ? result.interiorPageCount : result.interiorPages;
      const pagesCounted = !result.sample && result.target !== 'cover' && result.scope === 'book'
        && Number.isInteger(interior) && interior > 0
        && cs && cs.pageCount !== interior;
      if (pagesCounted) this._persistInteriorPages(interior);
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

    async loadProfiles() {
      try {
        const r = await fetch('/pdf-export/profiles');
        // 5xx/Netzfehler ≠ „noch keine Profile" — sonst legte jedes Öffnen ein
        // weiteres Standard-Profil an.
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = await r.json();
        this.profiles = d.profiles || [];
        if (!this.profiles.length) {
          // Erstes Öffnen: ein Standard-Profil anlegen (Server nutzt defaultConfig).
          // Gleiches Verhalten wie die Word-Karte — kein leerer Zwischenzustand.
          await this._createProfileNamed(window.__app.t('pdfExport.defaultProfileName'));
          return;
        }
        const def = this.profiles.find(p => p.is_default) || this.profiles[0];
        const target = this.profiles.some(p => p.id === this.activeProfileId) ? this.activeProfileId : def.id;
        await this.selectProfile(target);
      } catch (e) {
        console.error('loadProfiles', e);
      }
    },

    // Erst laden, dann Form unmounten, State wechseln und neu mounten. Der
    // Wechsel läuft so ohne Netzwerk-Runde dazwischen in Microtasks — kein
    // Frame ohne Formular, die Karte fällt nicht zusammen und der Scroll bleibt.
    async selectProfile(id) {
      const seq = ++this._selectSeq;
      let profile = null;
      try {
        const r = await fetch(`/pdf-export/profiles/${id}`);
        if (r.ok) profile = await r.json();
      } catch {}
      if (seq !== this._selectSeq) return; // ein späterer Wechsel hat übernommen
      await this._unmountFormThen(() => { this.activeProfileId = id; });
      if (!profile) { this.activeProfile = null; this._savedSnapshot = ''; return; }
      this.activeProfile = profile;
      this.coverPreviewVersion++;
      this._formMounted = true;
      // Vergleichsbasis erst nach dem Mount: Felder, die beim Einhängen ihren
      // Wert normalisieren, sollen nicht als „ungespeichert" zählen.
      await this.$nextTick();
      this._takeSnapshot();
    },

    // Profil anlegen (optional als Klon). Profile sind user-scoped — kein
    // book_id im Payload. Nach dem Anlegen wird genau einmal selectProfile
    // gerufen (ein Form-Mount-Zyklus, keine Race mit laufenden Klicks).
    // `config` (optional) legt das Profil auf einer mitgegebenen Konfiguration
    // an — Weg der Gestaltungs-Vorlagen. Sie ist eine Teilkonfiguration; der
    // Server füllt sie über validateConfig aus den Defaults auf.
    async _createProfileNamed(name, cloneFromId, config) {
      const body = { name: String(name || '').trim() };
      if (!body.name) return;
      if (cloneFromId) body.clone_from = cloneFromId;
      else if (config) body.config = config;
      this.creating = true;
      try {
        const r = await fetch('/pdf-export/profiles', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!r.ok) {
          const d = await r.json().catch(() => ({}));
          this.exportError = pdfErrorText(window.__app.t, d, 'pdfExport.error.createFailed');
          return;
        }
        const profile = await r.json();
        this.profiles.push(profile);
        this.newProfileName = '';
        this.cloneFromId = null;
        this._profileRow = null;
        await this.selectProfile(profile.id);
      } finally {
        this.creating = false;
      }
    },

    async createProfile() {
      if (!(await this._confirmDiscard())) return;
      await this._createProfileNamed(this.newProfileName, this.cloneFromId);
    },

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

    async deleteProfile(id) {
      if (this.profiles.length <= 1) return; // letztes Profil nicht löschen
      const app = window.__app;
      const ok = await app.appConfirm({ message: app.t('pdfExport.confirmDelete'), confirmLabel: app.t('pdfExport.deleteProfile'), danger: true });
      if (!ok) return;
      const wasDefault = !!this.profiles.find(p => p.id === id)?.is_default;
      const r = await fetch(`/pdf-export/profiles/${id}`, { method: 'DELETE' });
      if (!r.ok) return;
      this.profiles = this.profiles.filter(p => p.id !== id);
      // Ohne Standard fiele das nächste Öffnen auf ein beliebiges Profil —
      // das erste verbleibende übernimmt die Rolle.
      if (wasDefault && this.profiles.length && !this.profiles.some(p => p.is_default)) {
        await this.setDefault(this.profiles[0].id);
      }
      if (this.activeProfileId === id) await this.selectProfile(this.profiles[0].id);
    },

    async setDefault(id) {
      const r = await fetch(`/pdf-export/profiles/${id}/default`, { method: 'POST' });
      if (!r.ok) return;
      this.profiles.forEach(p => { p.is_default = p.id === id; });
      // Aktives (separat geladenes) Profil mitziehen, sonst bleibt der
      // „Als Standard"-Icon-Button sichtbar, obwohl es schon Standard ist.
      if (this.activeProfile && this.activeProfile.id === id) this.activeProfile.is_default = true;
    },

    async saveActiveProfile() {
      if (!this.activeProfile) return;
      this.saving = true;
      this.savedAt = null;
      // Eine alte Meldung gilt nicht für diesen Versuch — exportPdf liest
      // exportError danach als «Speichern fehlgeschlagen».
      this.exportError = '';
      try {
        const r = await fetch(`/pdf-export/profiles/${this.activeProfile.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: this.activeProfile.name, config: this.activeProfile.config }),
        });
        if (!r.ok) {
          const d = await r.json().catch(() => ({}));
          this.exportError = pdfErrorText(window.__app.t, d, 'pdfExport.error.saveFailed');
          return;
        }
        this.exportError = '';
        this.activeProfile = await r.json();
        this._takeSnapshot();
        this._flashSaved();
      } finally {
        this.saving = false;
      }
    },

    // Gezählte Innenteil-Seitenzahl persistieren, ohne ungespeicherte Edits
    // des Profils mitzuspeichern: geschrieben wird der zuletzt gespeicherte
    // Stand (_savedSnapshot) plus pageCount; im Formular wird nur pageCount
    // nachgezogen, andere offene Änderungen bleiben „ungespeichert".
    async _persistInteriorPages(n) {
      const profile = this.activeProfile;
      if (!profile || !this._savedSnapshot) return;
      const base = JSON.parse(this._savedSnapshot);
      if (!base?.coverSpec) return;
      base.coverSpec.pageCount = n;
      profile.config.coverSpec.pageCount = n;
      const name = this.profiles.find(p => p.id === profile.id)?.name ?? profile.name;
      try {
        const r = await fetch(`/pdf-export/profiles/${profile.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, config: base }),
        });
        if (!r.ok || this.activeProfile?.id !== profile.id) return;
        this._savedSnapshot = JSON.stringify(base);
      } catch {}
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
      this._exportProfileId = this.activeProfile.id;
      await this._runExportJob({
        ...(sample ? { sample: true } : {}),
        scope: ref.scope,
        entityId: ref.id,
        profile_id: this.activeProfile.id,
        target,
        ...(snapId ? { snapshot_id: snapId } : {}),
        ...(target === 'interior' && ref.scope === 'chapter' ? { include_subchapters: !!this.exportIncludeSubchapters } : {}),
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
