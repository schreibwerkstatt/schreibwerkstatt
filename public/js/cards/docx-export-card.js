// Alpine.data('docxExportCard') — Custom-Word-Export: Profile + Konfiguration + Trigger.
//
// Profile (docx_export_profile, user-scoped) halten Layout/Typografie/Struktur.
// Die Titelei-Texte (Titel/Untertitel/Autor/Widmung/Impressum/Copyright/
// Frontmatter/Bio) kommen buch-weit aus book_publication (im BookSettings →
// Publikation-Tab gepflegt) — diese Karte verlinkt nur dorthin und schaltet
// pro Profil, welche Bausteine eingebunden werden.
//
// Render-Job läuft über die Standard-Job-Queue (/jobs/docx-export). Sobald done,
// wird die .docx via /jobs/docx-export/:id/file als Download geholt.
// `showDocxExportCard` bleibt im Root (Hash-Router + Exklusivität).
// Scope-Auswahl, Job-Polling/Download und Kapitel-Chips kommen aus
// export-card-base.js (geteilt mit PDF + EPUB).

import { EVT } from '../events.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { CARD_REQUEST } from './card-request.js';
import { exportProfileSlice } from './export-profile-slice.js';
import { docxReviewSlice } from './docx-review-slice.js';
import { exportScopeSlice, exportJobSlice, unnumberedChipsSlice, exportSnapshotSlice, exportSavedFlashSlice, profileTransferSlice } from './export-card-base.js';

export function registerDocxExportCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('docxExportCard', () => ({
    ...exportScopeSlice({ leseprobe: true }),
    ...exportProfileSlice({
      base: '/docx-export',
      prefix: 'docxExport',
      errorText: (self, d, fallbackKey) => window.__app.tError(d) || window.__app.t(fallbackKey),
    }),
    ...exportSnapshotSlice(),
    ...exportSavedFlashSlice(),
    ...exportJobSlice({
      jobPath: '/jobs/docx-export',
      defaultFilename: 'book.docx',
      i18nPrefix: 'docxExport',
      errorFor: (self, d) => window.__app.tError(d) || window.__app.t('docxExport.error.startFailed'),
      // Was Word nicht markieren konnte, bleibt als Hinweis stehen (bis zum
      // nächsten Export) — der Fortschrittstext verschwindet nach Sekunden.
      resolveDone: (self, result) => {
        self.exportReviewSkipped = Number(result.review?.skipped) || 0;
        return { statusKey: 'docxExport.done' };
      },
    }),
    ...unnumberedChipsSlice({
      getIds: (s) => s.activeProfile?.config?.chapter?.unnumberedChapterIds || [],
      setIds: (s, arr) => { s.activeProfile.config.chapter.unnumberedChapterIds = arr; },
    }),
    ...profileTransferSlice({ basePath: '/docx-export', type: 'docx-export-profile', i18nPrefix: 'docxExport' }),
    ...docxReviewSlice(),

    profiles: [],
    activeProfileId: null,
    activeProfile: null,   // { id, name, config }
    _formMounted: false,
    _selectSeq: 0,

    newProfileName: '',
    cloneFromId: null,
    creating: false,

    activeTab: 'layout',
    _lifecycle: null,

    saving: false,

    init() {
      this._lifecycle = setupCardLifecycle(this, {
        showFlag: 'showDocxExportCard',
        showNeedsBookId: false,
        tabRequest: { key: CARD_REQUEST.DOCX_EXPORT_TAB, apply: (tab) => { this.activeTab = tab; }, current: () => this.activeTab },
        // Profile sind user-scoped → einmal geladen reicht; Fassungen buch-scoped
        // → bei jedem Öffnen frisch.
        onShow: async () => {
          if (!this.profiles.length) await this.loadProfiles();
          this._ensureExportPicked();
          await Promise.all([this._loadExportSnapshots(), this.loadReviewImports()]);
        },
        onBookChanged: () => {
          this._resetExportRun();
          this._resetExportScope();
          this.exportSnapshotId = '';
          this._resetReview();
          if (window.__app?.showDocxExportCard) return Promise.all([this._loadExportSnapshots(), this.loadReviewImports()]);
          this.exportSnapshots = [];
        },
        onViewReset: () => {
          // Startseite: ein laufender Export geht weiter, sonst käme sein Download nie.
          if (!this.exporting) this._resetExportRun();
          this._clearSavedFlash();
          this.exportScope = 'book';
          this.exportChapterId = null;
          this.exportPageId = null;
          this.exportSnapshots = [];
          this.exportSnapshotId = '';
          this.activeTab = 'layout';
          if (!this.reviewBusy) this._resetReview();
        },
      });
      this._initScopeWatches();
      this._bindPreset(EVT.EXPORT_DOCX_PRESET, '__docxExportPreset');
    },

    destroy() {
      this._stopPoll();
      if (this._reviewPoll) clearInterval(this._reviewPoll);
      this._clearSavedFlash();
      if (this._exportStatusTimer) { clearTimeout(this._exportStatusTimer); this._exportStatusTimer = null; }
      this._unbindPreset();
      this._lifecycle?.destroy();
    },

    canEdit() {
      const role = window.__app?.currentBookRole;
      return role === 'editor' || role === 'owner' || role == null;
    },

    // ── Profile (Laden/Wählen/Anlegen/Löschen: export-profile-slice.js) ───
    async saveProfile() {
      if (!this.activeProfile) return;
      this.saving = true;
      this.savedAt = null;
      this.exportError = '';
      try {
        const id = this.activeProfile.id;
        const r = await fetch(`/docx-export/profiles/${id}`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: this.activeProfile.name, config: this.activeProfile.config }),
        });
        if (!r.ok) {
          const d = await r.json().catch(() => ({}));
          this.exportError = window.__app.tError(d) || window.__app.t('docxExport.error.saveFailed');
          return;
        }
        const saved = await r.json();
        const idx = this.profiles.findIndex(p => p.id === saved.id);
        if (idx >= 0) this.profiles[idx].name = saved.name;
        if (this.activeProfile?.id !== id) return; // inzwischen ein anderes Profil gewählt
        this.activeProfile = saved;
        this._flashSaved();
      } catch {
        this.exportError = window.__app.t('docxExport.error.saveFailed');
      } finally {
        this.saving = false;
      }
    },

    openBookSettings() { window.__app?.toggleBookSettingsCard?.(); },

    // ── Config-Optionen (Enum → Combobox) ─────────────────────────────────
    _enum(values, prefix) {
      return values.map(v => ({ value: v, label: window.__app.t(`${prefix}.${v}`) }));
    },
    fontFamilyOptions() {
      return ['Times New Roman', 'Calibri', 'Courier New', 'Georgia', 'Arial', 'Garamond', 'Cambria', 'Book Antiqua', 'Palatino Linotype']
        .map(v => ({ value: v, label: v }));
    },
    pageSizeOptions()       { return ['A4', 'A5', 'Letter'].map(v => ({ value: v, label: v })); },
    lineSpacingOptions()    { return this._enum(['single', 'oneAndHalf', 'double'], 'docxExport.lineSpacing'); },
    paragraphStyleOptions() { return this._enum(['indent', 'spaced'], 'docxExport.paragraphStyle'); },
    headerModeOptions()     { return this._enum(['none', 'title', 'manuscript'], 'docxExport.headerMode'); },
    pageNumberOptions()     { return this._enum(['none', 'footer', 'headerRight'], 'docxExport.pageNumber'); },
    titleModeOptions()      { return this._enum(['generated', 'none'], 'docxExport.titleMode'); },
    imprintPositionOptions() { return this._enum(['front', 'back'], 'docxExport.imprintPosition'); },
    tocModeOptions()        { return this._enum(['none', 'field', 'static'], 'docxExport.tocMode'); },
    sceneSeparatorOptions() { return this._enum(['line', 'asterism', 'stars', 'blank'], 'docxExport.sceneSep'); },
    pageStructureOptions()  { return this._enum(['flatten', 'nested'], 'docxExport.pageStructure'); },
    numberingModeOptions()  { return this._enum(['nested', 'flat'], 'docxExport.numberingMode'); },
    chapterNumberingOptions() {
      return [
        { value: 'none',   label: window.__app.t('docxExport.numbering.none') },
        { value: 'arabic', label: '1, 2, 3' },
        { value: 'roman',  label: 'I, II, III' },
        { value: 'word',   label: window.__app.t('docxExport.numbering.word') },
      ];
    },
    tocDepthOptions() {
      return [1, 2, 3].map(n => ({ value: n, label: window.__app.t(`docxExport.tocDepth.${n}`) }));
    },

    // ── Export-Trigger ─────────────────────────────────────────────────────
    async exportDocx() {
      // Doppelklick: der zweite Klick käme während des awaited Saves durch und
      // startete einen zweiten Job.
      if (this.exporting || this.saving) return;
      if (this.canEdit() && this.activeProfile) {
        await this.saveProfile();
        if (this.exportError) return;
      }
      const ref = this._exportEntity();
      if (!ref) { this.exportError = window.__app.t('export.error.scopeMissing'); return; }
      if (!this.activeProfile) { this.exportError = window.__app.t('docxExport.error.startFailed'); return; }
      const snapId = this._exportSnapshotIdForSubmit();
      this.exportReviewSkipped = 0;
      await this._runExportJob({
        scope: ref.scope, entityId: ref.id, profile_id: this.activeProfile.id,
        ...(snapId ? { snapshot_id: snapId } : {}),
        ...(ref.scope === 'chapter' ? { include_subchapters: !!this.exportIncludeSubchapters } : {}),
        ...(ref.leseprobe ? { leseprobe: ref.leseprobe } : {}),
        ...(this.includeReview && !snapId ? { include_review: true } : {}),
      });
    },
  }));
}
