// Stand dieser Verlaufseintrag schon einmal auf dem Bildschirm? Zurück/Vorwärts
// und Neuladen treffen einen markierten Eintrag, ein Hash-Link (`location.hash =
// …`) legt einen frischen ohne Marke an. `popstate`/`hashchange` allein trennen
// das nicht, sie feuern bei beidem.
export const VISITED = Object.freeze({ visited: true });

export function isVisited() { return !!globalThis.history?.state?.visited; }

export function markVisited() {
  if (!isVisited()) history.replaceState(VISITED, '', location.hash || location.pathname + location.search);
}
