// Rechts-Werkzeuge (Schweiz) des gemeinsamen Katalogs. Handler:
// routes/jobs/chat-tools/tools-law.js, Arbeitsregeln im Prompt: ../recherche-recht.js.

export const LAW_TOOLS = [
  {
    name: 'lookup_law',
    description: 'Schweizer Gesetzestext statt Web: EIN Artikel eines Erlasses (gesetz + artikel), beim Bundesrecht mit stichtag in der DAMALS geltenden Fassung; oder mit q die passenden Artikel im heute geltenden Recht finden. Für «was galt 1999 bei Notwehr?», «welche Frist gilt für die Haft?». `fassung` sagt, welcher Stand geliefert wurde, `hinweis` nennt Vorbehalte. `gefunden: false` heisst: hier nicht lesbar, nicht: gab es nicht. Alte Bundesfassungen sind oft erst ab Mitte der 1990er lesbar, kantonale nur im heutigen Stand.',
    see: {
      search_court_decisions: 'Wie Gerichte die Bestimmung anwenden → `search_court_decisions`.',
    },
    input_schema: {
      type: 'object',
      properties: {
        gesetz:   { type: 'string', description: 'Abkürzung (StGB, OR, ZGB, StPO) oder SR-/Erlassnummer.' },
        artikel:  { type: 'string', description: 'Artikelnummer, z.B. 33 oder 260bis.' },
        stichtag: { type: 'string', description: 'YYYY-MM-DD: Fassung, die an diesem Tag galt (nur Bundesrecht). Ohne = heute.' },
        kanton:   { type: 'string', description: 'Kürzel (ZH, BE …) für kantonales Recht; Default CH = Bund.' },
        q:        { type: 'string', description: 'Ohne artikel: juristische Stichwörter; mit gesetz nur in diesem Bundeserlass.' },
      },
      required: [],
    },
  },
  {
    name: 'search_court_decisions',
    description: 'Schweizer Gerichtsentscheide (Bundesgericht ab 1875, eidgenössische und kantonale Gerichte): Suche nach Stichwörtern mit Zeitraum und Kanton, je Treffer Fundstelle, Gericht, Datum, Regeste und Auszug. Mit entscheid: EINEN Entscheid lesen, mit query dazu nur die passenden Erwägungen. Zeigt, wie eine Regel angewandt wurde und wie ein Verfahren damals ablief. Keine Treffer = nicht in dieser Sammlung.',
    see: {
      lookup_law: 'Den Gesetzestext selbst → `lookup_law`.',
    },
    input_schema: {
      type: 'object',
      properties: {
        query:     { type: 'string', description: '2–6 juristische Stichwörter, z.B. «Untersuchungshaft Jugendlicher».' },
        von:       { type: 'string', description: 'Entscheide ab (YYYY oder YYYY-MM-DD).' },
        bis:       { type: 'string', description: 'Entscheide bis (YYYY oder YYYY-MM-DD).' },
        kanton:    { type: 'string', description: 'Kürzel (ZH, BE …); CH = Gerichte des Bundes.' },
        entscheid: { type: 'string', description: 'Kennung aus einem Treffer oder Fundstelle («BGE 102 IV 1»).' },
        offset:    { type: 'integer', description: 'Beim Lesen: weiter ab Zeichen (next_offset).' },
      },
      required: [],
    },
  },
];
