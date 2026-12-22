'use strict';
// Eigennamen (Figuren, Orte) als Zusatz-Stoppwörter der Wortliste.
// Pure — die Namen liest der Job aus der DB, hier wird nur normalisiert.
//
// Zwei Quellen werden vereinigt:
//   - `baseWords`: die Namensteile aus lib/page-index.js#tokenizeNamesForStopwords
//     (dieselbe Zerlegung wie die Wiederholungs-Metrik, inkl. Blocklist für
//     Anreden/Titel). Sie werden hier durch DIESELBE Normalisierung geschickt wie
//     der Buchtext (NFC, ß→ss, Apostroph-Faltung) — sonst greift „Straßer" oder
//     ein zerlegt importiertes „José" nicht.
//   - Namen mit innerem Apostroph („O'Brien"): die Basis-Zerlegung trennt am
//     Apostroph und liefert „brien", der Text-Tokenizer behält „o'brien" als ein
//     Token. Darum zusätzlich jedes Apostroph-Token aus dem Namen selbst.
//   - Namen mit Bindestrich („Anna-Lena", „Müller-Lüdenscheidt"): der Text-
//     Tokenizer hält sie als ein Token, die Basis-Zerlegung liefert nur die
//     Glieder. Darum ebenso jedes Bindestrich-Token aus dem Namen.
//
// Genitiv: „Annas Blick" ist im Deutschen der häufigste Kontext eines Namens.
// Ohne die s-Form stünde „annas" als Lieblingswort in der Liste, obwohl der Name
// selbst gefiltert ist. Namen auf s/x/z bilden den Genitiv mit Apostroph
// („Hans'"), der Tokenizer liefert dort ohnehin die Grundform. Der englische
// Genitiv („Anna's") bleibt im Tokenizer ein Token — darum auch die 's-Form.

//
// Dreibuchstabige Namen („Tom", „Eva", „Ben") liefert die Basis-Zerlegung nicht —
// sie kennt nur Namensteile ab 4 Zeichen, weil kürzere in der Wortliste ohnehin
// nicht vorkommen. Ihr Genitiv („Toms", „Evas") hat aber 4 Zeichen und stünde
// sonst als Lieblingswort da. Darum für sie nur die Genitivformen; als Name gilt
// dabei nur ein grossgeschriebener Namensteil, kein „der"/„von" aus dem Namen.

const { TOKEN_RE, normalizeToken, prepareText, tokenize } = require('./tokenize');
const { FIGURE_TOKEN_BLOCKLIST } = require('../figure-name-patterns');

const MIN_NAME_LEN = 4;
const SHORT_NAME_LEN = 3;

function _genitives(t) {
  const out = [t + "'s"];
  if (!/[sxz]$/.test(t)) out.push(t + 's');
  return out;
}

function _shortNameParts(name) {
  const out = [];
  const src = prepareText(name);
  TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = TOKEN_RE.exec(src)) !== null) {
    const raw = m[0];
    if (raw.length !== SHORT_NAME_LEN || raw[0] === raw[0].toLowerCase()) continue;
    const t = normalizeToken(raw);
    if (!FIGURE_TOKEN_BLOCKLIST.has(t)) out.push(t);
  }
  return out;
}

function buildNameStopwords(names, baseWords) {
  const out = new Set();
  const add = (w) => {
    const t = normalizeToken(w);
    if (t.length < MIN_NAME_LEN) return;
    out.add(t);
    for (const g of _genitives(t)) out.add(g);
  };
  for (const w of baseWords || []) add(w);
  for (const n of names || []) {
    if (!n) continue;
    for (const t of tokenize(n)) if (t.includes("'") || t.includes('-')) add(t);
    for (const t of _shortNameParts(n)) for (const g of _genitives(t)) out.add(g);
  }
  return out;
}

module.exports = { buildNameStopwords };
