'use strict';
// Benutzerbezogener Filter ueber LanguageTool-Treffer. Laeuft im Proxy beim
// Ausliefern — NACH dem Absatz-Cache, der ungefilterte Treffer haelt. Fuenf
// Quellen:
//
//   dict   Woerterbuch des Users ({ words, nouns }, db/user-dictionary.js#getCheckDict);
//          grossgeschriebene Eintraege decken den Genitiv mit (lib/dictionary-forms.js)
//   names  Eigennamen des Buchs (Figuren + Orte), Einzelwoerter lower-cased;
//          deckt zusaetzlich den Genitiv ab („Annas", „Hans'"). Nur gegen
//          Rechtschreib-Treffer — ein Grammatikbefund am Namen bleibt stehen.
//   rules  abgeschaltete LT-Regel-IDs (db/languagetool-rules.js)
//   mutedKinds  einzeln ausgeschaltete Kategorien der Stilmarkierungen
//          («Langer Satz», «Wortwiederholung»), auch nur im geprueften Abschnitt: die LT-Regeln, die dasselbe
//          bemaengeln (STYLE_KIND_RULES), fallen mit weg.
//   swiss  Schweizer Text: Treffer, deren Vorschlaege nur das beanstandete Wort
//          wiederholen, fallen weg (_suggestsSameWord).
//
// Woerterbuch und Buchnamen wirken nur gegen Rechtschreib-Treffer: eine
// Grammatik- oder Gross-/Kleinschreibungs-Meldung an einem Wort, das der User
// als richtig geschrieben markiert hat, bleibt eine (wie im Lektorat,
// routes/jobs/lektorat-dictionary.js#dropDictionaryFindings).
//
// Bindestrich-Zusammensetzungen: LT meldet «Chilbi-Zelt» als Ganzes, auch
// wenn nur «Chilbi» unbekannt ist — und ebenso «Chilbi-Zeltt». Ob der Rest
// stimmt, weiss der Filter nicht. `compoundRests` liefert darum die Teile, die
// weder im Woerterbuch noch unter den Buchnamen stehen; der Proxy laesst sie
// von LT einzeln pruefen und reicht die akzeptierten als `okParts` herein.
// Ohne `okParts` bleibt jede Zusammensetzung mit Rest stehen.
//
// Das beanstandete Wort kommt aus `context` (offset/length zeigen ins
// Kontext-Fenster), nicht aus dem Eingabetext — der Filter braucht so keinen
// Zugriff auf den geprueften Text.

const { dictionaryHas, genitiveStems, normWord } = require('./dictionary-forms');

const NAME_SPLIT = /[\s/,;:()«»„“”"]+/;

/** Eigennamen in Einzelwoerter zerlegen: „Anna-Lena Müller" → anna-lena, müller. */
function buildNameSet(names) {
  const set = new Set();
  for (const raw of names || []) {
    const full = String(raw || '').trim();
    if (!full) continue;
    for (const tok of full.split(NAME_SPLIT)) {
      const t = tok.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
      if (t.length >= 2) set.add(t.toLowerCase());
    }
  }
  return set;
}

function matchedWord(m) {
  const ctx = m?.context;
  if (!ctx || typeof ctx.text !== 'string') return '';
  return normWord(ctx.text.substr(ctx.offset || 0, ctx.length || 0));
}

// LT schreibt Vorschlaege in de-CH von ß auf ss um. Regeln, die genau das ß
// verlangen (FUSS_FUESSEN: «Füssen» → «Füßen»), schlagen dann das Wort vor, das
// schon dasteht. Zeichengenau verglichen: «haus» → «Haus» ist ein echter Vorschlag.
function _suggestsSameWord(m) {
  const ctx = m?.context;
  const repl = m?.replacements;
  if (!ctx || typeof ctx.text !== 'string' || !Array.isArray(repl) || !repl.length) return false;
  const word = ctx.text.substr(ctx.offset || 0, ctx.length || 0);
  return !!word && repl.every(r => r?.value === word);
}

function _isSpelling(m) {
  return (m?.rule?.id || '').includes('SPELL') || m?.rule?.category?.id === 'TYPOS';
}

function _isName(lower, names) {
  // Genitiv: „Annas", „Hans'", „Hans’"
  return names.has(lower) || genitiveStems(lower).some(s => names.has(s));
}

function _known(word, dict, names) {
  const lower = word.toLowerCase();
  return !!((dict?.words.size && dictionaryHas(dict, lower))
    || (names?.size && _isName(lower, names)));
}

// Teile einer Bindestrich-Zusammensetzung, die weder Woerterbuch noch Buchnamen
// kennen. `null` = kein Fall fuers Woerterbuch (kein Bindestrich oder kein
// bekannter Teil), `[]` = alle Teile bekannt.
function _compoundRest(word, dict, names) {
  if (!word.includes('-')) return null;
  const parts = word.split('-').filter(Boolean);
  if (parts.length < 2) return null;
  const rest = parts.filter(p => !_known(p, dict, names));
  return rest.length === parts.length ? null : rest;
}

/** Rest-Teile aller Rechtschreib-Treffer auf Zusammensetzungen mit bekanntem
 *  Teil, in der Schreibweise des Texts — der Proxy prueft sie bei LT nach. */
function compoundRests(matches, { dict, names } = {}) {
  const out = new Set();
  if (!Array.isArray(matches) || !(dict?.words.size || names?.size)) return out;
  for (const m of matches) {
    if (!_isSpelling(m)) continue;
    const word = matchedWord(m);
    if (!word || _known(word, dict, names)) continue;
    for (const p of _compoundRest(word, dict, names) || []) out.add(p);
  }
  return out;
}

// LT-Regeln, die dasselbe bemaengeln wie eine Stilmarkierung (TOO_LONG_SENTENCE_DE,
// DE_REPEATEDWORDS_NUN, EN_REPEATEDWORDS_IMPORTANT …). Nicht dabei:
// GERMAN_WORD_REPEAT_RULE («als als») ist ein Tippfehler, und gleiche
// Satzanfaenge kennt die Stilmarkierung nicht. Fuellwort und Adverb/Passiv haben
// bei LT kein Gegenstueck.
const STYLE_KIND_RULES = Object.freeze({
  long: /^TOO_LONG_SENTENCE/,
  repeat: /^[A-Z]{2}_REPEATEDWORDS_/,
});

/** Kategorien der Stilmarkierungen, deren LT-Regeln wegfallen: einzeln
 *  ausgeschaltet (`cats[k] === false`). Der Hauptschalter zaehlt nicht — aus ist
 *  die Vorgabe, sonst verloere jeder ohne Stilmarkierungen diese Hinweise.
 *  `sectionHidden`: im geprueften Abschnitt Ausgeblendetes (db/page-style-hidden.js);
 *  dort zaehlt auch 'all', denn das hat jemand eigens gewaehlt. */
function mutedStyleKinds(prefs, sectionHidden = []) {
  return new Set(Object.keys(STYLE_KIND_RULES).filter(k => prefs?.cats?.[k] === false
    || sectionHidden.includes('all') || sectionHidden.includes(k)));
}

/**
 * @param {object[]} matches
 * @param {{dict?: {words: Set<string>, nouns: Set<string>}, names?: Set<string>,
 *          rules?: Set<string>, mutedKinds?: Set<string>, okParts?: Set<string>, swiss?: boolean}} f
 *   mutedKinds: ausgeschaltete Stil-Kategorien (mutedStyleKinds)
 *   okParts: Rest-Teile von Zusammensetzungen, die LT einzeln akzeptiert (compoundRests)
 */
function filterMatches(matches, { dict, names, rules, mutedKinds, okParts, swiss } = {}) {
  if (!Array.isArray(matches)) return [];
  const hasWords = dict && dict.words.size;
  const hasNames = names && names.size;
  const hasRules = rules && rules.size;
  const muted = [...(mutedKinds || [])].map(k => STYLE_KIND_RULES[k]).filter(Boolean);
  if (!hasWords && !hasNames && !hasRules && !muted.length && !swiss) return matches;
  return matches.filter((m) => {
    if (swiss && _suggestsSameWord(m)) return false;
    if (hasRules && rules.has(m?.rule?.id)) return false;
    if (muted.some(re => re.test(m?.rule?.id || ''))) return false;
    if ((!hasWords && !hasNames) || !_isSpelling(m)) return true;
    const word = matchedWord(m);
    if (!word) return true;
    if (_known(word, dict, names)) return false;
    const rest = _compoundRest(word, dict, names);
    if (rest && rest.every(p => okParts?.has(p))) return false;
    return true;
  });
}

module.exports = { filterMatches, mutedStyleKinds, buildNameSet, matchedWord, compoundRests, isSpellingMatch: _isSpelling };
