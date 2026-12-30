// Anhang-Ebene der Recherche-Karte: Bild- und PDF-Upload eines Fundstuecks.

import { fetchJson } from '../../utils.js';
import { bookStill } from '../../cards/book-guard.js';
import { checkPdfFile, uploadPdf } from '../../upload-pdf.js';

export const rechercheMediaMethods = {
  // ── Bild-Upload ──────────────────────────────────────────────────────────
  // uploadImage/uploadDoc liefern true/false: createItem haengt die Datei an ein
  // eben angelegtes Fundstueck und muss wissen, ob das gelang.
  // «Bild/PDF hochladen» im Aktionsmenü: echter Knopf (Tastatur), das Datei-Feld
  // steht im Menü-Rahmen. Gemerkt wird das Fundstück, das Menü ist dann zu.
  pickMenuFile(kind, item) {
    const input = this.$refs[kind === 'image' ? 'menuImageFile' : 'menuDocFile'];
    if (!input || !item) return;
    this._menuFileItemId = item.id;
    input.value = '';
    input.click();
  },
  onMenuFilePick(kind, ev) {
    const item = (this.items || []).find(i => i.id === this._menuFileItemId);
    this._menuFileItemId = null;
    if (!item) return;
    if (kind === 'image') this.onImagePick(item, ev); else this.onDocPick(item, ev);
  },
  async uploadImage(item, file) {
    const app = window.__app;
    if (!file) return false;
    const still = bookStill();
    this.busy = true;
    try {
      const buf = await file.arrayBuffer();
      const row = await fetchJson(`/research/${item.id}/image`, {
        method: 'POST',
        headers: { 'Content-Type': file.type || 'application/octet-stream' },
        body: buf,
      });
      if (still()) this._replaceItem(row);
      return true;
    } catch {
      if (still()) this.errorMessage = app.t('recherche.error.image');
      return false;
    } finally { this.busy = false; }
  },
  onImagePick(item, ev) {
    const file = ev?.target?.files?.[0];
    if (file) this.uploadImage(item, file);
    if (ev?.target) ev.target.value = '';
  },
  imageUrl(item) { return `/research/${item.id}/image`; },
  // Bild und Dokument haengen unabhaengig am selben Fundstueck — darum zwei
  // getrennte Entfernen-Wege statt eines pauschalen „Anhaenge loeschen".
  async removeImage(item) {
    const app = window.__app;
    if (!await app.appConfirm({
      message: app.t('recherche.image.confirmRemove'),
      confirmLabel: app.t('common.delete'), danger: true,
    })) return;
    const still = bookStill();
    this.busy = true;
    try {
      const row = await fetchJson(`/research/${item.id}/image`, { method: 'DELETE' });
      if (still()) this._replaceItem(row);
    } catch { if (still()) this.errorMessage = app.t('recherche.error.imageRemove'); }
    finally { this.busy = false; }
  },

  // ── Dokument-Upload (PDF) ──────────────────────────────────────────────────
  // Mechanik (Typ-/Groessenpruefung, Body, Fehleruebersetzung) kommt aus
  // public/js/upload-pdf.js — dasselbe Modul bedient den Quellen-Anhang.
  async uploadDoc(item, file) {
    if (!file) return false;
    const bad = checkPdfFile(file);
    if (bad) { this.errorMessage = bad; return false; }
    const still = bookStill();
    this.busy = true;
    try {
      const row = await uploadPdf(`/research/${item.id}/doc`, file);
      if (still()) this._replaceItem(row);
      return true;
    } catch (e) {
      // Die Server-Meldung ist praeziser als „Upload fehlgeschlagen" (zu gross /
      // kein PDF / unlesbar) — sie hat den Vorrang.
      if (still()) this.errorMessage = e?.message || window.__app.t('recherche.error.doc');
      return false;
    } finally { this.busy = false; }
  },
  onDocPick(item, ev) {
    const file = ev?.target?.files?.[0];
    if (file) this.uploadDoc(item, file);
    if (ev?.target) ev.target.value = '';
  },
  docUrl(item) { return `/research/${item.id}/doc`; },
  async removeDoc(item) {
    const app = window.__app;
    if (!await app.appConfirm({
      message: app.t('recherche.doc.confirmRemove'),
      confirmLabel: app.t('common.delete'), danger: true,
    })) return;
    const still = bookStill();
    try {
      const row = await fetchJson(`/research/${item.id}/doc`, { method: 'DELETE' });
      if (still()) this._replaceItem(row);
    } catch { if (still()) this.errorMessage = app.t('recherche.error.docRemove'); }
  },
};
