// Plot-Werkstatt, Reiter «Verknüpfungen»: die Beat-Beziehungen als Bild. Raster
// wie im Board (Akte = Spalten, Stränge = Zeilen), im Akt nach Ursache und Folge
// geordnet (links-steps.js), dazwischen Pfeile. Grundansicht
// zeigt nur verknüpfte Beats, der Schalter «Alle Beats» den Rest.
//
// Arbeitsteilung: die Beats sind normale HTML-Karten im Fluss (plot-links.html),
// die Pfeile werden danach aus deren gemessener Lage gerechnet (links-geometry.js)
// — keine gespeicherten Positionen. Geschrieben wird nur über
// relations.js (Undo inklusive).
//
// Verknüpfen geht auf zwei Wegen mit demselben Ende (Typ-Menü):
//   - ziehen auf eine andere Karte: mit der Maus an der ganzen Karte, mit Finger
//     und Stift am Griff (daneben scrollt der Finger die Seite)
//   - Griff antippen/Enter, dann das Ziel antippen (Tastatur, Touch)
// Ohne Zielkarte (ins Leere gezogen, «Beat suchen») sucht links-pick.js einen Beat
// oder legt ihn neu an.

import { computeLinkPaths, linkWarnings, orderLinkTypes } from './links-geometry.js';
import { beatSteps, placeCell } from './links-steps.js';
import { linkPickState, linkPickMethods } from './links-pick.js';
import { linkChainState, linkChainMethods } from './links-chain.js';
import { sameBeatRelation } from './constants.js';
import { scrollParent } from '../../utils/scroll-parent.js';
import { scrollToWhenReady } from '../../utils/scroll-when-ready.js';

const DRAG_SLOP_PX = 4;
const CLICK_AFTER_DRAG_MS = 350;
const SCROLL_EDGE_PX = 48;
const SCROLL_EDGE_ON_TARGET_PX = 8; // über einer Zielkarte: sonst liefe sie unter dem Zeiger weg
const SCROLL_STEP_PX = 14;

// Scroll-Schritt im Randstreifen zwischen lo und hi: am Rand schnell, innen langsam.
const edgeStep = (v, lo, hi, edge) => {
  const speed = (depth) => Math.ceil(SCROLL_STEP_PX * Math.min(1, depth / edge));
  if (v > hi - edge) return speed(v - (hi - edge));
  if (v < lo + edge) return -speed(lo + edge - v);
  return 0;
};

export function plotLinksState() {
  return {
    plotView: 'board',        // 'board' | 'links' | 'checks' (Reiter, URL_TABS.plot)
    plotLinksAll: false,      // auch unverknüpfte Beats zeigen
    linkPaths: [],            // gezeichnete Pfeile (computeLinkPaths)
    linkFromId: null,         // Verknüpfen läuft: Quelle
    linkDragD: '',            // Pfad des gerade gezogenen Pfeils
    linkOverId: null,         // Karte unter dem Zeiger beim Ziehen
    linkHotBeatId: null,      // Karte unter Maus/Fokus: ihre Pfeile hervorheben
    linkHotRelId: null,       // Pfeil unter Maus/Fokus
    linkPinnedRelId: null,    // aus der Prüfliste angesprungen: bleibt hervorgehoben bis zum nächsten Klick ins Bild
    _linkDrag: null,          // Laufzeit des Ziehens (Listener, Start)
    _linkDragEndedAt: 0,
    _linkLayoutRaf: 0,
    ...linkPickState(),
    ...linkChainState(),
  };
}

export const linksMethods = {
  ...linkPickMethods,
  ...linkChainMethods,

  // ── Reiter ────────────────────────────────────────────────────────────────
  setPlotView(view) {
    if (this.plotView === view) return;
    this.cancelLink();
    this.plotView = view;
  },

  resetPlotLinks() {
    this.cancelLink();
    this.plotView = 'board';
    this.setLinkScope(false);
    this.linkPaths = [];
    this.linkHotBeatId = null;
    this.linkHotRelId = null;
    this.linkPinnedRelId = null;
  },

  // Bearbeitet wird im Board (ein Formular je Beat); den Reiter wechselt _revealBeat.
  editBeatFromLinks(beat) {
    this.openBeatFromOutside(beat);
  },

  // ── Daten (memoized) ──────────────────────────────────────────────────────
  _linkMaps() {
    return this._memo('linkMaps', [this.beats, this.acts], () => ({
      beats: new Map((this.beats || []).map(b => [b.id, b])),
      acts: new Map((this.acts || []).map(a => [a.id, a])),
    }));
  },

  linkedBeatIds() {
    return this._memo('linkedIds', [this.relations], () =>
      new Set((this.relations || []).flatMap(r => [r.from_beat_id, r.to_beat_id])));
  },

  // Zeilen-Plan auf Basis von gridRows() (Kopfzeilen + Bahnen, Hybrid-Akte).
  // In der Grundansicht fallen leere Bahnen und Akte weg; «Alle Beats» zeigt sie, denn
  // dort legt das Plus an. Bei aktivem Filter fehlen leere Bahnen immer.
  linkRows() {
    const f = this.plotFilters;
    const grid = this.gridRows();
    return this._memo('linkRows', [grid, this.beats, this.relations, this.plotLinksAll, this.linkChain(),
      f.kapitelId, f.figurId, f.draftFigurId, f.status, f.text, this.plotHideImBuch, this.plotHideVerworfen],
    () => this._computeLinkRows(grid));
  },

  linkShowsAll() { return this.plotLinksAll && !this.linkChain(); },

  _computeLinkRows(grid) {
    const chain = this.linkChain();
    const all = this.linkShowsAll();
    const emptyLanes = all && !this.plotFilterActive();
    const linked = this.linkedBeatIds();
    const only = chain || linked;
    const beatsOf = (act, lane) => {
      const list = this.filteredBeatsForCell(act.id, lane.id);
      return all ? list : list.filter(b => only.has(b.id));
    };
    const out = [];
    for (let i = 0; i < grid.length; i++) {
      const head = grid[i];
      if (head.kind !== 'header') continue;
      const lanes = [];
      for (let j = i + 1; j < grid.length && grid[j].kind === 'lane'; j++) {
        const lane = grid[j].lane;
        const cells = head.acts.map(act => ({ act, beats: beatsOf(act, lane) }));
        if (cells.length && (emptyLanes || cells.some(c => c.beats.length))) lanes.push({ key: grid[j].key, lane, cells });
      }
      if (!lanes.length) continue;
      const keep = head.acts.map((_, k) => all || lanes.some(l => l.cells[k].beats.length));
      // Schritte je Akt über alle Stränge, damit sie untereinander fluchten.
      const plans = head.acts.map((_, k) => beatSteps(lanes.flatMap(l => l.cells[k].beats), this.relations));
      for (const l of lanes) {
        l.cells = l.cells.map((c, k) => {
          const places = placeCell(c.beats, plans[k], this.relations, linked);
          return { act: c.act, steps: plans[k].count, lines: Math.max(0, ...places.map(p => p.line)), places, beats: places.map(p => p.beat) };
        });
      }
      const steps = Object.fromEntries(head.acts.map((act, k) => [act.id, plans[k].count]));
      out.push({ kind: 'header', key: head.key, thread: head.thread, acts: head.acts.filter((_, k) => keep[k]), steps });
      for (const l of lanes) out.push({ kind: 'lane', key: l.key, lane: l.lane, cells: l.cells.filter((_, k) => keep[k]) });
    }
    return out;
  },

  // Verknüpfungen, deren beide Beats gerade im Bild stehen.
  visibleLinks() {
    const rows = this.linkRows();
    return this._memo('visLinks', [rows, this.relations], () => {
      const ids = new Set();
      for (const r of rows) for (const c of r.cells || []) for (const b of c.beats) ids.add(b.id);
      return (this.relations || []).filter(r => ids.has(r.from_beat_id) && ids.has(r.to_beat_id));
    });
  },
  // In einer Kette zählen nur deren eigene Verknüpfungen.
  hiddenLinkCount() {
    const chain = this.linkChain();
    const all = this.relations || [];
    const own = chain ? all.filter(r => chain.has(r.from_beat_id) && chain.has(r.to_beat_id)) : all;
    return own.length - this.visibleLinks().length;
  },

  _linkById(id) { return (this.relations || []).find(r => r.id === id) || null; },

  // Zu prüfende Verknüpfungen über das ganze Board (Filter verstecken keinen Bruch).
  flaggedLinks() {
    const maps = this._linkMaps();
    return this._memo('flaggedLinks', [this.relations, maps], () =>
      (this.relations || [])
        .map(rel => ({ rel, reasons: linkWarnings(rel, maps.beats, maps.acts) }))
        .filter(x => x.reasons.length));
  },
  _flaggedIds() {
    const list = this.flaggedLinks();
    return this._memo('flaggedIds', [list], () => new Set(list.map(x => x.rel.id)));
  },

  // ── Darstellung eines Pfeils ──────────────────────────────────────────────
  linkClass(id) {
    const rel = this._linkById(id);
    if (!rel) return '';
    // Selbst gemeint: mit Typ beschriftet. Über die Karte hervorgehobene Pfeile nicht,
    // ihre Beschriftungen lägen übereinander.
    const named = this.linkHotRelId === id || this.linkPinnedRelId === id || this.isActionMenuOpen(`link:${id}`);
    const hot = named
      || (this.linkHotBeatId != null && (rel.from_beat_id === this.linkHotBeatId || rel.to_beat_id === this.linkHotBeatId));
    const anyHot = this.linkHotRelId != null || this.linkPinnedRelId != null || (this.linkHotBeatId != null && this.linkedBeatIds().has(this.linkHotBeatId));
    const typ = this.relationTypes().includes(rel.typ) ? rel.typ : 'frei';
    return `plot-link--${typ}`
      + (this._flaggedIds().has(id) ? ' plot-link--warn' : '')
      + (named ? ' is-named' : '')
      + (hot ? ' is-hot' : anyHot ? ' is-dim' : '');
  },
  linkLabel(id) {
    const rel = this._linkById(id);
    return rel ? this.relTypeLabel(rel.typ) : '';
  },
  // Ganzer Satz für Vorlese-Text und Menükopf: «A» führt zu «B»; ohne Typ «A» → «B».
  linkSentence(rel) {
    if (!rel) return '';
    const maps = this._linkMaps();
    return window.__app.t('plot.links.sentence', {
      from: maps.beats.get(rel.from_beat_id)?.titel || '',
      typ: rel.typ ? this.relTypeLabel(rel.typ) : '→',
      to: maps.beats.get(rel.to_beat_id)?.titel || '',
    });
  },
  linkReasonText(reasons) {
    return (reasons || []).map(r => window.__app.t(`plot.links.reason.${r}`)).join(' ');
  },

  // Aus der Prüfliste: beide Beats ins Bild holen und den Pfeil hervorheben.
  showLink(rel) {
    if (!rel) return;
    if (!this.visibleLinks().some(r => r.id === rel.id)) {
      this.linkChainId = null;
      const maps = this._linkMaps();
      const beats = [maps.beats.get(rel.from_beat_id), maps.beats.get(rel.to_beat_id)].filter(Boolean);
      for (const b of beats) this._unhideBeat(b);
    }
    this.linkPinnedRelId = rel.id;
    this.$nextTick(() => scrollToWhenReady(() => this._linkNodeEl(rel.from_beat_id), { inline: 'center' }));
  },

  // ── Pfeile rechnen ────────────────────────────────────────────────────────
  _linkCanvas() { return document.querySelector('.card--plot .plot-links-canvas'); },
  _linkNodeEl(id) { return this._linkCanvas()?.querySelector(`[data-link-beat="${id}"]`) || null; },

  // Einmal je Frame, nachdem Alpine die Karten gerendert hat (x-effect/x-resize).
  scheduleLinkLayout() {
    if (this._linkLayoutRaf) return;
    this._linkLayoutRaf = requestAnimationFrame(() => {
      this._linkLayoutRaf = 0;
      this._layoutLinks();
    });
  },

  _linkRects(canvas) {
    const o = canvas.getBoundingClientRect();
    const rects = new Map();
    for (const el of canvas.querySelectorAll('[data-link-beat]')) {
      const r = el.getBoundingClientRect();
      rects.set(Number(el.dataset.linkBeat), { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height });
    }
    return rects;
  },
  _layoutLinks() {
    const canvas = this._linkCanvas();
    if (!canvas || !canvas.getClientRects().length) return;
    this.linkPaths = computeLinkPaths(this._linkRects(canvas), this.visibleLinks());
  },

  // ── Verknüpfen: antippen, dann Ziel antippen ──────────────────────────────
  startLink(beat) {
    if (!beat) return;
    this.linkFromId = this.linkFromId === beat.id ? null : beat.id;
  },
  cancelLink({ keepPick = false } = {}) {
    if (!keepPick) this.cancelLinkPick();
    this._linkDrag?.ctrl.abort();
    if (this._linkDrag?.raf) cancelAnimationFrame(this._linkDrag.raf);
    this._linkDrag = null;
    this.linkFromId = null;
    this.linkOverId = null;
    this.linkDragD = '';
  },
  linkSourceTitle() {
    return this._linkMaps().beats.get(this.linkFromId)?.titel || '';
  },
  // Aus dem Beat-Menü: das Ziel ist oft noch unverknüpft, darum alle zeigen.
  startLinkFromMenu(beat) {
    this.setLinkScope(true);
    this.linkFromId = beat?.id ?? null;
    this.$nextTick(() => this._linkNodeEl(this.linkFromId)?.scrollIntoView({ block: 'center', inline: 'center' }));
  },

  // Läuft das Verknüpfen schon, ist der Griff einer anderen Karte ebenso ein Ziel wie ihr Titel.
  onLinkHandleClick(ev, beat) {
    if (Date.now() - this._linkDragEndedAt < CLICK_AFTER_DRAG_MS) return;
    if (this.linkFromId != null && this.linkFromId !== beat.id) this._offerLinkTypes(ev, this.linkFromId, beat.id);
    else this.startLink(beat);
  },
  onLinkNodeClick(ev, beat) {
    if (Date.now() - this._linkDragEndedAt < CLICK_AFTER_DRAG_MS) return;
    if (this.linkFromId == null) { this.editBeatFromLinks(beat); return; }
    if (this.linkFromId === beat.id) { this.cancelLink(); return; }
    this._offerLinkTypes(ev, this.linkFromId, beat.id);
  },

  // Bis der Typ gewählt ist, bleiben Pfeil und beide Karten hervorgehoben. Die Vorschau
  // hängt am Menü-Ziel und verschwindet darum mit dem Menü, wie auch immer es schliesst.
  // fromId oder toId null = neuer Beat (`extra.neu`, links-pick.js); `extra.path` ersetzt die Vorschau,
  // solange das Ziel keine Karte im Bild hat.
  _offerLinkTypes(ev, fromId, toId, extra = {}) {
    this.cancelLink();
    const canvas = this._linkCanvas();
    const path = canvas ? computeLinkPaths(this._linkRects(canvas), [{ id: 0, from_beat_id: fromId, to_beat_id: toId }])[0] : null;
    // Ausgangs-Beat inzwischen gelöscht (Beat-Menü, Undo, Abgleich mit einem anderen Tab).
    if (!this._linkMaps().beats.has(fromId ?? toId)) return;
    this.openActionMenu(ev, `linknew:${fromId ?? 'neu'}:${toId ?? 'neu'}`, { ctx: 'linknew', from: fromId, to: toId, ...extra, path: path || extra.path || null }, { mark: false });
  },

  linkSourceId() { return this.linkFromId ?? this.linkPick?.from ?? this.linkMenuNew()?.from ?? null; },
  linkTargetId() { return this.linkOverId ?? this.linkPick?.to ?? this.linkMenuNew()?.to ?? null; },
  linkPreview() {
    return this.linkDragD ? { d: this.linkDragD, head: '' } : this.linkPick?.path || this.linkMenuNew()?.path || null;
  },

  // ── Verknüpfen: ziehen ────────────────────────────────────────────────────
  // Karte ausserhalb des Griffs: nur Maus. Ctrl+Klick ist auf dem Mac der Rechtsklick.
  onLinkNodeDown(ev, beat) {
    if (ev.pointerType !== 'mouse' || ev.ctrlKey || ev.target.closest('.plot-icon-btn')) return;
    this.onLinkHandleDown(ev, beat);
  },
  onLinkHandleDown(ev, beat) {
    if (ev.button > 0 || !ev.isPrimary || this.busy) return;
    this._linkDrag?.ctrl.abort();
    this.linkPinnedRelId = null;
    const ctrl = new AbortController();
    const { signal } = ctrl;
    this._linkDrag = { ctrl, from: beat.id, x0: ev.clientX, y0: ev.clientY, x: ev.clientX, y: ev.clientY, moved: false, raf: 0 };
    document.addEventListener('pointermove', (e) => this._onLinkMove(e), { signal });
    document.addEventListener('pointerup', (e) => this._onLinkUp(e), { signal });
    document.addEventListener('pointercancel', () => this.cancelLink(), { signal });
    // Safari fokussiert den Griff beim Klick nicht: Esc darum am Dokument.
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this._linkDrag?.moved) return;
      e.preventDefault();
      e.stopPropagation();
      this.cancelLink();
      // Die Taste ist noch gedrückt: das Loslassen über der Ausgangskarte ist kein Klick.
      document.addEventListener('pointerup', () => { this._linkDragEndedAt = Date.now(); }, { once: true, capture: true });
    }, { signal, capture: true });
    // Android meldet langes Halten selbst als Rechtsklick — hier heisst Halten Ziehen.
    document.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); }, { signal, capture: true });
  },

  _onLinkMove(e) {
    const d = this._linkDrag;
    if (!d) return;
    d.x = e.clientX; d.y = e.clientY;
    if (!d.moved) {
      if (Math.hypot(d.x - d.x0, d.y - d.y0) < DRAG_SLOP_PX) return;
      d.moved = true;
      this.linkFromId = d.from;
      this._linkDragTick();
    }
    this._drawLinkDrag();
  },

  // Am Rand mitscrollen, solange gezogen wird (auch bei stehendem Zeiger): quer das
  // Raster, längs die Seite bzw. im Vollbild deren Scroll-Container.
  _linkDragTick() {
    const d = this._linkDrag;
    if (!d?.moved) return;
    const box = this._linkCanvas()?.closest('.plot-links-scroll');
    if (box) {
      const r = box.getBoundingClientRect();
      const edge = this.linkOverId != null ? SCROLL_EDGE_ON_TARGET_PX : SCROLL_EDGE_PX;
      box.scrollLeft += edgeStep(d.x, r.left, r.right, edge);
      const outer = scrollParent(box);
      const o = outer?.getBoundingClientRect();
      const dy = edgeStep(d.y, Math.max(0, o?.top ?? 0), Math.min(window.innerHeight, o?.bottom ?? window.innerHeight), edge);
      if (dy) (outer || window).scrollBy(0, dy);
      this._drawLinkDrag(); // auch das Mausrad verschiebt die Karten unter dem Zeiger
    }
    d.raf = requestAnimationFrame(() => this._linkDragTick());
  },

  _beatIdAt(x, y) {
    const el = document.elementFromPoint(x, y)?.closest?.('[data-link-beat]');
    return el ? Number(el.dataset.linkBeat) : null;
  },

  _drawLinkDrag() {
    const d = this._linkDrag;
    const canvas = this._linkCanvas();
    const src = d && this._linkNodeEl(d.from);
    if (!canvas || !src) return;
    const o = canvas.getBoundingClientRect(), s = src.getBoundingClientRect();
    const over = this._beatIdAt(d.x, d.y);
    this.linkOverId = over !== d.from ? over : null;
    this.linkDragD = `M${s.right - o.left} ${s.top + s.height / 2 - o.top}L${d.x - o.left} ${d.y - o.top}`;
  },

  _onLinkUp(e) {
    const d = this._linkDrag;
    if (!d) return;
    if (!d.moved) { d.ctrl.abort(); this._linkDrag = null; return; } // Klick: onLinkHandleClick
    this._linkDragEndedAt = Date.now();
    const to = this._beatIdAt(e.clientX, e.clientY);
    const path = { d: this.linkDragD, head: '' };
    this.cancelLink();
    if (to === d.from) return;
    if (to == null) {
      const spot = this._linkSpotAt(e.clientX, e.clientY);
      if (spot) this.openLinkPickAt(d.from, spot, e.clientX, e.clientY, path);
      return;
    }
    // Kein Klick, sondern ein Punkt: das Menü geht am Zeiger auf. Anker ist die
    // Zielkarte, sonst schlösse es das nachlaufende Scroll-Ereignis des Mitscrollens.
    this._offerLinkTypes({ type: 'point', currentTarget: this._linkNodeEl(to), clientX: e.clientX, clientY: e.clientY }, d.from, to);
  },

  // ── Menüs (plot-links-menu.html) ──────────────────────────────────────────
  openLinkMenu(ev, id) {
    if (!this._linkById(id)) return;
    this.openActionMenu(ev, `link:${id}`, { ctx: 'link', id }, { mark: false });
  },
  linkMenuRel() {
    const id = this._plotMenuId('link');
    return id == null ? null : this._linkById(id);
  },
  linkMenuNew() {
    const t = this.actionMenuTarget;
    return t && t.ctx === 'linknew' ? t : null;
  },
  linkMenuNewTitle() {
    const t = this.linkMenuNew();
    if (!t) return '';
    if (!t.neu) return this.linkSentence({ from_beat_id: t.from, to_beat_id: t.to });
    const titleOf = (id) => (id == null ? t.neu.titel : this._linkMaps().beats.get(id)?.titel || '');
    return window.__app.t('plot.links.sentence', { from: titleOf(t.from), typ: '→', to: titleOf(t.to) });
  },
  // Typen fürs neue Verknüpfen, die zur Lage der beiden Beats passenden zuerst.
  linkMenuNewTypes() {
    const t = this.linkMenuNew();
    if (!t) return [];
    const maps = this._linkMaps();
    return orderLinkTypes(this.relationTypes(), maps.beats.get(t.from) || t.neu, maps.beats.get(t.to) || t.neu, maps.acts);
  },

  _linkExists(from, to, typ, exceptId = null) {
    return (this.relations || []).some(r => r.id !== exceptId
      && sameBeatRelation({ from: r.from_beat_id, to: r.to_beat_id, typ: r.typ }, { from, to, typ }));
  },
  _refuseDuplicate() { this.errorMessage = window.__app.t('error.RELATION_EXISTS'); },

  createLink(target, typ) {
    if (!target) return null;
    if (target.neu) {
      return this.createLinkedBeat(target, typ).then(rel => {
        this._revealPickedLink(rel, target.from == null ? rel?.from_beat_id : rel?.to_beat_id);
        return rel;
      });
    }
    if (this._linkExists(target.from, target.to, typ)) { this._refuseDuplicate(); return null; }
    const made = this.createRelation(target.from, target.to, typ);
    return target.picked ? made.then(rel => { this._revealPickedLink(rel); return rel; }) : made;
  },
  setLinkTyp(rel, typ) {
    if (!rel) return false;
    if (this._linkExists(rel.from_beat_id, rel.to_beat_id, typ, rel.id)) { this._refuseDuplicate(); return false; }
    return this.updateRelation(rel, { typ });
  },
  reverseLink(rel) {
    if (!rel) return false;
    if (this._linkExists(rel.to_beat_id, rel.from_beat_id, rel.typ, rel.id)) { this._refuseDuplicate(); return false; }
    return this.updateRelation(rel, { from_beat_id: rel.to_beat_id, to_beat_id: rel.from_beat_id });
  },
};
