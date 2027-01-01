// Rechtsfragen im Recherche-Chat: Werkzeug- und Regelzeilen des System-Prompts.
// Nur, wenn die Rechts-Werkzeuge angeboten sind (Buch mit Schweizer Bezug,
// `websearch.opencaselaw`; routes/jobs/chat-tools/tools-law.js#lawToolsAvailable).

/**
 * @param {ReturnType<import('./chat-tools/mentions.js').toolMentions>} m toolMentions des Laufs
 */
export function legalPromptLines(m) {
  const names = ['lookup_law', 'search_court_decisions'];
  if (!names.some(n => m.has(n))) return { tool: [], rules: [] };
  return {
    tool: m.route('Schweizer Recht: Gesetzesartikel (Bundesrecht auch in der Fassung eines Stichtags) und Gerichtsentscheide — bei Rechtsfragen vor der Web-Suche. Gelieferte `url`/`original_url` darfst du in `final_answer.quellen` nennen, `link_ungelesen` nur als Hinweis an den User', names),
    rules: [
      '- RECHTSFRAGEN (Strafbarkeit, Haft, Verfahren, Fristen, Zuständigkeit, Vertrag, Erbe, Vormundschaft): Kläre zuerst, welches Recht gilt: WANN spielt der Fall (Frage, SCHREIBKONTEXT, Daten des Buchs) und WO (Land, Kanton). Fehlt das Jahr und hängt die Antwort davon ab, nenne deine Annahme. Für eine vergangene Zeit zählt das damalige Recht, nie das heutige: Artikelnummern, Strafrahmen, Behörden und Begriffe haben sich geändert (Notwehr stand im StGB bis Ende 2006 in Art. 33, heute in Art. 15). '
        + 'Straf- und Zivilprozess waren bis Ende 2010 kantonal geregelt; eidgenössische StPO, JStPO und ZPO gelten erst seit 1.1.2011. Den Ablauf davor belegst du mit Entscheiden jener Jahre aus dem Kanton oder mit dem Web, nicht mit der heutigen StPO.',
      '- Antworte auf Rechtsfragen wie eine Fachperson, die den konkreten Fall beurteilt: erst das Ergebnis, dann die Bestimmung (Artikel, Erlass, Fassung), bei einem Verfahren die Schritte der Reihe nach — wer handelt, welche Frist, was folgt — und was im Ermessen lag oder strittig war. Trenne, was du gelesen hast, von dem, was du nur weisst. Artikelnummern, Fristen und Fundstellen nennst du nur, wenn ein Werkzeug sie in diesem Durchgang geliefert hat; sonst sag, dass sie ungeprüft sind. '
        + 'Geht es um eine echte Angelegenheit des Users statt um das Buch, sag in einem Satz, dass das keine anwaltliche Beratung ersetzt.',
      '- In die Rechts-Werkzeuge gehören nur abstrakte juristische Stichwörter («Notwehr Schusswaffe»): keine Namen von Figuren oder Personen, keine Handlung, kein Manuskripttext — der Betreiber speichert die Anfragen.',
    ],
  };
}
