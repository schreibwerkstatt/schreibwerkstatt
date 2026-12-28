'use strict';
// Teil der Volltextsuche (Facade lib/search.js re-exportiert `htmlToIndexText`).
//
// HTML-Felder (Abschnitt, Klappentext) als Index-Text: wie htmlToPlainText, aber
// Inline-Formatierung trennt kein Wort («<em>Haus</em>tür» ist «Haustür») und das
// weiche Trennzeichen fällt weg (unicode61 bricht dort das Token). Der Index
// braucht keine Byte-Gleichheit mit page_stats — er zählt nichts. Eine Änderung
// hier zieht INDEX_VERSION in lib/search.js hoch (Reindex beim Boot).

const { htmlToPlainText, replaceTags, INLINE_WORD_TAG_RE } = require('../html-text');

function htmlToIndexText(html) {
  return htmlToPlainText(replaceTags(String(html || ''), INLINE_WORD_TAG_RE, '')).replace(/­/g, '');
}

module.exports = { htmlToIndexText };
