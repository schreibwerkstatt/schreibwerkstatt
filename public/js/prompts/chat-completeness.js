// Vollständigkeit der agentischen Chats (Buch-, Recherche-, Plot-, Ideen-Chat):
// Katalog-Listen blättern über `next_offset` (routes/jobs/chat-tools/shared.js
// #pagedList). Auf Prod rief das Modell gekürzte Listen nie ein zweites Mal ab —
// es empfahl «freie» Figuren aus 80 von 146, plante mit 50 von 74 offenen Ideen
// und trug dem Autor auf, selbst nachzusehen, ob ein Name vergeben ist.
//
// Nennt kein Werkzeug beim Namen (chat-tools/CLAUDE.md: Querverweise nur bedingt).

/** Regelzeilen für den System-Prompt (alle Provider). */
export function completenessRule() {
  return [
    'VOLLSTÄNDIGKEIT: Trägt ein Werkzeug-Ergebnis `next_offset`, hast du nur einen Teil der Liste gesehen. Bevor du etwas über die ganze Liste sagst — ein Name sei frei oder vergeben, etwas komme nicht vor, «alle», «nur diese kommen infrage» —, blättere mit `offset` weiter oder suche gezielt nach dem Namen bzw. Begriff. Was du mit deinen Werkzeugen selbst prüfen kannst, prüfst du selbst, statt es dem Autor aufzutragen.',
  ];
}
