// Leisten und Seitenbaum enden im Fenster, auch ganz oben auf der Seite.
//
// Dort beginnen sie unter dem App-Kopf statt an ihrer Klebekante
// (`--sticky-top`). Um diesen Weg sind sie kürzer: `--aside-drop` bzw. `--tree-drop`,
// abgezogen vom Deckel in layout/aside-split.css bzw. layout/sidebar.css. Ohne ihn
// lägen das Eingabefeld des Chats und das Ende des Baums unter dem Fensterrand, bis
// der User scrollt.
//
// `--aside-drop` steht am Wrapper der Leisten (ohne Wrapper an der Leiste), nicht am Split. Why: sie vererbt sich,
// und am Split rechnete jeder Scroll-Frame die Stile eines langen Abschnitts neu.
// `--tree-drop` wird nicht vererbt (`@property`): ein Baum hat hunderte Zeilen.

/** Weg von der Klebekante bis zur Oberkante des Rahmens, nie negativ. */
export function asideDrop(frameTop, stickyTop) {
  return Math.max(0, Math.ceil(frameTop - (stickyTop || 0)));
}

// Rahmen (scrollt mit) → { name, target }: wo der Abzug steht.
const frames = new Map();
let frame = 0;
let observer = null;

function update() {
  cancelAnimationFrame(frame);
  frame = 0;
  // Erst alles lesen, dann schreiben.
  const todo = [];
  for (const [el, { name, target }] of frames) {
    if (!el.isConnected) { frames.delete(el); observer?.unobserve(el); continue; }
    if (!el.getClientRects().length) continue;
    const to = target();
    if (!to) continue;
    const drop = `${asideDrop(el.getBoundingClientRect().top, parseFloat(getComputedStyle(el).getPropertyValue('--sticky-top')))}px`;
    if (to.style.getPropertyValue(name) !== drop) todo.push([to, name, drop]);
  }
  for (const [to, name, drop] of todo) to.style.setProperty(name, drop);
}
const schedule = () => { frame ||= requestAnimationFrame(update); };

function track(el, name, target) {
  if (typeof ResizeObserver === 'undefined') return;
  if (!observer) {
    observer = new ResizeObserver(schedule);
    // Ein Hinweis über der Karte schiebt den Split, ohne ihn zu verändern.
    observer.observe(document.body);
    // Ohne Umweg über den nächsten Frame: `scroll` kommt ohnehin einmal je Bild, davor.
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
  }
  frames.set(el, { name, target });
  observer.observe(el);
  schedule();
}

/** Split anmelden (aus `x-aside-resize`, das jeder Split mit Leiste trägt). */
export function trackAsideDrop(split) {
  track(split, '--aside-drop', () => split.querySelector('[data-ablage-dock]')?.parentElement
    || split.querySelector('.aside-split-aside'));
}

/** Seitenbaum anmelden. Gemessen wird `layout`: der Baum selbst klebt. */
export function trackTreeDrop(layout, sidebar) {
  track(layout, '--tree-drop', () => sidebar);
}
