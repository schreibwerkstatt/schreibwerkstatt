'use strict';
// LaTeX-Dekodierung fuer den BibTeX-/RIS-Import (Teil von lib/bib-parse.js).
// Reine Funktionen, kein Zustand.

// ── LaTeX-Dekodierung ────────────────────────────────────────────────────────
// BibTeX-Werte tragen Umlaute und Sonderzeichen als Makros (`\"a`, `{\ss}`) und
// schuetzen Gross-Schreibung mit Klammern (`{DNA}`). Beides muss weg, bevor der
// Text in einer Spalte landet — sonst steht `M{\"u}ller` im Quellenverzeichnis.

const ACCENTS = {
  '`': { a: 'à', e: 'è', i: 'ì', o: 'ò', u: 'ù', n: 'ǹ', y: 'ỳ', A: 'À', E: 'È', I: 'Ì', O: 'Ò', U: 'Ù' },
  "'": { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', y: 'ý', c: 'ć', n: 'ń', s: 'ś', z: 'ź', A: 'Á', E: 'É', I: 'Í', O: 'Ó', U: 'Ú', Y: 'Ý', C: 'Ć', N: 'Ń', S: 'Ś', Z: 'Ź' },
  '"': { a: 'ä', e: 'ë', i: 'ï', o: 'ö', u: 'ü', y: 'ÿ', A: 'Ä', E: 'Ë', I: 'Ï', O: 'Ö', U: 'Ü', Y: 'Ÿ' },
  '^': { a: 'â', e: 'ê', i: 'î', o: 'ô', u: 'û', A: 'Â', E: 'Ê', I: 'Î', O: 'Ô', U: 'Û' },
  '~': { a: 'ã', n: 'ñ', o: 'õ', A: 'Ã', N: 'Ñ', O: 'Õ' },
  '=': { a: 'ā', e: 'ē', i: 'ī', o: 'ō', u: 'ū', A: 'Ā', E: 'Ē', I: 'Ī', O: 'Ō', U: 'Ū' },
  '.': { c: 'ċ', e: 'ė', z: 'ż', C: 'Ċ', E: 'Ė', Z: 'Ż' },
  c: { c: 'ç', s: 'ş', t: 'ţ', C: 'Ç', S: 'Ş', T: 'Ţ' },                                     // Cedille
  v: { c: 'č', s: 'š', z: 'ž', r: 'ř', e: 'ě', n: 'ň', d: 'ď', t: 'ť', C: 'Č', S: 'Š', Z: 'Ž', R: 'Ř', E: 'Ě', N: 'Ň' }, // Hacek
  u: { a: 'ă', g: 'ğ', A: 'Ă', G: 'Ğ' },                                                     // Breve
  r: { a: 'å', u: 'ů', A: 'Å', U: 'Ů' },                                                     // Ring
  H: { o: 'ő', u: 'ű', O: 'Ő', U: 'Ű' },                                                     // Doppelakut
  k: { a: 'ą', e: 'ę', A: 'Ą', E: 'Ę' },                                                     // Ogonek
};

// Eigenstaendige Zeichen-Makros. Reihenfolge zaehlt (`\oe` vor `\o`), der
// Negative-Lookahead verhindert zusaetzlich, dass `\o` in `\oe` trifft.
const LATEX_SYMBOLS = [
  ['ss', 'ß'], ['AE', 'Æ'], ['ae', 'æ'], ['OE', 'Œ'], ['oe', 'œ'],
  ['AA', 'Å'], ['aa', 'å'], ['O', 'Ø'], ['o', 'ø'], ['L', 'Ł'], ['l', 'ł'],
  ['DH', 'Ð'], ['dh', 'ð'], ['TH', 'Þ'], ['th', 'þ'], ['i', 'ı'], ['j', 'ȷ'],
  ['textendash', '–'], ['textemdash', '—'], ['dots', '…'], ['ldots', '…'],
];

const _ACCENT_SYMBOLS = '`\'"^~=.';
const _ACCENT_LETTERS = 'cvurHk';
const _RE_ACCENT_BRACED = new RegExp(`\\\\([${_ACCENT_SYMBOLS}]|[${_ACCENT_LETTERS}])\\s*\\{\\s*([a-zA-Z])\\s*\\}`, 'g');
const _RE_ACCENT_BARE = new RegExp(`\\\\([${_ACCENT_SYMBOLS}])\\s*([a-zA-Z])`, 'g');
const _RE_ACCENT_SPACED = new RegExp(`\\\\([${_ACCENT_LETTERS}])\\s+([a-zA-Z])`, 'g');

const _BABEL_UMLAUT = { a: 'ä', o: 'ö', u: 'ü', A: 'Ä', O: 'Ö', U: 'Ü' };

// Akzent auf punktlosem i/j (`{\'\i}`, `\'{\i}`, `\"\i`): muss VOR den
// Zeichen-Makros laufen, sonst wird `\i` zuerst zu „ı" und der Akzent findet
// keinen Buchstaben mehr.
const _RE_ACCENT_DOTLESS = new RegExp(
  `\\\\([${_ACCENT_SYMBOLS}]|[${_ACCENT_LETTERS}])\\s*(?:\\{\\s*\\\\([ij])\\s*\\}|\\\\([ij])(?![a-zA-Z]))`, 'g');

// Escapte Zeichen, die die spaeteren Schritte sonst umdeuten (Klammern werden
// gestrippt, `~` wird Leerzeichen, `\\` Zeilenumbruch): zuerst durch
// Platzhalter aus dem Private-Use-Bereich ersetzen, am Ende zurueck. Gegenstueck
// zu _bibText in public/js/sources/export.js — ein Export muss durch den Import
// wieder denselben Text ergeben.
const _PROTECT = [
  [/\\textbackslash(?![a-zA-Z])\s*(?:\{\})?/g, '\\'],
  [/\\textasciitilde(?![a-zA-Z])\s*(?:\{\})?/g, '~'],
  [/\\textasciicircum(?![a-zA-Z])\s*(?:\{\})?/g, '^'],
  [/\\&/g, '&'], [/\\%/g, '%'], [/\\\$/g, '$'], [/\\#/g, '#'], [/\\_/g, '_'],
  [/\\\{/g, '{'], [/\\\}/g, '}'],
];

function _applyAccent(cmd, letter) {
  return ACCENTS[cmd]?.[letter] ?? letter;
}

/**
 * LaTeX-Notation → Klartext. Loest Akzent-Makros und Zeichen-Makros auf, macht
 * escapte Interpunktion sichtbar (`\&` → `&`), wirft unbekannte Makros weg
 * (`\emph{Titel}` → `Titel`), entfernt Schutz-Klammern und normalisiert
 * Whitespace. Fuer URL/DOI/ISBN NICHT verwenden — dort wuerde `~`/`--`/`_`
 * den Wert veraendern; dafuer ist `plainValue` zustaendig.
 */
function decodeLatex(raw) {
  let s = String(raw ?? '');
  if (!s) return '';
  const kept = [];
  for (const [re, ch] of _PROTECT) {
    s = s.replace(re, () => { kept.push(ch); return `\uE000${kept.length - 1}\uE001`; });
  }
  s = s.replace(_RE_ACCENT_DOTLESS, (_, c, l1, l2) => _applyAccent(c, l1 || l2));
  for (const [name, ch] of LATEX_SYMBOLS) {
    s = s.replace(new RegExp(`\\\\${name}(?![a-zA-Z])`, 'g'), ch);
  }
  s = s.replace(_RE_ACCENT_BRACED, (_, c, l) => _applyAccent(c, l));
  s = s.replace(_RE_ACCENT_BARE, (_, c, l) => _applyAccent(c, l));
  s = s.replace(_RE_ACCENT_SPACED, (_, c, l) => _applyAccent(c, l));
  // babel-german-Kurzform `M"uller`, `Stra"se`. Nur nach einem Buchstaben:
  // ein woertliches `"Over…"` im Titel bleibt so unangetastet.
  s = s.replace(/(?<=[A-Za-zÄÖÜäöüß])"([aouAOU])/g, (_, l) => _BABEL_UMLAUT[l]);
  s = s.replace(/(?<=[A-Za-zÄÖÜäöüß])"s(?=[A-Za-zäöü]|\b)/g, 'ß');
  s = s.replace(/---/g, '—').replace(/--/g, '–');
  s = s.replace(/\\\\/g, ' ').replace(/~/g, ' ');
  s = s.replace(/\\[a-zA-Z]+\s*/g, '');   // uebrige Makros: Name weg, Argument bleibt
  s = s.replace(/[{}]/g, '');
  s = s.replace(/\uE000(\d+)\uE001/g, (_, i) => kept[Number(i)] ?? '');
  return s.replace(/\s+/g, ' ').trim();
}

/** Wert ohne LaTeX-Interpretation: nur Klammern weg + Whitespace normalisiert.
 *  Fuer Felder, in denen `~`, `--` und `_` bedeutungstragend sind (URL, DOI). */
function plainValue(raw) {
  const s = String(raw ?? '').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
  return s || null;
}

module.exports = { decodeLatex, plainValue };
