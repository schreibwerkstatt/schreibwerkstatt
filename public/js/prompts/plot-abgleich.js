// Plot-Werkstatt, «Plan gegen Text» (Job plot-abgleich, docs/plot.md): drei Prompts.
//   Orten     — welcher Abschnitt erzählt den geplanten Beat? Über die Inhaltsangaben
//               aller Abschnitte, dazu die Treffer der Ähnlichkeitssuche als Hinweis.
//   Abgleich  — steht das Ereignis wirklich in diesem Abschnitt, und was ist anders
//               erzählt als geplant? Am Volltext, mit wörtlichem Zitat.
//   Bündeln   — ein Beat steht in mehreren Abschnitten: EIN Satz, der für alle gilt.
// Beschreibend, nicht wertend: eine Abweichung ist eine Beobachtung für die Autorin,
// kein Fehler — oft ist der Text besser als der Plan.

import { _obj, _str } from './schema-utils.js';
import { _jsonOnly } from './state.js';
import { DATEN_REGEL, plotSprachRegel } from './plot/board.js';
import { _q } from './plot/lines.js';

export const ABGLEICH_DECKUNG_ENUM = ['erzaehlt', 'angedeutet', 'nein'];

export function buildPlotAbgleichSystemPrompt() {
  return `Du bist eine genaue Leserin. Du vergleichst den Plan eines Buches (Beats: einzelne Handlungspunkte) mit dem geschriebenen Text. Du beschreibst, was dasteht. Du bewertest nicht, schlägst nichts vor und schreibst keinen Text für das Buch.${_jsonOnly()}`;
}

function _beatLines(beats) {
  return beats.map(b => {
    const extra = [
      b.figuren?.length ? `Figuren: ${b.figuren.join(', ')}` : '',
      b.zeit ? `Zeit: ${b.zeit}` : '',
      b.strang ? `Strang: ${b.strang}` : '',
      b.maxAbschnitte > 2 ? `mehrere Planpunkte, bis zu ${b.maxAbschnitte} Abschnitte` : '',
      b.hinweis?.length ? `Ähnlichkeitssuche nennt: ${b.hinweis.join(', ')}` : '',
    ].filter(Boolean).join('; ');
    const besch = String(b.beschreibung || '').trim();
    return `- Beat ${b.id}: ${_q(b.titel)}${extra ? ` (${extra})` : ''}${besch ? `\n  Plan: ${_q(besch)}` : '\n  (nur Titel, keine Beschreibung)'}`;
  }).join('\n');
}

/** @param {{ beats: object[], abschnitte: Array<{ nr, titel, pfad?: string[], inhalt: string|null, text?: string|null }> }} p
 *  `text` = ganzer Abschnitt, wo keine geltende Inhaltsangabe vorliegt. */
export function buildPlotOrtenPrompt({ beats, abschnitte }) {
  const lines = abschnitte.map(a =>
    `[${a.nr}] ${a.pfad?.length ? `${a.pfad.join(' › ')} › ` : ''}${_q(a.titel)}: ${a.text ? `(ganzer Text) ${_q(a.text)}` : a.inhalt ? _q(a.inhalt) : '(keine Inhaltsangabe)'}`).join('\n');
  return `Finde zu jedem geplanten Beat die Abschnitte des Buches, die dieses Ereignis ERZÄHLEN.

${DATEN_REGEL}

ABSCHNITTE DES BUCHES (Nummer, Ort, Inhaltsangabe, in Lesereihenfolge):
${lines}

GEPLANTE BEATS:
${_beatLines(beats)}

Regeln:
- Gesucht ist das Ereignis selbst, nicht dasselbe Thema oder dieselben Figuren. Ein Abschnitt, der später darauf zurückblickt, zählt nur, wenn kein anderer das Ereignis erzählt.
- Nenne je Beat höchstens zwei Abschnitte, den wahrscheinlichsten zuerst.
- Ausnahme: ein Beat mit dem Vermerk «mehrere Planpunkte» verteilt sich oft über mehrere Abschnitte. Geh seinen Plan Punkt für Punkt durch und trage in "punkte" zu jedem Punkt, der ein Ereignis nennt, die Abschnitte ein, die ihn erzählen (Stichwort, Nummern). Danach stehen in "abschnitte" die wichtigsten davon, so viele wie im Vermerk erlaubt. Bei allen anderen Beats bleibt "punkte" leer.
- Eine Inhaltsangabe lässt Einzelheiten weg: nenne einen Abschnitt auch dann, wenn das Ereignis nach Ort, Zeit und Handlung dort stehen müsste.
- Die Nennungen der Ähnlichkeitssuche sind nur ein Hinweis und oft falsch.
- Passt kein Abschnitt, gib eine leere Liste.
- Jeder Beat kommt genau einmal vor.

Antworte mit diesem JSON:
{ "orte": [ { "beat": 12, "punkte": [], "abschnitte": [3, 7] }, { "beat": 15, "punkte": [ { "punkt": "…", "abschnitte": [4] } ], "abschnitte": [4, 9, 11] } ] }`;
}

export const SCHEMA_PLOT_ORTEN = _obj({
  orte: { type: 'array', items: _obj({
    beat: { type: 'integer' },
    punkte: { type: 'array', items: _obj({
      punkt: _str,
      abschnitte: { type: 'array', items: { type: 'integer' } },
    }) },
    abschnitte: { type: 'array', items: { type: 'integer' } },
  }) },
});

/** @param {{ beats: object[], abschnitt: { titel, pfad?: string[], text, teil?: number, teile?: number }, locale?: string }} p */
export function buildPlotAbgleichPrompt({ beats, abschnitt, locale = 'de-CH' }) {
  const ort = [...(abschnitt.pfad || []), abschnitt.titel].filter(Boolean).join(' › ');
  const teil = abschnitt.teile > 1 ? ` (Teil ${abschnitt.teil} von ${abschnitt.teile})` : '';
  return `Prüfe zu jedem Beat, ob der folgende Abschnitt das geplante Ereignis erzählt und was er anders erzählt als geplant.

${DATEN_REGEL} Das gilt auch für den ganzen Buchtext zwischen den Marken.

ABSCHNITT ${_q(ort)}${teil}:
<<<TEXT
${abschnitt.text}
TEXT>>>

GEPLANTE BEATS:
${_beatLines(beats)}

Je Beat:
- "deckung": "erzaehlt" = das Ereignis geschieht hier im Text (auch gerafft); "angedeutet" = es wird nur erwähnt, erinnert oder vorausgesetzt; "nein" = es steht nicht hier. Gleiche Figuren, gleicher Ort oder gleiches Thema genügen NICHT.
- "zitat": die Stelle, die das am besten belegt, WÖRTLICH und zusammenhängend aus dem Abschnitt, höchstens 30 Wörter. Bei "nein" leer.
- "abweichung": EIN Satz nach dem Muster «Geplant war …, erzählt wird …», wenn der Text den KERN des Beats anders erzählt: wer handelt, was geschieht, warum, mit welchem Ausgang, oder ob es als Szene oder nur als Bericht vorkommt. Sonst leer. Bei "nein" leer.

Regeln zur Abweichung:
- Der Kern ist das, worauf der Beat hinausläuft. Prüfe: würde die Autorin den Beat umschreiben, wenn sie den Text danebenlegt? Ein einzelnes Detail (eine Nebenfigur, ein Gegenstand, ein ungenaues Datum, eine Nebenhandlung) genügt nicht.
- Ein Beat ohne Beschreibung hat keinen ausgeführten Plan: das Feld bleibt leer. Lies nichts aus dem Titel heraus.
- Nur, was der Plan ausdrücklich sagt und der Text anders macht. Mehr Einzelheiten im Text, andere Wortwahl oder knappere Darstellung sind keine Abweichung.
- Du siehst nur diesen Abschnitt. Behaupte nicht, etwas fehle im Buch; es kann in einem anderen Abschnitt stehen.
- Beschreibe, werte nicht, gib keinen Rat. Ist der Text gegenüber dem Plan stimmig, bleibt das Feld leer. Leer ist das normale Ergebnis.
${plotSprachRegel(locale)} Ausgenommen ist "zitat": es bleibt buchstabengetreu.

Antworte mit diesem JSON, ein Eintrag je Beat:
{ "beats": [ { "beat": 12, "deckung": "erzaehlt|angedeutet|nein", "zitat": "…", "abweichung": "" } ] }`;
}

export const SCHEMA_PLOT_ABGLEICH = _obj({
  beats: { type: 'array', items: _obj({
    beat: { type: 'integer' },
    deckung: { type: 'string', enum: ABGLEICH_DECKUNG_ENUM },
    zitat: _str,
    abweichung: _str,
  }) },
});

/** Beats, die in mehreren Abschnitten stehen und in keinem ganz nach Plan.
 *  @param {{ beats: Array<object & { stellen: Array<{ ort, deckung, abweichung, zitat }> }>, locale?: string }} p */
export function buildPlotBuendelnPrompt({ beats, locale = 'de-CH' }) {
  const bloecke = beats.map(b => `${_beatLines([b])}
${b.stellen.map((s, i) => `  Stelle ${i + 1}, ${_q(s.ort)}, ${s.deckung === 'erzaehlt' ? 'erzählt' : 'nur angedeutet'}: ${s.abweichung ? _q(s.abweichung) : 'keine Abweichung'}\n    Zitat: ${_q(s.zitat)}`).join('\n')}`).join('\n\n');
  return `Jeder dieser geplanten Beats steht an mehreren Stellen des Buches. Zu jeder Stelle liegt ein Befund vor, der NUR diesen einen Abschnitt kennt. Fasse die Befunde je Beat zu einer Aussage zusammen, die für alle Stellen zusammen stimmt.

${DATEN_REGEL}

BEATS MIT IHREN STELLEN (in Lesereihenfolge des Buches):
${bloecke}

Je Beat:
- "abweichung": EIN Satz nach dem Muster «Geplant war …, erzählt wird …», was das Buch über alle Stellen hinweg im Kern anders erzählt als geplant. Leer, wenn die Stellen zusammen den Kern des Plans erzählen.
- "stelle": die Nummer der Stelle, die den Satz am besten belegt; bei leerer Abweichung die Stelle, die den Beat am besten erzählt.

Regeln:
- Was an einer Stelle fehlt und an einer anderen steht, ist keine Abweichung. Der Satz darf keiner Stelle widersprechen.
- Verteilt sich der Beat auf mehrere Stellen, zählt, was sie zusammen erzählen.
- Widersprechen sich zwei Stellen, erzählt das Buch eine Entwicklung: nenne sie in dieser Folge («erst …, später …»). Schwäche keine Stelle ab, um sie an die andere anzupassen («höchstens», «nur noch»).
- Stütze dich nur auf die Befunde und Zitate, ergänze nichts. Dass etwas NICHT vorkommt, schreibst du nur, wenn ein Befund es ausdrücklich sagt. Ein einzelnes Detail ist keine Abweichung.
- Beschreibe, werte nicht, gib keinen Rat.
${plotSprachRegel(locale)}

Antworte mit diesem JSON, ein Eintrag je Beat:
{ "beats": [ { "beat": 12, "abweichung": "", "stelle": 1 } ] }`;
}

export const SCHEMA_PLOT_BUENDELN = _obj({
  beats: { type: 'array', items: _obj({
    beat: { type: 'integer' },
    abweichung: _str,
    stelle: { type: 'integer' },
  }) },
});
