// Plot-Werkstatt, Reiter «Verknüpfungen»: reine Rechnung ohne DOM und ohne
// Karten-State — Pfeilverlauf zwischen Beat-Karten und die Prüfung, ob eine
// Verknüpfung im Plan aufgeht. Getestet in tests/unit/plot-links.test.mjs.

const HEAD = 7;          // Länge der Pfeilspitze
const PORT_GAP = 9;      // Abstand zweier Pfeile an derselben Kartenseite
const PORT_EDGE = 8;     // Rand oben/unten, den kein Pfeil belegt
const CLEAR = 6;         // Abstand eines durchlaufenden Pfeils zu fremden Karten
const TRACK = 5;         // Abstand zweier Pfeile, die durch dieselbe Lücke laufen
const TRACKS = 3;        // so viele nebeneinander, danach weicht der nächste in eine andere Lücke aus
const ARC_MIN = 20;      // Ausladung des Bogens innerhalb einer Spalte
const ARC_MAX = 62;

const r1 = (n) => Math.round(n * 10) / 10;

// Verlauf einer Verknüpfung:
//   fwd  — Ziel steht rechts:  rechte Kante → linke Kante
//   back — Ziel steht links:   linke Kante → rechte Kante
//          (beide über fremde Spalten hinweg durch eine Lücke, _corridor)
//   down — Ziel direkt darunter in derselben Spalte: senkrecht
//   side — sonst dieselbe Spalte: Bogen rechts an den Karten vorbei
function _route(a, b, rects) {
  if (b.x >= a.x + a.w) return 'fwd';
  if (b.x + b.w <= a.x) return 'back';
  if (b.y < a.y + a.h) return 'side';
  for (const c of rects.values()) {
    if (c === a || c === b) continue;
    if (c.x < a.x + a.w && c.x + c.w > a.x && c.y >= a.y + a.h && c.y + c.h <= b.y) return 'side';
  }
  return 'down';
}

// Höhe, auf der ein Pfeil über dazwischenliegende Spalten läuft: die nächste freie
// Lücke zwischen deren Karten. null = nichts im Weg. Ohne den Umweg verschwände die
// Linie hinter einer fremden Karte und läse sich wie zwei Verknüpfungen. `used` sammelt
// die belegten Strecken: zwei Pfeile auf derselben Linie läsen sich wie einer.
function _corridor(a, b, y1, y2, rects, used) {
  const left = a.x < b.x ? a : b, right = left === a ? b : a;
  const between = [...rects.values()].filter(c => c.x >= left.x + left.w && c.x + c.w <= right.x);
  if (!between.length) return null;
  const x0 = Math.min(...between.map(c => c.x)), x1 = Math.max(...between.map(c => c.x + c.w));
  const free = (y) => between.every(c => y <= c.y - CLEAR || y >= c.y + c.h + CLEAR);
  const taken = (y) => used.some(u => u.x0 < x1 && x0 < u.x1 && Math.abs(u.y - y) < TRACK - 1);
  const cost = (y) => Math.abs(y1 - y) + Math.abs(y2 - y) + (taken(y) ? CLEAR * 100 : 0);
  const ys = [y1, y2, ...between.flatMap(c => Array.from({ length: TRACKS }, (_, i) => CLEAR + i * TRACK).flatMap(d => [c.y - d, c.y + c.h + d]))].filter(free);
  if (!ys.length) return null;
  const y = ys.reduce((best, c) => (cost(c) < cost(best) ? c : best));
  used.push({ x0, x1, y });
  return { y, x0, x1 };
}

function _head(x, y, dir) {
  const h = HEAD, w = HEAD * 0.6;
  if (dir === 'right') return `M${r1(x)} ${r1(y)}l${-h} ${-w}v${2 * w}z`;
  if (dir === 'left') return `M${r1(x)} ${r1(y)}l${h} ${-w}v${2 * w}z`;
  return `M${r1(x)} ${r1(y)}l${-w} ${-h}h${2 * w}z`;
}

/**
 * Pfeile zwischen den gezeichneten Karten.
 * @param {Map<number, {x:number,y:number,w:number,h:number}>} rects Beat-ID → Kartenfläche
 * @param {{id:number, from_beat_id:number, to_beat_id:number}[]} relations
 * @returns {{id:number, d:string, head:string, lx:number, ly:number}[]}
 */
export function computeLinkPaths(rects, relations) {
  const items = [];
  const downTaken = new Set();
  for (const rel of relations || []) {
    const a = rects.get(rel.from_beat_id), b = rects.get(rel.to_beat_id);
    if (!a || !b || a === b) continue;
    let route = _route(a, b, rects);
    // Zweite Verknüpfung desselben Nachbarpaars weicht zur Seite aus.
    const pair = `${rel.from_beat_id}:${rel.to_beat_id}`;
    if (route === 'down') { if (downTaken.has(pair)) route = 'side'; else downTaken.add(pair); }
    items.push({ rel, a, b, route });
  }

  // Anschlüsse: mehrere Pfeile an derselben Kartenseite verteilen sich über die
  // Höhe, sortiert nach der Lage des Gegenstücks (weniger Kreuzungen).
  const ports = new Map();
  const port = (beatId, side, rect, other, item, end) => {
    const key = `${beatId}:${side}`;
    if (!ports.has(key)) ports.set(key, { rect, list: [] });
    ports.get(key).list.push({ item, end, oy: other.y + other.h / 2 });
  };
  for (const it of items) {
    if (it.route === 'down') continue;
    port(it.rel.from_beat_id, it.route === 'back' ? 'l' : 'r', it.a, it.b, it, 'y1');
    port(it.rel.to_beat_id, it.route === 'fwd' ? 'l' : 'r', it.b, it.a, it, 'y2');
  }
  for (const { rect, list } of ports.values()) {
    list.sort((p, q) => (p.oy - q.oy) || (p.item.rel.id - q.item.rel.id));
    const room = Math.max(0, rect.h - 2 * PORT_EDGE);
    const gap = list.length > 1 ? Math.min(PORT_GAP, room / (list.length - 1)) : 0;
    const top = rect.y + rect.h / 2 - (gap * (list.length - 1)) / 2;
    list.forEach((p, i) => { p.item[p.end] = top + i * gap; });
  }

  // Kurze Strecken zuerst: sie liegen dicht an den Karten, lange laufen aussen herum.
  const used = [], corridors = new Map();
  const span = (it) => Math.abs(it.a.x - it.b.x);
  for (const it of items.filter(i => i.route === 'fwd' || i.route === 'back').sort((p, q) => span(p) - span(q))) {
    corridors.set(it.rel.id, _corridor(it.a, it.b, it.y1, it.y2, rects, used));
  }
  return items.map(({ rel, a, b, route, y1, y2 }) => {
    if (route === 'down') {
      const x = a.x + a.w / 2, from = a.y + a.h, to = b.y;
      return { id: rel.id, d: `M${r1(x)} ${r1(from)}V${r1(to - HEAD)}`, head: _head(x, to, 'down'),
        lx: r1(x), ly: r1((from + to) / 2) };
    }
    if (route === 'side') {
      const x1 = a.x + a.w, x2 = b.x + b.w;
      const cx = Math.max(x1, x2) + Math.min(ARC_MAX, ARC_MIN + Math.abs(y2 - y1) * 0.12) / 0.75;
      return { id: rel.id, d: `M${r1(x1)} ${r1(y1)}C${r1(cx)} ${r1(y1)} ${r1(cx)} ${r1(y2)} ${r1(x2 + HEAD)} ${r1(y2)}`,
        head: _head(x2, y2, 'left'), lx: r1(cx - (cx - Math.max(x1, x2)) / 4), ly: r1((y1 + y2) / 2) };
    }
    const s = route === 'fwd' ? 1 : -1;
    const x1 = route === 'fwd' ? a.x + a.w : a.x;
    const x2 = route === 'fwd' ? b.x : b.x + b.w;
    const head = _head(x2, y2, route === 'fwd' ? 'right' : 'left');
    const via = corridors.get(rel.id);
    if (via) {
      const near = s > 0 ? via.x0 : via.x1, far = s > 0 ? via.x1 : via.x0;
      const c1 = Math.abs(near - x1) / 2, c2 = Math.abs(x2 - far) / 2;
      return { id: rel.id, head, lx: r1((near + far) / 2), ly: r1(via.y),
        d: `M${r1(x1)} ${r1(y1)}C${r1(x1 + s * c1)} ${r1(y1)} ${r1(near - s * c1)} ${r1(via.y)} ${r1(near)} ${r1(via.y)}H${r1(far)}`
          + `C${r1(far + s * c2)} ${r1(via.y)} ${r1(x2 - s * c2)} ${r1(y2)} ${r1(x2 - s * HEAD)} ${r1(y2)}` };
    }
    const c = Math.max(24, Math.abs(x2 - x1) / 2);
    return { id: rel.id,
      d: `M${r1(x1)} ${r1(y1)}C${r1(x1 + s * c)} ${r1(y1)} ${r1(x2 - s * c)} ${r1(y2)} ${r1(x2 - s * HEAD)} ${r1(y2)}`,
      head, lx: r1((x1 + x2) / 2), ly: r1((y1 + y2) / 2) };
  });
}

// ── Geht die Verknüpfung im Plan auf? ───────────────────────────────────────
// Ursache → Wirkung je Typ. «zahlt ein auf» zeigt vom Payoff zurück aufs Setup,
// die Ursache ist dort das Ziel. «spiegelt» und «blockiert» sagen nichts über
// die Reihenfolge und werden nie als verdreht gemeldet.
const CAUSE_FIRST = new Set(['bereitet-vor', 'fuehrt-zu', 'motiviert']);

// Steht Beat a im Board nach Beat b? null = nicht vergleichbar. Vergleichbar ist
// nur, was die Board-Ordnung wirklich festlegt: Akte derselben Aktstruktur, im
// selben Akt nur Beats derselben Zelle (zwei Stränge laufen dort parallel).
function _isAfter(a, b, actById) {
  const aa = actById.get(a.act_id), ab = actById.get(b.act_id);
  if (!aa || !ab || (aa.thread_id ?? null) !== (ab.thread_id ?? null)) return null;
  if (aa.id !== ab.id) return aa.position > ab.position;
  if ((a.thread_id ?? null) !== (b.thread_id ?? null)) return null;
  return (a.sort_order - b.sort_order || a.id - b.id) > 0;
}

/**
 * Gründe, eine Verknüpfung zu prüfen: 'verworfen' (hängt an einem verworfenen
 * Beat), 'reihenfolge' (Wirkung steht vor ihrer Ursache).
 * @returns {string[]} leer = in Ordnung
 */
export function linkWarnings(rel, beatById, actById) {
  const a = beatById.get(rel.from_beat_id), b = beatById.get(rel.to_beat_id);
  if (!a || !b) return [];
  // Beide verworfen: der ganze Faden ist aus dem Plan, nichts zu tun.
  if (a.verworfen && b.verworfen) return [];
  const out = [];
  if (a.verworfen || b.verworfen) out.push('verworfen');
  const wrong = CAUSE_FIRST.has(rel.typ) ? _isAfter(a, b, actById)
    : rel.typ === 'zahlt-ein' ? _isAfter(b, a, actById) : null;
  if (wrong) out.push('reihenfolge');
  return out;
}

// Liegt das Ziel früher in der Handlung, ist die Quelle der Payoff.
const TYPES_BACK = ['zahlt-ein', 'spiegelt', 'blockiert'];
const TYPES_FWD = ['fuehrt-zu', 'bereitet-vor', 'motiviert', 'blockiert', 'spiegelt'];

/**
 * Typen fürs Menü einer neuen Verknüpfung a → b, die zur Reihenfolge passenden
 * zuerst. Nicht vergleichbare Beats gelten als «b folgt auf a». Es fällt keiner weg.
 */
export function orderLinkTypes(types, a, b, actById) {
  const first = a && b && _isAfter(a, b, actById) ? TYPES_BACK : TYPES_FWD;
  const rank = (t) => { const i = first.indexOf(t); return i < 0 ? first.length : i; };
  return [...types].sort((x, y) => rank(x) - rank(y));
}
