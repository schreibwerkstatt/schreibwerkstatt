// Segmente des gestapelten Balkens mit Legende (Szenen-Wertung, Plot- und
// Ideen-Stufen, Bearbeitungsstand) für Buch-Übersicht und Kapitel-Dashboard.
// Pure. Markup: partials/tile-stacked-bar.html, Farben: book-overview/domain.css
// bzw. components/stage.css. Gegated: tests/unit/stacked-bar-single-place.test.mjs.
//
// Ein Segment: { key, n, label, segCls, keyCls }. Leere Segmente fallen weg.
import { WERTUNGEN } from '../book/szenen-stats.js';
import { statusLabelKey } from '../redaktion/status.js';

const own = (key, n, label, cls) => ({
  key, n, label, segCls: 'overview-stacked-seg--' + cls, keyCls: 'overview-stacked-key--' + cls,
});
const nonEmpty = (segs) => segs.filter(s => s.n > 0);

/** Szenen-Wertung ({ stark, mittel, schwach }). */
export function wertungSegments(counts, t) {
  return nonEmpty(WERTUNGEN.map(w => own(w, counts[w], t('overview.unit.' + w), w)));
}

/** Werkstatt-Stufen (components/stage.css) in der Reihenfolge von `stages`. */
export function stageSegments(counts, stages, labelPrefix, t) {
  return nonEmpty(stages.map(s => ({
    key: s, n: counts[s], label: t(labelPrefix + s),
    segCls: 'stage-fill stage--' + s, keyCls: 'stage--' + s,
  })));
}

/** Bearbeitungsstand (redaktion/status.js#statusDistribution): Farbe nach RANG
 *  in der Kette des Buchs, zuletzt die Abschnitte ohne Stufe. */
export function statusSegments(counts, chain, t) {
  return nonEmpty([
    ...(chain || []).map((s, rank) => own(s, counts[s], t(statusLabelKey(s)), 'status' + rank)),
    own('ohne', counts.ohne, t(statusLabelKey('none')), 'ohne'),
  ]);
}
