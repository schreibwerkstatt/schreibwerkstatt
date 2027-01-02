// Plot-Werkstatt: Beat-zu-Beat-Beziehungen schreiben (Kausalität + Setup/Payoff).
// Ein Weg für alle Oberflächen — Beat-Edit, Befund-Aktion und der Reiter
// «Verknüpfungen» (links.js) — samt Undo-Records und deren Appliern:
//   { kind: 'create-relation', id }                  (history.js)
//   { kind: 'relation-fields', id, before, after }   — { from_beat_id, to_beat_id, typ }
//   { kind: 'delete-relation', id, snapshot }        — ebenso; Undo legt neu an und
//                                                      schreibt die neue ID um
// Der Server validiert Selbst-Kante + Fremd-Verweise; UNIQUE macht Doppel-Kanten
// idempotent. Sofort persistiert (eigene Achse neben dem Beat-Draft-Save).

import { sendJson } from '../../utils.js';

const relFields = (r) => ({ from_beat_id: r.from_beat_id, to_beat_id: r.to_beat_id, typ: r.typ });

export const relationMethods = {
  // Legt an und liefert die Kante, oder null (gesperrt, Fehler, Buch gewechselt).
  async createRelation(fromId, toId, typ) {
    let created = null;
    await this._runMutation({
      errorKey: 'plot.relation.error',
      request: (bookId) => sendJson('/plot/beat-relations', 'POST',
        { book_id: bookId, from_beat_id: fromId, to_beat_id: toId, typ }),
      apply: (rel) => {
        // Idempotent: eine bestehende Kante kommt unverändert zurück — nur
        // einreihen und aufzeichnen, wenn sie noch nicht in der Liste ist.
        if (rel && !this.relations.some(r => r.id === rel.id)) {
          this.relations = [...this.relations, rel];
          this._recordCreate('relation', rel.id);
        }
        this._memos = {};
        created = rel || null;
      },
    });
    return created;
  },

  // Aus dem Beat-Edit: Typ + Ziel stehen in den Pickern der Karte.
  async addBeatRelation(fromBeat) {
    if (!fromBeat) return;
    const toId = this.relDraftTarget ? parseInt(this.relDraftTarget) : null;
    const typ = this.relDraftTyp || '';
    if (!toId || !typ) { this.errorMessage = window.__app.t('plot.relation.incomplete'); return; }
    if (!(await this.createRelation(fromBeat.id, toId, typ))) return;
    this.relDraftTarget = '';
    this.relDraftTyp = '';
  },

  // Typ und/oder Richtung ändern.
  async updateRelation(rel, patch) {
    if (!rel) return false;
    const before = relFields(rel);
    const after = { ...before, ...patch };
    if (Object.keys(after).every(k => after[k] === before[k])) return true;
    return this._runMutation({
      errorKey: 'plot.relation.error',
      request: () => sendJson(`/plot/beat-relations/${rel.id}`, 'PATCH', after),
      apply: (row) => {
        this._mirrorRelation(row);
        this._recordRelationFields(rel.id, before, after);
      },
    });
  },

  async deleteBeatRelationById(relId) {
    const rel = (this.relations || []).find(r => r.id === relId);
    if (!rel) return;
    const snapshot = relFields(rel);
    return this._runMutation({
      errorKey: 'plot.relation.error',
      request: () => sendJson(`/plot/beat-relations/${relId}`, 'DELETE'),
      apply: () => {
        this.relations = this.relations.filter(r => r.id !== relId);
        this._memos = {};
        this._recordDeleteRelation(relId, snapshot);
      },
    });
  },

  _mirrorRelation(row) {
    this.relations = (this.relations || []).map(r => (r.id === row.id ? row : r));
    this._memos = {};
  },

  // ── Undo/Redo ─────────────────────────────────────────────────────────────
  _recordRelationFields(id, before, after) {
    this._pushUndo({ kind: 'relation-fields', id, before, after });
  },
  _recordDeleteRelation(id, snapshot) {
    this._pushUndo({ kind: 'delete-relation', id, snapshot });
  },

  _hPatchRelation(id, fields) {
    return this._runApplier({
      errorKey: 'plot.relation.error',
      request: () => sendJson(`/plot/beat-relations/${id}`, 'PATCH', fields),
      apply: (row) => this._mirrorRelation(row),
    });
  },

  // Undo des Löschens: neu anlegen, neue ID in alle Records schreiben (auch in
  // den gerade fliegenden).
  _hRestoreRelation(rec) {
    return this._runApplier({
      errorKey: 'plot.relation.error',
      request: (bookId) => sendJson('/plot/beat-relations', 'POST', { book_id: bookId, ...rec.snapshot }),
      apply: (rel) => {
        if (!this.relations.some(r => r.id === rel.id)) this.relations = [...this.relations, rel];
        this._remapBeatIds(null, null, new Map([[rec.id, rel.id]]), rec);
        this._memos = {};
      },
    });
  },

  _hDeleteRelation(id) {
    return this._runApplier({
      errorKey: 'plot.relation.error',
      request: () => sendJson(`/plot/beat-relations/${id}`, 'DELETE'),
      apply: () => {
        this.relations = (this.relations || []).filter(r => r.id !== id);
        this._memos = {};
      },
    });
  },
};
