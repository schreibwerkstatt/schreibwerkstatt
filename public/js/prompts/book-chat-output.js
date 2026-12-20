// Ausgabe des agentischen Buch-Chats: der Pflicht-Endpunkt `final_answer`, das
// Sammel-Werkzeug `propose_idee` und die Regel für Fragen zur Aussenwelt. Die
// Lese-Werkzeuge kommen aus dem gemeinsamen Katalog (./chat-tools/), Format und
// Regeln dort (./chat-tools/CLAUDE.md).

import { toolMentions } from './chat-tools/mentions.js';
import { CHAT_IDEEN_MAX } from './chat-caps.js';

// Ideen-Vorschläge als eigenes Werkzeug statt als Feld in final_answer: ein Aufruf
// sammelt sofort (ctx.proposals), auch wenn das Modell danach in Prosa endet statt
// über final_answer — als Feld gingen sie dann verloren.
const PROPOSE_IDEE_TOOL = {
  name: 'propose_idee',
  description: `EIN Punkt, den der Autor als Idee (Pendenz) festhalten kann; er übernimmt jeden einzeln. Für Widerspruch, Fehler, offenen Punkt, Notizwunsch oder einen im Gespräch gefundenen Plan-Schritt. Aufrufen, sobald du ihn nennst, nicht erst am Schluss. Nichts, was schon offen in der Ideenliste steht. Fragt der Autor, wo er ändern muss: je Stelle eine Idee. Höchstens ${CHAT_IDEEN_MAX} pro Antwort.`,
  input_schema: {
    type: 'object',
    properties: {
      content:     { type: 'string',  description: 'Knapper, eigenständig verständlicher Stichpunkt ohne Bezug auf diesen Chat, z.B. «Augenfarbe von Lena: hier grün, in Kapitel 2 blau — vereinheitlichen».' },
      page_id:     { type: 'integer', description: 'Abschnitt, an dem die Korrektur ansetzt (ID aus einem Werkzeug-Ergebnis, nicht geraten).' },
      chapter_id:  { type: 'integer', description: 'Statt page_id: Kapitel, wenn der Punkt kapitelweit gilt. Ohne beides = am Buch.' },
      begruendung: { type: 'string',  description: 'Optional: kurz, was du bemerkt hast.' },
    },
    required: ['content'],
  },
};

const _BOOK_CHAT_OUTPUT_TOOLS = [
  {
    name: 'final_answer',
    description: 'Liefert die Antwort an den User — Pflicht-Endpunkt und ALLERLETZTER Aufruf einer Runde; Freitext ohne final_answer gilt nicht als Antwort. Sprache: die der Userfrage. Jedes wörtliche Zitat der antwort gehört mit {page_id, offset, length, quote} in `zitate`; der Server prüft sie und zeigt sie als Fussnoten. Reale Fakten AUSSERHALB des Manuskripts kannst du nicht prüfen (keine Web-Suche): sag das, beantworte, was das Buch hergibt, und setze recherche_hinweis mit einer präzisen recherche_frage.',
    see: {
      quote_passage: 'Die Zitat-Koordinaten liefert `quote_passage`.',
    },
    input_schema: {
      type: 'object',
      properties: {
        antwort: { type: 'string', description: 'Antwort an den User als Freitext, Markdown erlaubt. Pflichtfeld.' },
        zitate: {
          type: 'array',
          description: 'Alle wörtlichen Zitate der antwort. Halluzinationsschutz: der Server prüft text.slice(offset, offset+length) == quote im aktuellen Abschnittstext.',
          items: {
            type: 'object',
            properties: {
              page_id: { type: 'integer', description: 'Abschnitts-ID des Zitats.' },
              offset:  { type: 'integer', description: 'Start-Offset im Plain-Text (>= 0).' },
              length:  { type: 'integer', description: 'Länge des Zitats in Zeichen (> 0).' },
              quote:   { type: 'string',  description: 'Der exakt zitierte Text (zeichengenau zum Abschnittsinhalt).' },
            },
            required: ['page_id', 'offset', 'length', 'quote'],
          },
        },
        recherche_hinweis: { type: 'boolean', description: 'true, wenn die Frage (auch) reale Fakten ausserhalb des Manuskripts betrifft, die nur eine Web-Recherche klären kann.' },
        recherche_frage:   { type: 'string',  description: 'Mit recherche_hinweis: die Frage, eigenständig formuliert, wie sie der Recherche-Chat bekommen soll.' },
      },
      required: ['antwort'],
    },
  },
];


/**
 * Ausgabe-Werkzeuge des Buch-Chats. `ideen: false` (Rolle ohne Schreibrecht, z.B.
 * Lektor mit allow_lektor_book_chat): ohne `propose_idee` — der User könnte die
 * Vorschläge nicht übernehmen (POST /ideen verlangt editor).
 */
export function bookChatOutputTools({ ideen = true } = {}) {
  return ideen ? _BOOK_CHAT_OUTPUT_TOOLS_IDEEN : _BOOK_CHAT_OUTPUT_TOOLS;
}

const _BOOK_CHAT_OUTPUT_TOOLS_IDEEN = [..._BOOK_CHAT_OUTPUT_TOOLS, PROPOSE_IDEE_TOOL];

export const BOOK_CHAT_OUTPUT_TOOLS = bookChatOutputTools();

/**
 * Verweis auf den Ideen-Chat: bestehende Ideen ändert nur er (Ort, Text, Stufe,
 * Zusammenführen). Ohne den Satz sagte der Buch-Chat auf «häng die Ideen um» nur
 * «kann ich nicht». Steht im System-Block statt in der final_answer-Beschreibung
 * (Werkzeug-Budget). Nur für User mit Schreibrecht — wie `propose_idee`.
 */
export const BOOK_CHAT_IDEEN_CHAT_RULE = 'IDEEN ÄNDERN: Bestehende Ideen umhängen, umformulieren, zusammenführen oder abhaken kannst du nicht. Will der Autor das, sag es kurz und verweise auf den Ideen-Chat beim Ideen-Board, der solche Änderungen als einzeln übernehmbare Vorschläge macht. Deine inhaltliche Einschätzung (welche Idee wohin, welche doppelt) gibst du trotzdem.';

/**
 * Regel für Fragen zur Aussenwelt — hängt der Job (routes/jobs/chat/book-chat-agent.js)
 * an den stabilen System-Block 1. Der Buch-Chat hat KEINE Web-Suche; ohne diese
 * Regel beantwortet das Modell reale Fakten aus seinem Trainingswissen, und die
 * Antwort sieht aus wie ein Befund aus dem Manuskript.
 * @param {string[]} [toolNames]  angebotene Werkzeuge (Mentions-Filter)
 */
export function buildBookChatOutsideWorldRule(toolNames) {
  const m = toolMentions(toolNames);
  const research = m.list(['list_research_items', 'read_research_item'], '/');
  return [
    'AUSSENWELT: Du hast KEINE Web-Suche und kein Wissen ausser dem Manuskript und den Index-Werkzeugen.',
    'Betrifft eine Frage reale Ereignisse, Orte, Personen oder Fakten ausserhalb des Buchs (z.B. «stimmt das historisch?», «wann fiel die Mauer wirklich?»), sag klar, dass der Buch-Chat das nicht prüfen kann, und verweise auf den Recherche-Chat.',
    'Setze dann in `final_answer` `recherche_hinweis: true` und `recherche_frage` (eigenständig formuliert, ohne Bezug auf diesen Chat). Was das Manuskript selbst dazu sagt, beantwortest du trotzdem.',
    ...(research ? [`Ausnahme: was der Autor selbst recherchiert hat, steht im Recherche-Archiv (${research}). Das darfst du heranziehen — kennzeichne es als gesammeltes Material des Autors, nicht als geprüfte Tatsache und nicht als Buchstelle.`] : []),
    'Ausnahme: allgemeine Lebensnormen (Einschulung mit etwa 6 Jahren, Volljährigkeit mit 18, übliches Pensionsalter, Schwangerschaftsdauer u.ä.) darfst du als PRÜFMASSSTAB an die Daten des Buchs anlegen, z.B. «wann sollte X eingeschult werden?» oder «passt das Alter von X zu diesem Ereignis?». Kennzeichne die Norm als Allgemeinwissen (nicht als Buchstelle) und nenne, dass sie je nach Land und Epoche abweichen kann'
      + (m.has('get_figure_age') ? '; Alter rechnest du dabei mit `get_figure_age`.' : '.')
      + ' Das ist kein Fall für den Recherche-Chat — setze `recherche_hinweis` nur, wenn die Antwort an einer konkreten historischen oder regionalen Tatsache hängt.',
  ].join('\n');
}
