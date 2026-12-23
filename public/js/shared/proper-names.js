// Eigennamen eines Buchs als Quelle der Namens-Stoppwörter — das eine Original
// für Browser und Server (lib/proper-names.js lädt die Listen aus der DB). Drei
// Konsumenten mit derselben Frage („welche Wörter sind Namen und darum kein
// Stilbefund"): der Wortschatz-Scan (routes/jobs/lexicon-scan.js →
// lib/lexicon/names.js), die Wiederholungs-Metrik des Stil-Index
// (lib/page-style-index.js) und die Live-Stilmarkierungen
// (cards/editor-style-marks-card.js, aus dem Katalog-Store).
//
// Nicht jede Zeile der Figuren-/Ortsliste ist ein Name. Die Liste kommt zum
// grossen Teil aus der KI-Analyse und enthält Beschreibungen: Figuren ohne Namen
// („Kumpel aus der Bar", „Lillis Mutter"), Räume und Gebäude („Küche der WG",
// „Krankenhaus"). Jedes Wort daraus fiel als „Name" aus Lieblingswörtern und
// Wiederholungen — auf Prod in einem Roman u.a. couch, küche, zimmer, nacht,
// wohnung, mutter, tochter; in einem anderen familie, vater, schule, leben.
// Szenentitel sind ganze Sätze und gehen gar nicht mehr ein.
//
// Regeln (pure, `properNames`):
//   - Figur: Name und Kurzname, ausser der Name ist eine Beschreibung —
//     ein kleingeschriebenes Wort, das kein Namenszusatz ist („aus", „der",
//     „frühere"), ein Artikel vorn („Der Alte", „The Doctor") oder der Genitiv
//     eines anderen Namens („Lillis Mutter"). Dann fällt die ganze Figur weg,
//     auch ihr Kurzname („Mama").
//   - Ort: nur Orte im engen Sinn (Typ Stadt, Region, Landschaft) und nur ohne
//     beschreibenden Zusatz; „Stein am Rhein" bleibt ein Name. Gebäude, Räume
//     und „andere" sind fast immer Gattungswörter („Bar", „Uni", „Möbelhaus").
// Lieber ein echter Name zu viel in der Wortliste als ein Allerweltswort zu wenig:
// der Name ist als solcher erkennbar, das fehlende Wort fällt niemandem auf.

import { nameStems } from './dictionary-forms.js';

// Kleingeschriebene Namenszusätze, die einen Figurennamen nicht zur Beschreibung
// machen. „der"/„den" nur direkt hinter „von"/„van" („von der Leyen").
const NAME_PARTICLES = new Set([
  'von', 'van', 'vom', 'zu', 'zur', 'de', 'du', 'del', 'della', 'di', 'da', 'dos',
  'le', 'la', 'ten', 'ter', 'bin', 'ibn', 'al', 'el',
]);
const PARTICLE_ARTICLES = new Set(['der', 'den']);
const LEADING_ARTICLES = new Set(['der', 'die', 'das', 'ein', 'eine', 'the', 'a', 'an']);

// Ortstypen, deren Namen Eigennamen sind (locations.typ).
export const PLACE_TYPES = new Set(['stadt', 'region', 'landschaft']);
// „Stein am Rhein", „Frankfurt am Main", „Newcastle upon Tyne".
const PLACE_LINKS = new Set(['am', 'an', 'im', 'ob', 'bei', 'upon', 'on', 'sur', 'sous']);

const WORD_RE = /[\p{L}\p{M}'’]+/gu;

function _words(name) {
  return String(name || '').match(WORD_RE) || [];
}

const _isLower = (w) => w[0] !== w[0].toUpperCase();

// Genitiv eines anderen Namens („Lillis", „Toms", „Hans'", „Anna's") — Regel:
// ./dictionary-forms.js#nameStems.
function _isGenitiveOf(word, nameWords) {
  return nameStems(word.toLowerCase()).some(base => nameWords.has(base));
}

function _isDescriptiveFigureName(name, nameWords) {
  const words = _words(name);
  if (!words.length) return true;
  if (LEADING_ARTICLES.has(words[0].toLowerCase())) return true;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (_isGenitiveOf(w, nameWords)) return true;
    if (!_isLower(w)) continue;
    const lw = w.toLowerCase();
    if (NAME_PARTICLES.has(lw)) continue;
    const prev = i > 0 ? words[i - 1].toLowerCase() : '';
    if (PARTICLE_ARTICLES.has(lw) && (prev === 'von' || prev === 'van')) continue;
    return true;
  }
  return false;
}

function _isPlaceName(name) {
  const words = _words(name);
  if (!words.length) return false;
  const lower = words.filter(_isLower);
  if (!lower.length) return true;
  return words.length === 3 && lower.length === 1 && PLACE_LINKS.has(words[1].toLowerCase());
}

// figures: [{ name, kurzname }], locations: [{ name, typ }] → Namens-Strings.
export function properNames({ figures = [], locations = [] } = {}) {
  // Wörter aller Figurennamen, für die Genitiv-Regel („Lillis Mutter" ← „Lilli").
  const nameWords = new Set();
  for (const f of figures) {
    for (const w of [..._words(f.name), ..._words(f.kurzname)]) {
      if (!_isLower(w)) nameWords.add(w.toLowerCase());
    }
  }
  const out = [];
  for (const f of figures) {
    if (!f.name || _isDescriptiveFigureName(f.name, nameWords)) continue;
    out.push(f.name);
    if (f.kurzname && !_isDescriptiveFigureName(f.kurzname, nameWords)) out.push(f.kurzname);
  }
  for (const l of locations) {
    if (!l.name || !PLACE_TYPES.has(String(l.typ || '').toLowerCase())) continue;
    if (_isPlaceName(l.name)) out.push(l.name);
  }
  return out;
}
