// Bucheinstellungen auf einem bestimmten Reiter öffnen — für Verweise aus
// anderen Karten („Klappentext pflegen unter Publikation"), die Palette und den
// Job-Queue-Sprung. Mechanik: cards/card-request.js.

import { openOrClaim } from '../../app/nav-intent.js';
import { openCardWith, CARD_REQUEST } from '../../cards/card-request.js';

export async function openBookSettingsTab(tab) {
  const app = window.__app;
  if (!app) return;
  await openCardWith(CARD_REQUEST.BOOK_SETTINGS_TAB, tab,
    () => openOrClaim(app, 'showBookSettingsCard', () => app.toggleBookSettingsCard?.()));
}
