'use strict';
// Fingerabdruck der Profil-Einstellungen, von denen die Seitenzahl des
// Innenteils abhängt: Format, Ränder, Schriften, Kapitel-Umbrüche, Verzeichnis,
// Titelei, Fussnoten, Tabellen, Nachrichten. Der PDF-Job speichert ihn mit der
// gezählten Seitenzahl (book_publication.interior_page_setup) und vergleicht ihn
// vor dem Umschlag — die Rückenbreite stimmt nur für denselben Satz.
//
// Aufgenommen werden nur Abweichungen vom Default: ein neuer Profil-Key mit
// Default-Wert verschiebt gespeicherte Fingerabdrücke nicht.

const crypto = require('crypto');
const { DEFAULT_CONFIG } = require('./pdf-export-defaults');

const SECTIONS = ['layout', 'font', 'chapter', 'toc', 'extras', 'footnotes', 'table', 'messages'];
// Ohne Einfluss auf den Umbruch: Farben, Kopf-/Fusszeile, Seitenzählung, Barcode.
const IRRELEVANT = /color$|^(?:barcode|skipPageCounter)/i;
const IRRELEVANT_CHROME = /^(?:header|footer|showHeader|showFooter|hfStyle|pageNumber|pageCountMode|frontMatterNumber)/;

function _diff(value, def) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const out = {};
    for (const k of Object.keys(value).sort()) {
      if (IRRELEVANT.test(k)) continue;
      const d = _diff(value[k], def && typeof def === 'object' ? def[k] : undefined);
      if (d !== undefined) out[k] = d;
    }
    return Object.keys(out).length ? out : undefined;
  }
  return JSON.stringify(value) === JSON.stringify(def) ? undefined : value;
}

/** @param {object} config validiertes PDF-Profil  @returns {string} */
function pageSetupFingerprint(config) {
  const picked = {};
  for (const s of SECTIONS) {
    // Nur Keys, die das Profil kennt: buchweite Texte, die der Job in `extras`
    // spiegelt, fallen weg.
    const known = Object.fromEntries(Object.entries(config?.[s] || {})
      .filter(([k]) => k in DEFAULT_CONFIG[s] && !((s === 'layout' || s === 'font') && IRRELEVANT_CHROME.test(k))));
    picked[s] = _diff(known, DEFAULT_CONFIG[s]);
  }
  picked.padToEvenPages = _diff(config?.print?.padToEvenPages, DEFAULT_CONFIG.print.padToEvenPages);
  return crypto.createHash('sha1').update(JSON.stringify(picked)).digest('hex').slice(0, 16);
}

module.exports = { pageSetupFingerprint };
