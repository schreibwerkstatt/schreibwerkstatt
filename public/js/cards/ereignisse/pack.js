// Überlappungsfreie Vertikal-Stapel für Punkte mit gegebenen x-Positionen.
// Reine Geometrie: x bleibt unverändert. Die Stufe ist zugleich die Breite und
// Höhe der unsichtbaren Trefferfläche, damit auch diese 24-px-Flächen weder
// horizontal noch vertikal aufeinanderliegen.

export const LANE_STEP = 24;

// `gapBefore` einer Gruppe: freier Platz über ihr (Zwischenkopf).
export function packLaneBands(groups, { originY = 0, sortByTarget = false } = {}) {
  const ordered = groups.filter(g => g.items?.length);
  if (sortByTarget) ordered.sort((a, b) => a.targetY - b.targetY);
  const positions = new Map(), bands = [];
  let previousMax = null;
  for (const group of ordered) {
    const items = [...group.items].sort((a, b) => a.x - b.x);
    const lastX = [], laneOf = new Map();
    for (const item of items) {
      let lane = lastX.findIndex(x => item.x - x >= LANE_STEP);
      if (lane === -1) { lane = lastX.length; lastX.push(-Infinity); }
      lastX[lane] = item.x;
      laneOf.set(item, lane);
    }
    const count = Math.max(1, lastX.length);
    const rel = [...laneOf.values()].map(lane => (lane - (count - 1) / 2) * LANE_STEP);
    const minRel = rel.length ? Math.min(...rel) : 0;
    const targetMin = (previousMax === null ? originY : previousMax + LANE_STEP) + (group.gapBefore || 0);
    const center = targetMin - minRel;
    let minY = Infinity, maxY = -Infinity;
    for (const item of items) {
      const y = center + (laneOf.get(item) - (count - 1) / 2) * LANE_STEP;
      positions.set(item, y);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    bands.push({ group, top: minY, bottom: maxY, height: maxY - minY, centerY: (minY + maxY) / 2, lanes: count });
    previousMax = maxY;
  }
  return { positions, bands, bottom: previousMax ?? originY };
}

// Bildet eine ursprüngliche y-Koordinate monoton auf die neue Bandlage ab. Damit
// bleiben Jahreslinien und Zeitrichtung auch nach dem Stapeln konsistent.
export function packedYMapper(packed) {
  const anchors = [];
  for (const b of packed.bands) {
    const oldY = b.group.targetY;
    if (!Number.isFinite(oldY)) continue;
    const last = anchors[anchors.length - 1];
    if (last && Math.abs(last.oldY - oldY) < 1e-6) last.newY = b.centerY;
    else anchors.push({ oldY, newY: b.centerY });
  }
  if (!anchors.length) return y => y;
  if (anchors.length === 1) return y => anchors[0].newY + (y - anchors[0].oldY);
  const minY = anchors[0].newY, maxY = anchors[anchors.length - 1].newY;
  return (y) => {
    let i = 0;
    while (i < anchors.length - 2 && y > anchors[i + 1].oldY) i++;
    const a = anchors[i], b = anchors[i + 1];
    const span = b.oldY - a.oldY;
    const mapped = span <= 1e-6 ? b.newY : a.newY + (y - a.oldY) * (b.newY - a.newY) / span;
    return Math.max(minY, Math.min(maxY, mapped));
  };
}
