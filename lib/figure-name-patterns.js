'use strict';
// Namensmuster einer Figur für Erwähnungs-Zählung und Kandidatensuche: Vollname und
// Kurzname (Gewicht 1), weitere Ruf-/Spitznamen aus der Analyse (figures.weitere_namen,
// Gewicht 1, nur ganz), vom Autor bestätigte Aliasse (figure_aliases: alter Name nach
// Umbenennen oder Zusammenführen, Gewicht 1, nur ganz) und die Einzel-Tokens
// mehrteiliger Namen (Gewicht 0.5).
// Konsumenten: lib/page-index.js (Erwähnungs-Index, re-exportiert als
// buildFigureNamePatterns), Alters-Analyse, Idiolekt, Schul-/Berufsweg-Vorschlag.
//
// Dazu die Klammerung, mit der ein Name im Text als Treffer gilt (NAME_BEFORE/
// NAME_AFTER): umlaut-sichere Wortgrenze davor, dahinter optional die Genitiv-/
// Possessivendung («Annas», «Anna's», «Hans'») und dann die Wortgrenze. Eine Regel
// für Erwähnungs-Index, Alters-Scan, die Figuren-Erkennung des Abschnitts-Chats, das
// Sprecher-Umfeld von get_dialogue und den Erzähltext des Idiolekts (nameMatcher);
// dazu isNameCased (Treffer beginnt gross). Absenderzeilen eines Verlaufs prüft
// senderMatcher (ganzes Wort, ohne Gross/Klein). ß und ss sind dieselbe Schreibung
// (text-search#nameSource), auch beim Entdoppeln der Muster (_formKey).

// Namensteile (Anreden/Titel/Partikel, Mindestlänge, Funktionswörter): eine Regel
// mit der Figuren-Verlinkung des Notebook-Editors, public/js/shared/figure-name-parts.js.
const { FIGURE_TOKEN_BLOCKLIST, figureNameParts } = require('../public/js/shared/figure-name-parts.js');

// Umschreibungen statt Namen («Kellnerin im Rumpel») und Rollen als Rufname («Mami»).
const { isDescribedFigure, isRoleName, isRealRufname } = require('../public/js/shared/figure-described.js');

const { escapeRegex } = require('./regex-escape');
const { GENITIVE, nameSource, wordRegex } = require('./text-search');
const { foldSharpS } = require('../public/js/shared/fold-sharp-s.js');
const { parseJsonCol } = require('./json-col');

const _formKey = (s) => foldSharpS(s.toLowerCase());

function _weitereNamen(raw) {
  let arr = raw;
  if (typeof raw === 'string') { arr = parseJsonCol(raw); }
  return Array.isArray(arr) ? arr.filter(n => typeof n === 'string' && n.trim().length >= 2) : [];
}

/** Muster einer Figur. Zwei Zusätze am Eintrag:
 *  `nurAbsender`: Rufname einer umschriebenen Figur («Kellnerin», «Mama» für «Lillis
 *    Mutter»). Im Fliesstext meint er meist jemand anderen; nur die Absenderzeile eines
 *    Verlaufs (senderMatcher) kennt ihn. Ausgenommen ein echter Name (isRealRufname).
 *  `rolle`: Rufname, der eine Rolle ist («Mami» für Gisela). Der Erwähnungs-Index zählt
 *    ihn nur in den Kapiteln der Figur.
 *  `namenlos`: figures.namenlos (1/0/null). Umschriebene Figuren werden nie zerlegt.
 *
 *  Zerlegt einen Vollnamen in matching-taugliche Tokens.
 *  Vollname ist immer ein Muster (Gewicht 1.0). Die Namensteile aus
 *  figureNameParts (ab 3 Zeichen, keine Anrede/Partikel, kein Funktionswort)
 *  werden zusätzlich mit Gewicht 0.5 gematcht. */
function buildFigureNamePatterns(fullName, kurzname, weitereNamen = null, aliases = null, namenlos = null) {
  const described = isDescribedFigure({ name: fullName, namenlos });
  const patterns = [];
  const seen = new Set();
  const add = (s, weight, extra = null) => {
    const t = (s || '').trim();
    if (!t || seen.has(_formKey(t))) return;
    seen.add(_formKey(t));
    patterns.push({ text: t, weight, ...extra });
  };

  const rufname = (n) => add(n, 1.0, described && !isRealRufname(n, namenlos) ? { nurAbsender: true } : (isRoleName(n) ? { rolle: true } : null));

  add(fullName, 1.0);
  // Aliasse: Namen, unter denen der Autor die Figur bestätigt hat — wie ein Rufname. Vor den
  // Rufnamen: derselbe Name gälte bei einer umschriebenen Figur sonst nur als Absender.
  for (const n of _weitereNamen(aliases)) add(n, 1.0, isRoleName(n) ? { rolle: true } : null);
  rufname(kurzname);
  // Weitere Ruf-/Spitznamen aus der Analyse (figures.weitere_namen, JSON-Array oder Array):
  // «Lotti» ist eine Nennung von Charlotte wie ihr Kurzname. Nur ganz, nicht zerlegt.
  for (const n of _weitereNamen(weitereNamen)) rufname(n);
  // Zerlegt wird nur ein Name, nie eine Umschreibung.
  const teilbar = described ? [isRealRufname(kurzname, namenlos) ? kurzname : null] : [fullName, kurzname];
  for (const raw of teilbar) {
    for (const tok of figureNameParts(raw)) add(tok, 0.5);
  }
  return patterns;
}

// Wortgrenze umlaut-sicher (\b greift bei «Anna-Lena» und Umlauten falsch).
const _LETTER = 'A-Za-zÄÖÜäöüß';
const NAME_BEFORE = `(?<![${_LETTER}])`;
// Genitiv-/Possessivendung: «Annas», «Anna's»/«Anna’s», «Hans'»/«Hans’». Längere
// Namen («Annabel») bleiben kein Treffer — hinter der Endung muss das Wort enden.
const NAME_AFTER = `${GENITIVE}(?![${_LETTER}])`;

// Ein Treffer zählt nur, wenn er wie ein Name geschrieben ist: erster Buchstabe
// gross — oder genau wie im Muster, falls der Name selbst klein beginnt («de
// Vries»). Der Rest bleibt case-insensitiv («ANNA», «McDonald»/«Mcdonald»). Sonst
// nennt «Ich weiss es» Anna Weiss und «es dauerte lange» Tom Lange. Am Satzanfang
// («Lange dauerte es») bleibt ein Fehltreffer, den keine Schreibregel trennt.
// Konsumenten: Erwähnungs-Index, Alters-Scan, Figuren-Erkennung des Abschnitts-Chats.
function isNameCased(hit, pattern) {
  const c = String(hit ?? '').charAt(0);
  return !!c && (c === String(pattern ?? '').trim().charAt(0) || /^\p{Lu}/u.test(c));
}

function _patternTexts(patterns, { absender = false } = {}) {
  const texts = new Set();
  for (const p of patterns || []) {
    if (p?.nurAbsender && !absender) continue;
    const t = String((p && typeof p === 'object') ? p.text : p ?? '').trim();
    if (t) texts.add(t);
  }
  // Längere zuerst: «Anna Berg» gewinnt vor «Anna» an derselben Stelle.
  return [...texts].sort((a, b) => b.length - a.length);
}

/** Vorkompilierter Test «nennt der Text einen dieser Namen?» nach der Namensregel
 *  (NAME_BEFORE/NAME_AFTER, isNameCased). `patterns`: Strings oder
 *  buildFigureNamePatterns-Einträge. Rückgabe: (text) → bool. Für Fliesstext —
 *  Sprecher-Umfeld im Buch-Chat (get_dialogue) und Erzähltext im Idiolekt. */
function nameMatcher(patterns) {
  const texts = _patternTexts(patterns);
  if (!texts.length) return () => false;
  const byLower = new Map(texts.map(t => [_formKey(t), t]));
  const re = new RegExp(`${NAME_BEFORE}(${texts.map(nameSource).join('|')})${NAME_AFTER}`, 'gi');
  return (text) => {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(String(text ?? ''))) !== null) {
      if (isNameCased(m[1], byLower.get(_formKey(m[1])))) return true;
    }
    return false;
  };
}

/** Nennt `text` das Muster `pattern` (Klammerung NAME_BEFORE/NAME_AFTER, isNameCased)? */
function mentionsName(text, pattern) {
  return nameMatcher([pattern])(text);
}

/** Test für eine Absenderzeile eines Nachrichtenverlaufs (msg-name): ganzes Wort,
 *  Gross-/Kleinschreibung egal. Die Zeile enthält nur den Namen, keine Prosa, die
 *  ein klein geschriebenes Wort zum Namen machen könnte — und Absender werden wie im
 *  Messenger oft klein getippt («ben»). Rückgabe: (sender) → bool. Geteilt von
 *  Buch-Chat (get_dialogue) und Figuren-Idiolekt. */
function senderMatcher(patterns) {
  const texts = _patternTexts(patterns, { absender: true });
  if (!texts.length) return () => false;
  const re = wordRegex(texts, { ignoreCase: true, boundary: 'letter' });
  return (sender) => re.test(String(sender ?? ''));
}

/** Namensmuster einer Figuren-Zeile mit allen Namensspalten (name, kurzname,
 *  weitere_namen, aliases — die Aliasse lädt figureAliasesSql aus
 *  db/figures/aliases.js). */
function figurePatterns(f) {
  return buildFigureNamePatterns(f.name, f.kurzname, f.weitere_namen, f.aliases, f.namenlos ?? null);
}

/** Eingabe für lib/figure-age#buildNameIndex: [{ id, patterns }] je Figur.
 *  Geteilt von Alters-Analyse, Schulweg- und Stationen-Vorschlag. */
function figurePatternEntries(figures) {
  return (figures || []).map(f => ({ id: f.id, patterns: figurePatterns(f).filter(p => !p.nurAbsender) }));
}

module.exports = {
  FIGURE_TOKEN_BLOCKLIST, escapeRegex, buildFigureNamePatterns, NAME_BEFORE, NAME_AFTER, isNameCased,
  mentionsName, nameMatcher, senderMatcher, figurePatterns, figurePatternEntries,
};
