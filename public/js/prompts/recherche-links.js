// Verknüpfungen eines Fundstück-Vorschlags (Recherche-Chat, ./recherche.js):
// Schema-Feld `links` von propose_research_item und die Regel dazu. Auflösung und
// Prüfung: db/research-link-resolve.js.

export const PROPOSAL_LINKS_FIELD = {
  type: 'array',
  description: 'Worauf im Buch sich der Eintrag bezieht. Figuren und Orte gehören hierher, nie in tags.',
  items: {
    type: 'object',
    properties: {
      art: { type: 'string', enum: ['figur', 'ort', 'szene', 'beat', 'strang', 'kapitel', 'abschnitt'] },
      id: { type: 'string', description: 'id aus einem Werkzeug-Ergebnis; bei kapitel/abschnitt Pflicht.' },
      name: { type: 'string', description: 'Sonst der exakte Name.' },
    },
    required: ['art'],
  },
};

/** Regelzeile; `m` = toolMentions(toolNames). */
export function proposalLinksRule(m) {
  return '- VERKNÜPFEN: Gib jedem Vorschlag in `links` mit, worauf er sich im Buch bezieht, soweit es aus Frage, Gespräch, Schreibkontext oder Werkzeug-Ergebnissen hervorgeht: die Figur, für die der Autor recherchiert, der Schauplatz, die Szene, der Beat, der Strang, das Kapitel oder der Abschnitt. '
    + 'Figuren und Schauplätze nennst du mit dem exakten Namen aus den Listen oben, alles andere mit der id aus einem Werkzeug-Ergebnis. '
    + 'Nur klarer Bezug, lieber zwei treffende als sechs vage; ohne Bezug lässt du `links` weg. '
    + (m.has('list_book_entities') ? 'Steht die Szene, der Beat oder der Strang im Gespräch, aber ohne id, hol sie mit `list_book_entities`. ' : '')
    + '`tags` sind nur Themen und Sachbegriffe (Epoche, Fachgebiet), nie der Name einer Figur oder eines Schauplatzes. Fehlt einem bestehenden Eintrag eine Verknüpfung, schlage sie mit `item_id` und `links` vor.';
}
