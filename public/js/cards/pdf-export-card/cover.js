// Cover-Slice der PDF-Export-Karte: Rückseiten- und Buchrücken-Bild des
// separaten Umschlag-PDFs, Rückenbreite, Papier-Presets. Per Spread in
// `Alpine.data('pdfExportCard')` gemischt (pdf-export-card.js ist die Facade);
// ausgelagert wegen des 600-LOC-Limits.
//
// Front-Cover + Autorfoto leben buch-weit in book_publication und werden im
// BookSettings → Publikation-Tab gepflegt; hier nur die profileigenen Bilder.

import * as presets from '../pdf-export-presets.js';
import { openBookSettingsTab } from '../../book/book-settings/open-tab.js';
import { formatNumber } from '../../utils/format.js';

export function pdfExportCoverSlice() {
  return {
    paperPresetSel: '',

    // coverPreviewVersion bustet den Cache der Bild-Vorschauen (Umschlag).
    coverPreviewVersion: 0,

    backCoverUploading: false,
    backCoverError: '',

    spineImageUploading: false,
    spineImageError: '',

    // ── Umschlag-Rückseitenbild (separates Cover-PDF) ─────────────────────
    async uploadBackCover(file) {
      if (!file || !this.activeProfile) return;
      this.backCoverUploading = true;
      this.backCoverError = '';
      try {
        const r = await fetch(`/pdf-export/profiles/${this.activeProfile.id}/back-cover`, {
          method: 'POST',
          headers: { 'Content-Type': file.type || 'application/octet-stream' },
          body: file,
        });
        if (!r.ok) {
          const d = await r.json().catch(() => ({}));
          this.backCoverError = window.__app.t(d.message_key || 'pdfExport.error.backCoverInvalid', d.params);
          return;
        }
        // Nur das Flag nachziehen statt das Profil neu zu laden — ein Reload
        // verwürfe ungespeicherte Änderungen in den anderen Tabs.
        this.activeProfile.has_back_cover = true;
        this.coverPreviewVersion++;
      } finally {
        this.backCoverUploading = false;
      }
    },

    async removeBackCover() {
      if (!this.activeProfile) return;
      const r = await fetch(`/pdf-export/profiles/${this.activeProfile.id}/back-cover`, { method: 'DELETE' });
      if (!r.ok) return;
      this.activeProfile.has_back_cover = false;
    },

    backCoverUrl() {
      if (!this.activeProfile?.has_back_cover) return '';
      return `/pdf-export/profiles/${this.activeProfile.id}/back-cover?v=${this.coverPreviewVersion}`;
    },

    // ── Umschlag-Buchrückenbild (separates Cover-PDF) ─────────────────────
    async uploadSpineImage(file) {
      if (!file || !this.activeProfile) return;
      this.spineImageUploading = true;
      this.spineImageError = '';
      try {
        const r = await fetch(`/pdf-export/profiles/${this.activeProfile.id}/spine-image`, {
          method: 'POST',
          headers: { 'Content-Type': file.type || 'application/octet-stream' },
          body: file,
        });
        if (!r.ok) {
          const d = await r.json().catch(() => ({}));
          this.spineImageError = window.__app.t(d.message_key || 'pdfExport.error.spineImageInvalid', d.params);
          return;
        }
        this.activeProfile.has_spine = true;
        this.coverPreviewVersion++;
      } finally {
        this.spineImageUploading = false;
      }
    },

    async removeSpineImage() {
      if (!this.activeProfile) return;
      const r = await fetch(`/pdf-export/profiles/${this.activeProfile.id}/spine-image`, { method: 'DELETE' });
      if (!r.ok) return;
      this.activeProfile.has_spine = false;
    },

    spineImageUrl() {
      if (!this.activeProfile?.has_spine) return '';
      return `/pdf-export/profiles/${this.activeProfile.id}/spine-image?v=${this.coverPreviewVersion}`;
    },

    // Live-Rückenbreite (mm) = Papiervolumen je 1000 Seiten × Seitenzahl / 1000.
    coverSpineMm() {
      const cs = this.activeProfile?.config?.coverSpec;
      if (!cs) return 0;
      return (Math.max(0, cs.pageCount || 0) * Math.max(0, cs.paperBulkMmPer1000 || 0)) / 1000;
    },
    // Anzeige der Rückenbreite in der Zahlform der UI-Sprache («12,3 mm» / «12.3 mm»).
    coverSpineLabel() {
      const mm = formatNumber(this.coverSpineMm(), window.Alpine?.store('shell')?.uiLocale, 1);
      return window.__app.t('pdfExport.cover.spineWidthValue', { mm });
    },
    coverSpecReady() {
      const cs = this.activeProfile?.config?.coverSpec;
      return !!(cs && cs.pageCount > 0 && cs.paperBulkMmPer1000 > 0);
    },
    // Klappentext und ISBN der Rückseite sind buch-weit (Publikation-Reiter).
    openPublicationSettings() { openBookSettingsTab('publication'); },

    // ── Cover-Tab: Papier-Presets (Trim/KDP: pdf-export-ui.js) ─────────────
    paperPresetOptions() { return presets.paperPresetOptions(window.__app.t); },
    applyPaperPreset(value) {
      if (this.activeProfile) presets.applyPaperPreset(this.activeProfile.config, value);
    },
  };
}
