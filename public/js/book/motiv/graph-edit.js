// Motiv-Werkstatt — Beziehungen direkt in der Konstellation bearbeiten.
//
//   Verbinden: «Verbinden mit …» im Motiv-Menü, dann das Ziel anklicken (Knoten im
//              Bild oder Name im Baum), dann die Art der Beziehung wählen.
//   Ändern:    Klick/Rechtsklick auf eine Beziehungslinie öffnet Art, Richtung,
//              Befund und Löschen (dasselbe Menü wie im Reiter «Beziehungen»).
//
// Kein Ziehen vom Knoten aus: Ziehen verschiebt ihn (gespeicherte Anordnung).
// Geschrieben wird über links.js/detail.js, Undo inklusive.

import { escHtml } from '../../utils.js';
import { parseNode, parseRelEdge } from './graph.js';

export const graphEditMethods = {
  _relationById(id) { return (this.relations || []).find(r => r.id === id) || null; },

  // «Regen» verstärkt «Spiegel»
  relationSentence(rel) {
    if (!rel) return '';
    return window.__app.t('motiv.relations.sentence', {
      from: this.motifById(rel.from_motif_id)?.name || '?',
      typ: this.motifRelLabel(rel.typ),
      to: this.motifById(rel.to_motif_id)?.name || '?',
    });
  },

  // ── Verbinden ─────────────────────────────────────────────────────────────
  motifLinkSource() {
    return this.motifLinkFromId == null ? null : this.motifById(this.motifLinkFromId) || null;
  },
  startMotifLink(motif) {
    if (!motif) return;
    this.setMotivView('graph');
    this.motifLinkFromId = motif.id;
  },
  cancelMotifLink() { this.motifLinkFromId = null; },

  // Klick auf ein Motiv (Knoten oder Baum-Zeile): Ziel, solange verbunden wird,
  // sonst Auswahl. Nochmal auf die Quelle bricht ab.
  pickMotif(ev, id) {
    const from = this.motifLinkSource()?.id ?? null;
    if (from == null) { this.cancelMotifLink(); return this.selectMotif(id); }
    this.cancelMotifLink();
    if (from === id) return;
    this.openActionMenu(ev, `motivnew:${from}:${id}`, { from, to: id }, { mark: false });
  },
  relationMenuNew() {
    return String(this.actionMenuKey || '').startsWith('motivnew:') ? this.actionMenuTarget : null;
  },

  // ── Beziehungslinie ───────────────────────────────────────────────────────
  openRelationEdgeMenu(ev, relId) {
    const rel = this._relationById(relId);
    if (rel) this.openActionMenu(ev, `motivrel:${rel.id}`, rel, { mark: false });
  },
  relationChecks(rel) {
    return rel ? this.checks.filter(f => f.relation_id === rel.id) : [];
  },
  showRelationCheck(rel) {
    const ix = this.checks.findIndex(f => f.relation_id === rel?.id);
    if (ix < 0) return;
    this.setMotivView('checks');
    this.selectedCheckIdx = ix;
  },
  relationTipHtml(rel) {
    return `<strong>${escHtml(this.relationSentence(rel))}</strong>`
      + this.relationChecks(rel).map(f => `<p>${escHtml(this.checkText(f))}</p>`).join('');
  },

  // Klick ins Bild (vis «click»). Das Menü geht erst beim nativen Klick auf, der
  // danach kommt: auf Touch folgt dem Tippen noch ein mousedown, das ein schon
  // offenes Menü als «Klick daneben» wieder schlösse.
  _onGraphClick(container, params) {
    this.closeActionMenu();
    const ref = parseNode(params.nodes?.[0]);
    const relId = params.nodes?.length ? null : parseRelEdge(params.edges?.[0]);
    const linking = this.motifLinkFromId != null;
    if (ref?.kind === 'motif') {
      if (linking) this._onNativeClick(container, (ev) => this.pickMotif(ev, ref.id));
      else this.selectMotif(ref.id);
    } else if (linking) {
      // Thema, Ebene, Linie oder leere Fläche ist kein Ziel.
      this.cancelMotifLink();
    } else if (ref?.kind === 'theme') this.selectTheme(ref.id);
    else if (relId != null) this._onNativeClick(container, (ev) => this.openRelationEdgeMenu(ev, relId));
  },
  _onNativeClick(container, fn) {
    container.addEventListener('click', (e) => fn({ type: 'point', clientX: e.clientX, clientY: e.clientY }), { once: true });
  },
};
