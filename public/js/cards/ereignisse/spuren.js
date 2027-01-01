// Figurenspuren: eine Zeile je Figur, eine Spalte je Ereignis in zeitlicher
// Reihenfolge; eine senkrechte Linie verbindet die Beteiligten eines Ereignisses.
// Dichte Stellen werden innerhalb der Figurspur auf mehrere Unterzeilen gestellt,
// statt ihre 9-px-Punkte zu überlagern. Die Figuren stehen unter dem Kapitel ihres
// ersten Auftritts, in Buchfolge; im Kapitel führt, wer die meisten Ereignisse hat.
import { zeitGruppen, eventEnde, eventZeit } from './zeit.js';
import { packLaneBands, LANE_STEP } from './pack.js';
import { chapterRef, groupByChapter } from '../../chapter-groups.js';

export const ROW_H = 24;
export const HEAD_H = 26;
export const MIN_COL = 24;
export const MAX_ROWS = 20;
const GAP_COLS = 1;
const LABEL_W = { year: 34, tag: 44, none: 76 };
const DOT_EDGE = 7;

const figKey = (f) => (f?.id != null && f.id !== '' ? 'i' + f.id : f?.name ? 'n' + f.name : null);
const _figuren = (ev) => [...new Map((ev.figuren || []).map(f => [figKey(f), f]).filter(([k]) => k)).entries()];

/** Kapitel des ersten Auftritts als Gruppen-Zuordnung (chapter-groups.js). Bewusst nicht
 *  «Mehrere Kapitel»: dort stünde fast jede Figur, die eine Spur wert ist.
 *  `idxOf(id)`: Stelle im Buch, `labelOf(id)`: leer = Kapitel gibt es nicht mehr. */
export function erstesKapitel(chapterIds, { labelOf, idxOf }) {
  let first = null;
  for (const id of chapterIds || []) {
    if (id != null && labelOf(id) && (first === null || idxOf(id) < idxOf(first))) first = id;
  }
  return chapterRef(first === null ? [] : [first], { labelOf, idxOf });
}

const OHNE_KAPITEL = chapterRef([], { labelOf: () => '', idxOf: () => 0 });

export function spurFiguren(events, all = false) {
  const count = new Map();
  for (const ev of events || []) {
    for (const [key, f] of _figuren(ev)) {
      const hit = count.get(key) || { key, id: f.id ?? null, name: f.name || '', n: 0 };
      hit.n++;
      count.set(key, hit);
    }
  }
  const sorted = [...count.values()].sort((a, b) => b.n - a.n);
  if (all) return { rows: sorted, total: sorted.length };
  const twice = sorted.filter(f => f.n > 1);
  return { rows: (twice.length ? twice : sorted).slice(0, MAX_ROWS), total: sorted.length };
}

// Letztes Jahr und erstes Jahr zuerst, dann der Rest ohne Überlappung. Die
// Jahresfilter bleiben dadurch auch am Rand der Grafik erreichbar.
function _pickLabels(bands, width) {
  for (const b of bands) {
    const half = LABEL_W[b.kind] / 2;
    b._half = half;
    b._desired = b.w >= half * 2 ? b.x + half : b.x + b.w / 2;
    b.showLabel = false;
  }
  const years = bands.map((b, i) => (b.kind === 'year' ? i : -1)).filter(i => i >= 0);
  const priority = [];
  const push = (i) => { if (i >= 0 && !priority.includes(i)) priority.push(i); };
  push(years.at(-1) ?? -1);
  push(years[0] ?? -1);
  push(bands.length - 1);
  bands.forEach((_, i) => push(i));
  const used = [];
  for (const i of priority) {
    const b = bands[i];
    let pos = Math.max(b._half, Math.min(b._desired, width - b._half)), placed = false;
    for (let step = 0; step <= used.length; step++) {
      const a = pos - b._half, z = pos + b._half;
      const conflict = used.find(([u, v]) => a < v && u < z);
      if (conflict) { pos = conflict[1] + b._half + 1; continue; }
      placed = a >= 0 && z <= width;
      break;
    }
    if (placed) {
      b.showLabel = true;
      b.labelX = pos - b.x;
      used.push([pos - b._half, pos + b._half]);
    }
  }
  for (const b of bands) { delete b._half; delete b._desired; }
}

// Letzte Spalte mit t <= ende in O(log n) über eine nach t sortierte Vorsuffix-Maxima-Tabelle.
function _spanResolver(order, list, colX) {
  const entries = order.map(id => ({ t: eventZeit(list[id])?.t ?? Infinity, x: colX.get(id) }))
    .sort((a, b) => a.t - b.t);
  const maxX = [];
  for (const e of entries) maxX.push(Math.max(maxX[maxX.length - 1] ?? 0, e.x));
  return (id, end) => {
    if (end === null) return null;
    let lo = 0, hi = entries.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (entries[mid].t <= end) lo = mid + 1;
      else hi = mid;
    }
    const x = lo ? maxX[lo - 1] : null;
    return x !== null && x > colX.get(id) ? x : null;
  };
}

export function buildSpuren(events, { viewPx = 800, zoom = 1, all = false, posOf, chapterOf, kapitelOf = () => null } = {}) {
  const list = events || [];
  const groups = zeitGruppen(list, { posOf, chapterOf });
  const { rows, total } = spurFiguren(list, all);
  const { list: figs, groups: kapitel, heads } = groupByChapter(rows, f => kapitelOf(f) || OHNE_KAPITEL, f => f.key);
  // Ein Kopf lohnt erst, wenn er etwas trennt.
  const kopfVor = (f) => (kapitel.length > 1 ? heads.get(f.key) || null : null);
  const rowOf = new Map(figs.map((f, i) => [f.key, i]));
  const known = list.map(ev => _figuren(ev).map(([k]) => rowOf.get(k)).filter(i => i !== undefined));
  const rest = known.some(rows => !rows.length);
  const gaps = groups.filter((g, i) => i > 0 && g.kind !== 'year' && groups[i - 1].kind !== g.kind).length;
  const cols = list.length + gaps * GAP_COLS;
  const width = Math.max(viewPx, cols * MIN_COL) * zoom;
  const col = Math.min(width / Math.max(1, cols), 64 * zoom);

  const bands = [], colX = new Map(), order = [];
  let x = 0;
  groups.forEach((g, gi) => {
    if (gi > 0 && g.kind !== 'year' && groups[gi - 1].kind !== g.kind) x += GAP_COLS * col;
    bands.push({ key: g.kind + (g.value ?? ''), kind: g.kind, value: g.value, x, w: g.ids.length * col, alt: gi % 2 === 1 });
    for (const id of g.ids) {
      colX.set(id, Math.min(width - DOT_EDGE, Math.max(DOT_EDGE, x + col / 2)));
      order.push(id);
      x += col;
    }
  });
  _pickLabels(bands, width);

  const spanEnd = _spanResolver(order, list, colX);
  const defs = figs.map((f, i) => ({
    label: { key: f.key, kind: 'figur', figId: f.id, text: f.name },
    kopf: kopfVor(f),
    gapBefore: kopfVor(f) ? LANE_STEP : 0,
    items: order.filter(id => known[id].includes(i)).map(id => ({ id, x: colX.get(id), y: 0 })),
    showLine: true,
  }));
  if (rest) defs.unshift({
    label: { key: 'rest', kind: 'rest', figId: null, text: '' },
    items: order.filter(id => !known[id].length).map(id => ({ id, x: colX.get(id), y: 0 })),
    showLine: false,
  });

  const packed = packLaneBands(defs, { originY: HEAD_H });
  const byEvent = new Map();
  for (const def of defs) {
    for (const rec of def.items) {
      if (!byEvent.has(rec.id)) byEvent.set(rec.id, []);
      byEvent.get(rec.id).push(rec);
    }
  }

  const items = order.map(id => {
    const dots = (byEvent.get(id) || []).map(r => ({ x: r.x, y: packed.positions.get(r) }));
    const ys = dots.map(d => d.y).sort((a, b) => a - b);
    const end = spanEnd(id, eventEnde(list[id]));
    const zeit = eventZeit(list[id]);
    const cx = dots[0].x;
    return {
      id,
      dots,
      estimated: !!zeit && !zeit.monat,
      link: ys.length > 1 ? { x: cx, y: ys[0], w: 0, h: ys[ys.length - 1] - ys[0] } : null,
      bars: end === null ? [] : dots.map(d => ({ x: d.x, y: d.y, w: end - d.x, h: 0 })),
    };
  });

  const lines = [], labels = [];
  defs.forEach((def, i) => {
    const band = packed.bands[i];
    if (!band) return;
    if (def.kopf) {
      labels.push({ key: 'kap:' + def.kopf.key, kind: 'kapitel', figId: null, text: def.kopf.label, gruppe: def.kopf, y: band.top - LANE_STEP });
    }
    labels.push({ ...def.label, y: band.centerY });
    if (def.showLine && def.items.length) {
      const xs = def.items.map(d => d.x);
      lines.push({ key: def.label.key, x: xs[0], w: xs[xs.length - 1] - xs[0], y: band.centerY });
    }
  });

  return {
    width, height: packed.bottom + 6, bands, labels, lines, grid: [], items, missing: 0,
    shownFigures: figs.length, totalFigures: total, ausreisser: 0,
  };
}
