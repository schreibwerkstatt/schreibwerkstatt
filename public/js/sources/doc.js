// Fachmodul der Quellen-Karte: PDF-Anhang und semantische Bibliothekssuche.
// Pendant zu public/js/sources/manage.js — würde dessen 600-LOC-Cap
// überschreiten, darum in eigenem Modul. Wird in Alpine.data('sourcesCard')
// gespreadet (public/js/cards/sources-card.js).
//
// Nomenklatur: „doc" auf allen Schichten — Route `/sources/:id/doc`, Spalten
// `doc_*`, State `srcDoc*`. Dasselbe Wort wie beim Recherche-Anhang; „pdf"
// steht nur dort, wo es wirklich um das Dateiformat geht.
//
// PDF: das Original liegt als BLOB an `sources.doc`; Upload/Entfernen sind
// Pool-Hoheit (nur Besitzer, Server setzt die 403-Grenze nochmals). Upload
// triggert asynchron den Embedding-Index-Job (user-skopiert, s. routes/jobs/
// source-embed-index.js) und liefert dessen `index_job_id` zurück, damit die
// Karte den Fortschritt zeigen kann statt „wird gebaut" einzufrieren.
//
// Bibliothekssuche: Sinn-Query über die Quellen-PDFs des Users (Pool-Scope).
// Endpoint: GET /search/sources-semantic (user-skopiert, kein book_id).

import { fetchJson, sendJson } from '../utils.js';
import { startPoll } from '../cards/job-helpers.js';
import { checkPdfFile, uploadPdf } from '../upload-pdf.js';
import { tFetchError } from '../i18n.js';

// Index-Job-Polling nach dem Upload: der Job läuft über die ganze Bibliothek
// und braucht bei einem frischen Werk je nach Backend Sekunden bis Minuten.
const INDEX_POLL_MS = 3000;
const INDEX_POLL_MAX_MS = 5 * 60_000; // danach gibt die Karte die Anzeige auf

export const sourcesDocMethods = {
  // ── Quellen-Dokument (Upload/Download/Löschen) ───────────────────────────
  async uploadSourceDoc(evt) {
    if (this.srcDocBusy || this.srcEditingId == null || this.srcEditingId === 'new') return;
    // Ein grosses PDF braucht Zeit; der User kann derweil eine andere Quelle oeffnen.
    // Die Antwort gehoert der Quelle, fuer die der Upload startete.
    const sourceId = this.srcEditingId;
    const file = evt?.target?.files?.[0];
    const input = evt?.target || null;
    if (!file) return;
    const bad = checkPdfFile(file);
    if (bad) {
      this.srcDocError = bad;
      if (input) input.value = '';
      return;
    }
    this.srcDocBusy = true;
    this.srcDocError = '';
    try {
      const updated = await uploadPdf(`/sources/${sourceId}/doc`, file);
      this._applySourceDoc(updated, sourceId);
      this.sourcesNotice = window.__app.t(
        updated.doc_unchanged ? 'sources.doc.unchanged' : 'sources.doc.uploaded'
      );
      this._flashSourcesNotice();
      if (updated.index_job_id) this._pollSourceIndexJob(updated.index_job_id, sourceId);
    } catch (e) {
      this.srcDocError = tFetchError(e);
    } finally {
      this.srcDocBusy = false;
      if (input) input.value = ''; // Reset, sonst ist derselbe File nicht neu wählbar.
    }
  },

  downloadSourceDoc(id) {
    if (id == null) return;
    // Owner oder Viewer auf verlinktem Buch — die Route prüft beides.
    window.open(`/sources/${id}/doc`, '_blank', 'noopener');
  },

  async removeSourceDoc() {
    if (this.srcDocBusy || this.srcEditingId == null || this.srcEditingId === 'new') return;
    const app = window.__app;
    const ok = await app.appConfirm({
      message: app.t('sources.doc.removeConfirm'),
      confirmLabel: app.t('common.delete'),
      danger: true,
    });
    if (!ok) return;
    const sourceId = this.srcEditingId;
    this.srcDocBusy = true;
    this.srcDocError = '';
    try {
      this._applySourceDoc(await sendJson(`/sources/${sourceId}/doc`, 'DELETE'), sourceId);
      this._dropSourceIndex(sourceId);
    } catch (e) {
      this.srcDocError = tFetchError(e);
    } finally {
      this.srcDocBusy = false;
    }
  },

  /** Server-Antwort in Tabellenzeile UND — nur wenn noch dieselbe Quelle offen
   *  ist — Form-State spiegeln. Ohne die Zeile zeigt die Liste beim Zuklappen
   *  den alten Stand; ohne den Id-Vergleich bekaeme nach einem langsamen Upload
   *  das Formular einer inzwischen geoeffneten anderen Quelle die Felder. */
  _applySourceDoc(src, sourceId) {
    const fields = {
      has_doc: !!src?.has_doc,
      doc_name: src?.doc_name || '',
      doc_pages: src?.doc_pages ?? null,
      doc_chars: src?.doc_chars ?? null,
      doc_truncated: !!src?.doc_truncated,
      doc_indexed_at: src?.doc_indexed_at || null,
    };
    if (this.srcEditingId === sourceId) Object.assign(this.srcDraft, fields);
    const row = this.sources.find(s => s.id === sourceId);
    if (row) Object.assign(row, fields, { doc_name: fields.doc_name || null });
  },

  // ── Index-Fortschritt ─────────────────────────────────────────────────────
  // Der Upload stösst den Job an; ohne Polling bliebe „Index wird gebaut" bis
  // zum nächsten Öffnen des Formulars stehen, obwohl er längst durch ist.
  // Der Lauf geht über die ganze Bibliothek: ein zweiter Upload hängt seine Quelle
  // an (`_srcIndexIds`), Anzeige und Nachladen gelten nur diesen Quellen.
  _pollSourceIndexJob(jobId, sourceId) {
    const waiting = this.srcDocIndexing ? this._srcIndexIds : [];
    this._stopSourceIndexPoll();
    this._srcIndexIds = [...new Set([...waiting, sourceId])];
    this.srcDocIndexing = true;
    const deadline = Date.now() + INDEX_POLL_MAX_MS;
    startPoll(this, {
      timerProp: '_srcIndexTimer',
      jobId,
      intervalMs: INDEX_POLL_MS,
      onProgress: () => { if (Date.now() > deadline) this._stopSourceIndexPoll(); },
      onDone: () => this._sourceIndexDone(),
      onError: () => this._stopSourceIndexPoll(),
      // Job weg (Server-Neustart) — nicht endlos weiterfragen.
      onNotFound: () => this._stopSourceIndexPoll(),
    });
  },

  _stopSourceIndexPoll() {
    if (this._srcIndexTimer) clearInterval(this._srcIndexTimer);
    this._srcIndexTimer = null;
    this.srcDocIndexing = false;
    this._srcIndexIds = [];
  },

  // Anhang entfernt: nur diese Quelle wartet nicht mehr.
  _dropSourceIndex(sourceId) {
    if (!this.srcDocIndexing) return;
    this._srcIndexIds = this._srcIndexIds.filter(id => id !== sourceId);
    if (!this._srcIndexIds.length) this._stopSourceIndexPoll();
  },

  /** `doc_indexed_at` nachladen, wenn der Job fertig ist (Form ggf. schon zu). */
  async _sourceIndexDone() {
    const ids = this._srcIndexIds;
    this._stopSourceIndexPoll();
    for (const id of ids) {
      try { this._applySourceDoc(await fetchJson(`/sources/${id}`), id); }
      catch { /* Anzeige-Detail — ein Fehlschlag darf das Formular nicht stören */ }
    }
  },

  /** Index-Stand für die Form-Anzeige: läuft gerade / steht / fehlt noch. */
  srcDocIndexLabel() {
    const app = window.__app;
    if (!this.srcDraft.has_doc) return '';
    if (this.srcDocIndexing && this._srcIndexIds.includes(this.srcEditingId)) return app.t('sources.doc.indexRunning');
    return this.srcDraft.doc_indexed_at
      ? app.t('sources.doc.indexReady')
      : app.t('sources.doc.indexPending');
  },

  // ── Semantische Bibliothekssuche ──────────────────────────────────────────
  // Durchsucht die PDF-Volltexte der eigenen Quellen nach Sinn (Pool-Scope, kein
  // book_id). Treffer: { source_id, title, citekey, snippet, score }. Klick auf
  // einen Treffer öffnet die Quelle im Form (falls sie diesem Buch zugeordnet
  // ist) oder lädt sie frisch (Route prüft Besitz/Viewer-Recht).
  async searchSourceLibrary() {
    const q = String(this.srcLibQuery || '').trim();
    if (q.length < 2 || this.srcLibSearching) return;
    if (!window.Alpine?.store('config')?.semanticSearchEnabled) {
      this.srcLibError = window.__app.t('sources.libSearch.disabled');
      return;
    }
    this.srcLibSearching = true;
    this.srcLibError = '';
    this.srcLibHits = [];
    try {
      const r = await fetchJson(`/search/sources-semantic?q=${encodeURIComponent(q)}&limit=20`);
      this.srcLibHits = Array.isArray(r?.hits) ? r.hits : [];
      this.srcLibRan = true;
    } catch (e) {
      this.srcLibError = tFetchError(e);
    } finally {
      this.srcLibSearching = false;
    }
  },

  async openLibraryHit(h) {
    if (!h?.source_id) return;
    // Liegt die Quelle in diesem Buch? Dann direkt Form öffnen (Owner oder
    // Co-Editor). Sonst laden wir sie frisch als read-only-Anzeige; die Route
    // prüft Besitz oder Viewer-Recht auf verlinktem Buch. Im Form haben Nicht-
    // Besitzer nur Metadaten-Anzeige — `owner_email` entscheidet am Server.
    const local = this.sources.find(s => s.id === h.source_id);
    if (local) { this.startEditSource(local); return; }
    try {
      this.startEditSource(await fetchJson(`/sources/${h.source_id}`));
    } catch (e) {
      this.srcLibError = tFetchError(e);
    }
  },
};
