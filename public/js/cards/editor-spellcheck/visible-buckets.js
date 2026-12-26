// Highlight-Töpfe des Notebook- und Focus-Editors: gleiche Schnittstelle wie
// categories.js#createHighlightBuckets, registriert wird aber nur, was im
// sichtbaren Band steht (editor/shared/visible-marks.js, dort die Begründung).
// Liegt im OTA-Bundle der nativen Clients.

import { createHighlightBuckets } from './categories.js';
import { createVisibleMarks } from '../../editor/shared/visible-marks.js';

export function createVisibleBuckets(root) {
  const buckets = createHighlightBuckets();
  const band = createVisibleMarks(root, buckets);
  return {
    ensure: () => buckets.ensure(),
    add(category, range) { band.addAll([[category, range]]); },
    remove(category, range) { band.remove(range); },
    clear() { band.clear(); buckets.clear(); },
  };
}

// Standard des Controllers, wenn der Aufrufer keine `highlights` übergibt — so
// bauen ihn die nativen Schalen. Die Kosten je Taste entstehen in Chromium
// (Android-WebView); in WebKit (Mac-Client) sind sie nicht gemessen, dort bleiben
// alle Befunde registriert. Der Bucheditor prüft nur den aktiven Abschnitt.
export function createDefaultBuckets(root, editorKind) {
  const chromium = /\bChrome\//.test(navigator.userAgent);
  return chromium && editorKind !== 'book' ? createVisibleBuckets(root) : createHighlightBuckets();
}
