'use strict';
// Schweizer Rechtschreibung: ein Ort für «ß → ss» und die Regionen, die es verlangen.
// Konsumenten: Diktat (routes/stt.js), Finetune-Export (answer-lint), PDF-Zahlwörter
// (lib/pdf-render/layout.js), Komplettanalyse (routes/jobs/komplett/call.js),
// Buch- und Kapitel-Review (routes/jobs/review.js, routes/jobs/kapitel.js), über
// lib/swiss-spelling-book.js die fünf Chats und die Synonyme. Bewusst nicht das Lektorat:
// ein gemeldetes «ss → ß» würde zum Befund mit Original == Korrektur.

const SWISS_REGIONS = new Set(['CH', 'LI']);

function swissSpelling(text) {
  return String(text).replace(/ß/g, 'ss').replace(/ẞ/g, 'SS');
}

function isSwissRegion(region) {
  return SWISS_REGIONS.has(String(region || '').toUpperCase());
}

/** Alle Strings in einem JSON-Wert umschreiben; Objekte/Arrays in place, liefert den Wert.
 *  `skipKeys`: Objekt-Schlüssel, deren Teilbaum unverändert bleibt (z.B. `before` = Altwert
 *  eines Chat-Vorschlags, `url`) — dort steht kein Modelltext, sondern Bestand. */
function swissSpellingDeep(v, { skipKeys = null } = {}) {
  if (typeof v === 'string') return swissSpelling(v);
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) v[i] = swissSpellingDeep(v[i], { skipKeys });
  } else if (v && typeof v === 'object') {
    for (const k of Object.keys(v)) {
      if (skipKeys?.has(k)) continue;
      v[k] = swissSpellingDeep(v[k], { skipKeys });
    }
  }
  return v;
}

/** KI-Ausgabe zu einem Buch auf Schweizer Schreibung bringen? Nur bei deutschem Buch mit
 *  Schweizer Region UND Buchtext ohne ß: dann kann die Umschreibung nichts Wörtliches
 *  (Zitat, Name, Abschnittstitel) verfälschen. Schreibt die Autorin selbst ß, bleibt alles. */
function useSwissSpelling({ language, region, text }) {
  return String(language || '').toLowerCase().startsWith('de')
    && isSwissRegion(region)
    && !/[ßẞ]/.test(String(text || ''));
}

module.exports = { swissSpelling, isSwissRegion, swissSpellingDeep, useSwissSpelling };
