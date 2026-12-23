'use strict';

const { escapeRegex } = require('../../../../lib/regex-escape');

// Lektorats-Sprache in Antworten erkennen. Ein Leser-Modell, das auf «Was
// passiert in X?» mit «bleibt aber reines Telling, eine kurze Szene würde …»
// antwortet, hat den Werkstatt-Ton gelernt statt des Inhalts. Die Sampler
// nehmen Lektorats- und Bewertungsfelder (`figure_scenes.kommentar`,
// `chapter_reviews`) gar nicht erst als Inhalt; dieser Filter ist das
// Schutznetz dahinter (finalize.js, Zähler `critiqueDropped`).
//
// Bewusst eng: Muster, die über einen *Text* urteilen («die Szene wirkt …»,
// «würde … stärker»), nicht über eine Figur («Er wirkt wie ein Fremder» ist
// Inhalt). Ergänzbar über `opts.critiquePatterns`: eine Liste wörtlicher
// Wendungen (keine Regex — der Body kommt von jedem Bucheditor, eine Regex
// daraus wäre ein ReDoS-Hebel), die zusätzlich zu DEFAULT_CRITIQUE_PATTERNS
// gelten, gross/klein egal.

const TEXT_NOUNS = '(?:Szene|Passage|Abschnitt|Kapitel|Dialog|Dialoge|Text|Beschreibung|Darstellung|Figurenzeichnung|Erzählung|Einstieg|Ende|Schluss|Absatz|scene|passage|section|chapter|dialogue|text|description|portrayal|opening|ending)';

const DEFAULT_CRITIQUE_PATTERNS = [
  // «würde … stärker/wirksamer/greifbarer»: der Verbesserungsvorschlag.
  '\\bwürden?\\b[^.!?]{0,80}\\b(?:stärker|wirksamer|greifbarer|eindringlicher|lebendiger|überzeugender|anschaulicher|plastischer|spannender|klarer|besser)\\b',
  // «bleibt aber» nur mit Urteil dahinter — «bleibt aber bei ihrer Familie» ist Inhalt.
  '\\bbleibt aber\\b[^.!?]{0,40}\\b(?:blass|vage|abstrakt|behauptet|oberflächlich|unklar|flach|schematisch|reines?|Telling|thesenhaft|distanziert|konturlos|ungenutzt|unterentwickelt|skizzenhaft)',
  `\\b(?:die|diese|der|das|dieser|dieses)\\s+${TEXT_NOUNS}\\b[^.!?]{0,60}\\bwirkt\\b`,
  `\\b${TEXT_NOUNS}\\s+wirkt\\s+wie\\b`,
  '\\breine[sn]?\\s+Telling\\b',
  '\\bshow(?:,)?\\s+(?:statt|vs\\.?|don\'?t)\\s+tell',
  '\\bFüllstoff\\b',
  '\\bthesenhaft\\b',
  '\\bSpannung\\s+(?:zu\\s+)?(?:erhöhen|steigern|aufbauen)\\b',
  '\\bVerbesserung(?:shinweis|svorschlag)?\\s*:',
  '\\bkönnte\\s+(?:man|der Autor|die Autorin)\\b',
  '\\b(?:Tempo|Spannungsbogen|Figurenentwicklung)\\b[^.!?]{0,40}\\b(?:fehlt|leidet|schwach|stockt|zu langsam)\\b',
  `\\b${TEXT_NOUNS}\\b[^.!?]{0,30}\\bstatisch\\b`,
  '\\b(?:Die|Diese)\\s+Szene\\s+(?:etabliert|dient|funktioniert|lebt|leidet|bleibt|trägt|überzeugt|krankt)\\b',
  '\\bnur\\s+zusammengefasst\\b',
  '\\bohne\\s+Bild\\s+erzählt\\b',
  '\\bkurze,?\\s+konkrete\\s+Szene\\b',
  // Englische Bücher
  '\\bwould\\s+(?:be\\s+)?(?:stronger|more effective|more vivid|more compelling|clearer)\\b',
  '\\b(?:pure|mere)\\s+telling\\b',
  '\\bfiller\\b',
  '\\bthe\\s+scene\\s+(?:establishes|serves|works|feels|suffers|drags)\\b',
  '\\bto\\s+(?:raise|increase|heighten)\\s+(?:the\\s+)?tension\\b',
];

const MAX_PATTERNS = 100;
const MAX_PATTERN_CHARS = 500;

// Prüft `critiquePatterns` aus dem Request-Body. → { ok, patterns }: ohne
// Angabe `patterns` undefined; leere Einträge fallen weg. Kein Array, ein
// Nicht-String, zu viele oder zu lange Einträge → ok: false.
function normalizeCritiquePatterns(input) {
  if (input === undefined || input === null) return { ok: true, patterns: undefined };
  if (!Array.isArray(input) || input.length > MAX_PATTERNS) return { ok: false };
  const out = [];
  for (const p of input) {
    if (typeof p !== 'string' || p.length >= MAX_PATTERN_CHARS) return { ok: false };
    const t = p.trim();
    if (t) out.push(t);
  }
  return { ok: true, patterns: out };
}

function makeCritiqueRegex(phrases) {
  const extra = Array.isArray(phrases) ? phrases.filter(p => typeof p === 'string' && p.trim()).map(p => escapeRegex(p.trim())) : [];
  return new RegExp([...DEFAULT_CRITIQUE_PATTERNS, ...extra].map(p => `(?:${p})`).join('|'), 'iu');
}

const DEFAULT_RE = makeCritiqueRegex();

function isCritique(text, re = DEFAULT_RE) {
  return re.test(String(text || ''));
}

module.exports = { DEFAULT_CRITIQUE_PATTERNS, makeCritiqueRegex, normalizeCritiquePatterns, isCritique };
