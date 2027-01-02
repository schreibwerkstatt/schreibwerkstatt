// Nutzungs-Events der Fensteraufteilung (`layout.action`, docs/usage-events.md):
// Seitenbaum aus/ein, F6, «kurz gross», Höhe des Leisten-Paars, mitgehender Chat.
// Das Paar selbst zählt als Werkzeug `pair` mit Dauer (features-usage.js#_rootPanels).
// Nicht im OTA-Editor-Bundle verwenden.
import { trackUsageEvent } from './usage-event.js';

// Griffe, die man mehrfach hintereinander drückt: eine Folge zählt einmal.
const BURST = new Set(['pane-cycle', 'stack-resize']);
const BURST_MS = 5000;
const _last = new Map();

/** `where`: Ort des Zooms (notebook | kapitel | plot | ideen | research), sonst weglassen. */
export function trackLayout(action, where = null, now = Date.now()) {
  if (BURST.has(action)) {
    const prev = _last.get(action);
    _last.set(action, now);
    if (prev != null && now - prev < BURST_MS) return;
  }
  trackUsageEvent('layout.action', where ? { action, where } : { action });
}
