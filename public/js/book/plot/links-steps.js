// Plot-Werkstatt, Reiter «Verknüpfungen»: Anordnung der Beats innerhalb eines Akts
// nach Ursache und Folge. Jeder Akt zerfällt in so viele Schritte (Unterspalten), wie
// seine längste Ursachenkette lang ist; was wohin gehört, sagen allein die
// Verknüpfungen. Reine Rechnung, nichts gespeichert. Getestet in
// tests/unit/plot-links-steps.test.mjs.

/**
 * Ursache und Folge einer Verknüpfung. «zahlt ein auf» zeigt vom Payoff aufs Setup
 * und wird umgekehrt gelesen; «spiegelt» sagt nichts über Ursache und Folge.
 * @returns {[number, number]|null} [Ursache, Folge]
 */
export function causeEffect(rel) {
  if (rel.typ === 'spiegelt') return null;
  return rel.typ === 'zahlt-ein' ? [rel.to_beat_id, rel.from_beat_id] : [rel.from_beat_id, rel.to_beat_id];
}

/**
 * Schritt je Beat eines Akts (alle Stränge zusammen, damit die Schritte fluchten).
 * Eine Folge steht immer rechts ihrer Ursachen. Ein Beat ohne Ursache im Akt rückt
 * dicht vor seine früheste Folge; wirkt er erst in einem anderen Akt, ans Ende.
 * Beisst sich eine Kette in den Schwanz, zählt die Reihenfolge von `beats`.
 * @returns {{steps: Map<number, number>, count: number}}
 */
export function beatSteps(beats, relations) {
  const ids = new Set(beats.map(b => b.id));
  const next = new Map(beats.map(b => [b.id, []]));
  const leaves = new Set(); // hat eine Folge ausserhalb des Akts
  for (const r of relations || []) {
    const ce = causeEffect(r);
    if (!ce || !ids.has(ce[0]) || ce[0] === ce[1]) continue;
    if (ids.has(ce[1])) next.get(ce[0]).push(ce[1]);
    else leaves.add(ce[0]);
  }
  // Tiefensuche in Board-Reihenfolge; eine Kante zurück auf den offenen Pfad schlösse
  // einen Kreis und zählt nicht.
  const state = new Map(), order = [], effects = new Map(beats.map(b => [b.id, []]));
  const visit = (id) => {
    state.set(id, 'open');
    for (const n of next.get(id)) {
      if (state.get(n) === 'open') continue;
      effects.get(id).push(n);
      if (!state.has(n)) visit(n);
    }
    state.set(id, 'done');
    order.unshift(id);
  };
  for (const b of beats) if (!state.has(b.id)) visit(b.id);

  const steps = new Map(beats.map(b => [b.id, 0]));
  const caused = new Set();
  for (const id of order) {
    for (const n of effects.get(id)) { caused.add(n); steps.set(n, Math.max(steps.get(n), steps.get(id) + 1)); }
  }
  const count = Math.max(0, ...steps.values()) + 1;
  for (const id of ids) {
    if (caused.has(id)) continue;
    const eff = effects.get(id);
    if (eff.length) steps.set(id, Math.min(...eff.map(n => steps.get(n))) - 1);
    else if (leaves.has(id)) steps.set(id, count - 1);
  }
  return { steps, count };
}

/**
 * Plätze in einer Zelle (Akt × Strang), beide ab 1 wie im CSS-Grid. Eine Folge steht
 * möglichst auf der Höhe ihrer nächsten Ursache. Unverknüpfte Beats (`linked`) füllen
 * darunter alle Schritte in Board-Reihenfolge auf.
 * @returns {{beat: object, col: number, line: number}[]} in Lesereihenfolge (Tab-Folge)
 */
export function placeCell(beats, { steps, count }, relations, linked) {
  const own = beats.filter(b => linked.has(b.id)), rest = beats.filter(b => !linked.has(b.id));
  const causes = new Map(own.map(b => [b.id, []]));
  for (const r of relations || []) {
    const ce = causeEffect(r);
    if (ce && causes.has(ce[0]) && causes.has(ce[1]) && steps.get(ce[0]) < steps.get(ce[1])) causes.get(ce[1]).push(ce[0]);
  }
  const out = [], rowOf = new Map();
  let rows = 0;
  for (let s = 0; s < count; s++) {
    const want = (b) => {
      const near = causes.get(b.id).reduce((best, c) => (best == null || steps.get(c) > steps.get(best) ? c : best), null);
      return near == null ? Infinity : rowOf.get(near);
    };
    const taken = new Set();
    const list = own.filter(b => steps.get(b.id) === s).map(beat => ({ beat, want: want(beat) }));
    for (const { beat, want: w } of list.sort((p, q) => (p.want === q.want ? 0 : p.want - q.want))) {
      let row = Number.isFinite(w) ? w : 1;
      while (taken.has(row)) row++;
      taken.add(row);
      rowOf.set(beat.id, row);
      rows = Math.max(rows, row);
      out.push({ beat, col: s + 1, line: row });
    }
  }
  out.sort((p, q) => p.col - q.col || p.line - q.line);
  rest.forEach((beat, i) => out.push({ beat, col: (i % count) + 1, line: rows + 1 + Math.floor(i / count) }));
  return out;
}
