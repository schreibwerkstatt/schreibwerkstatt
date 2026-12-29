// Ausschnitt eines vis-network-Graphen: Zoom-Schritt und Einpassen unter dem
// Streifen, den `.graph-controls` (und beim Figurengraph die Kapitel-Kopfzeile)
// oben auf der Zeichenfläche belegt.
//
// `network` immer roh übergeben (`Alpine.raw`), wenn es am Karten-State hängt.

// Höhe des Streifens der Steuerung: 28 px Knopf + Innenabstand + Rand + Luft
// (components/graph-controls.css).
export const CONTROLS_STRIP = 46;

const EASING = 'easeInOutQuad';

// vis-network kennt keinen Zoom-Befehl, nur ein absolutes Ziel — der Schritt
// rechnet darum gegen die aktuelle Skala.
export function zoomNetwork(network, faktor) {
  if (!network) return;
  network.moveTo({ scale: network.getScale() * faktor, animation: { duration: 200, easingFunction: EASING } });
}

// Pure Geometrie: Netz-Ausdehnung + Fläche → Skala und Mittelpunkt (Netz-
// Koordinaten), sodass alles unterhalb von `top` liegt. 10 % Luft und höchstens
// Originalgrösse, wie vis' eigenes fit().
export function fitView({ range, boxW, boxH, top = 0 }) {
  const w = Math.max(1, range.right - range.left) * 1.1;
  const h = Math.max(1, range.bottom - range.top) * 1.1;
  const scale = Math.min(1, boxW / w, Math.max(1, boxH - top) / h);
  return {
    scale,
    position: {
      x: (range.left + range.right) / 2,
      y: (range.top + range.bottom) / 2 - top / 2 / scale,
    },
  };
}

// Alle `ids` ins Bild holen. Braucht ein gezeichnetes Netz (Bounding-Boxen).
export function fitNetwork(network, container, ids, { top = CONTROLS_STRIP, duration = 0 } = {}) {
  const boxes = ids.map(id => network.getBoundingBox(id)).filter(Boolean);
  if (!boxes.length || !container.clientWidth || !container.clientHeight) return;
  const range = {
    left: Math.min(...boxes.map(b => b.left)),
    right: Math.max(...boxes.map(b => b.right)),
    top: Math.min(...boxes.map(b => b.top)),
    bottom: Math.max(...boxes.map(b => b.bottom)),
  };
  network.moveTo({
    ...fitView({ range, boxW: container.clientWidth, boxH: container.clientHeight, top }),
    animation: duration ? { duration, easingFunction: EASING } : false,
  });
}
