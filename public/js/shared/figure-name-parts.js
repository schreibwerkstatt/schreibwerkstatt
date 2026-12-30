// Zerlegung eines Figurennamens in die Teile, die allein als Nennung gelten — das
// eine Original für den Erwähnungs-Index und die Figuren-Muster des Servers
// (lib/figure-name-patterns.js), die Figuren-Verlinkung und Namens-Vervollständigung
// des Notebook-Editors (editor/notebook/entities.js#buildFigureAliases), die
// Wortschatz-Namen (lib/lexicon/names.js) und die Namens-Stoppwörter der
// Wortwiederholung (./style-analysis.js#nameStopwords).
import { STOPWORDS_DE_BASE } from './stopwords-de.js';

// Anreden, Titel und Namenspartikel: als einzelner Namensbestandteil sagen sie
// nichts über eine Figur («Frau Meier» ist nicht jede «Frau»). Verglichen ohne
// Schlusspunkt («Dr.» = «dr»).
export const FIGURE_TOKEN_BLOCKLIST = new Set([
  'herr', 'frau', 'fräulein', 'dame', 'dr', 'prof', 'professor', 'doktor',
  'von', 'zu', 'van', 'der', 'die', 'das', 'den', 'dem',
  'mr', 'mrs', 'ms', 'lord', 'lady',
]);

export const NAME_PART_MIN_LEN = 3;

// Kurze Namensteile, die im Erzähltext als Funktionswort stehen («Man», «Her»):
// deutsche Basisliste plus die englischen Pronomen/Konjunktionen.
const _PART_STOPWORDS = new Set([
  ...STOPWORDS_DE_BASE,
  'man', 'the', 'and', 'her', 'his', 'him', 'she', 'you', 'they', 'who', 'has',
]);

/** Anrede/Titel/Partikel? («Dr.», «von», «Frau») */
export function isNameParticle(token) {
  return FIGURE_TOKEN_BLOCKLIST.has(String(token || '').toLowerCase().replace(/\.$/, ''));
}

/** Taugt ein ganzer Name (Voll-/Kurzname) als Muster? Ab 3 Zeichen und kein
 *  Funktionswort — eine Anrede darf er sein: eine Figur kann «Professor» heissen. */
export function isWholeName(name) {
  const t = String(name || '').trim();
  return t.length >= NAME_PART_MIN_LEN && !_PART_STOPWORDS.has(t.toLowerCase());
}

/** Taugt der Teil eines mehrteiligen Namens allein als Nennung der Figur? */
export function isNamePart(token) {
  return isWholeName(token) && !isNameParticle(token);
}

// Zusatz am Ende («Thomas (Vater von Tobias)»): unterscheidet Namensvettern, nennt sie nicht.
const _QUALIFIER = /\s*\([^)]*\)\s*$/;

/** Teile eines mehrteiligen Namens, die allein als Nennung gelten (Reihenfolge
 *  wie im Namen). Einteiliger Name → []: er ist schon als Ganzes ein Muster.
 *  «Dr. Hans von Arx» → ['Hans', 'Arx']; «Frau Meier» → ['Meier'];
 *  «Thomas (Vater von Tobias)» → ['Thomas']. */
export function figureNameParts(raw) {
  const name = String(raw || '').trim();
  if (name.split(/\s+/).length < 2) return [];
  return name.replace(_QUALIFIER, '').split(/\s+/).filter(isNamePart);
}

/** Mehrteiliger Vorname als zusammenhängende Wortfolge: alle Teile vor dem
 *  letzten, sofern es mindestens zwei sind und keiner eine Anrede/Partikel ist
 *  («Anna Maria Schmidt» → «Anna Maria»; «Dr. Hans von Arx» → null). */
export function figureForenamePhrase(raw) {
  const tokens = String(raw || '').trim().split(/\s+/).filter(Boolean);
  const head = tokens.slice(0, -1);
  if (head.length < 2 || !head.every(isNamePart)) return null;
  return head.join(' ');
}
