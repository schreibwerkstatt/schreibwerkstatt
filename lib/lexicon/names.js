'use strict';
// Eigennamen (Figuren, Orte) als Zusatz-Stoppwörter der Wortliste.
// Pure — die Namen liest der Job aus der DB (lib/proper-names.js), hier wird nur
// zerlegt und normalisiert.
//
// Zerlegung, Genitiv und Anreden/Partikel: derselbe Baustein wie Stilmarkierungen
// und Heatmap (public/js/shared/style-analysis.js#nameStopwords — Wortgrenze
// TOKEN_RE, ganze Bindestrich-/Apostroph-Namen samt Gliedern, Genitiv nach
// public/js/shared/dictionary-forms.js#nameForms). Danach dieselbe Normalisierung
// wie der Buchtext (NFC, ß→ss, Apostroph-Faltung), sonst greift „Straßer" oder ein
// zerlegt importiertes „José" nicht. Formen unter vier Zeichen fallen weg: die
// Wortliste kennt sie nicht, und „Tom" selbst wäre sonst ein Stoppwort ohne Wirkung
// — sein Genitiv „Toms" bleibt.
//
// Eigener Zusatz: der Wortschatz-Tokenizer hält Bindestrich-Wörter zusammen
// („Anna-Lena" ist EIN Text-Token, die Stil-Metriken sehen zwei). Darum dazu jedes
// Bindestrich-Token des Namens samt Genitiv.

const { normalizeToken, prepareText, tokenize } = require('./tokenize');
const { nameStopwords } = require('../../public/js/shared/style-analysis.js');
const { nameForms } = require('../dictionary-forms');

const MIN_NAME_LEN = 4;

function buildNameStopwords(names) {
  const out = new Set();
  const add = (w) => { const t = normalizeToken(w); if (t.length >= MIN_NAME_LEN) out.add(t); };
  const list = (names || []).filter(Boolean);
  for (const w of nameStopwords(list.map(prepareText))) add(w);
  for (const n of list) {
    for (const t of tokenize(n)) {
      if (!t.includes('-')) continue;
      add(t);
      for (const g of nameForms(t)) add(g);
    }
  }
  return out;
}

module.exports = { buildNameStopwords };
