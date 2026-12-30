// Motiv-Werkstatt — Beziehungen (Motiv ↔ Motiv) und Soll-Verknüpfungen des
// Detail-Editors. Beziehungen sind Sofort-Aktionen; die Verknüpfungen leben im
// Puffer und gehen erst mit saveMotifEdit (crud.js) an den Server.

import { sendJson } from '../../utils.js';
import { MOTIF_REL_TYPES } from './constants.js';
import { findChapterItem } from '../tree/chapter-items.js';
import { bookStill } from '../../cards/book-guard.js';

export const linkMethods = {
  // ── Beziehungen (Motiv ↔ Motiv) ──────────────────────────────────────────
  // Kuratierte Typ-Auswahl fürs Beziehungs-Picker (stabile Schlüssel, Reihenfolge).
  // Freitext-Alt-Kanten bleiben lesbar: motifRelLabel fällt auf den rohen Wert zurück.
  motifRelTypes() { return MOTIF_REL_TYPES; },

  motifRelLabel(typ) {
    const key = 'motiv.relation.type.' + typ;
    const label = window.__app.t(key);
    return label === key ? typ : label;
  },

  async addRelation() {
    const from = this.selectedMotifId;
    const to = this.newRelationTargetId ? Number(this.newRelationTargetId) : null;
    const typ = (this.newRelationTyp || '').trim();
    if (!from || !to || from === to || !typ) return;
    if (!await this.createMotifRelation(from, to, typ)) return;
    this.newRelationTargetId = '';
    this.newRelationTyp = '';
  },
  // Ein Weg für Reiter «Beziehungen» und Konstellation. true = angelegt.
  async createMotifRelation(from, to, typ) {
    const still = bookStill();
    // Doppelklick: der zweite Request bekäme 409 und meldete „existiert schon",
    // obwohl der erste gerade erfolgreich war.
    if (this._relationAdding) return false;
    this._relationAdding = true;
    try {
      const rel = await sendJson('/motifs/relations', 'POST', { from_motif_id: from, to_motif_id: to, typ });
      if (!still()) return false;
      this._pushUndo({ kind: 'create-relation', id: rel?.id });
      await this.loadBoard();
      return true;
    } catch (e) {
      // 409: das Paar trägt diesen Typ schon — sagen, statt still nichts zu tun.
      if (still()) this.errorMessage = window.__app.t(e?.status === 409 ? 'motiv.relations.exists' : 'motiv.error.save');
      return false;
    } finally { this._relationAdding = false; }
  },
  async deleteRelation(rel) {
    const still = bookStill();
    const snapshot = { from: rel.from_motif_id, to: rel.to_motif_id, typ: rel.typ };
    try {
      await sendJson(`/motifs/relations/${rel.id}`, 'DELETE');
      if (!still()) return;
      this._pushUndo({ kind: 'delete-relation', id: rel.id, snapshot });
      await this.loadBoard();
    }
    catch (e) { if (still()) this.errorMessage = window.__app.t('motiv.error.save'); }
  },
  // Beziehungen, die das gewählte Motiv berühren (mit Richtungs-/Partner-Label).
  // Memoisiert: Reiter-Zähler, x-show, x-for und die Ziel-Optionen fragen je
  // Render mehrfach — jedes Mal neue Objekte liessen das x-for neu rechnen.
  relationsForSelected() {
    const id = this.selectedMotifId;
    if (!id) return [];
    return this._memo('relationsForSelected', [this.relations, id, this.motifs], () => this.relations
      .filter(r => r.from_motif_id === id || r.to_motif_id === id)
      .map(r => {
        const otherId = r.from_motif_id === id ? r.to_motif_id : r.from_motif_id;
        const other = this.motifById(otherId);
        return { ...r, outgoing: r.from_motif_id === id, otherId, otherName: other ? other.name : '?' };
      }));
  },

  // ── Soll-Verknüpfungen (explizit gespeichert via Save/Cancel, kein Auto-Save) ─
  // Die Referenz-Gruppen bearbeiten lokale Puffer (editFigures/…); erst saveMotifEdit() schickt
  // den Full-Replace aller fünf Brücken (ein Motiv-Save deckt Kern-Felder + Links).
  // kind (figures|draftFigures|beats|chapters|pages) → Puffer-Property.
  _linkBufKey(kind) {
    return { figures: 'editFigures', draftFigures: 'editDraftFigures', beats: 'editBeats', chapters: 'editChapters', pages: 'editPages' }[kind];
  },
  // Identitäts-Property im Puffer-Item: Katalog-Figuren tragen die TEXT-fig_id als
  // `figId`, alle übrigen Brücken die INTEGER-`id`.
  _linkIdKey(kind) { return kind === 'figures' ? 'figId' : 'id'; },
  // Verknüpfungs-Puffer aus dem Motiv füllen (bei Auswahl/Cancel/nach Save). Kopien,
  // damit Puffer-Mutationen den Board-State nicht anfassen, bevor gespeichert wird.
  _loadLinkBuffer(m) {
    this.editFigures = m ? (m.figures || []).map(x => ({ ...x })) : [];
    this.editDraftFigures = m ? (m.draftFigures || []).map(x => ({ ...x })) : [];
    this.editBeats = m ? (m.beats || []).map(x => ({ ...x })) : [];
    this.editChapters = m ? (m.chapters || []).map(x => ({ ...x })) : [];
    this.editPages = m ? (m.pages || []).map(x => ({ ...x })) : [];
  },
  // Figuren-Combobox mischt zwei Quellen; der Auswahl-Wert trägt ein Präfix
  // (fig:<fig_id> = Komplettanalyse, draft:<id> = Plotwerkstatt) → richtige Brücke.
  addFigureLink(val) {
    if (val == null || val === '') return;
    const s = String(val);
    if (s.startsWith('draft:')) this.addLink('draftFigures', s.slice(6));
    else this.addLink('figures', s.startsWith('fig:') ? s.slice(4) : s);
  },
  // Verknüpfung im Puffer hinzufügen/entfernen (kein Persist — erst saveMotifEdit).
  toggleLink(kind, item) {
    if (!this.selectedMotif()) return;
    const idKey = this._linkIdKey(kind);
    const arr = this[this._linkBufKey(kind)];
    const ix = arr.findIndex(x => x[idKey] === item[idKey]);
    if (ix >= 0) arr.splice(ix, 1);
    else arr.push(item);
  },
  // Verknüpfung per Auswahl-Wert (Combobox) in den Puffer legen — Item aus der Quelle auflösen.
  addLink(kind, idVal) {
    if (!this.selectedMotif() || idVal == null || idVal === '') return;
    let item = null;
    if (kind === 'figures') {
      // Katalog-Figuren tragen die TEXT-fig_id im `.id`-Feld (siehe /figures: id = f.fig_id),
      // NICHT in `.fig_id`. Die Soll-Brücke speichert sie als `figId`.
      const f = (this.$store.catalog.figuren || []).find(x => String(x.id) === String(idVal));
      if (f) item = { figId: f.id, name: f.name };
    } else if (kind === 'draftFigures') {
      const d = (this.allDraftFiguren || []).find(x => String(x.id) === String(idVal));
      if (d) item = { id: Number(d.id), name: d.name };
    } else if (kind === 'beats') {
      const b = this.allBeats.find(x => String(x.id) === String(idVal));
      if (b) item = { id: b.id, titel: b.titel };
    } else if (kind === 'chapters') {
      const c = findChapterItem(this.$store.nav.tree, idVal);
      if (c) item = { id: Number(idVal), name: c.name };
    } else if (kind === 'pages') {
      const p = (this.$store.nav.pages || []).find(x => String(x.id) === String(idVal));
      if (p) item = { id: Number(idVal), name: p.name };
    }
    if (!item) return;
    const idKey = this._linkIdKey(kind);
    const arr = this[this._linkBufKey(kind)];
    if (arr.some(x => x[idKey] === item[idKey])) return; // schon verknüpft
    arr.push(item);
  },

  hasLink(kind, idVal) {
    if (!this.selectedMotif()) return false;
    const idKey = this._linkIdKey(kind);
    return this[this._linkBufKey(kind)].some(x => x[idKey] === idVal);
  },

  // Ungespeicherte Änderungen an den Soll-Verknüpfungen? (ID-Mengen-Vergleich Puffer ↔ Motiv.)
  // Fliesst in motifDirty() ein — mitgespeichert vom einen Motiv-Save/Cancel.
  linksDirty() {
    const m = this.selectedMotif();
    if (!m) return false;
    const key = (arr, k) => (arr || []).map(x => String(x[k])).sort().join(',');
    return key(this.editFigures, 'figId') !== key(m.figures, 'figId')
      || key(this.editDraftFigures, 'id') !== key(m.draftFigures, 'id')
      || key(this.editBeats, 'id') !== key(m.beats, 'id')
      || key(this.editChapters, 'id') !== key(m.chapters, 'id')
      || key(this.editPages, 'id') !== key(m.pages, 'id');
  },

};
