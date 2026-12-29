// Synonym-Suche (Kontextmenü im Editor). System-Prompt-Bau lebt in core.js
// (buildSystemSynonym), hier nur User-Prompt-Builder + Schema.

import { _obj, _str } from './schema-utils.js';
import { windowSpan } from '../editor/shared/synonym-text.js';
import { escapeRegex } from '../utils/escape.js';

// Deckel für den Satz-Kontext. Der Editor schickt höchstens SENTENCE_MAX
// (600) Zeichen; der Server deckelt zusätzlich, weil ältere oder fremde
// Clients ganze Absätze schicken können.
export const SYNONYM_SATZ_MAX = 1000;

// Steigt bei jeder Änderung an buildSynonymPrompt — der Prompt-Body hängt an
// Call-Argumenten und fliesst nicht in PROMPTS_VERSION, ohne diese Zahl
// lieferte der synonym_cache weiter Antworten des alten Prompts.
export const SYNONYM_PROMPT_REV = 4;

const MARK_OPEN = '⟦';
const MARK_CLOSE = '⟧';

/** Satz für den Prompt: auf SYNONYM_SATZ_MAX gekürzt und das gesuchte Wort
 *  mit ⟦…⟧ markiert, damit das Modell bei mehrfachem Vorkommen weiss, welche
 *  Stelle gemeint ist. `wortOffset` (Position des Worts in `satz`, vom Editor)
 *  wählt das Vorkommen; fehlt sie oder passt sie nicht, gilt das erste ganze
 *  Vorkommen (ältere Clients). */
export function prepareSynonymSatz(wort, satz, wortOffset = null) {
  const norm = (t) => String(t || '').replace(/[⟦⟧]/g, '').replace(/\s+/g, ' ');
  const raw = String(satz || '');
  const w = String(wort || '').trim();
  let clean;
  let idx = -1;
  if (w && Number.isInteger(wortOffset) && wortOffset >= 0 && raw.slice(wortOffset, wortOffset + w.length) === w) {
    const pre = norm(raw.slice(0, wortOffset)).trimStart();
    clean = pre + w + norm(raw.slice(wortOffset + w.length)).trimEnd();
    idx = pre.length;
  } else {
    clean = norm(raw).trim();
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])(${escapeRegex(w)})(?=$|[^\\p{L}\\p{N}])`, 'u');
    const m = w ? re.exec(clean) : null;
    if (m) idx = m.index + m[1].length;
  }
  const { text, at } = windowSpan(clean, Math.max(idx, 0), idx < 0 ? 0 : w.length, SYNONYM_SATZ_MAX);
  if (idx < 0 || text.slice(at, at + w.length) !== w) return text;
  return text.slice(0, at) + MARK_OPEN + w + MARK_CLOSE + text.slice(at + w.length);
}

const KANDIDATEN = {
  de: (list) => `

Kandidaten aus einem Thesaurus, alle in der Grundform und nicht auf die Bedeutung im Satz geprüft: ${list.join(', ')}
Sie sind nur eine Anregung: Nimm die eigenen besten Vorschläge und dazu die Kandidaten, die hier wirklich passen, alle gebeugt nach den Regeln oben.`,
  en: (list) => `

Candidates from a thesaurus, all in their base form and not checked against the meaning in the sentence: ${list.join(', ')}
They are only a prompt for ideas: give your own best suggestions plus the candidates that truly fit here, all inflected according to the rules above.`,
};

const TEXT = {
  de: (wort, satz, extra) => `Schlage bis zu 10 Synonyme für das Wort «${wort}» vor, die im gegebenen Satzkontext passen. Nur einzelne Ersatzwörter, keine Umschreibungen oder Satzumbauten.

Regeln:
- Gemeint ist die Stelle im Satz, die mit ${MARK_OPEN}…${MARK_CLOSE} markiert ist
- Das Ersatzwort wird unverändert an der markierten Stelle eingesetzt, der Rest des Satzes bleibt, wie er ist. Gib darum genau die gebeugte Form an, die dort stehen muss: gleiche Wortart, gleiche Zeitform, Person, Kasus, Numerus und Geschlecht wie das Originalwort. Beispiel: für «ging» passt «lief», nicht «laufen» oder «läuft»
- Auch Wörter vom selben Stamm sind erlaubt, z.B. für «baute» «erbaute»
- Trennbare Verben nur, wo sie im Satz zusammenbleiben (Infinitiv, Partizip, Nebensatz). Im Hauptsatz stünde die Vorsilbe am Satzende: «er kommt an», nie «er ankommt» – solche Verben dort nicht nennen
- Was nicht in genau dieser Form in den Satz passt, weglassen, statt es mit einem Vorbehalt im Hinweis zu nennen
- Bedeutung im Kontext muss erhalten bleiben
- Stil, Ton und Register des Autors berücksichtigen
- Keine offensichtlich unpassenden oder weit entfernten Begriffe
- Duplikate und das Originalwort selbst vermeiden
- Korrekte Rechtschreibung, echte Umlaute (ä, ö, ü), nie als ae/oe/ue umschrieben

Antworte mit diesem JSON-Schema:
{
  "synonyme": [
    { "wort": "das Ersatzwort", "hinweis": "kurze Note zu Register/Konnotation, z.B. «gehoben», «umgangssprachlich», «stärker» – darf leer sein" }
  ]
}${extra}

Satz: ${satz}
Wort: ${wort}`,
  en: (wort, satz, extra) => `Suggest up to 10 synonyms for the word "${wort}" that fit the given sentence context. Single replacement words only, no paraphrases or restructured sentences.

Rules:
- The occurrence meant is the one marked with ${MARK_OPEN}…${MARK_CLOSE} in the sentence
- The replacement is inserted unchanged at the marked position; the rest of the sentence stays as it is. So give exactly the inflected form needed there: same part of speech, tense, person and number as the original word. Example: for "ran", use "walked", not "walk" or "walks"
- Leave out anything that does not fit the sentence in exactly this form, instead of listing it with a caveat in the note
- The meaning in context must be preserved
- Respect the author's style, tone and register
- No obviously unsuitable or far-fetched terms
- Avoid duplicates and the original word itself

Reply with this JSON schema:
{
  "synonyme": [
    { "wort": "the replacement word", "hinweis": "short note on register/connotation, e.g. \\"formal\\", \\"colloquial\\", \\"stronger\\" – may be empty" }
  ]
}${extra}

Sentence: ${satz}
Word: ${wort}`,
};

/** `lang` = Buchsprache ('de', 'en', …); unbekannt → Deutsch. `satz` kommt
 *  bereits durch prepareSynonymSatz. `kandidaten` = Wörter aus dem Thesaurus in
 *  der Grundform (lib/synonym-list.js#thesaurusCandidates), leer ohne Treffer. */
export function buildSynonymPrompt(wort, satz, lang = 'de', kandidaten = []) {
  const key = String(lang || '').toLowerCase().startsWith('en') ? 'en' : 'de';
  return TEXT[key](wort, satz, kandidaten.length ? KANDIDATEN[key](kandidaten) : '');
}

export const SCHEMA_SYNONYM = _obj({
  synonyme: {
    type: 'array',
    items: _obj({ wort: _str, hinweis: _str }),
  },
});
