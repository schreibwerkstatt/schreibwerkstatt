// Werkzeug-Regeln der agentischen Chats (Buch-, Recherche-, Plot-, Ideen-Chat):
// Iterations-Deckel, Pflicht-Endpunkt `final_answer`, Vorrang der TEXTPASSAGEN
// im Vorspann und die Werkzeug-Disziplin für lokale Modelle. Ein Ort, damit die
// vier Chats dieselbe Vorgabe sehen und nicht auseinanderdriften.

import { _isLocal } from './state.js';

/** Deckel-Zeile. `bundle`: unabhängige Aufrufe bündeln; `proposals`: Vorschlags-
 *  Aufrufe zählen mit; `tail`: chatspezifischer Nachsatz. */
export function toolBudgetRule(maxToolIter, { bundle = false, proposals = false, tail = '' } = {}) {
  return [
    `Maximal ${maxToolIter} Werkzeug-Iterationen pro Antwort (eine Iteration = eine Runde, nicht ein Aufruf).`,
    bundle ? 'Bündle unabhängige Aufrufe in EINER Runde.' : '',
    proposals ? 'Vorschlags-Aufrufe zählen mit — gib alle Vorschläge möglichst in einer Runde ab.' : '',
    tail,
  ].filter(Boolean).join(' ');
}

/** Pflicht-Endpunkt `final_answer` und Antwortsprache. */
export function finalAnswerRule() {
  return 'Liefere deine finale Antwort IMMER über das Werkzeug `final_answer` (Pflicht-Endpunkt). Kein Freitext-Output ohne Tool-Call — auch wenn keine Recherche-Tools nötig sind, muss die Antwort via final_answer kommen. Sprache der Antwort: passe dich der Sprache der Userfrage an, nicht der Sprache dieses Prompts.';
}

/** Buch-Chat (beide Pfade): eine schmale Faktenfrage bekommt eine kurze Antwort. Der
 *  Abschluss ist die längste Runde — ungefragter Rat verlängert genau sie. */
export function shortFactAnswerRule() {
  return 'KÜRZE: Eine schmale Faktenfrage (Alter, Datum, Name, Ort, Gegenstand, «hatte X …?») beantwortest du in zwei bis drei Sätzen: die Antwort zuerst, dann die Stelle, auf die sie sich stützt, und was der Text offenlässt. Schreibtipps, Dramaturgie-Hinweise und Nebenbefunde nur, wenn der Autor danach fragt; einzig einen Widerspruch im Text zur gefragten Sache nennst du in einem Satz. Breite Fragen, Analysen und Ideen-Wünsche beantwortest du so ausführlich wie nötig.';
}

/** TEXTPASSAGEN zur Frage stehen schon im Vorspann — nur mit semantischer Suche. */
export function passagesFirstRule(m) {
  return m.has('search_similar')
    ? ['- Die TEXTPASSAGEN im Vorspann der Frage sind schon die semantisch nächsten Stellen zur aktuellen Frage — prüfe sie zuerst, bevor du liest.']
    : [];
}

/**
 * Werkzeug-Disziplin für lokale/kleinere Modelle (leer bei Cloud-Providern). Nicht
 * Stil, sondern die Fehler, die den Loop dort tatsächlich zerlegen: erfundene
 * Werkzeugnamen, Aufrufe als Text statt als Tool-Call, Schleifen ohne Abschluss.
 * `idSource`: woher ids stammen dürfen (z. B. «dem Board»); `extra`: weitere Zeilen.
 */
export function toolDisciplineRule({ idSource = null, extra = [] } = {}) {
  if (!_isLocal) return [];
  return [
    '',
    'WERKZEUG-DISZIPLIN (verbindlich):',
    '- Rufe NUR Werkzeuge aus der bereitgestellten Liste. Ein Werkzeug, das dort nicht steht, existiert nicht — erfinde keine Namen und keine Parameter.',
    '- Rufe Werkzeuge über den Werkzeug-Mechanismus, NIE indem du den Aufruf als Text oder JSON in die Antwort schreibst.',
    '- Argumente als gültiges JSON, nur die dokumentierten Felder.',
    ...(idSource ? [`- ids nur aus ${idSource} bzw. aus Werkzeug-Ergebnissen übernehmen.`] : []),
    '- Höre auf zu recherchieren, sobald du antworten kannst, und rufe dann `final_answer`. Wiederhole keinen Aufruf, der schon ein Ergebnis geliefert hat.',
    ...extra,
  ];
}
