// Cover-Slice der PDF-Export-Karte: Rückseiten- und Buchrücken-Bild des
// separaten Umschlag-PDFs, Rückenbreite, Papier-Presets. Per Spread in
// `Alpine.data('pdfExportCard')` gemischt (pdf-export-card.js ist die Facade);
// ausgelagert wegen des 600-LOC-Limits.
//
// Front-Cover + Autorfoto leben buch-weit in book_publication und werden im
// BookSettings → Publikation-Tab gepflegt; hier nur die profileigenen Bilder.
//
// Innenteil-Seitenzahl und Rückentitel sind Buchdaten (book_publication.
// interior_page_count / spine_text), keine Profilfelder: ein Profil gilt für
// alle Bücher des Users. Die Karte lädt sie je Buch (`coverPub`) und speichert
// sie mit dem Profil-Speichern über PUT /publication (Teil-Update). Die
// gezählte Seitenzahl schreibt der Export-Job selbst nach einem Ganzbuch-
// Innenteil; die Karte übernimmt sie aus dem Job-Result (`pagesCounted`).

import * as presets from '../pdf-export-presets.js';
import { openBookSettingsTab } from '../../book/book-settings/open-tab.js';
import { formatNumber } from '../../utils/format.js';
import { loadToken, isSelectedBook } from '../book-guard.js';
import { pdfErrorText } from './errors.js';

const _pubFields = (p) => ({
  interior_page_count: Number.isInteger(p?.interior_page_count) && p.interior_page_count > 0 ? p.interior_page_count : null,
  spine_text: typeof p?.spine_text === 'string' ? p.spine_text : '',
});

export function pdfExportCoverSlice() {
  return {
    paperPresetSel: '',

    // coverPreviewVersion bustet den Cache der Bild-Vorschauen (Umschlag).
    coverPreviewVersion: 0,

    backCoverUploading: false,
    backCoverError: '',

    spineImageUploading: false,
    spineImageError: '',

    // Umschlag-Rücken des gewählten Buchs (book_publication) + Vergleichsstand.
    coverPub: _pubFields(null),
    _coverPubSaved: JSON.stringify(_pubFields(null)),
    _coverPubBookId: null,
    // Lade-Token (book-guard.js#loadToken) für loadCoverPub.
    _coverPubSeq: 0,

    async loadCoverPub() {
      const bid = window.Alpine?.store('nav')?.selectedBookId;
      if (!bid) { this._setCoverPub(null, null); return; }
      // Erneutes Öffnen der Karte verwirft keine offene Eingabe desselben Buchs.
      if (this.coverPubDirty() && String(this._coverPubBookId) === String(bid)) return;
      const isCurrent = loadToken(this, '_coverPubSeq', bid);
      let d = null;
      try {
        const r = await fetch(`/publication/${parseInt(bid)}`);
        if (r.ok) d = await r.json();
      } catch {}
      if (!isCurrent()) return;
      this._setCoverPub(d, bid);
    },
    _setCoverPub(d, bookId) {
      this.coverPub = _pubFields(d);
      this._coverPubSaved = JSON.stringify(this.coverPub);
      this._coverPubBookId = bookId ?? null;
    },
    coverPubDirty() {
      return !!this._coverPubBookId && JSON.stringify(_pubFields(this.coverPub)) !== this._coverPubSaved;
    },
    // true = gespeichert oder nichts offen. Fehler landet in exportError.
    async saveCoverPub() {
      if (!this.coverPubDirty()) return true;
      const bid = this._coverPubBookId;
      if (!isSelectedBook(bid)) return true; // Buch gewechselt: Stand verworfen
      const body = _pubFields(this.coverPub);
      try {
        const r = await fetch(`/publication/${parseInt(bid)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!r.ok) {
          const d = await r.json().catch(() => ({}));
          this.exportError = pdfErrorText(window.__app.t, d, 'pdfExport.error.saveFailed');
          return false;
        }
        const saved = await r.json().catch(() => body);
        if (this._coverPubBookId === bid) this._coverPubSaved = JSON.stringify(_pubFields(saved));
        return true;
      } catch {
        this.exportError = window.__app.t('pdfExport.error.saveFailed');
        return false;
      }
    },
    // Job hat die gezählte Seitenzahl in book_publication geschrieben: nur den
    // Wert nachziehen, offene Eingaben im Rückentitel bleiben offen.
    _applyCountedPages(n, bookId) {
      if (!Number.isInteger(n) || n <= 0 || String(this._coverPubBookId) !== String(bookId)) return;
      this.coverPub.interior_page_count = n;
      const saved = JSON.parse(this._coverPubSaved);
      saved.interior_page_count = n;
      this._coverPubSaved = JSON.stringify(saved);
    },

    // ── Umschlag-Rückseitenbild (separates Cover-PDF) ─────────────────────
    async uploadBackCover(file) {
      if (!file || !this.activeProfile) return;
      // Profilwechsel während des Uploads: das Bild gehört dem Profil, für das
      // hochgeladen wurde; das Flag nur dort setzen (das andere lädt es frisch).
      const pid = this.activeProfile.id;
      this.backCoverUploading = true;
      this.backCoverError = '';
      try {
        const r = await fetch(`/pdf-export/profiles/${pid}/back-cover`, {
          method: 'POST',
          headers: { 'Content-Type': file.type || 'application/octet-stream' },
          body: file,
        });
        if (this.activeProfile?.id !== pid) return;
        if (!r.ok) {
          const d = await r.json().catch(() => ({}));
          this.backCoverError = window.__app.t(d.message_key || 'pdfExport.error.backCoverInvalid', d.params);
          return;
        }
        // Nur das Flag nachziehen statt das Profil neu zu laden — ein Reload
        // verwürfe ungespeicherte Änderungen in den anderen Tabs.
        this.activeProfile.has_back_cover = true;
        this.coverPreviewVersion++;
      } catch {
        if (this.activeProfile?.id === pid) this.backCoverError = window.__app.t('pdfExport.error.uploadFailed');
      } finally {
        this.backCoverUploading = false;
      }
    },

    async removeBackCover() {
      if (!this.activeProfile) return;
      const pid = this.activeProfile.id;
      this.backCoverError = '';
      let ok = false;
      try { ok = (await fetch(`/pdf-export/profiles/${pid}/back-cover`, { method: 'DELETE' })).ok; } catch { /* Meldung unten */ }
      if (this.activeProfile?.id !== pid) return;
      if (!ok) { this.backCoverError = window.__app.t('pdfExport.error.saveFailed'); return; }
      this.activeProfile.has_back_cover = false;
    },

    backCoverUrl() {
      if (!this.activeProfile?.has_back_cover) return '';
      return `/pdf-export/profiles/${this.activeProfile.id}/back-cover?v=${this.coverPreviewVersion}`;
    },

    // ── Umschlag-Buchrückenbild (separates Cover-PDF) ─────────────────────
    async uploadSpineImage(file) {
      if (!file || !this.activeProfile) return;
      const pid = this.activeProfile.id;
      this.spineImageUploading = true;
      this.spineImageError = '';
      try {
        const r = await fetch(`/pdf-export/profiles/${pid}/spine-image`, {
          method: 'POST',
          headers: { 'Content-Type': file.type || 'application/octet-stream' },
          body: file,
        });
        if (this.activeProfile?.id !== pid) return;
        if (!r.ok) {
          const d = await r.json().catch(() => ({}));
          this.spineImageError = window.__app.t(d.message_key || 'pdfExport.error.spineImageInvalid', d.params);
          return;
        }
        this.activeProfile.has_spine = true;
        this.coverPreviewVersion++;
      } catch {
        if (this.activeProfile?.id === pid) this.spineImageError = window.__app.t('pdfExport.error.uploadFailed');
      } finally {
        this.spineImageUploading = false;
      }
    },

    async removeSpineImage() {
      if (!this.activeProfile) return;
      const pid = this.activeProfile.id;
      this.spineImageError = '';
      let ok = false;
      try { ok = (await fetch(`/pdf-export/profiles/${pid}/spine-image`, { method: 'DELETE' })).ok; } catch { /* Meldung unten */ }
      if (this.activeProfile?.id !== pid) return;
      if (!ok) { this.spineImageError = window.__app.t('pdfExport.error.saveFailed'); return; }
      this.activeProfile.has_spine = false;
    },

    spineImageUrl() {
      if (!this.activeProfile?.has_spine) return '';
      return `/pdf-export/profiles/${this.activeProfile.id}/spine-image?v=${this.coverPreviewVersion}`;
    },

    // Live-Rückenbreite (mm) = Papiervolumen je 1000 Seiten × Seitenzahl / 1000.
    // Seitenzahl: die gezählte des Buchs, sonst die Schätzung (dann gekennzeichnet).
    _coverSpinePages() {
      const counted = this.coverPub?.interior_page_count;
      if (counted > 0) return { n: counted, estimated: false };
      return { n: this.estimatedPageRange?.()?.n || 0, estimated: true };
    },
    coverSpineMm() {
      const cs = this.activeProfile?.config?.coverSpec;
      if (!cs) return 0;
      return (Math.max(0, this._coverSpinePages().n) * Math.max(0, cs.paperBulkMmPer1000 || 0)) / 1000;
    },
    // Anzeige der Rückenbreite in der Zahlform der UI-Sprache («12,3 mm» / «12.3 mm»).
    coverSpineLabel() {
      const mm = formatNumber(this.coverSpineMm(), window.Alpine?.store('shell')?.uiLocale, 1);
      const { n, estimated } = this._coverSpinePages();
      return window.__app.t(estimated && n ? 'pdfExport.cover.spineWidthEstimated' : 'pdfExport.cover.spineWidthValue', { mm });
    },
    // Umschlag-PDF braucht die gezählte (oder von Hand gesetzte) Seitenzahl —
    // der Server rechnet nicht mit der Schätzung.
    coverSpecReady() {
      const cs = this.activeProfile?.config?.coverSpec;
      return !!(cs && this.coverPub?.interior_page_count > 0 && cs.paperBulkMmPer1000 > 0);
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
