// Braucht ein Text die Kappung samt «Ganzen Text anzeigen»? Gemessen statt nach
// Zeichen geschätzt: wie viele Zeilen ein Text füllt, hängt an Breite, Schrift
// und Absätzen. Gekappt wird erst, wenn mindestens drei Zeilen verschwinden,
// sonst deckt der Umschalter nichts Nennenswertes auf.
//
// Aufruf als Magic `$clampNeeded($height, long)` aus x-resize am INNEREN Element;
// die Kappung (.text-clamp, --clamp-lines) sitzt am äusseren. So ändert sie die
// gemessene Höhe nicht, und der Observer löst sich nicht selbst wieder aus.
const MIN_HIDDEN_LINES = 3;

export function clampNeeded(height, lineHeight, lines) {
  // Halbe Zeile Spiel gegen Rundung.
  return height > (lines + MIN_HIDDEN_LINES - 0.5) * lineHeight;
}

// Höhe 0 = ausgeblendet: bisherigen Stand behalten.
export function measureClamp(el, height, prev) {
  if (!height) return prev;
  const cs = getComputedStyle(el);
  const lineHeight = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2;
  return clampNeeded(height, lineHeight, parseFloat(cs.getPropertyValue('--clamp-lines')));
}
