'use strict';
// JSON-Rest in einem Textfeld. Structured Outputs erzwingen die Form, nicht den Inhalt:
// schliesst das Modell ein Feld mit «»» statt mit «"» (Haiku, rund 1 von 600
// Inhaltsangaben auf Prod), läuft der String für die Grammatik weiter. Die Klammern, mit
// denen das Modell die Antwort beenden wollte, und alles, was es danach noch schreibt,
// stehen dann im Feld — valides JSON, kein Parse-Fehler.
//
// Massstab ist wie bei foreign-script.js der Input: geschweifte Klammern zählen nur, wenn
// der Quelltext keine enthält (ein Abschnitt über Code darf sie in der Angabe tragen).

// Anführungszeichen am Textende → Gegenstücke. Guillemets in beiden Richtungen («…» und
// »…«); «"» öffnet und schliesst gleich, siehe _isStray.
const PARTNERS = { '»': '«', '«': '»', '›': '‹', '‹': '›', '”': '“„', '“': '„', ']': '[' };
const SENTENCE_END = /[.!?…][»«›‹"”“’‘')\]]*$/;
// Naht zum nächsten Element oder Feld, das der String verschluckt hat: «…?», «…».
const SEAM = /[»«"”“]\s*,\s*[»«"”“„]/g;

const _count = (s, chars) => [...s].filter(c => chars.includes(c)).length;

/** Endet `s` auf ein Anführungszeichen oder eine eckige Klammer ohne Gegenstück? */
function _isStray(s) {
  const last = s.slice(-1);
  if (last === '"') return _count(s, '"') % 2 === 1;
  return last in PARTNERS && _count(s, last) > _count(s, PARTNERS[last]);
}

/** Trägt `value` (Text oder verschachtelte Daten) irgendwo eine geschweifte Klammer? */
function _hasBraces(value) {
  if (typeof value === 'string') return /[{}]/.test(value);
  return !!value && typeof value === 'object' && Object.values(value).some(_hasBraces);
}

/** JSON-Rest am Ende von `text` abschneiden. `source` = Stoff, aus dem die Antwort
 *  entstand (Text oder verschachtelte Daten).
 *  @returns {{ text: string, leak: string }} `leak` = abgeschnittener Teil, leer = sauber.
 *  Steht vor dem Rest kein vollständiger Satz, ist `text` leer: der Aufrufer behandelt
 *  das Feld wie ein fehlendes. */
function cutSchemaLeak(text, source) {
  const at = text.search(/[{}]/);
  if (at < 0 || _hasBraces(source)) return { text, leak: '' };
  let head = text.slice(0, at);
  for (const m of head.matchAll(SEAM)) {
    if (_isStray(head.slice(0, m.index + 1))) { head = head.slice(0, m.index); break; }
  }
  head = head.trimEnd();
  while (head.endsWith(',') || _isStray(head)) head = head.slice(0, -1).trimEnd();
  return { text: SENTENCE_END.test(head) ? head : '', leak: text.slice(head.length).trimStart() };
}

/** Alle Textfelder einer geparsten Antwort durch cutSchemaLeak.
 *  `onLeak(leak, kept)` je Fund; `kept` = es blieb ein Text übrig. */
function cutResultLeaks(value, source, onLeak = () => {}) {
  if (_hasBraces(source)) return value;
  const walk = (v) => {
    if (typeof v === 'string') {
      const { text, leak } = cutSchemaLeak(v, '');
      if (leak) onLeak(leak, !!text);
      return text;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value);
}

module.exports = { cutSchemaLeak, cutResultLeaks };
