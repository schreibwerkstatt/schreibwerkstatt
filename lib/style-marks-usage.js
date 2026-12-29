'use strict';
// Nutzungs-Event `stylemarks.settings` (docs/usage-events.md): eine Änderung
// der Stilmarkierungen des Notebook-Editors, global (Benutzereinstellungen,
// routes/usersettings.js) oder je Buch (Schreibhilfen, routes/mybooks.js).
// Verglichen werden die normalisierten Stände davor und danach; gemeldet wird
// der Stand danach, nur wenn sich etwas geändert hat.
const { recordUsageEvent } = require('./usage-events');

const KINDS = ['filler', 'weak', 'long', 'repeat'];
const yn = (b) => (b ? 'yes' : 'no');

/**
 * @param {object} p
 * @param {string} p.userEmail
 * @param {number|null} p.bookId  null = globale Einstellung
 * @param {object|undefined} p.before  normalisierte Prefs; beim Buch `undefined` = wie global
 * @param {object|undefined} p.after
 * @param {object} [p.global]  globale Prefs: Vergleichsbasis der Schwellen, wenn das
 *                             Buch vorher «wie global» war (`before` undefined)
 * @returns {boolean} ob ein Event geschrieben wurde
 */
function trackStyleMarksChange({ userEmail, bookId = null, before, after, global }) {
  if (JSON.stringify(before ?? null) === JSON.stringify(after ?? null)) return false;
  const meta = { scope: bookId ? 'book' : 'all' };
  if (!after) {
    meta.reset = 'yes';
  } else {
    meta.enabled = yn(after.enabled === true);
    for (const k of KINDS) meta[k] = yn(after.cats?.[k] !== false);
    const base = before || global;
    meta.thresholds = yn(!!base && (base.sentenceMax !== after.sentenceMax || base.repWindow !== after.repWindow
      || !!base.skipDialog !== !!after.skipDialog));
  }
  return recordUsageEvent({ userEmail, event: 'stylemarks.settings', bookId, meta });
}

/** Nutzungs-Event `stylemarks.section`: Prüfung in einem Abschnitt aus- oder
 *  wieder eingeblendet (routes/mybooks.js). */
function trackSectionHidden({ userEmail, bookId, kind, hidden }) {
  return recordUsageEvent({ userEmail, event: 'stylemarks.section', bookId, meta: { action: hidden ? 'hide' : 'show', kind } });
}

module.exports = { trackStyleMarksChange, trackSectionHidden };
