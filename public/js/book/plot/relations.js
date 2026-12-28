// Plot-Werkstatt: Beat-zu-Beat-Beziehungen schreiben (Kausalität + Setup/Payoff).
// Ein Weg für alle Oberflächen — Beat-Edit, Befund-Aktion und der Reiter
// «Verknüpfungen» (links.js) — samt Undo-Records und deren Appliern:
//   { kind: 'create-relation', id }                  (history.js)
//   { kind: 'relation-fields', id, before, after }   — { from_beat_id, to_beat_id, typ }
//   { kind: 'delete-relation', id, snapshot }        — ebenso; Undo legt neu an und
//                                                      schreibt die neue ID um
// Der Server validiert Selbst-Kante + Fremd-Verweise; UNIQUE macht Doppel-Kanten
// idempotent. Sofort persistiert (eigene Achse neben dem Beat-Draft-Save).

import { fetchJson } from '../../utils.js';

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const relFields = (r) => ({ from_beat_id: r.from_beat_id, to_beat_id: r.to_beat_id, typ: r.typ });

export const relationMethods = {
  // Legt an und liefert die Kante, oder null (gesperrt, Fehler, Buch gewechselt).
  async createRelation(fromId, toId, typ) {
    const m = this._beginMutation();
    if (!m) return null;
    try {
      const rel = await fetchJson('/plot/beat-relations', {
        method: 'POST', headers: JSON_HEADERS,
        body: JSON.stringify({ book_id: m.bookId, from_beat_id: fromId, to_beat_id: toId, typ }),
      });
      if (!m.ok()) return null;
      // Idempotent: eine bestehende Kante kommt unverändert zurück — nur
      // einreihen und aufzeichnen, wenn sie noch nicht in der Liste ist.
      if (rel && !this.relations.some(r => r.id === rel.id)) {
        this.relations = [...this.relations, rel];
        this._recordCreate('relation', rel.id);
      }
      this._memos = {};
      this.errorMessage = '';
      return rel || null;
    } catch (e) {
      if (m.ok()) this.errorMessage = this._plotErrorText(e, 'plot.relation.error');
      return null;
    } finally { m.end(); }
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
    const m = this._beginMutation();
    if (!m) return false;
    try {
      const updated = await fetchJson(`/plot/beat-relations/${rel.id}`, {
        method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(after),
      });
      if (!m.ok()) return false;
      this._mirrorRelation(updated);
      this._recordRelationFields(rel.id, before, after);
      this.errorMessage = '';
      return true;
    } catch (e) {
      if (m.ok()) this.errorMessage = this._plotErrorText(e, 'plot.relation.error');
      return false;
    } finally { m.end(); }
  },

  async deleteBeatRelationById(relId) {
    const rel = (this.relations || []).find(r => r.id === relId);
    if (!rel) return;
    const snapshot = relFields(rel);
    const m = this._beginMutation();
    if (!m) return;
    try {
      await fetchJson(`/plot/beat-relations/${relId}`, { method: 'DELETE' });
      if (!m.ok()) return;
      this.relations = this.relations.filter(r => r.id !== relId);
      this._memos = {};
      this._recordDeleteRelation(relId, snapshot);
      this.errorMessage = '';
    } catch (e) {
      if (m.ok()) this.errorMessage = this._plotErrorText(e, 'plot.relation.error');
    } finally { m.end(); }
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

  async _hPatchRelation(id, fields) {
    const g = this._mutationScope();
    try {
      const updated = await fetchJson(`/plot/beat-relations/${id}`, {
        method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(fields),
      });
      if (!g.ok()) return false;
      this._mirrorRelation(updated);
      this.errorMessage = '';
      return true;
    } catch (e) {
      if (g.ok()) this.errorMessage = this._plotErrorText(e, 'plot.relation.error');
      return false;
    }
  },

  // Undo des Löschens: neu anlegen, neue ID in alle Records schreiben (auch in
  // den gerade fliegenden).
  async _hRestoreRelation(rec) {
    const g = this._mutationScope();
    try {
      const rel = await fetchJson('/plot/beat-relations', {
        method: 'POST', headers: JSON_HEADERS,
        body: JSON.stringify({ book_id: g.bookId, ...rec.snapshot }),
      });
      if (!g.ok()) return false;
      if (!this.relations.some(r => r.id === rel.id)) this.relations = [...this.relations, rel];
      this._remapBeatIds(null, null, new Map([[rec.id, rel.id]]), rec);
      this._memos = {};
      this.errorMessage = '';
      return true;
    } catch (e) {
      if (g.ok()) this.errorMessage = this._plotErrorText(e, 'plot.relation.error');
      return false;
    }
  },

  async _hDeleteRelation(id) {
    const g = this._mutationScope();
    try {
      await fetchJson(`/plot/beat-relations/${id}`, { method: 'DELETE' });
      if (!g.ok()) return false;
      this.relations = (this.relations || []).filter(r => r.id !== id);
      this._memos = {};
      this.errorMessage = '';
      return true;
    } catch (e) {
      if (!g.ok()) return false;
      this.errorMessage = this._plotErrorText(e, 'plot.relation.error');
      return false;
    }
  },
};
