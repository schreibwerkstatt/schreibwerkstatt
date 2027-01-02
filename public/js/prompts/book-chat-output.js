// Ausgabe des agentischen Buch-Chats: der Pflicht-Endpunkt `final_answer`, die
// Sammel-Werkzeuge `propose_idee` und `propose_recherche` und die Regel für Fragen
// zur Aussenwelt. Die
// Lese-Werkzeuge kommen aus dem gemeinsamen Katalog (./chat-tools/), Format und
// Regeln dort (./chat-tools/CLAUDE.md).

import { toolMentions } from './chat-tools/mentions.js';
import { CHAT_IDEEN_MAX } from './chat-caps.js';
import { PROPOSE_RECHERCHE_TOOL } from './chat-recherche.js';

// Ideen-Vorschläge als eigenes Werkzeug statt als Feld in final_answer: ein Aufruf
// sammelt sofort (ctx.proposals), auch wenn das Modell danach in Prosa endet statt
// über final_answer — als Feld gingen sie dann verloren. Geteilt mit dem
// Recherche-Chat (./recherche.js#buildResearchChatTools, Suchweg Anthropic).
export const PROPOSE_IDEE_TOOL = {
  name: 'propose_idee',
  description: `EIN Punkt, den der Autor als Idee (Pendenz) festhalten kann; er übernimmt jeden einzeln. Für Widerspruch, Fehler, offenen Punkt, Notizwunsch oder einen im Gespräch gefundenen Plan-Schritt. Aufrufen, sobald du ihn nennst, nicht erst am Schluss. Nichts, was schon offen in der Ideenliste steht oder in diesem Gespräch vorgeschlagen ist. Fragt der Autor, wo er ändern muss: je Stelle eine Idee. Höchstens ${CHAT_IDEEN_MAX} pro Antwort.`,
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
    description: 'Liefert die Antwort an den User — Pflicht-Endpunkt und ALLERLETZTER Aufruf einer Runde; Freitext ohne final_answer gilt nicht als Antwort. Sprache: die der Userfrage. Jedes wörtliche Zitat der antwort gehört mit {page_id, quote} in `zitate`; der Server sucht und prüft die Stelle und zeigt sie als Fussnote.',
    input_schema: {
      type: 'object',
      properties: {
        antwort: { type: 'string', description: 'Antwort an den User als Freitext, Markdown erlaubt. Pflichtfeld.' },
        zitate: {
          type: 'array',
          description: 'Alle wörtlichen Zitate der antwort. Halluzinationsschutz: der Server sucht jedes im aktuellen Abschnittstext; was dort nicht steht, erscheint als ungültig.',
          items: {
            type: 'object',
            properties: {
              page_id: { type: 'integer', description: 'Abschnitts-ID des Zitats.' },
              quote:   { type: 'string',  description: 'Der exakt zitierte Text (zeichengenau zum Abschnittsinhalt).' },
            },
            required: ['page_id', 'quote'],
          },
        },
      },
      required: ['antwort'],
    },
  },
];


/**
 * Ausgabe-Werkzeuge des Buch-Chats. `ideen: false` (Rolle ohne Schreibrecht, z.B.
 * Lektor mit allow_lektor_book_chat): ohne `propose_idee` — der User könnte die
 * Vorschläge nicht übernehmen (POST /ideen verlangt editor). `propose_recherche`
 * gibt es für jede Rolle (die Karte zeigt den Knopf nur bei aktivem Recherche-Chat).
 */
export function bookChatOutputTools({ ideen = true } = {}) {
  return ideen ? _BOOK_CHAT_OUTPUT_TOOLS_IDEEN : _BOOK_CHAT_OUTPUT_TOOLS_BASE;
}

const _BOOK_CHAT_OUTPUT_TOOLS_BASE = [..._BOOK_CHAT_OUTPUT_TOOLS, PROPOSE_RECHERCHE_TOOL];
const _BOOK_CHAT_OUTPUT_TOOLS_IDEEN = [..._BOOK_CHAT_OUTPUT_TOOLS_BASE, PROPOSE_IDEE_TOOL];

export const BOOK_CHAT_OUTPUT_TOOLS = bookChatOutputTools();

/**
 * Verweis auf den Ideen-Chat: bestehende Ideen ändert nur er (Ort, Text, Stufe,
 * Zusammenführen). Ohne den Satz sagte der Buch-Chat auf «häng die Ideen um» nur
 * «kann ich nicht». Steht im System-Block statt in der final_answer-Beschreibung
 * (Werkzeug-Budget). Nur für User mit Schreibrecht — wie `propose_idee`.
 */
export const BOOK_CHAT_IDEEN_CHAT_RULE = 'IDEEN ÄNDERN: Bestehende Ideen umhängen, umformulieren, zusammenführen oder abhaken kannst du nicht. Will der Autor das, sag es kurz und verweise auf den Ideen-Chat beim Ideen-Board, der solche Änderungen als einzeln übernehmbare Vorschläge macht. Deine inhaltliche Einschätzung (welche Idee wohin, welche doppelt) gibst du trotzdem.';

/**
 * Planungsantworten («wie geht es weiter?»): empfohlene Schritte gleich als Ideen abgeben.
 * Die Nachfrage im Loop (agentic-chat/proposal-followup.js) greift nur bei angekündigten
 * Vorschlägen; ohne die Regel bleibt ein Plan reiner Text, den der Autor von Hand überträgt.
 */
export function planIdeasRule(m) {
  if (!m.has('propose_idee')) return [];
  return ['PLANUNG FESTHALTEN: Fragt der Autor nach dem weiteren Verlauf (kommende Kapitel, Reihenfolge, Übergänge, offene Handlungsfragen) und empfiehlst du konkrete Schritte, gib die tragenden in derselben Antwort mit `propose_idee` ab, ohne dass er darum bittet: je Schritt eine Idee, an dem Kapitel oder Abschnitt, in den er gehört, auch wenn dort noch nichts steht.'
    + (m.has('list_chapters') ? ' Kennst du dessen ID nicht, hol sie mit `list_chapters`.' : '')
    + ' Nur, was du selbst beiträgst und empfiehlst; nicht, was der Autor in seiner Frage schon festgelegt hat, und bei mehreren Möglichkeiten nur die, die du empfiehlst. Lob, Einschätzungen und Antworten auf Faktenfragen sind keine Idee.'];
}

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
    ...(m.has('propose_recherche')
      ? ['Rufe dann `propose_recherche` mit der Frage auf (eigenständig formuliert, ohne Bezug auf diesen Chat) — der Autor bekommt so einen Knopf zur Übergabe. Was das Manuskript selbst dazu sagt, beantwortest du trotzdem in `final_answer`.']
      : ['Was das Manuskript selbst dazu sagt, beantwortest du trotzdem.']),
    ...(research ? [`Ausnahme: was der Autor selbst recherchiert hat, steht im Recherche-Archiv (${research}). Das darfst du heranziehen — kennzeichne es als gesammeltes Material des Autors, nicht als geprüfte Tatsache und nicht als Buchstelle.`] : []),
    ...m.ifAll(['list_sources'], 'Ebenso die Quellen des Buchs (`list_sources`): Literaturangaben des Autors. Vom Inhalt einer Quelle kennst du nur Notiz und PDF-Anfang — mehr nicht behaupten.'),
    'Ausnahme: allgemeine Lebensnormen (Einschulung mit etwa 6 Jahren, Volljährigkeit mit 18, übliches Pensionsalter, Schwangerschaftsdauer u.ä.) darfst du als PRÜFMASSSTAB an die Daten des Buchs anlegen, z.B. «wann sollte X eingeschult werden?» oder «passt das Alter von X zu diesem Ereignis?». Kennzeichne die Norm als Allgemeinwissen (nicht als Buchstelle) und nenne, dass sie je nach Land und Epoche abweichen kann'
      + (m.has('get_figure_age') ? '; Alter rechnest du dabei mit `get_figure_age`.' : '.')
      + ` Das ist kein Fall für den Recherche-Chat${m.has('propose_recherche') ? ' — `propose_recherche` nur, wenn die Antwort an einer konkreten historischen oder regionalen Tatsache hängt' : ''}.`,
  ].join('\n');
}
