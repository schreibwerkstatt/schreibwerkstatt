'use strict';
// Echo-Hinweis des Lektorats: setzt eine Stil-Korrektur ein Wort ein, das in der
// Nähe schon steht, trägt der Befund `echo` = { wort, treffer, abstand, danach }.
// Rein deterministisch, kein KI-Call; der Befund selbst bleibt — der Mangel ist oft
// echt, nur der Ersatz ungünstig.
// Why: das Modell prüft sein Ersatzwort nicht zuverlässig gegen das Umfeld. Auf Prod
// (76 Läufe eines Romans, 2026-12-28) doppelten 18 von 368 Wiederholungs- und 31 von
// 366 Stil-Vorschlägen innert 60 Wörtern ein vorhandenes Wort.

const { esmSync } = require('./esm-bridge');
const { createLemmatizer } = require('./lexicon/lemma');

const { STYLE_WORD_RE, styleWordKey } = esmSync('public/js/shared/sentence-split.js');
const { makeRepetitionKey, sentenceStartOffsets } = esmSync('public/js/shared/repetition-key.js');
const { REP_MIN_LEN } = esmSync('public/js/shared/style-analysis.js');
const { repetitionStopwords, isRepetitionStopword } = esmSync('public/js/shared/repetition-stopwords.js');

// Abstand in Wörtern, bis zu dem eine Doppelung als Echo zählt.
const ECHO_WINDOW = 60;
// Zeichen Umfeld je Seite: reichlich für ECHO_WINDOW Wörter.
const CONTEXT_CHARS = 1200;
// Wortstämme (deutsch): nur lange, sonst fände «Stand» «Standard».
const STEM_MIN = 5;
const STEM_PREFIX_MIN = 6;
const SUFFIX_RE = /(?:ungen|ung|lich|isch|ig|ten|te|en|er|es|em|e|n|s|t)$/;

let _keyDe;
function _keyFor(language) {
  if (language !== 'de') return null;
  if (_keyDe === undefined) _keyDe = makeRepetitionKey(createLemmatizer());
  return _keyDe;
}

function _words(text, language) {
  const key = _keyFor(language);
  const starts = key ? sentenceStartOffsets(text) : null;
  return [...text.matchAll(new RegExp(STYLE_WORD_RE.source, 'gu'))].map(m => {
    const w = styleWordKey(m[0]);
    const k = key ? key(w, m[0], starts.has(m.index)) : w;
    return { raw: m[0], w, k, stem: language === 'de' ? k.replace(SUFFIX_RE, '') : k, start: m.index };
  });
}

function _same(a, b, language) {
  if (a.k === b.k || a.w === b.w) return true;
  if (language !== 'de') return false;
  const [s, l] = a.stem.length <= b.stem.length ? [a.stem, b.stem] : [b.stem, a.stem];
  if (s.length < STEM_MIN) return false;
  return s === l || (s.length >= STEM_PREFIX_MIN && l.startsWith(s));
}

/** Nächstes Echo einer Korrektur oder null. `before`/`after` = Umfeld der Stelle. */
function _findEcho(before, original, korrektur, after, { language, names }) {
  const stop = repetitionStopwords(language);
  // Länge an der Grundform: «las» ist «lesen», nicht ein kurzes Funktionswort.
  const zaehlt = (x) => Math.max(x.w.length, x.k.length) >= REP_MIN_LEN && !names.has(x.w)
    && !isRepetitionStopword(stop, x.w) && !isRepetitionStopword(stop, x.k);
  const same = (a, b) => _same(a, b, language);
  const alt = _words(original, language);
  const all = _words(before + korrektur + after, language);
  const from = before.length;
  const to = from + korrektur.length;
  const drin = (x) => x.start >= from && x.start < to;
  const neu = all.filter(drin);
  let best = null;
  all.forEach((x, i) => {
    if (!drin(x) || !zaehlt(x)) return;
    // Nur, was die Korrektur dazubringt: ein Wort, das im Original gleich oft stand,
    // ist keine neue Doppelung.
    if (neu.filter(y => same(x, y)).length <= alt.filter(y => same(x, y)).length) return;
    const lo = Math.max(0, i - ECHO_WINDOW);
    const hi = Math.min(all.length - 1, i + ECHO_WINDOW);
    for (let j = lo; j <= hi; j++) {
      const abstand = Math.abs(i - j);
      if (j === i || (best && abstand >= best.abstand) || !zaehlt(all[j]) || !same(x, all[j])) continue;
      best = { wort: x.raw, treffer: all[j].raw, abstand, danach: j > i };
    }
  });
  return best;
}

/** @param fehler Befunde des Laufs; @param text geprüfter Text
 *  @param isStyle (typ) => subjektiv-stilistisch?
 *  @param norm, countInText Normalform der Fundstellen-Suche (text-match.js)
 *  @param language 'de' | 'en'; @param names Namens-Stoppwörter (style-analysis.js#nameStopwords)
 *  Läuft auch auf dem Cache-Pfad; ein veralteter Hinweis wird entfernt. Mehrfach
 *  vorkommende Stellen bekommen keinen: das Umfeld ist unbekannt. */
function markEchoes(fehler, text, { isStyle, norm, countInText, language = 'de', names = new Set() }) {
  if (!Array.isArray(fehler)) return fehler;
  const hay = norm(text);
  return fehler.map(f => {
    const { echo, ...rest } = f;
    if (!f.original || !f.korrektur || !isStyle(f.typ) || countInText(text, f.original) !== 1) return rest;
    const o = norm(f.original);
    const at = hay.indexOf(o);
    const end = at + o.length;
    const treffer = _findEcho(hay.slice(Math.max(0, at - CONTEXT_CHARS), at), o, norm(f.korrektur),
      hay.slice(end, end + CONTEXT_CHARS), { language, names });
    return treffer ? { ...rest, echo: treffer } : rest;
  });
}

module.exports = { markEchoes, ECHO_WINDOW };
