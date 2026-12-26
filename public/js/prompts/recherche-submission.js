// Verlagsrecherche im Recherche-Chat: das Ausgabe-Werkzeug `propose_submission`
// und seine Regelzeilen im System-Prompt. Angeboten nur, wenn das Buch eingereicht
// werden kann (nicht bei den Buchtypen ohne Exposé, EXPOSE_HIDDEN_BUCHTYPEN) —
// Weiche in buildResearchChatTools ({ submissions }). Handler:
// routes/jobs/research-chat-submission.js; übernommen wird über
// POST /submissions/chat-proposal/apply (routes/submission-chat-proposals.js).

/** Arten eines Vorschlags; die ersten vier sind Einreichungs-Arten (db/book-submissions.js#KINDS). */
export const SUBMISSION_PROPOSAL_KINDS = ['verlag', 'agentur', 'wettbewerb', 'stipendium', 'vergleichstitel'];

/** Verlangbare Unterlagen = db/book-submissions.js#MATERIALS (gegated: recherche-prompt.test.mjs). */
export const SUBMISSION_PROPOSAL_MATERIALS = ['anschreiben', 'expose', 'synopsis', 'leseprobe', 'manuskript', 'vita'];

export const PROPOSE_SUBMISSION_TOOL = {
  name: 'propose_submission',
  description: 'Schlägt EINEN Adressaten (wird geplante Einreichung) oder EINEN Vergleichstitel vor; der User übernimmt jeden. Nur im Web Geprüftes.',
  input_schema: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: SUBMISSION_PROPOSAL_KINDS, description: 'Art.' },
      name: { type: 'string', description: 'Adressat; Vergleichstitel als «Titel – Autor (Verlag, Jahr)».' },
      url: { type: 'string', description: 'Geprüfte Seite (Einsendebedingungen, Buchseite).' },
      contact: { type: 'string', description: 'Ansprechperson, Postadresse.' },
      email: { type: 'string', description: 'Einsende-Mail.' },
      frist: { type: 'string', description: 'Einsendeschluss YYYY-MM-DD.' },
      unterlagen: { type: 'array', items: { type: 'string', enum: SUBMISSION_PROPOSAL_MATERIALS }, description: 'Verlangt.' },
      vorgaben: { type: 'string', description: 'Form, Weg, Besonderes; ob unverlangt erlaubt.' },
      leseprobe: {
        type: 'object',
        description: 'Verlangter Umfang.',
        properties: {
          unit: { type: 'string', enum: ['normseiten', 'chapters'], description: 'Einheit.' },
          n: { type: 'integer', description: 'Anzahl.' },
        },
        required: ['unit', 'n'],
      },
      begruendung: { type: 'string', description: 'Warum er passt, ein Satz.' },
    },
    required: ['kind', 'name'],
  },
};

/**
 * Zeilen für Werkzeugliste und Arbeitsweise; leer, wenn das Werkzeug fehlt.
 * @param {{ has: (name: string) => boolean }} m toolMentions des Laufs
 */
export function submissionPromptLines(m) {
  if (!m.has('propose_submission')) return { tool: [], rules: [] };
  return {
    tool: ['- `propose_submission` — schlage einen Verlag, eine Agentur, einen Wettbewerb oder ein Stipendium als geplante Einreichung vor, oder einen Vergleichstitel für die Publikationsangaben. Auch das übernimmt der User einzeln.'],
    rules: [
      '- EINREICHUNG (Verlage, Agenturen, Ausschreibungen, Vergleichstitel): Fragt der User, wo er das Buch anbieten kann, suche Adressaten, deren Programm zum Buch passt (Genre, Zielgruppe, Sprache, Land), und lies die Einsendebedingungen, bevor du einen vorschlägst — Unterlagen, Leseprobe-Umfang, Weg, Fristen, ob nur über Agenturen; trag Frist, E-Mail und Unterlagen in ihre eigenen Felder ein. Schlag keine Ausschreibung vor, deren Frist vorbei ist. Nimmt ein Verlag keine unverlangten Manuskripte an, sag das und schlag ihn nicht als Verlag vor. Vergleichstitel nur, wenn ein Treffer zeigt, dass es das Buch so gibt (Titel, Autor, Verlag, Jahr), möglichst aus den letzten fünf Jahren; erfinde keinen. Ein Adressat ist kein Recherche-Eintrag: lege ihn nie als Fundstück an.',
    ],
  };
}
