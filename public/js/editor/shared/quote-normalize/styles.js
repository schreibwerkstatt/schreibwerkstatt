// Quote-Styles je Buch-Locale + die Zeichenklassen, die Klassifikation und
// Walk gemeinsam benutzen.

// Als Escape, nicht als Literal — ein unsichtbares NBSP in der Quelle
// überlebt Copy-Paste und Editor-Trimming nicht zuverlässig.
const NB = '\u00a0';

const STYLES = {
  // Schweiz / Liechtenstein: Guillemets aussen, Single-Guillemets innen
  'de-CH': { ldquo: '«', rdquo: '»', lsquo: '‹', rsquo: '›', apostrophe: '’' },
  'de-LI': { ldquo: '«', rdquo: '»', lsquo: '‹', rsquo: '›', apostrophe: '’' },
  // Deutschland / Österreich: „…“ aussen, ‚…‘ innen
  'de-DE': { ldquo: '„', rdquo: '“', lsquo: '‚', rsquo: '‘', apostrophe: '’' },
  'de-AT': { ldquo: '„', rdquo: '“', lsquo: '‚', rsquo: '‘', apostrophe: '’' },
  // English modern (en-US: Chicago/AP/MLA; en-GB: Oxford 2014+/Cambridge/Guardian/
  // BBC): outer double curly, inner single curly. Apostroph U+2019.
  'en':    { ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', apostrophe: '’', lang: 'en' },
  'en-US': { ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', apostrophe: '’', lang: 'en' },
  'en-GB': { ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', apostrophe: '’', lang: 'en' },
  // Französisch: « … », ‹ … ›  (NBSP U+00A0 innen — schmal-fest, kein Umbruch)
  'fr':    { ldquo: '«'+NB, rdquo: NB+'»', lsquo: '‹'+NB, rsquo: NB+'›', apostrophe: '’' },
  // Italienisch (Italien): «…» aussen, “…” innen
  'it-IT': { ldquo: '«', rdquo: '»', lsquo: '“', rsquo: '”', apostrophe: '’' },
  // Deutsche Verlagsnorm mit Guillemets, Spitzen nach innen: »…«, ›…‹. Keine
  // Region — nur erreichbar über die Stil-Erkennung (detectQuoteStyle).
  'de-chevron': { ldquo: '»', rdquo: '«', lsquo: '›', rsquo: '‹', apostrophe: '’' },
};

const DEFAULT_STYLE = STYLES['de-CH'];

export function resolveQuoteStyle(language, region) {
  const l = (language || '').toLowerCase();
  const r = (region || '').toUpperCase();
  if (l && r) {
    const tag = `${l}-${r}`;
    if (STYLES[tag]) return STYLES[tag];
  }
  if (l && STYLES[l]) return STYLES[l];
  if (l === 'it') return STYLES['it-IT'];
  return DEFAULT_STYLE;
}

// ── Buch-Stil erkennen ──────────────────────────────────────────────────────
// Hält ein deutscher Text einen Stil durch, gilt der — nicht der der Region.
// Sonst schriebe jede Lektorat-Übernahme oder jeder Chat-Vorschlag die
// Anführungszeichen des ganzen Abschnitts auf den Regionsstil um (»…« → „…“),
// obwohl das Lektorat den durchgehaltenen Stil des Buchs als Norm prüft.
// Gezählt werden nur eindeutige Öffner der Doppel-Ebene: einfache Glyphen
// kollidieren mit dem Apostroph, gerade `"` tragen keinen Stil.
const GERMAN_FAMILY = new Map([
  [STYLES['de-CH'], 'de-CH'], [STYLES['de-LI'], 'de-CH'],
  [STYLES['de-DE'], 'de-DE'], [STYLES['de-AT'], 'de-DE'],
  [STYLES['de-chevron'], 'de-chevron'],
]);
const OPENER_PREV = /[\s\u00a0([{\-–—/]/;
const OPENER_NEXT = /[\p{L}\p{N}…]/u;
// Mindestzahl Öffner und Anteil des stärksten Stils: ein einzelnes Zitat oder
// ein Patt ist keine Entscheidung des Autors.
const DETECT_MIN = 2;
const DETECT_SHARE = 0.6;

/** Stil, den `text` durchhält, sonst `fallback` (Stil der Buch-Region).
 *  Nur für deutsche Stile; `text` trennt Absätze durch `\n`. */
export function detectQuoteStyle(text, fallback) {
  const own = GERMAN_FAMILY.get(fallback);
  if (!own || !text) return fallback;
  const counts = { 'de-DE': 0, 'de-CH': 0, 'de-chevron': 0 };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '„') { counts['de-DE']++; continue; }
    if (c !== '«' && c !== '»') continue;
    const prev = i > 0 ? text[i - 1] : ' ';
    const next = text[i + 1] || '';
    if (!OPENER_PREV.test(prev) || !OPENER_NEXT.test(next)) continue;
    counts[c === '«' ? 'de-CH' : 'de-chevron']++;
  }
  const total = counts['de-DE'] + counts['de-CH'] + counts['de-chevron'];
  if (total < DETECT_MIN) return fallback;
  const [best, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  if (n / total < DETECT_SHARE || best === own) return fallback;
  return STYLES[best];
}

export function isEnglish(style) {
  return !!(style && style.lang === 'en');
}

// Regulärer Space + NBSP zählen als Innen-Abstand.
export const SPACES = new Set([' ', NB]);

export const LETTER_DIGIT = /[\p{L}\p{N}]/u;

// Satzende — steht innerhalb der Rede direkt vor dem Schliesser (`Wohnung?»`).
export const END_PUNCT = /[.!?…]/;
// Darf einem Schliesser folgen (`»,` `».` `»)`).
export const CLOSE_PUNCT = /[,.;:!?)\]}»›”’]/;
// Darf einem Öffner vorangehen (Klammer, Gedankenstrich, anderes offenes Quote).
export const OPEN_PUNCT = /[([{\-–—/«„“‹‚‘]/;
// Redeeinleitung vor dem Öffner (`sagte: «` / `so, «`).
export const INTRO_PUNCT = /[,:;]/;

const DOUBLE_GLYPHS = new Set(['"', '„', '“', '”', '«', '»']);
const SINGLE_GLYPHS = new Set(["'", '‚', '‘', '’', '‹', '›']);

export function isDoubleQuote(c) { return DOUBLE_GLYPHS.has(c); }
export function isSingleQuote(c) { return SINGLE_GLYPHS.has(c); }
export function isQuoteGlyph(c) { return DOUBLE_GLYPHS.has(c) || SINGLE_GLYPHS.has(c); }

export { STYLES, DEFAULT_STYLE };
