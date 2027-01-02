// Sprung zu einer Stelle im Bucheditor-Stream: sanftes Gleiten, das nicht
// ruckelt und am Ziel ankommt. Ziel ist ein Abschnitt (outline.js#scrollToBlock)
// oder ein Suchtreffer (find.js#_selectMatch).
//
// Ein noch nie gezeigter Abschnitt trägt nur eine Schätzhöhe
// (`content-visibility`, book-editor-render.css). Glitte der Browser über solche
// Abschnitte, bekäme jeder unterwegs seine echte Höhe: das Layout kostet mitten
// in der Bewegung Bilder, und das vorab berechnete Ziel liegt danach falsch. Darum
// stehen die Höhen rund um das Ziel fest, BEVOR es losgeht, und ein weiter Sprung
// setzt erst kurz vor dem Ziel an. Alles bis zum Start des Gleitens läuft in einem
// Zug, gemalt wird nur das Ergebnis.
//
// Kommentar-Stellen: editor/comment-scroll.js.

import { scrollParent } from '../../utils/scroll-parent.js';
import { GLIDE_SCREENS, glideStart, reducedMotion } from '../../utils/glide.js';
import { revealDelta, revealRange } from '../../editor/shared/text-find.js';

// So weit über die Strecke hinaus stehen die Höhen fest. Chromium rendert gut
// 3000 px voraus; weniger Rand liesse doch noch Abschnitte unterwegs wachsen.
const MARGIN_PX = 4000;

const READY = 'data-jump-ready'; // book-editor-render.css: Zeile wird gerendert

// Zeilen ab `row` in eine Richtung rendern, bis `need` Pixel feststehen. In
// wachsenden Schüben: jedes Messen erzwingt ein Layout.
function readyRows(row, dir, need, out) {
  let cur = row;
  for (let batch = 2; cur && need > 0; batch *= 2) {
    const chunk = [];
    while (cur && chunk.length < batch) {
      // Ausgeblendete Zeilen (Kapitelwahl) haben keine Höhe.
      if (cur.matches('.book-editor-row') && cur.style.display !== 'none') chunk.push(cur);
      cur = cur[dir];
    }
    for (const r of chunk) { r.setAttribute(READY, ''); out.add(r); }
    for (const r of chunk) need -= r.offsetHeight;
  }
}

// Erste sichtbare Abschnittszeile samt Lage: daran hängt, was der User gerade
// liest. Kapitelzeilen kleben und taugen nicht als Mass.
function topRow(stream, edge) {
  for (const r of stream.querySelectorAll('.book-editor-row:not(.book-editor-row--chapter)')) {
    const b = r.getBoundingClientRect();
    if (b.height && b.bottom > edge) return { row: r, top: b.top };
  }
  return null;
}

// `target`: Element oder Range. `scroll(behavior)` bringt das Ziel an seinen Platz
// im Bild und wird zweimal gerufen: 'instant' zum Ausmessen, 'smooth' zum Gleiten.
function glide(target, scroll) {
  const host = target.startContainer || target;
  const row = (host.nodeType === 3 ? host.parentElement : host).closest('.book-editor-row');
  const stream = row?.parentElement;
  // Ohne Box (Kapitelwahl blendet die Zeile aus) gibt es nichts anzusteuern.
  if (!stream || !row.getClientRects().length) { scroll('instant'); return; }
  const box = scrollParent(row) || document.scrollingElement;
  const by = (d) => box.scrollBy({ top: d, behavior: 'instant' });
  const edge = box === document.scrollingElement ? 0 : box.getBoundingClientRect().top;

  const seen = topRow(stream, edge);
  const ready = new Set();
  readyRows(row, 'nextElementSibling', 1, ready);
  // Das Ziel kann tief in einer langen Zeile liegen: gezählt wird ab ihm, nicht
  // ab der Zeile.
  const need = (GLIDE_SCREENS + 1) * box.clientHeight + MARGIN_PX;
  const at = target.getBoundingClientRect().top;
  const r = row.getBoundingClientRect();
  readyRows(row.nextElementSibling, 'nextElementSibling', need - (r.bottom - at), ready);
  readyRows(row.previousElementSibling, 'previousElementSibling', need - (at - r.top), ready);
  // Zeilen des vorigen Sprungs wieder freigeben; ihre Höhe merkt sich der Browser.
  for (const old of stream.querySelectorAll(`[${READY}]`)) if (!ready.has(old)) old.removeAttribute(READY);
  // Über dem Bild Gewachsenes ausgleichen: das Gelesene bleibt, wo es war.
  if (seen) by(seen.row.getBoundingClientRect().top - seen.top);

  const from = box.scrollTop;
  scroll('instant');
  if (reducedMotion()) return;
  by(glideStart(from, box.scrollTop, box.clientHeight) - box.scrollTop);
  scroll('smooth');
}

export function glideToSection(el) {
  glide(el, (behavior) => el.scrollIntoView({ block: 'start', behavior }));
}

// Suchtreffer: in die Mitte, ausser er steht schon im Bild.
export function glideToMatch(range) {
  const opts = { marginRatio: 0 };
  if (!revealDelta(range, opts)) return;
  glide(range, (behavior) => revealRange(range, { ...opts, behavior }));
}
