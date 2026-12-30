// Motiv-Werkstatt — Detail-Editor eines Motivs, geteilt von Seitenpanel (neben der
// Konstellation) und Gliederung (aufgeklappte Zeile). EIN Markup-Fragment
// (partials/motiv-detail.html), EIN Satz Methoden; welcher Ort rendert, entscheidet
// `motivView` gegen den `detailHost` des umgebenden Scopes — es steht nie an zwei
// Orten zugleich im DOM (Comboboxen/Fokus wären sonst doppelt).
//
// Reiter: Details · Fundstellen · Verknüpfungen · Beziehungen. Der gewählte Reiter
// gilt kartenweit (nicht pro Motiv) und ist per localStorage gemerkt.

import { URL_SUB_TABS } from '../../cards/card-request.js';
import { sendJson } from '../../utils.js';
import { findChapterItem } from '../tree/chapter-items.js';
import { lsGet, lsSet } from '../../safe-storage.js';
import { sameFeedbackTarget } from '../../utils/semantic-feedback-target.js';
import { bookStill } from '../../cards/book-guard.js';

const TAB_KEY = 'sw:motiv:detail-tab';
export const MOTIV_DETAIL_TABS = URL_SUB_TABS.motiv.tabs;

// Trigger-Eingabe (ein Feld, Komma oder Enter trennt) auf Begriffe normalisieren.
export function splitTriggerInput(text) {
  return String(text || '').split(',').map(s => s.trim()).filter(Boolean);
}

// Begriffe an eine Liste hängen, Dubletten (Gross-/Kleinschreibung egal) übergehen.
export function mergeTriggerTerms(list, add) {
  const out = (list || []).slice();
  const seen = new Set(out.map(t => t.toLocaleLowerCase()));
  for (const t of add) {
    const k = t.toLocaleLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

// Fundstellen nach Kapitel gruppieren, Gruppen in Lesereihenfolge (chapterOrder =
// Kapitel-IDs depth-first). Szenen-/kapitellose Funde landen in einer Restgruppe
// am Ende. Reihenfolge innerhalb einer Gruppe bleibt die des Servers (Rerank,
// dann Cosinus) — der stärkste Beleg steht oben. Vom Lernmodell ausgeblendete
// Fundstellen (`hidden`) sind kein Beleg und stehen in einer eigenen Liste.
export function groupOccurrences(occurrences, chapterOrder, sourceFilter = '') {
  const pos = new Map((chapterOrder || []).map((id, i) => [String(id), i]));
  const groups = new Map();
  for (const o of (occurrences || [])) {
    if (o.hidden) continue;
    if (sourceFilter && o.source !== sourceFilter) continue;
    const key = o.chapter_id != null ? String(o.chapter_id) : '';
    if (!groups.has(key)) groups.set(key, { key, name: o.chapter_name || '', items: [] });
    groups.get(key).items.push(o);
  }
  const rank = (g) => (g.key === '' ? Infinity : (pos.has(g.key) ? pos.get(g.key) : 1e9));
  return [...groups.values()].sort((a, b) => rank(a) - rank(b));
}

// 👍 auf eine vom Lernmodell ausgeblendete Fundstelle: der Server hat sie auf
// hidden = 0 gesetzt, hier wird sie zum Beleg. Neues Array (die Listen sind
// über die Array-Identität memoisiert) oder null, wenn sie nicht in der Liste steht.
export function unhideMotifOcc(occurrences, feedback) {
  const list = occurrences || [];
  const ix = list.findIndex(o => o.hidden && sameFeedbackTarget(o.feedback, feedback));
  if (ix < 0) return null;
  return list.map((o, i) => (i === ix ? { ...o, hidden: false, feedback: { ...o.feedback, label: 1 } } : o));
}

export const detailMethods = {
  // Reiter-Umschaltung selbst macht Alpine.data('tabs') (x-model auf
  // motivDetailTab); hier nur Lesen/Merken des kartenweiten Stands.
  _readDetailTab() {
    const v = lsGet(TAB_KEY);
    return MOTIV_DETAIL_TABS.includes(v) ? v : 'details';
  },
  _persistDetailTab(tab) {
    if (MOTIV_DETAIL_TABS.includes(tab)) lsSet(TAB_KEY, tab);
  },
  motivDetailTabs() { return MOTIV_DETAIL_TABS; },
  // Zähler je Reiter (Details trägt keinen).
  motivDetailTabCount(tab) {
    if (tab === 'occ') return this.selectedMotif()?.occurrenceCount || 0;
    if (tab === 'links') return this.linkCount();
    if (tab === 'relations') return this.relationsForSelected().length;
    return null;
  },

  // ── Trigger-Begriffe als Chips ─────────────────────────────────────────
  // Puffer `editTriggerTerms` (Liste) + Eingabe-Draft `newTriggerTerm`. Ein noch
  // nicht mit Enter übernommener Draft zählt beim Speichern mit — sonst ginge
  // ein getippter, aber nicht bestätigter Begriff beim Save verloren.
  addTriggerTerm() {
    const add = splitTriggerInput(this.newTriggerTerm);
    if (!add.length) return;
    this.editTriggerTerms = mergeTriggerTerms(this.editTriggerTerms, add);
    this.newTriggerTerm = '';
  },
  removeTriggerTerm(idx) {
    this.editTriggerTerms = this.editTriggerTerms.filter((_, i) => i !== idx);
  },
  // Komma im Eingabefeld übernimmt sofort (wie Enter) — Tippgewohnheit aus der
  // früheren Komma-Liste.
  onTriggerInput() {
    if ((this.newTriggerTerm || '').includes(',')) this.addTriggerTerm();
  },

  // ── Fundstellen: nach Kapitel gruppiert, filterbar nach Quelle ─────────
  occSourceOptions() {
    const t = (k) => window.__app.t(k);
    return [
      { value: 'semantic', label: t('motiv.occ.source.semantic') },
      { value: 'trigger', label: t('motiv.occ.source.trigger') },
    ];
  },
  // Filter nur, wenn es etwas zu trennen gibt. Ohne ihn gilt auch ein noch
  // gesetzter Wert nicht — sonst bliebe die Liste nach einem Scan leer, ohne
  // dass ein Reiter zum Zurückstellen dastünde.
  occHasBothSources() {
    return this._memo('occBoth', [this.occurrences], () =>
      new Set((this.occurrences || []).filter(o => !o.hidden).map(o => o.source)).size > 1);
  },
  occGroups() {
    const filter = this.occHasBothSources() ? this.occSourceFilter : '';
    return this._memo('occGroups', [this.occurrences, filter, this.bandChapters()], () =>
      groupOccurrences(this.occurrences, this.bandChapters().map(c => c.id), filter));
  },
  occVisibleCount() {
    return (this.occurrences || []).filter(o => !o.hidden).length;
  },
  occHiddenList() {
    return this._memo('occHidden', [this.occurrences], () => (this.occurrences || []).filter(o => o.hidden));
  },
  // 👍 in der Liste der ausgeblendeten Fundstellen: hat der Server sie
  // eingeblendet (`unhidden`), steht sie sofort unter den Belegen; Ist-Dichte,
  // Kapitelband und Konsistenz ziehen über einen stillen Board-Reload nach.
  onHiddenOccFeedback(detail) {
    if (!(detail?.unhidden > 0) || detail.label !== 1) return;
    const next = unhideMotifOcc(this.occurrences, detail.feedback);
    if (!next) return;
    this.occurrences = next;
    this.loadBoard({ silent: true });
  },
  // Name aus dem Seitenbaum: der mitgelieferte stammt vom Ladezeitpunkt und
  // zeigte nach einer Umbenennung den alten.
  occGroupLabel(g) {
    if (g.key === '') return window.__app.t('motiv.occ.noChapter');
    return findChapterItem(this.$store.nav.tree, g.key)?.name || g.name || '?';
  },
  // Ort innerhalb der Kapitelgruppe: der Abschnitt (Kapitel steht schon im Kopf)
  // bzw. der Szenentitel.
  occRowLabel(o) {
    return o.page_name || o.scene_titel || '';
  },
  // «43% sinngemäss»; wörtliche Treffer haben keinen Wert.
  occMetaLabel(o) {
    const source = window.__app.t('motiv.occ.source.' + o.source);
    return o.score == null ? source : `${Math.round(o.score * 100)}% ${source}`;
  },
  occMetaTip(o) {
    const app = window.__app;
    return [
      o.score != null && app.t('motiv.occ.confidence'),
      o.rerank_score != null && app.t('motiv.occ.rerankTip', { value: o.rerank_score.toFixed(2) }),
    ].filter(Boolean).join(' ') || null;
  },

  // ── Beziehungen: Typ einer bestehenden Kante ändern ────────────────────
  // Öffnet das Aktionsmenü der Karte mit den kuratierten Typen (ein Klick wählt).
  openRelationTypMenu(ev, rel) {
    this.openActionMenu(ev, `motivrel:${rel.id}`, rel);
  },
  relationMenuRel() {
    return String(this.actionMenuKey || '').startsWith('motivrel:') ? this.actionMenuTarget : null;
  },
  async setRelationTyp(rel, typ) {
    const still = bookStill();
    if (!rel || !typ || rel.typ === typ) return;
    try {
      await sendJson(`/motifs/relations/${rel.id}`, 'PATCH', { typ });
      if (!still()) return;
      this._pushUndo({ kind: 'relation-typ', id: rel.id, before: rel.typ, after: typ });
      await this.loadBoard();
    } catch (e) {
      if (still()) this.errorMessage = window.__app.t(e?.status === 409 ? 'motiv.relations.exists' : 'motiv.error.save');
    }
  },
  async reverseRelation(rel) {
    const still = bookStill();
    if (!rel) return;
    const before = { from: rel.from_motif_id, to: rel.to_motif_id };
    const after = { from: before.to, to: before.from };
    try {
      await sendJson(`/motifs/relations/${rel.id}`, 'PATCH', { from_motif_id: after.from, to_motif_id: after.to });
      if (!still()) return;
      this._pushUndo({ kind: 'relation-richtung', id: rel.id, before, after });
      await this.loadBoard();
    } catch (e) {
      if (still()) this.errorMessage = window.__app.t(e?.status === 409 ? 'motiv.relations.exists' : 'motiv.error.save');
    }
  },
  // Ziel-Optionen fürs Anlegen: alle anderen Motive. Partner, mit denen schon eine
  // Kante besteht, tragen den Hinweis in der Gruppe (Typ ändern statt doppeln).
  relationTargetOptions() {
    const id = this.selectedMotifId;
    const linked = new Set(this.relationsForSelected().map(r => r.otherId));
    const t = (k) => window.__app.t(k);
    return this.motifs.filter(m => m.id !== id).map(m => ({
      value: String(m.id), label: m.name,
      group: linked.has(m.id) ? t('motiv.relations.groupLinked') : t('motiv.relations.groupOther'),
    }));
  },
};
