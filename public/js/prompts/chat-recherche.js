// Übergabe an den Recherche-Chat: Werkzeug `propose_recherche` (Buch-, Plot- und
// Ideen-Chat) und die Aussenwelt-Regel der Vorschlags-Chats (Plot, Ideen). Der Buch-Chat
// hat seine eigene Fassung der Regel (./book-chat-output.js#buildBookChatOutsideWorldRule),
// weil er zusätzlich Quellen und Alters-Rechnung nennt. Server: routes/jobs/recherche-handoff.js.

// Eigenes Werkzeug statt eines Felds in final_answer: ein Aufruf sammelt sofort, auch
// wenn das Modell danach in Prosa endet. Wann es dran ist, sagt die Aussenwelt-Regel.
export const PROPOSE_RECHERCHE_TOOL = {
  name: 'propose_recherche',
  description: 'Bietet dem Autor an, eine Frage zu realen Fakten ausserhalb des Manuskripts an den Recherche-Chat (mit Web-Suche) zu übergeben. Höchstens ein Aufruf pro Antwort; die Antwort selbst gibst du trotzdem.',
  input_schema: {
    type: 'object',
    properties: {
      frage: { type: 'string', description: 'Die Frage, eigenständig formuliert und ohne Bezug auf diesen Chat, wie sie der Recherche-Chat bekommen soll.' },
    },
    required: ['frage'],
  },
};

const ARCHIV = ['search_research_passages', 'read_research_item', 'list_research_items'];

/**
 * Aussenwelt-Regel der Vorschlags-Chats, agentischer Pfad. Ohne sie beantwortet das
 * Modell reale Fakten aus dem Trainingswissen, und ein Beat stützt sich darauf wie auf
 * einen Befund.
 * @param {object} m     toolMentions(toolNames)
 * @param {string} was   woran die Tatsache hängt, z.B. «ein Beat»
 */
export function outsideWorldRule(m, was) {
  const archiv = m.list(ARCHIV);
  return [
    `AUSSENWELT: Du hast keine Web-Suche. Reale Tatsachen ausserhalb des Buchs (Recht, Militär, Medizin, Technik, Zeitgeschichte) behauptest du nicht aus dem Gedächtnis. Hängt ${was} an einer solchen Tatsache:`,
    ...(archiv ? [`- Sieh zuerst im Recherche-Archiv des Autors nach (${archiv}). Was dort steht, nennst du als gesammeltes Material des Autors, nicht als geprüfte Tatsache.`] : []),
    `- ${archiv ? 'Steht dort nichts Passendes, kennzeichne' : 'Kennzeichne'} die Tatsache in der Antwort als ungeprüft${m.has('propose_recherche') ? ' und gib die Frage mit `propose_recherche` an den Recherche-Chat weiter: höchstens EIN Aufruf pro Antwort, mehrere Fragen in einem Text gebündelt. Das ist kein Vorschlag und bekommt keine `ref`-Nummer' : ''}.`,
    '- Allgemeine Lebensnormen (Einschulung mit etwa 6 Jahren, Volljährigkeit mit 18, Schwangerschaftsdauer) darfst du als Allgemeinwissen heranziehen.',
  ];
}
