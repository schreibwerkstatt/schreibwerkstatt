'use strict';
// Abschnitts-Chat: gerade Anführungszeichen (`"`) im Prompt-Text auf den Stil des Buchs
// ziehen. Beim Übernehmen gleicht die App sie ohnehin an (public/js/editor/shared/
// quote-normalize/api.js#normalizeTypoInHtml). Why: sah das Modell die geraden, riet es
// dem Autor, sie von Hand zu ersetzen.
//
// Nur der Prompt, nie der gespeicherte Text. Zeichen für Zeichen ersetzt: die
// Fundstellen-Suche faltet Anführungszeichen (utils/text-match.js), ein `original` aus
// diesem Text findet seine Stelle also weiter. Darum bleiben stehen: Zitate im Zitat
// (einfache Zeichen falten anders) und Stile mit Abstand im Zeichen (Französisch).

const { esm } = require('../../../lib/esm-bridge');

const OPENS_AFTER = /[\s([{«„“–—-]/;

function straightToStyle(text, { ldquo, rdquo }) {
  if (ldquo.length !== 1 || rdquo.length !== 1) return text;
  let depth = 0;      // offene Rede mit typografischen Zeichen
  let straight = false; // offene Rede mit geradem Zeichen
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\n') { depth = 0; straight = false; }
    if (c === '"') {
      const prev = text[i - 1];
      const next = text[i + 1];
      const opens = !straight && (prev === undefined || OPENS_AFTER.test(prev)) && next !== undefined && !/\s/.test(next);
      if (opens && depth === 0) { straight = true; out += ldquo; continue; }
      if (!opens && straight) { straight = false; out += rdquo; continue; }
    } else if (c === ldquo) depth++;
    else if (c === rdquo && depth > 0) depth--;
    out += c;
  }
  return out;
}

/** (text) → text mit Anführungszeichen im Stil, den der Abschnitt durchhält, sonst im
 *  Stil der Buch-Region. */
async function quoteUnifier(sample, { language, region } = {}) {
  const { detectQuoteStyle, resolveQuoteStyle } = await esm('public/js/editor/shared/quote-normalize/styles.js');
  const style = detectQuoteStyle(sample, resolveQuoteStyle(language, region));
  return (text) => (String(text || '').includes('"') ? straightToStyle(text, style) : text);
}

module.exports = { quoteUnifier, straightToStyle };
