'use strict';
// Mindestinhalt einer Extraktions-Antwort: ab MIN_CONTENT_CHARS Text muss das Modell
// wenigstens einen Eintrag liefern, ab RELATIVE_FROM_CHARS einen je CHARS_PER_ENTRY Zeichen
// (höchstens MAX_REQUIRED) — gezählt über Figuren, Orte, Szenen und Fakten zusammen. Fast nichts auf so viel Text ist
// keine Aussage über das Buch, sondern eine gescheiterte Antwort (Modell hat den Text nicht
// gelesen, Leer-JSON, stilles Ausweichen; Qwen4 im Modellvergleich: «1 Figur, sonst leer» auf
// ~200K Zeichen); sie würde sonst als «Buch ohne Figuren/Orte» gecacht und den Bestand beim
// Speichern leeren.
// Kalibrierung (Prod, Claude, 3 Bücher, 34K–224K Zeichen): 8–46 Einträge je 10K Zeichen.
// Die Schwelle (0,33 je 10K) liegt eine Grössenordnung darunter, weil lokale Schemas die
// Listen deckeln (maxItems) und ein Lauf mit kargem Ergebnis kein Fehlalarm sein darf —
// ein Fehlalarm kostet lokal einen Extraktions-Pass von bis zu 30 Minuten. Der relative Teil
// greift erst ab RELATIVE_FROM_CHARS: einzelne Kapitel-Chunks liegen meist darunter, und ein
// kurzes, figurenarmes Kapitel ist dort plausibler als ein ganzes Buch mit einer Figur.
// Bewusst die Summe, nicht «keine Figuren»: Sachbuch, Blog und Lyrik haben legitim keine
// Figuren, aber Orte oder Fakten.
// Konsumenten: Single-Pass (../extraktion.js, Abbruch) und Multi-Pass je Chunk
// (./multi-pass.js, Teilfehler wie eine Truncation).
const { i18nError } = require('../../../shared');

const MIN_CONTENT_CHARS = 20000;
const RELATIVE_FROM_CHARS = 100000;
const CHARS_PER_ENTRY = 30000;
const MAX_REQUIRED = 10;
const CORE_FIELDS = ['figuren', 'orte', 'szenen', 'fakten'];

function coreCount(res) {
  return CORE_FIELDS.reduce((s, k) => s + (Array.isArray(res?.[k]) ? res[k].length : 0), 0);
}

/** Mindestzahl Einträge für `textChars` Zeichen Text (0 = keine Prüfung). */
function requiredEntries(textChars) {
  if (textChars < MIN_CONTENT_CHARS) return 0;
  if (textChars < RELATIVE_FROM_CHARS) return 1;
  return Math.min(MAX_REQUIRED, Math.max(1, Math.ceil(textChars / CHARS_PER_ENTRY)));
}

/** Wirft job.error.extractNearlyEmpty, wenn `res` für `textChars` Text zu wenig enthält. */
function assertMinContent(res, textChars, label) {
  const min = requiredEntries(textChars);
  const n = coreCount(res);
  if (min && n < min) {
    throw i18nError('job.error.extractNearlyEmpty', { label, chars: textChars, count: n, min });
  }
  return res;
}

module.exports = { assertMinContent, requiredEntries, MIN_CONTENT_CHARS, RELATIVE_FROM_CHARS, CHARS_PER_ENTRY, MAX_REQUIRED };
