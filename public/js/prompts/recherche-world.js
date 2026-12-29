// Welt-Kontext und Suchaufwand des Recherche-Chats (./recherche.js).
//
// Der System-Prompt wird bei jeder neuen Session frisch in den Cache geschrieben. Er
// trägt darum von Figuren und Schauplätzen nur die Namen, dazu die Beschreibung der
// vordersten Figuren; was die Frage nennt, steht mit Beschreibung vor der Frage
// (buildMentionedEntitiesBlock, Auswahl routes/jobs/research-chat-world.js).

import { toolMentions } from './chat-tools/mentions.js';

// Namen je Liste im System-Prompt; der Rest ist ausgewiesen, mit dem Weg zur ganzen Liste.
const PRELOAD_ENTITY_MAX = 120;
// Figuren mit Beschreibung (kuratierte Reihenfolge des Buchs: die wichtigen stehen vorn).
const FIGURES_WITH_CONTEXT = 12;

const _line = (e) => `- ${e.name}${e.kontext ? ` — ${e.kontext}` : ''}`;

export function buildResearchWorldBlock(figures = [], locations = [], toolNames) {
  const m = toolMentions(toolNames);
  const block = (label, arr, art, what, withContext) => {
    if (!arr.length) return '';
    const shown = arr.slice(0, PRELOAD_ENTITY_MAX);
    const lines = shown.slice(0, withContext).map(_line);
    const names = shown.slice(withContext).map(e => e.name);
    if (names.length) lines.push(`${lines.length ? 'Weitere, nur Namen: ' : ''}${names.join('; ')}`);
    if (arr.length > shown.length) {
      lines.push(`(NUR ${shown.length} von ${arr.length} aufgeführt. ${m.fullList('list_book_entities', `${what} (art=${art})`, 'Schliesse aus dem Fehlen eines Eintrags nichts.')})`);
    }
    return `\n${label}:\n${lines.join('\n')}\n`;
  };
  return block('Figuren des Buchs (Kontext — nutze sie, um gezielt FÜR die Geschichte zu recherchieren)', figures, 'figur', 'Figuren', FIGURES_WITH_CONTEXT)
    + block('Schauplätze des Buchs (Kontext, nur Namen)', locations, 'ort', 'Schauplätze', 0);
}

/** Beschreibung der in der Frage genannten Figuren/Schauplätze — vor die Frage (userPreamble). */
export function buildMentionedEntitiesBlock({ figures = [], locations = [] } = {}) {
  const lines = [...figures, ...locations].filter(e => e?.kontext).map(_line);
  return lines.length ? `IN DER FRAGE GENANNT (Figuren und Schauplätze des Buchs):\n${lines.join('\n')}` : '';
}

/**
 * Suchaufwand nach Grösse der Frage. Jede Suche legt ihre Treffer in den Prompt und wird
 * bezahlt; bei einem Gebäude ohne Online-Quelle bringt die zehnte Variante desselben
 * Suchbegriffs nichts.
 */
export function lookupEffortRule() {
  return '- AUFWAND NACH FRAGE: Eine kleine Sachfrage (Stil oder Alter eines Gebäudes, wo etwas lag, ein Datum, ein Begriff) schlägst du nach, du erforschst sie nicht: meist 1–3 Web-Suchen, höchstens 4, dann antwortest du in wenigen Sätzen. '
    + 'Bringen zwei verschieden formulierte Suchen nichts Neues, hör auf, statt weitere Varianten desselben Begriffs zu probieren: sag, was belegt ist und was offen bleibt, und biete in einem Satz an, gründlicher weiterzusuchen. '
    + 'Mehr Suchen brauchst du nur für breite Fragen (mehrere Teilfragen, Zeitraum, Vergleich, Liste) oder wenn der Autor ausdrücklich gründlich oder weiter suchen lässt.';
}

/**
 * Abschluss nach der letzten Suche. Mit der serverseitigen Suche laufen Suchen und
 * Antwort in einem Zug; ohne diese Regel schreibt das Modell die Antwort dort gleich
 * als Text, ohne Quellenliste und mit blosser Rückfrage statt Vorschlag.
 */
export function searchClosingRule() {
  return '- NACH DER LETZTEN SUCHE: Schreib die Antwort nicht als gewöhnlichen Text, sondern ruf in EINEM Zug `propose_research_item` für die brauchbaren, belegten Funde (meist einer, Zusammengehöriges in einem Eintrag, mit den URLs) und `final_answer` mit `quellen` auf. '
    + 'Frag nicht «Soll ich das als Eintrag vorschlagen?» — der Vorschlag selbst ist die Frage, der Autor nimmt ihn an oder nicht. Ohne belegten Fund entfällt der Vorschlag, `final_answer` nie.';
}
