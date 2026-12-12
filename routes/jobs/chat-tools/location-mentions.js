'use strict';
// Abschnitts-Fundstellen eines Schauplatzes per Namensscan (docs/chat-tools.md):
// die Komplettanalyse hält Orte nur je Kapitel fest (location_chapters); in einem
// Buch mit wenigen grossen Kapiteln heisst «kommt in Kapitel 2 vor» dann «irgendwo
// in 300 000 Zeichen». Gezählt wird zur Lesezeit wie bei den Figuren
// (lib/page-index.js#computeFigureMentions): Name, KI-Name und bestätigte Aliasse
// als ganzes Wort, Gross-/Kleinschreibung egal. Der FTS-Index liefert nur die
// Kandidaten; entschieden wird am Abschnittstext.
//
// Kein Speicher: ein Ort wird selten gefragt, und ein Index daneben müsste bei
// jedem Speichern und jeder Komplettanalyse mitgezogen werden.

const searchIndex = require('../../../lib/search');
const { htmlToPlainText } = require('../../../lib/html-text');
const { escapeRegex } = require('../../../lib/figure-name-patterns');
const { listPageBodies } = require('../../../db/book-chat/text');

const MIN_NAME_CHARS = 3;
const FTS_CAP = 2000;

/** Suchformen eines Orts: Name ohne Klammerzusatz, KI-Name, Aliasse — eindeutig, ≥ 3 Zeichen. Pure. */
function locationNamePatterns(loc, aliases = []) {
  const seen = new Set();
  const out = [];
  for (const raw of [loc?.name, loc?.ki_name, ...aliases]) {
    const n = String(raw || '').replace(/\s*\([^)]*\)\s*$/, '').replace(/\s+/g, ' ').trim();
    const key = n.toLowerCase();
    if (n.length < MIN_NAME_CHARS || seen.has(key)) continue;
    seen.add(key);
    out.push(n);
  }
  return out;
}

/** Ganzwort-Regex je Suchform (Gross-/Kleinschreibung egal). Pure. */
function mentionRegexes(patterns) {
  return patterns.map(p => (p instanceof RegExp ? p
    : new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(p)}(?![\\p{L}\\p{N}])`, 'giu')));
}

/** Zählt Nennungen der Muster (Suchformen oder Regexe aus `mentionRegexes`) in `text`. Pure. */
function countMentions(text, patterns) {
  let count = 0;
  for (const re of mentionRegexes(patterns)) count += (String(text).match(re) || []).length;
  return count;
}

// Abschnitte je Lesegang: Bodies eines Gangs fallen danach weg, statt dass bei einem
// häufigen Ortsnamen alle Kandidaten gleichzeitig im Speicher liegen.
const BODY_CHUNK = 200;

/** [{ page_id, page_name, count }] der Abschnitte, die den Ort nennen (ungeordnet). */
function locationMentions(bookId, loc, aliases = []) {
  const patterns = locationNamePatterns(loc, aliases);
  if (!patterns.length) return [];
  const candidates = new Set();
  for (const p of patterns) {
    for (const r of searchIndex.matchAll(p, { kinds: ['page'], bookId, cap: FTS_CAP }).rows) candidates.add(r.entity_id);
  }
  const regexes = mentionRegexes(patterns);
  const ids = [...candidates];
  const out = [];
  for (let i = 0; i < ids.length; i += BODY_CHUNK) {
    for (const row of listPageBodies(bookId, ids.slice(i, i + BODY_CHUNK))) {
      const count = countMentions(htmlToPlainText(row.body_html || ''), regexes);
      if (count > 0) out.push({ page_id: row.page_id, page_name: row.page_name, count });
    }
  }
  return out;
}

module.exports = { locationMentions, locationNamePatterns, countMentions };
