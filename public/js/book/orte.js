// Schauplatz-Methoden am Root-Spread (von app-view, Szenen-Trigger, toggleOrteCard
// und der Schauplatz-Karte gerufen). Pflege-Endpunkte: docs/schauplaetze.md.

import { fetchJson, sendJson } from '../utils.js';
import { loadToken } from '../cards/book-guard.js';
import { assignCatalogList } from '../cards/catalog-store.js';

// Server-`error_code` der Pflege-Routen → i18n-Key; Unbekanntes fällt auf den
// generischen Speicherfehler.
const EDIT_ERRORS = new Set(['NAME_REQUIRED', 'FIELD_TOO_LONG', 'INVALID_LAND', 'PARENT_NOT_FOUND', 'PARENT_CYCLE', 'NOT_FOUND', 'NOT_DELETABLE', 'NO_ANALYSIS']);

// Pflege-Requests: `sendJson` wirft mit `code` (error_code) → ortEditErrorText.
const _send = (method, url, body) => sendJson(url, method, body);

export const orteMethods = {
  // Buchwechsel-/Doppel-Load-Guard: verspätete Antwort des vorigen Buchs (oder
  // eines älteren Loads) darf den Katalog nicht überschreiben.
  async loadOrte(bookId) {
    const isCurrent = loadToken(this, '_orteLoadSeq', bookId);
    try {
      const data = await fetchJson('/locations/' + bookId);
      if (!isCurrent()) return;
      assignCatalogList('orte', bookId, data?.orte || []);
      this.$store.catalogUi.orteUpdatedAt = data?.updated_at || null;
    } catch (e) {
      console.error('[loadOrte]', e);
      return false; // Fehlschlag für palette-providers#ensureLoaded
    }
  },

  // Fehlertext für die Pflege-Formulare der Schauplatz-Karte.
  ortEditErrorText(e) {
    return EDIT_ERRORS.has(e?.code) ? this.t('orte.edit.error.' + e.code) : this.t('orte.edit.error.save');
  },

  // Neu anlegen. fields: { name, typ, beschreibung, stimmung, land, parent }.
  // Liefert die neue loc_id; wirft bei Fehler (Caller zeigt ortEditErrorText).
  async createOrt(fields) {
    const bookId = this.$store.nav.selectedBookId;
    const res = await _send('POST', '/locations/' + bookId, fields);
    await this.loadOrte(bookId);
    return res.id;
  },

  // Stammdaten korrigieren (Teilmenge der Felder). Wirft bei Fehler.
  async updateOrt(locId, fields) {
    const bookId = this.$store.nav.selectedBookId;
    await _send('PATCH', `/locations/${bookId}/${encodeURIComponent(locId)}`, fields);
    await this.loadOrte(bookId);
  },

  // Elternorte setzen (Vorschläge der Geo-Karte): pairs [{ id, parentId }],
  // nacheinander, danach EIN Neuladen statt einem je Ort. Liefert die Zahl der
  // gesetzten; der erste Fehler wird nach dem Neuladen geworfen.
  async setOrtParents(pairs) {
    const bookId = this.$store.nav.selectedBookId;
    let ok = 0;
    let firstErr = null;
    for (const p of pairs || []) {
      try {
        await _send('PATCH', `/locations/${bookId}/${encodeURIComponent(p.id)}`, { parent: p.parentId });
        ok++;
      } catch (e) { firstErr ||= e; }
    }
    await this.loadOrte(bookId);
    if (firstErr) throw firstErr;
    return ok;
  },

  // «Analyse-Werte übernehmen»: Schutz aller Felder aufheben, bekannte Analysewerte
  // sofort zurückschreiben. Wirft bei Fehler.
  async restoreOrtAnalysis(o) {
    if (!o || !o.manual_fields?.length) return;
    if (!await this.appConfirm({
      message: this.t('orte.restore.confirm', { name: o.name }),
      confirmLabel: this.t('orte.restore.action'),
    })) return;
    const bookId = this.$store.nav.selectedBookId;
    await _send('POST', `/locations/${bookId}/${encodeURIComponent(o.id)}/restore-analysis`, {});
    await this.loadOrte(bookId);
  },

  // Endgültig löschen — nur verwaiste («nicht mehr im Text») und selbst angelegte
  // Orte; ein aktiver Analyse-Ort käme mit dem nächsten Lauf ohnehin zurück.
  async deleteOrt(o) {
    if (!o || (!o.stale && !o.manually_created)) return;
    if (!await this.appConfirm({
      message: this.t(o.stale ? 'orte.confirmDeleteStale' : 'orte.confirmDeleteManual', { name: o.name }),
      confirmLabel: this.t('common.delete'), danger: true,
    })) return;
    try {
      await _send('DELETE', `/locations/${this.$store.nav.selectedBookId}/${encodeURIComponent(o.id)}`);
      // Kinder hängen danach an der Wurzel (SET NULL) — neu laden statt lokal filtern.
      await this.loadOrte(this.$store.nav.selectedBookId);
    } catch (e) {
      console.error('[deleteOrt]', e);
      await this.appAlert({ message: this.ortEditErrorText(e) });
    }
  },

  // Nur Koordinaten patchen (Marker-Drag, Undo/Redo, Georef löschen) — race-frei
  // gegenüber anderen Edits. patches: [{id,lat,lng}].
  // Liefert true/false; Caller spiegeln optimistisch und rollen bei false zurück.
  async patchOrtCoords(patches) {
    if (!Array.isArray(patches) || !patches.length) return true;
    try {
      const r = await fetch('/locations/' + this.$store.nav.selectedBookId + '/coords', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ patches }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return true;
    } catch (e) {
      console.error('[patchOrtCoords]', e);
      return false;
    }
  },
};
