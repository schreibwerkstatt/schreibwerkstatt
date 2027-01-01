// Schwebender Dock weicht beim Lesen aus: beim Runterscrollen bekommt er
// `.dock--away`, beim Hochscrollen sowie am Anfang und Ende des Scrollfelds
// verliert er es. Wirkung (nur schmale Viewports, nie mit `.dock--pinned` =
// Wiedergabe läuft) steht in css/components/floating-dock.css.
//
// Geteilt zwischen Notebook-Leseansicht und Share-Reader (pre-auth geladen):
// importfrei halten.

// Ab so viel Weg in eine Richtung gilt es als Scrollen, nicht als Zittern.
const MIN_TRAVEL_PX = 12;
const EDGE_PX = 8;

// Nächster Zustand aus der Scroll-Lage; `from` = Umkehrpunkt der Bewegung.
export function nextDockState({ away, from }, { top, max }) {
  const y = Math.min(Math.max(top, 0), Math.max(max, 0)); // ohne Gummiband (iOS)
  if (y <= EDGE_PX || y >= max - EDGE_PX) return { away: false, from: y };
  const travel = y - from;
  if (Math.abs(travel) >= MIN_TRAVEL_PX) return { away: travel > 0, from: y };
  // In die schon geltende Richtung wandert der Umkehrpunkt mit.
  return { away, from: away ? Math.max(from, y) : Math.min(from, y) };
}

// `getDock`: der Dock darf später entstehen oder ersetzt werden. `isTextScroller`
// benennt das Feld, in dem der Text scrollt — nur das zählt: die App scrollt beim
// Öffnen eines Abschnitts selbst das Fenster, das ist kein Lesen.
// Rückgabe `reset()`: neuer Text, Dock wieder da. Der erste Scroll danach setzt nur
// den Ausgangspunkt (Sprung zur gemerkten Lesestelle).
export function bindDockAutoHide(getDock, isTextScroller, { signal } = {}) {
  let from = null;
  window.addEventListener('scroll', (e) => {
    const box = e.target === document ? document.scrollingElement : e.target;
    const dock = getDock();
    if (!dock || !isTextScroller(box)) return;
    const next = nextDockState(
      { away: dock.classList.contains('dock--away'), from: from ?? box.scrollTop },
      { top: box.scrollTop, max: box.scrollHeight - box.clientHeight },
    );
    from = next.from;
    dock.classList.toggle('dock--away', next.away);
  }, { capture: true, passive: true, signal });
  return () => {
    from = null;
    getDock()?.classList.remove('dock--away');
  };
}
