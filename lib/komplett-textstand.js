'use strict';
// Textstand je Abschnitt für den Delta-Lauf der Komplettanalyse — reine Rechenlogik.
// Datenbasis: db/komplett-page-state.js, Verdrahtung: routes/jobs/komplett/textstand.js.
//
// Im Zweifel gilt ein Abschnitt als geändert: ihn unnötig zu lesen kostet ein paar Cent,
// ihn zu übergehen liesse den Katalog still veralten.
const crypto = require('crypto');

/** Hash des Abschnittstexts ohne Leerraum-Unterschiede: neue Absätze oder ein doppeltes
 *  Leerzeichen ändern nichts, was im Katalog steht. Nie leer — '' ist der Marker
 *  «gelesen, aber nie vollständig ausgewertet». */
function textHash(text) {
  return crypto.createHash('sha256').update(String(text ?? '').replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 32);
}

/** Zeitstempel in ms, NaN ohne Stempel. */
function stampMs(stamp) {
  if (!stamp) return NaN;
  const s = String(stamp);
  // Alte Stempel «YYYY-MM-DD HH:MM:SS» sind UTC, Date.parse läse sie als Ortszeit.
  return Date.parse(/^\d{4}-\d\d-\d\d \d\d:\d\d(:\d\d(\.\d+)?)?$/.test(s) ? `${s.replace(' ', 'T')}Z` : s);
}

/**
 * Teilt die Abschnitte, die ein Lauf heute lesen würde, in geändert und unverändert.
 *
 * - `states` (Map page_id → text_hash) nicht leer → Hash-Vergleich (`basis: 'stand'`).
 *   Eine fehlende Zeile heisst dann «nie gelesen» (neuer Abschnitt, wieder
 *   aufgenommenes Kapitel); eine Zeile ohne heutigen Text landet in `removedIds`
 *   (Kapitel ausgeschlossen, Abschnitt geleert).
 * - Sonst entscheidet die Speicherzeit gegen `since`, den Start des letzten Laufs
 *   (`basis: 'zeit'`): der Übergang für Bücher, deren letzter Lauf keinen Stand schrieb.
 * - Ohne beides ist das Buch nie analysiert (`basis: 'none'`).
 */
function classifyTextState(pages, { states, since = null }) {
  const changed = [], unchanged = [];
  const removedIds = [];
  const basis = states?.size ? 'stand' : (since ? 'zeit' : 'none');
  const sinceMs = stampMs(since);
  for (const p of pages) {
    if (basis === 'stand') {
      const had = states.has(p.id);
      if (had && states.get(p.id) === textHash(p.text)) unchanged.push(p);
      else changed.push({ ...p, neu: !had });
    } else if (basis === 'zeit') {
      const at = stampMs(p.updated_at);
      if (at <= sinceMs) unchanged.push(p);
      else changed.push({ ...p, neu: false });
    } else changed.push({ ...p, neu: true });
  }
  if (basis === 'stand') {
    const now = new Set(pages.map(p => p.id));
    for (const id of states.keys()) if (!now.has(id)) removedIds.push(id);
  }
  return { basis, changed, unchanged, removedIds };
}

module.exports = { textHash, classifyTextState, stampMs };
