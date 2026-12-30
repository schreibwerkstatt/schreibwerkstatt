// Schauplatz-Methoden am Root-Spread (von app-view, Szenen-Trigger, toggleOrteCard
// und der Schauplatz-Karte gerufen). Pflege-Endpunkte: docs/schauplaetze.md.

import { fetchJson, sendJson } from '../utils.js';
import { isSelectedBook, loadToken } from '../cards/book-guard.js';
import { assignCatalogList } from '../cards/catalog-store.js';
import { tFetchError } from '../i18n.js';

// Pflege-Requests: `sendJson` wirft mit `code` (error_code) → ortEditErrorText.
//
// Jede trägt die Zeilen-ID (`row_id` aus dem Katalog) als Vorbedingung mit: ein Volllauf
// der Komplettanalyse vergibt die loc_ids neu. Bezeichnet eine inzwischen einen anderen
// Ort, schreibt der Server nichts (409 LOCATION_CHANGED); der Katalog lädt dann neu, und
// die Karte zieht Formular und Auswahl nach (book/orte-identity.js).
async function _send(root, method, url, body) {
  const bookId = root.$store.nav.selectedBookId;
  try {
    return await sendJson(url, method, body);
  } catch (e) {
    if (e?.code === 'LOCATION_CHANGED') await root.loadOrte(bookId);
    throw e;
  }
}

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
    return tFetchError(e, { namespaces: ['orte.edit.error'], fallback: 'orte.edit.error.save' });
  },

  // Vorbedingung zum gewählten Elternort eines Schreib-Bodys.
  _expectParent(fields) {
    const row = fields?.parent ? this.orteById.get(fields.parent)?.row_id : null;
    return row != null ? { expect_parent: row } : {};
  },

  // Neu anlegen. fields: { name, aliases, typ, beschreibung, stimmung, land, parent }.
  // Liefert die neue loc_id; wirft bei Fehler (Caller zeigt ortEditErrorText).
  async createOrt(fields) {
    const bookId = this.$store.nav.selectedBookId;
    const res = await _send(this, 'POST', '/locations/' + bookId, { ...fields, ...this._expectParent(fields) });
    await this.loadOrte(bookId);
    return res.id;
  },

  // Stammdaten korrigieren (Teilmenge der Felder). `expectId` = row_id beim Öffnen des
  // Formulars. Wirft bei Fehler.
  async updateOrt(locId, fields, expectId) {
    const bookId = this.$store.nav.selectedBookId;
    await _send(this, 'PATCH', `/locations/${bookId}/${encodeURIComponent(locId)}`,
      { ...fields, expect_id: expectId, ...this._expectParent(fields) });
    await this.loadOrte(bookId);
  },

  // Elternorte setzen (Vorschläge): pairs [{ id, parentId, rowId, parentRowId }],
  // nacheinander, danach EIN Neuladen statt einem je Ort. Liefert die Zahl der
  // gesetzten; der erste Fehler wird nach dem Neuladen geworfen.
  async setOrtParents(pairs) {
    const bookId = this.$store.nav.selectedBookId;
    let ok = 0;
    let firstErr = null;
    for (const p of pairs || []) {
      try {
        await sendJson(`/locations/${bookId}/${encodeURIComponent(p.id)}`, 'PATCH',
          { parent: p.parentId, expect_id: p.rowId, expect_parent: p.parentRowId });
        ok++;
      } catch (e) { firstErr ||= e; }
    }
    await this.loadOrte(bookId);
    if (firstErr) throw firstErr;
    return ok;
  },

  // «Analyse-Werte übernehmen»: ein geschütztes Feld (`key`) oder alle freigeben, bekannte
  // Analysewerte sofort zurückschreiben. Wirft bei Fehler.
  async restoreOrtAnalysis(o, key = null) {
    if (!o || !o.manual_fields?.length) return;
    if (!await this.appConfirm({
      message: key ? this.t('orte.restore.confirmField', { name: o.name, feld: this.t('orte.col.' + key) })
        : this.t('orte.restore.confirm', { name: o.name }),
      confirmLabel: this.t('orte.restore.action'),
    })) return;
    const bookId = this.$store.nav.selectedBookId;
    await _send(this, 'POST', `/locations/${bookId}/${encodeURIComponent(o.id)}/restore-analysis`,
      { expect_id: o.row_id, ...(key ? { fields: [key] } : {}) });
    await this.loadOrte(bookId);
  },

  // Endgültig löschen — nur verwaiste («nicht mehr im Text») und selbst angelegte
  // Orte; ein aktiver Analyse-Ort käme mit dem nächsten Lauf ohnehin zurück.
  async deleteOrt(o) {
    if (!o || (!o.stale && !o.manually_created)) return;
    const bookId = this.$store.nav.selectedBookId;
    if (!await this.appConfirm({
      message: this.t(o.stale ? 'orte.confirmDeleteStale' : 'orte.confirmDeleteManual', { name: o.name }),
      confirmLabel: this.t('common.delete'), danger: true,
    })) return;
    if (!isSelectedBook(bookId)) return;
    try {
      await _send(this, 'DELETE', `/locations/${bookId}/${encodeURIComponent(o.id)}?expect_id=${o.row_id ?? ''}`);
      // Kinder hängen danach an der Wurzel (SET NULL) — neu laden statt lokal filtern.
      if (isSelectedBook(bookId)) await this.loadOrte(bookId);
    } catch (e) {
      console.error('[deleteOrt]', e);
      if (isSelectedBook(bookId)) await this.appAlert({ message: this.ortEditErrorText(e) });
    }
  },

  // Nur Koordinaten patchen (Marker-Drag, Undo/Redo, Georef löschen) — race-frei
  // gegenüber anderen Edits. patches: [{id,lat,lng,expect_id}].
  // Liefert true/false; Caller spiegeln optimistisch und rollen bei false zurück.
  async patchOrtCoords(patches) {
    if (!Array.isArray(patches) || !patches.length) return true;
    try {
      await _send(this, 'PATCH', '/locations/' + this.$store.nav.selectedBookId + '/coords', { patches });
      return true;
    } catch (e) {
      console.error('[patchOrtCoords]', e);
      return false;
    }
  },
};
