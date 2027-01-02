// Sanftes Scrollen über weite Strecken: statt durch das halbe Buch zu rasen
// (Firefox kommt mit dem Zeichnen nicht nach), setzt der Sprung kurz vor dem Ziel
// an und gleitet nur das letzte Stück. Konsumenten: Share-Reader (Verzeichnis,
// Weiterlesen, Textstelle, Marker, Vorlesen, Nach oben) und Bucheditor
// (cards/book-editor/jump.js, dort mit Vorab-Layout der Abschnitte).

// Längste Gleitstrecke in Fensterhöhen.
export const GLIDE_SCREENS = 2;

// «Bewegung reduzieren»: einzige Stelle, die die Einstellung in JS liest (Gate:
// tests/unit/scroll-when-ready.test.mjs).
export const reducedMotion = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

// `behavior` für jeden weichen Scroll aus JS: ein ausgeschriebenes 'smooth' übergeht
// das CSS-`scroll-behavior`, auch den globalen Block für «Bewegung reduzieren».
export const scrollMotion = () => (reducedMotion() ? 'instant' : 'smooth');

// Wo das Gleiten nach `to` beginnt: an der jetzigen Lage oder näher am Ziel.
export function glideStart(from, to, screen) {
  const way = to - from;
  return to - Math.sign(way) * Math.min(Math.abs(way), GLIDE_SCREENS * screen);
}

// Nachführen: so lange, so viele stille Frames gelten als «steht», so oft neu ansetzen.
const FOLLOW_MS = 4000;
const STILL_FRAMES = 10;
const MAX_RETRIES = 6;
const NEAR_PX = 2;

let _follow = null;

function glideTo(to) {
  const start = glideStart(window.scrollY, to, window.innerHeight);
  if (Math.abs(start - window.scrollY) > 1) window.scrollTo({ top: start, behavior: 'instant' });
  window.scrollTo({ top: to, behavior: 'smooth' });
}

// Fenster zu einer Stelle bringen. `aim`: Funktion, die deren Lage im Dokument
// jetzt liefert (null = weg). Sie wird unterwegs neu gefragt: verschiebt sich das
// Layout (Leseschrift kommt an, ein Bild lädt), liegt das Ziel woanders, und Chromium
// und WebKit brechen das Gleiten dabei ab. Greift der Leser selbst ein, endet das.
export function glideWindowTo(aim) {
  _follow?.abort();
  _follow = null;
  // Aufs Dokument begrenzt: sonst schrumpfte die Strecke um den Überstand.
  const target = () => {
    const top = aim();
    if (top == null) return null;
    return Math.max(0, Math.min(top, document.documentElement.scrollHeight - window.innerHeight));
  };
  let to = target();
  if (to == null) return;
  if (reducedMotion()) { window.scrollTo({ top: to, behavior: 'instant' }); return; }
  glideTo(to);

  const ctrl = new AbortController();
  _follow = ctrl;
  for (const ev of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    window.addEventListener(ev, () => ctrl.abort(), { passive: true, capture: true, signal: ctrl.signal });
  }
  const until = performance.now() + FOLLOW_MS;
  let seen = to;
  let lastY = window.scrollY;
  let still = 0;
  let retries = 0;
  const step = () => {
    if (ctrl.signal.aborted) return;
    const now = target();
    if (now == null || performance.now() > until) { ctrl.abort(); return; }
    still = window.scrollY === lastY ? still + 1 : 0;
    lastY = window.scrollY;
    const settled = Math.abs(now - seen) <= 1; // Layout steht seit dem letzten Frame
    seen = now;
    const stands = still >= STILL_FRAMES;
    const there = Math.abs(window.scrollY - now) <= NEAR_PX;
    if (stands && there) { ctrl.abort(); return; }
    if (settled && (Math.abs(now - to) > NEAR_PX || stands)) {
      if (retries++ >= MAX_RETRIES) { ctrl.abort(); return; }
      to = now;
      still = 0;
      glideTo(to);
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
