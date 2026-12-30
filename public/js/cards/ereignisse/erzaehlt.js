// Ereigniszeit und Textstellen: waagrecht die verknüpfte Stelle im Buch, senkrecht
// die Zeit des Ereignisses (später = oben). Reine Geometrie in px, gleiche
// Ergebnisform wie spuren.js.
import { eventZeit, eventEnde } from './zeit.js';
import { sameId } from '../../chapter-filter.js';
import { packLaneBands, packedYMapper, LANE_STEP } from './pack.js';

const HEAD_H = 26;
const PLOT_H = 380;
const PAD = 10;
const LANE_H = 24;
const DOT = 9;
const BAR_MIN_YEAR_PX = 40;
const MIN_WIDTH = 560;

export function hauptZeitraum(years) {
  const ys = [...years].sort((a, b) => a - b);
  if (!ys.length) return null;
  const full = { from: ys[0], to: ys[ys.length - 1] };
  const need = Math.ceil(ys.length * 0.9);
  let best = full;
  for (let i = 0; i + need <= ys.length; i++) {
    const w = { from: ys[i], to: ys[i + need - 1] };
    if (w.to - w.from < best.to - best.from) best = w;
  }
  return (best.to - best.from + 1) * 3 <= full.to - full.from + 1 ? best : full;
}

function _yearStep(span) {
  return [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000].find(s => span / s <= 11) || 2500;
}

function _linkParts(dots) {
  const parts = [];
  for (let i = 1; i < dots.length; i++) {
    const a = dots[i - 1], b = dots[i];
    if (Math.abs(b.x - a.x) > 0.01) {
      parts.push({ x: Math.min(a.x, b.x), y: a.y, w: Math.abs(b.x - a.x), h: 0 });
    }
    if (Math.abs(b.y - a.y) > 0.01) parts.push({ x: b.x, y: Math.min(a.y, b.y), w: 0, h: Math.abs(b.y - a.y) });
  }
  return parts;
}

export function buildErzaehlt(events, pages, { viewPx = 800, zoom = 1, fullRange = false } = {}) {
  const list = events || [];
  const width = Math.max(viewPx, MIN_WIDTH) * zoom;

  const used = new Set(list.flatMap(ev => [...(ev.page_ids || []), ...(ev.chapter_ids || []).map(c => 'c' + c)]).map(String));
  const shown = (pages || []).filter(p => p.chars !== 0 || used.has(String(p.id)) || used.has('c' + p.chapterId));
  const avg = shown.reduce((s, p) => s + (p.chars || 0), 0) / Math.max(1, shown.length);
  const weight = (p) => Math.max(p.chars ?? avg, avg * 0.2, 1);
  const total = shown.reduce((s, p) => s + weight(p), 0) || 1;
  const pageX = new Map(), bands = [];
  let x = 0;
  for (const p of shown) {
    const w = (weight(p) / total) * width;
    pageX.set(String(p.id), { x, w });
    const last = bands[bands.length - 1];
    if (last && sameId(last.chapterId, p.chapterId)) last.w += w;
    else bands.push({ key: 'b' + bands.length, kind: 'chapter', chapterId: p.chapterId ?? null, label: p.label || '', num: p.num || '', x, w, alt: bands.length % 2 === 1 });
    x += w;
  }
  for (const b of bands) { b.showLabel = b.w >= 12; b.labelX = b.w / 2; }
  const bandByChapter = new Map();
  for (const b of bands) if (b.chapterId != null && !bandByChapter.has(String(b.chapterId))) bandByChapter.set(String(b.chapterId), b);
  const chapterSpot = (id) => {
    const b = bandByChapter.get(String(id));
    return b ? { x: b.x, w: b.w } : null;
  };
  const spots = list.map(ev => {
    const own = [...new Set((ev.page_ids || []).map(String))].map(id => [id, pageX.get(id)]).filter(([, s]) => s);
    if (own.length) return own.map(([key, s]) => ({ key, ...s }));
    return (ev.chapter_ids || []).map(id => { const s = chapterSpot(id); return s && { key: 'c' + id, ...s }; }).filter(Boolean);
  });

  const zeiten = list.map(eventZeit);
  const axisYears = zeiten.filter((z, i) => z && spots[i].length).map(z => z.year);
  const mainRange = hauptZeitraum(axisYears);
  const fullRangeObj = axisYears.length ? { from: Math.min(...axisYears), to: Math.max(...axisYears) } : null;
  const range = fullRange ? fullRangeObj : mainRange;
  const laneOf = (i) => (!zeiten[i] ? 'none' : !range ? 'none' : zeiten[i].year < range.from ? 'before' : zeiten[i].year > range.to ? 'after' : null);
  const has = (lane) => list.some((ev, i) => spots[i].length && laneOf(i) === lane);
  const ausreisser = mainRange ? list.filter((ev, i) => spots[i].length && zeiten[i] && (zeiten[i].year < mainRange.from || zeiten[i].year > mainRange.to)).length : 0;
  const lanes = [];
  const top = HEAD_H + (has('after') ? LANE_H : 0);
  const plotH = range ? PLOT_H : 0;
  let y = top + plotH;
  if (has('after')) lanes.push({ lane: 'after', y: HEAD_H + LANE_H / 2 });
  for (const lane of ['before', 'none']) if (has(lane)) { lanes.push({ lane, y: y + LANE_H / 2 }); y += LANE_H; }
  const laneY = new Map(lanes.map(l => [l.lane, l.y]));

  const span = range ? range.to + 1 - range.from : 1;
  const yearPx = (plotH - 2 * PAD) / span;
  const yOf = (t) => range ? top + PAD + (range.to + 1 - Math.min(Math.max(t, range.from), range.to + 1)) * yearPx : top + plotH / 2;
  const showBars = yearPx >= BAR_MIN_YEAR_PX;

  const groupKeyOf = (i, lane, vague) => {
    if (lane) return 'lane:' + lane;
    if (vague) return 'v' + zeiten[i].year;
    const z = zeiten[i];
    return 'm' + z.year + '-' + z.month;
  };
  const buckets = new Map(), placed = [];
  let missing = 0;
  list.forEach((ev, id) => {
    if (!spots[id].length) { missing++; return; }
    const lane = laneOf(id), z = zeiten[id];
    const vague = !lane && !z.monat && showBars;
    const cy = lane ? laneY.get(lane) : yOf(z.monat ? z.t : z.year + 0.5);
    const groupKey = groupKeyOf(id, lane, vague);
    const dots = spots[id].map(s => {
      const key = s.key + '|' + groupKey;
      if (!buckets.has(key)) buckets.set(key, []);
      const dot = { x: 0, y: cy, spot: s, groupKey };
      buckets.get(key).push(dot);
      return dot;
    });
    placed.push({ id, dots, vague, lane, z, baseCy: cy, groupKey });
  });
  // Die Breite gehört dem Zoom: Stufe 1 zeigt das ganze Buch. Dichte Punkte bleiben bei
  // ihrem Abschnitt und stapeln sich (pack.js), statt die Grafik zu strecken.
  for (const dots of buckets.values()) {
    const { x: sx, w } = dots[0].spot;
    const step = Math.min(LANE_STEP, Math.max(w - 2, DOT * 2) / dots.length);
    dots.forEach((d, i) => {
      const at = sx + w / 2 + (i - (dots.length - 1) / 2) * step;
      d.x = Math.min(Math.max(at, DOT / 2), width - DOT / 2);
    });
  }

  const timeGroups = new Map();
  for (const p of placed) {
    if (!timeGroups.has(p.groupKey)) timeGroups.set(p.groupKey, { key: p.groupKey, items: [], sumY: 0 });
    const g = timeGroups.get(p.groupKey);
    for (const dot of p.dots) { g.items.push(dot); g.sumY += dot.y; }
  }
  for (const g of timeGroups.values()) g.targetY = g.sumY / g.items.length;
  const packed = packLaneBands([...timeGroups.values()], { sortByTarget: true });
  for (const p of placed) for (const dot of p.dots) dot.y = packed.positions.get(dot);
  const mapY = packedYMapper(packed);
  const centerByGroup = new Map(packed.bands.map(b => [b.group.key, b.centerY]));

  const grid = [], labels = [];
  if (range && span <= 2) {
    for (let y = range.from; y <= range.to; y++) {
      for (let m = 1; m <= 12; m++) {
        const groupKey = 'm' + y + '-' + m;
        const tGrid = y + (m - 1) / 12;
        if (tGrid > range.to + 1) continue;
        const tMid = y + (m - 0.5) / 12;
        const labelY = centerByGroup.get(groupKey) ?? mapY(yOf(tMid));
        grid.push({ key: 'gm' + y + '-' + m, y: labelY });
        labels.push({ key: groupKey, kind: 'month', value: m, year: y, text: '', y: labelY });
      }
    }
  } else if (range) {
    const step = _yearStep(span);
    for (let v = Math.ceil(range.from / step) * step; v <= range.to; v += step) {
      if (v === 0) continue;
      const mid = showBars ? v + 0.5 : v;
      grid.push({ key: 'g' + v, y: mapY(yOf(v)) });
      labels.push({ key: 'y' + v, kind: 'year', value: v, text: String(v), y: mapY(yOf(mid)) });
    }
    if (showBars) grid.push({ key: 'gend', y: mapY(yOf(range.to + 1)) });
  }
  for (const l of lanes) {
    const laneCenter = centerByGroup.get('lane:' + l.lane);
    labels.push({
      key: l.lane, kind: l.lane, value: l.lane === 'before' ? range?.from : l.lane === 'after' ? range?.to : null,
      text: '', y: laneCenter ?? mapY(l.y),
    });
  }

  const items = placed.map(({ id, dots, vague, lane, z }) => {
    const ende = lane ? null : eventEnde(list[id]);
    const durPx = vague ? yearPx : ende !== null && z ? Math.max(0, (ende - z.t) * yearPx) : 0;
    const bars = durPx > 0 ? dots.map(d => ({
      x: d.x, y: vague ? d.y - durPx / 2 : d.y - durPx, w: 0, h: durPx,
    })) : [];
    const linkParts = _linkParts(dots);
    return {
      id,
      dots: dots.map(d => ({ x: d.x, y: d.y })),
      estimated: !lane && !!z && !z.monat,
      link: linkParts[0] || null,
      links: linkParts.slice(1),
      bars,
    };
  });

  return {
    width, height: packed.bottom + 6, bands, labels, lines: [], grid, items, missing,
    shownFigures: 0, totalFigures: 0, ausreisser,
  };
}
