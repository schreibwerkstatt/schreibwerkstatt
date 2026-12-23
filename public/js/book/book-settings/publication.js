// Teil von bookSettingsMethods (siehe Facade book-settings.js).
// Reiter «Publikation»: book_publication (Cover/Titelei/Bio/Klappentext,
// geteilt mit PDF- und EPUB-Export). Eigener Schreibpfad /publication/:id,
// gespeichert über den Kopf-Knopf (save-paths.js).

import { fetchJson, sendJson } from './_shared.js';
import { tFetchError } from '../../i18n.js';
import { withoutPdfCoverFields } from '../publication-fields.js';

export const publicationMethods = {
  /** Vergleichsstand für «ungespeichert»: ohne die Bild-Flags — die setzen
   *  Upload/Entfernen sofort auf dem Server, sie sind keine Formular-Eingabe. */
  _publicationSnapshot() {
    const { has_cover, has_author_image, ...rest } = this.bookPublication || {};
    return rest;
  },

  async loadPublication(bookId = this._selectedBookId()) {
    if (!bookId) return;
    try {
      const data = await fetchJson(`/publication/${bookId}`);
      if (!this._isFormBook(bookId)) return;
      this.bookPublication = data;
      this.bookPublicationLoaded = true;
      this._markClean('publication');
    } catch (e) {
      console.error('[book-settings] Publikation laden fehlgeschlagen:', e);
    }
  },

  async savePublication(bookId = this._formBookId) {
    // Nicht speichern, bevor die Meta geladen ist — ein ungeladenes Default-
    // Objekt würde den DB-Stand überschreiben.
    if (!bookId || !this.bookPublicationLoaded) return false;
    this.pubSaving = true; this.pubSaved = false; this.pubError = '';
    const sent = this._snapKey('publication');
    try {
      // Volle geladene Meta zurückschreiben: validateMeta whitelistet
      // serverseitig (Extra-Keys wie has_cover ignoriert), so bleiben auch die
      // Felder der EPUB-Karte (Typografie/OPF) erhalten. Ohne die Umschlag-
      // Felder der PDF-Karte (publication-fields.js).
      const saved = await sendJson(`/publication/${bookId}`, 'PUT', withoutPdfCoverFields(this.bookPublication));
      if (this._isFormBook(bookId)) {
        this._settleSave('publication', sent, () => {
          // Bild-Flags sind lokal ggf. frischer als die Antwort des PUT.
          const { has_cover, has_author_image } = this.bookPublication || {};
          this.bookPublication = { ...saved, has_cover, has_author_image };
        });
      }
      this.pubSaved = true;
      this._flash('pubSaved');
      return true;
    } catch (e) {
      this.pubError = tFetchError(e);
      return false;
    } finally {
      this.pubSaving = false;
    }
  },

  // Co-Autoren (Schreib-Duos) + freie Vor-/Nachsatz-Seiten: rein lokale Array-
  // Mutation der geladenen Meta, persistiert über savePublication.
  addCoAuthor() {
    if (!this.bookPublication) return;
    if (!Array.isArray(this.bookPublication.co_authors)) this.bookPublication.co_authors = [];
    this.bookPublication.co_authors.push({ name: '', file_as: '' });
  },

  removeCoAuthor(i) {
    this.bookPublication?.co_authors?.splice(i, 1);
  },

  addExtraSection() {
    if (!this.bookPublication) return;
    if (!Array.isArray(this.bookPublication.extra_sections)) this.bookPublication.extra_sections = [];
    this.bookPublication.extra_sections.push({ placement: 'back', title: '', body: '', link_url: '', link_label: '', toc: true });
  },

  removeExtraSection(i) {
    this.bookPublication?.extra_sections?.splice(i, 1);
  },

  // ── Cover + Autorfoto ─────────────────────────────────────────────────────
  // Upload/Entfernen schreiben sofort und setzen nur das Bild-Flag — kein
  // Neuladen der Meta, sonst wären ungespeicherte Eingaben im Reiter weg.
  // `kind`: 'cover' | 'author'.
  _pubImage(kind) {
    return kind === 'cover'
      ? { path: 'cover', flag: 'has_cover', busy: 'pubCoverUploading', error: 'pubCoverError' }
      : { path: 'author-image', flag: 'has_author_image', busy: 'pubAuthorUploading', error: 'pubAuthorError' };
  },

  async _uploadPubImage(kind, file) {
    const bookId = this._formBookId;
    const m = this._pubImage(kind);
    if (!file || !bookId || this[m.busy]) return;
    this[m.busy] = true; this[m.error] = '';
    try {
      await fetchJson(`/publication/${bookId}/${m.path}`, {
        method: 'POST',
        headers: { 'Content-Type': file.type || 'application/octet-stream' },
        body: file,
      });
      if (!this._isFormBook(bookId)) return;
      this.bookPublication[m.flag] = true;
      this.pubPreviewVersion++;
    } catch (e) {
      // Abgelehnt ohne lesbare Fehlerantwort (z.B. Proxy-413) → Bild ungültig.
      this[m.error] = (e?.status > 0 && !e.body) ? window.__app.t('publication.imageInvalid') : tFetchError(e);
    } finally {
      this[m.busy] = false;
    }
  },

  async _removePubImage(kind) {
    const bookId = this._formBookId;
    const m = this._pubImage(kind);
    if (!bookId || this[m.busy]) return;
    if (!await window.__app.appConfirm({
      message: window.__app.t(kind === 'cover' ? 'publication.removeCoverConfirm' : 'publication.removeAuthorImageConfirm'),
      confirmLabel: window.__app.t('publication.remove'),
      danger: true,
    })) return;
    this[m.busy] = true; this[m.error] = '';
    try {
      await sendJson(`/publication/${bookId}/${m.path}`, 'DELETE');
      if (!this._isFormBook(bookId)) return;
      this.bookPublication[m.flag] = false;
      this.pubPreviewVersion++;
    } catch (e) {
      this[m.error] = tFetchError(e);
    } finally {
      this[m.busy] = false;
    }
  },

  uploadPublicationCover(file)       { return this._uploadPubImage('cover', file); },
  removePublicationCover()           { return this._removePubImage('cover'); },
  uploadPublicationAuthorImage(file) { return this._uploadPubImage('author', file); },
  removePublicationAuthorImage()     { return this._removePubImage('author'); },

  publicationCoverUrl() {
    const bookId = this._formBookId;
    if (!this.bookPublication?.has_cover || !bookId) return '';
    return `/publication/${bookId}/cover?v=${this.pubPreviewVersion}`;
  },

  publicationAuthorImageUrl() {
    const bookId = this._formBookId;
    if (!this.bookPublication?.has_author_image || !bookId) return '';
    return `/publication/${bookId}/author-image?v=${this.pubPreviewVersion}`;
  },

  // Klappentext aus dem Buchkontext (book_settings.buch_kontext) vorbelegen: viele
  // schreiben ihn dort zuerst hin. Nur ins leere Feld; gespeichert über «Speichern».
  canAdoptBuchKontextAsKlappentext() {
    return !!this.bookPublicationLoaded
      && !(this.bookPublication?.description || '').trim()
      && !!(this.bookSettingsBuchKontext || '').trim();
  },

  adoptBuchKontextAsKlappentext() {
    if (!this.canAdoptBuchKontextAsKlappentext()) return;
    this.bookPublication.description = this.bookSettingsBuchKontext.trim().slice(0, 4000);
  },
};
