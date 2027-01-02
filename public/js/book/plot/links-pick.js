// Plot-Werkstatt, Reiter «Verknüpfungen»: das Gegenstück einer Verknüpfung suchen
// oder neu anlegen. Geht auf, wenn ein Pfeil ins Leere gezogen wird, und über
// «Beat suchen» beim Verknüpfen per Antippen. EIN Feld für beides: es findet jeden
// Beat des Boards (auch die in der Grundansicht ausgeblendeten), die letzte Zeile
// legt den getippten Titel als neuen Beat an. Danach fragt das Typ-Menü wie immer.
//
// Dasselbe Fenster nur zum Anlegen (`create`), ohne Suche: «Neuer Beat davor/danach»
// aus dem Beat-Menü und das Plus in einer Zelle («Alle Beats»). Das Plus legt einen
// losen Beat an, darum fragt dort kein Typ-Menü.
//
// Neuer Beat + Verknüpfung sind EIN Undo-Schritt: aufgezeichnet wird nur
// `create-beat`, sein Undo löscht den Beat, die Verknüpfung kaskadiert mit.

import { fetchJson } from '../../utils.js';
import { scrollToWhenReady } from '../../utils/scroll-when-ready.js';
import { pickerPopoverState, pickerPopoverMethods } from '../../picker-popover.js';

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const PICK_MAX = 8;

const dist = (v, lo, hi) => (v < lo ? lo - v : v > hi ? v - hi : 0);

/**
 * Zelle zu einem Punkt: zuerst die nächste Zeile, darin die nächste Spalte.
 * @param {{y:number,h:number,cells:{x:number,w:number}[]}[]} rows
 * @returns {{row:number, cell:number}|null}
 */
export function nearestCell(rows, x, y) {
  let row = -1, best = Infinity;
  rows.forEach((r, i) => {
    const d = dist(y, r.y, r.y + r.h);
    if (r.cells.length && d < best) { best = d; row = i; }
  });
  if (row < 0) return null;
  let cell = 0; best = Infinity;
  rows[row].cells.forEach((c, i) => {
    const d = dist(x, c.x, c.x + c.w);
    if (d < best) { best = d; cell = i; }
  });
  return { row, cell };
}

/**
 * Bestehende Beats als Gegenstück, die wahrscheinlichsten zuerst: noch nicht mit
 * der Quelle verknüpft, Treffer im Titel (am Anfang vor mittendrin) vor Treffern in
 * Beschreibung, Akt oder Strang (`placeOf`), noch gar nicht verknüpft
 * (verknüpfte stehen schon im Bild), nah an der Ablagestelle.
 */
export function rankPickBeats({ beats, actById, relations, fromId, spot, query, placeOf = () => '' }) {
  const words = (query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const q = words.join(' ');
  const linked = new Set(), partners = new Set();
  for (const r of relations || []) {
    linked.add(r.from_beat_id); linked.add(r.to_beat_id);
    if (r.from_beat_id === fromId) partners.add(r.to_beat_id);
    if (r.to_beat_id === fromId) partners.add(r.from_beat_id);
  }
  const has = (text) => { const t = text.toLowerCase(); return words.every(w => t.includes(w)); };
  const at = actById.get(spot?.act_id)?.position ?? 0;
  const key = (b) => {
    const sameAct = b.act_id === spot?.act_id;
    const near = sameAct ? ((b.thread_id ?? null) === (spot.thread_id ?? null) ? 0 : 1)
      : 2 + Math.abs((actById.get(b.act_id)?.position ?? 0) - at);
    return [partners.has(b.id), !q || b.titel.toLowerCase().startsWith(q) ? 0 : has(b.titel) ? 1 : 2, linked.has(b.id), near, actById.get(b.act_id)?.position ?? 0, b.sort_order, b.id].map(Number);
  };
  return (beats || [])
    .filter(b => b.id !== fromId && !b.verworfen && has(`${b.titel || ''} ${b.beschreibung || ''} ${placeOf(b)}`))
    .map(b => ({ b, k: key(b) }))
    .sort((p, r) => { const i = p.k.findIndex((v, j) => v !== r.k[j]); return i < 0 ? 0 : p.k[i] - r.k[i]; })
    .map(x => x.b);
}

/**
 * Karte, an die eine Ablagestelle anschliesst: die nächstgelegene; rechts oder unterhalb
 * von ihr folgt der neue Beat auf sie, links oder oberhalb geht er ihr voraus.
 * @param {{x:number,y:number,w:number,h:number}[]} cards
 * @returns {{index:number, after:boolean}|null}
 */
export function nearestCard(cards, x, y) {
  let index = -1, best = Infinity;
  cards.forEach((c, i) => {
    const d = Math.hypot(dist(x, c.x, c.x + c.w), dist(y, c.y, c.y + c.h));
    if (d < best) { best = d; index = i; }
  });
  if (index < 0) return null;
  const c = cards[index];
  const dx = x < c.x ? x - c.x : Math.max(0, x - c.x - c.w);
  const dy = y < c.y ? y - c.y : Math.max(0, y - c.y - c.h);
  return { index, after: Math.abs(dx) > Math.abs(dy) ? dx > 0 : y > c.y + c.h / 2 };
}

export function linkPickState() {
  return {
    // Offenes Fenster: { from, to, create, spot, path, query, active }. Die Seite, die
    // gesucht oder angelegt wird, ist null; beim losen Beat sind es beide.
    linkPick: null,
    ...pickerPopoverState(),
  };
}

export const linkPickMethods = {
  ...pickerPopoverMethods,

  // ── Ablagestelle ──────────────────────────────────────────────────────────
  // Zelle und Platz darin unter dem Zeiger; null = neben dem Raster losgelassen.
  _linkSpotAt(x, y) {
    const canvas = this._linkCanvas();
    const box = canvas?.closest('.plot-links-scroll')?.getBoundingClientRect();
    if (!box || x < box.left || x > box.right || y < box.top || y > box.bottom) return null;
    const rowEls = [...canvas.querySelectorAll('.plot-links-row--lane')];
    const cellsOf = (el) => [...el.querySelectorAll('.plot-links-cell')];
    const hit = nearestCell(rowEls.map(el => {
      const r = el.getBoundingClientRect();
      return { y: r.top, h: r.height, cells: cellsOf(el).map(c => { const q = c.getBoundingClientRect(); return { x: q.left, w: q.width }; }) };
    }), x, y);
    if (!hit) return null;
    const cell = cellsOf(rowEls[hit.row])[hit.cell];
    const cards = [...cell.querySelectorAll('[data-link-beat]')].flatMap(el => {
      const r = el.getBoundingClientRect();
      const beat = this._linkMaps().beats.get(Number(el.dataset.linkBeat));
      return beat ? [{ beat, x: r.left, y: r.top, w: r.width, h: r.height }] : [];
    });
    const near = nearestCard(cards, x, y);
    // Halbe Plätze: _hApplyPlacements nummeriert die Zelle danach neu.
    const sort = near ? cards[near.index].beat.sort_order + (near.after ? 0.5 : -0.5) : null;
    return { act_id: Number(cell.dataset.linkAct), thread_id: cell.dataset.linkThread ? Number(cell.dataset.linkThread) : null, sort_order: sort };
  },

  // ── Öffnen / schliessen ───────────────────────────────────────────────────
  // Pfeil ins Leere: Platzhalter an die Stelle setzen, das Suchfenster hängt daran.
  openLinkPickAt(fromId, spot, x, y, path) {
    const canvas = this._linkCanvas();
    const ghost = canvas?.querySelector('.plot-link-ghost');
    if (!ghost) return;
    const o = canvas.getBoundingClientRect();
    ghost.style.left = `${Math.max(0, Math.min(o.width - ghost.offsetWidth, x - o.left))}px`;
    ghost.style.top = `${Math.max(0, Math.min(o.height - ghost.offsetHeight, y - o.top))}px`;
    this._openLinkPick(ghost, { from: fromId, spot, path });
  },
  // Aus der Hinweiszeile beim Antippen: neu angelegt würde direkt nach der Quelle.
  openLinkPickFromMode(ev) {
    const from = this._linkMaps().beats.get(this.linkFromId);
    if (!from) return;
    const anchor = ev.currentTarget;
    this._openLinkPick(anchor, { from: from.id, spot: this._spotBeside(from, 0.5) });
  },
  // Aus dem Beat-Menü: davor = der neue Beat ist die Quelle, danach = das Ziel.
  canCreateBeside(beat) {
    return this.plotView === 'links' && !!beat && !beat.verworfen && !this._linkMaps().acts.get(beat.act_id)?.archiviert;
  },
  openNewBeatBeside(beat, side) {
    const node = beat && this._linkNodeEl(beat.id);
    if (!node) return;
    const before = side === 'before';
    this._openLinkPick(node, {
      from: before ? null : beat.id, to: before ? beat.id : null, create: true, spot: this._spotBeside(beat, before ? -0.5 : 0.5),
    });
  },
  // Plus in einer Zelle: loser Beat ans Ende der Zelle.
  openNewBeatInCell(ev, act, lane) {
    this._openLinkPick(ev.currentTarget, { create: true, spot: { act_id: act.id, thread_id: lane.id ?? null, sort_order: null } });
  },
  _spotBeside(beat, offset) {
    return { act_id: beat.act_id, thread_id: beat.thread_id ?? null, sort_order: beat.sort_order + offset };
  },
  _openLinkPick(anchor, { from = null, to = null, create = false, spot, path = null }) {
    // Anker messen, bevor die Hinweiszeile mit dem Verknüpfen-Modus verschwindet.
    this._openPickerPopover(anchor, 'plotLinkPick', () => this.cancelLinkPick());
    this.cancelLink({ keepPick: true });
    this.linkPick = { from, to, create, spot, path, query: '', active: 0 };
    // x-show blendet erst im nächsten Frame ein: vorher nähme das Feld keinen Fokus an
    // (die ersten getippten Zeichen gingen verloren) und das Fenster hätte keine Grösse.
    this.$nextTick(() => requestAnimationFrame(() => {
      if (!this.linkPick) return;
      document.querySelector('.plot-link-pick-input')?.focus({ preventScroll: true });
      this._refinePickerPopover('plotLinkPick');
    }));
  },
  cancelLinkPick() {
    if (!this.linkPick) return;
    this.linkPick = null;
    this._releasePickerPopover();
  },

  // ── Trefferliste ──────────────────────────────────────────────────────────
  _linkPickMatches() {
    const p = this.linkPick;
    if (!p || p.create) return [];
    const maps = this._linkMaps();
    return this._memo('linkPickMatches', [maps, this.threads, this.relations, p.from, p.spot, p.query, this.plotShowArchived], () => rankPickBeats({
      beats: this.beats.filter(b => this._actVisible(maps.acts.get(b.act_id))),
      actById: maps.acts, relations: this.relations, fromId: p.from, spot: p.spot, query: p.query, placeOf: (b) => this._linkPlaceLabel(b),
    }));
  },
  // Zeilen des Suchfensters: Treffer, danach «Neuer Beat», sobald ein Titel dasteht.
  linkPickRows() {
    const rows = this._linkPickMatches().slice(0, PICK_MAX)
      .map(b => ({ key: `b${b.id}`, beat: b, titel: b.titel, meta: this._linkPlaceLabel(b) }));
    const titel = (this.linkPick?.query || '').trim();
    if (titel) rows.push({ key: 'neu', beat: null, titel: window.__app.t('plot.links.pick.create', { titel }), meta: this._linkPlaceLabel(this.linkPick.spot) });
    return rows;
  },
  linkPickMore() { return Math.max(0, this._linkPickMatches().length - PICK_MAX); },
  _linkPlaceLabel(at) {
    const act = this._linkMaps().acts.get(at.act_id)?.name || '';
    const thread = (this.threads || []).find(t => t.id === at.thread_id)?.name;
    return thread ? `${act} / ${thread}` : act;
  },
  // Kopf des Fensters: was entsteht, und woran es anschliesst.
  linkPickHead() {
    const p = this.linkPick;
    if (!p?.create) return window.__app.t('plot.links.pick.title');
    if (p.from == null && p.to == null) return window.__app.t('plot.links.new.loose');
    return window.__app.t(p.to != null ? 'plot.links.new.beforeOf' : 'plot.links.new.afterOf');
  },
  linkPickSubject() {
    const p = this.linkPick;
    if (!p) return '';
    const id = p.from ?? p.to;
    return id == null ? this._linkPlaceLabel(p.spot) : this._linkMaps().beats.get(id)?.titel || '';
  },

  onLinkPickKey(ev) {
    const n = this.linkPickRows().length;
    if (!this.linkPick || !n) return;
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      this.linkPick.active = (this.linkPick.active + (ev.key === 'ArrowDown' ? 1 : n - 1)) % n;
    } else if (ev.key === 'Enter' && !ev.isComposing) {
      ev.preventDefault();
      this.chooseLinkPick(this.linkPickRows()[this.linkPick.active]);
    }
  },

  chooseLinkPick(row) {
    const p = this.linkPick;
    if (!p || !row) return;
    const at = { x: this.pickerPopoverPos.left, y: this.pickerPopoverPos.top };
    const neu = row.beat ? null : { titel: p.query.trim(), ...p.spot };
    const root = document.querySelector('.card--plot');
    this.cancelLinkPick();
    // Im Scope der Karte öffnen, nicht in dem der angeklickten Zeile: die verschwindet
    // mit der Liste, und das Menü fände danach seine Refs nicht mehr.
    const card = window.Alpine?.$data(root) || this;
    if (p.from == null && p.to == null) { card.createLooseBeat(neu); return; }
    card._offerLinkTypes({ type: 'point', currentTarget: root, clientX: at.x, clientY: at.y },
      p.from, row.beat?.id ?? p.to, { neu, path: p.path, picked: true });
  },

  // ── Schreiben ─────────────────────────────────────────────────────────────
  async createLinkedBeat(target, typ) {
    const made = await this._createBeatAt(target.neu, (id) => ({ from_beat_id: target.from ?? id, to_beat_id: target.to ?? id, typ }));
    return made?.rel ?? null;
  },
  async createLooseBeat(neu) {
    const made = await this._createBeatAt(neu, null);
    if (made) this._revealLooseBeat(made.beat);
    return made?.beat ?? null;
  },
  // Neuen Beat an seinem Platz anlegen, mit `relOf` samt Verknüpfung. Scheitert die
  // Verknüpfung, geht der Beat wieder weg: ein loser Beat fiele in der
  // Grundansicht niemandem auf.
  async _createBeatAt({ titel, act_id, thread_id, sort_order }, relOf) {
    const m = this._beginMutation();
    if (!m) return null;
    const post = (url, body) => fetchJson(url, {
      method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ book_id: m.bookId, ...body }),
    });
    let beat = null;
    try {
      beat = await post('/plot/beats', { act_id, thread_id, titel });
      // Auch nach einem Buchwechsel zu Ende bringen: beides gehört ins alte Buch.
      const rel = relOf ? await post('/plot/beat-relations', relOf(beat.id)) : null;
      if (!m.ok()) return null;
      this.beats = [...this.beats, beat];
      if (rel) this.relations = [...this.relations, rel];
      this._memos = {};
      this.errorMessage = '';
      this._recordCreate('beat', beat.id);
      if (sort_order != null) await this._hApplyPlacements([{ id: beat.id, act_id, thread_id, sort_order }]);
      return m.ok() ? { beat, rel } : null;
    } catch (e) {
      if (beat) await this._hDeleteBeat(beat.id);
      if (m.ok()) this.errorMessage = this._plotErrorText(e);
      return null;
    } finally { m.end(); }
  },

  // Eine über die Suche entstandene Verknüpfung zeigen: ihr Gegenstück stand eben
  // noch nicht im Bild. Hervorgehoben bis zum nächsten Klick ins Bild.
  _revealPickedLink(rel, beatId = rel?.to_beat_id) {
    if (!rel) return;
    if (!this.visibleLinks().some(r => r.id === rel.id)) { this.showLink(rel); return; }
    this.linkPinnedRelId = rel.id;
    // Das Gegenstück kann in einem anderen Strang weit unten stehen.
    this.$nextTick(() => scrollToWhenReady(() => this._linkNodeEl(beatId), { block: 'nearest' }));
  },
  // Passt der neue Beat nicht zum Filter, fällt der Filter weg, sonst wirkte das Anlegen wirkungslos.
  _revealLooseBeat(beat) {
    this._unhideBeat(beat);
    this.$nextTick(() => scrollToWhenReady(() => this._linkNodeEl(beat.id), { block: 'nearest' }));
  },
};
