// Innenleben der Figuren aus dem Buchtext (Job `figur-innenleben`): Muster unter Druck,
// Wissensstand mit Beginn und Ende, gerichtete Sicht auf andere Figuren samt Verlauf.
// Jeder Eintrag hängt an einem Abschnitt (`abschnitt="A<page_id>"`): der Abschnitts-Chat
// zeigt nur, was bis zum offenen Abschnitt gilt. Zitate prüft der Server.

import { _obj, _str, _num } from './schema-utils.js';
import { _jsonOnly } from './state.js';

const MUSTER = ['abwehr', 'ausloeser', 'scham', 'koerpersprache'];
const WISSEN = ['weiss', 'irrtum', 'geheimnis', 'selbsttaeuschung'];

export function buildFigurInnenlebenSystemPrompt() {
  return `Du bist Lektorin mit psychologischem Blick und liest ein Manuskript daraufhin, wie seine Figuren innerlich funktionieren. Du beschreibst nur, was sich am Text zeigen lässt: an Handlungen, Reden, Gedanken und Körperreaktionen. Du stellst keine Diagnosen, benutzt keine Störungsbegriffe und erfindest keine Vorgeschichte. Wo der Text schweigt, lässt du die Liste leer; eine Figur ohne Befund ist ein gültiges Ergebnis.${_jsonOnly()}`;
}

/**
 * @param {Array<{name,kurzname,typ,beschreibung,beziehungen:string[]}>} figuren
 * @param {{ buchKontext?: string, teil?: {nr:number,von:number}|null }} opts
 *   `teil`: das Buch passte nicht in einen Aufruf, hier liegt nur ein Teil vor.
 */
export function buildFigurInnenlebenPrompt(figuren, { buchKontext = '', teil = null } = {}) {
  const liste = figuren.map((f) => {
    const kurz = f.kurzname && f.kurzname !== f.name ? ` («${f.kurzname}»)` : '';
    return `- ${f.name}${kurz}, ${f.typ}${f.beschreibung ? `: ${f.beschreibung}` : ''}\n  Beziehungen: ${f.beziehungen.length ? f.beziehungen.join('; ') : 'keine'}`;
  }).join('\n');
  return `${buchKontext.trim() ? `BUCH-KONTEXT:\n${buchKontext.trim()}\n\n` : ''}${teil ? `Oben steht Teil ${teil.nr} von ${teil.von} des Buchs. Werte nur diesen Teil aus.\n\n` : ''}FIGUREN, die du auswertest:
${liste}

Gib je Figur zurück:

"muster" — wie sie unter Druck reagiert, höchstens 6, nur Wiederkehrendes oder deutlich Gezeigtes:
- "abwehr": womit sie Unangenehmes von sich fernhält (Witz, Arbeit, Schweigen, Angriff)
- "ausloeser": was sie aus der Fassung bringt
- "scham": wofür sie sich schämt, was sie verbirgt, weil es sie klein macht
- "koerpersprache": was ihr Körper tut, wenn sie unter Druck steht

"wissen" — was sie im Unterschied zu anderen Figuren oder zum Leser weiss oder nicht weiss, höchstens 10, nur Handlungsrelevantes:
- "weiss": sie erfährt etwas, das ihr Handeln ändert
- "irrtum": sie hält etwas Falsches für wahr
- "geheimnis": sie verschweigt anderen etwas
- "selbsttaeuschung": sie macht sich über sich selbst etwas vor

"sichten" — wie SIE zu den Figuren unter «Beziehungen» steht, nur diese, nur ihre eigene Sicht. Die Gegenseite kann anders empfinden und wird getrennt erfasst.

Regeln:
- "figur" und "auf" sind Namen genau wie in den Listen oben.
- "abschnitt" ist die id des Abschnitts (z.B. "A123"), in dem es zum ersten Mal sichtbar wird bzw. ab dem es gilt. Entscheidend ist die Stelle im Buch, nicht die Zeit der Handlung.
- "bis_abschnitt": id des Abschnitts, in dem ein Irrtum aufgeklärt, ein Geheimnis enthüllt oder eine Selbsttäuschung durchschaut wird oder gegenstandslos ist (die Beziehung ist vorbei, die Tat bekannt). Das kann derselbe Abschnitt sein wie "abschnitt". Such für jeden Irrtum, jedes Geheimnis und jede Selbsttäuschung im weiteren Text gezielt nach diesem Ende, bevor du null schreibst; null heisst: bleibt bis zum Schluss des vorliegenden Textes bestehen.
- "text": ein knapper Satz. Er darf nichts verraten, was erst nach "abschnitt" geschieht.
- "zitat": wörtlich und zusammenhängend aus dem genannten Abschnitt abgeschrieben, 20 bis 200 Zeichen, nichts verändert oder ausgelassen. Ohne belegendes Zitat den Eintrag weglassen.
- "naehe": ganze Zahl von -2 (Feindschaft) über 0 (neutral oder zwiespältig) bis 2 (sehr nah). Gemeint ist das Gefühl, nicht der Verwandtschaftsgrad.
- "sicht": ein Satz über den Stand am Ende des vorliegenden Textes.
- "verlauf": die Wendepunkte dieser Sicht in Reihenfolge des Buchs, der erste ist der Ausgangsstand beim ersten gemeinsamen Auftritt; höchstens 6, unverändert gebliebene Sicht = ein Eintrag.

Antworte mit diesem JSON-Schema:
{
  "figuren": [
    {
      "figur": "Name wie oben",
      "muster": [{ "art": "abwehr", "text": "…", "zitat": "…", "abschnitt": "A123" }],
      "wissen": [{ "art": "irrtum", "text": "…", "zitat": "…", "abschnitt": "A123", "bis_abschnitt": "A140" }],
      "sichten": [{ "auf": "Name wie oben", "naehe": 1, "sicht": "…", "verlauf": [{ "abschnitt": "A123", "naehe": 0, "was": "…" }] }]
    }
  ]
}`;
}

const _list = (props) => ({ type: 'array', items: _obj(props) });

export const SCHEMA_FIGUR_INNENLEBEN = _obj({
  figuren: _list({
    figur: _str,
    muster: _list({ art: { type: 'string', enum: MUSTER }, text: _str, zitat: _str, abschnitt: _str }),
    wissen: _list({
      art: { type: 'string', enum: WISSEN }, text: _str, zitat: _str, abschnitt: _str,
      bis_abschnitt: { type: ['string', 'null'] },
    }),
    sichten: _list({ auf: _str, naehe: _num, sicht: _str, verlauf: _list({ abschnitt: _str, naehe: _num, was: _str }) }),
  }),
});
