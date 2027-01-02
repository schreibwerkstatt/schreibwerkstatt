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

/** Vorschläge erst abgeben, dann erwähnen — in allen vier agentischen Chats.
 *  `ideenInFinal`: ohne `propose_idee` reisen Ideen in `final_answer.ideen` (Suchweg SearXNG). */
export function announceProposalRule({ ideenInFinal = false } = {}) {
  return 'VORSCHLÄGE ERST ABGEBEN, DANN ERWÄHNEN: Ein Vorschlag (Idee, Pendenz, Eintrag, Änderung) entsteht nur durch den Aufruf seines `propose_…`-Werkzeugs' + (ideenInFinal ? ', eine Idee durch das Feld `ideen` in `final_answer`' : '') + '. Ruf das Werkzeug auf, bevor oder während du `final_answer` aufrufst, auch wenn du für die Antwort nichts nachschlagen musstest. Erwähne in der Antwort nur, was du in diesem Durchgang so abgegeben hast. Schreib nie «die Idee steht unten» oder «ich habe das festgehalten», ohne dass es ein Aufruf belegt — der Autor sucht sie sonst vergeblich.';
}

/**
 * Nachfrage, wenn die Antwort einen Vorschlag ankündigt, aber keiner abgegeben wurde
 * (routes/jobs/agentic-chat/proposal-followup.js). `tools`: passende Werkzeuge; leer =
 * der Vorschlag reist in `final_answer.ideen`.
 */
export function proposalFollowupInstruction({ idee = false, tools = [] } = {}) {
  const was = idee ? 'eine Idee (Pendenz)' : 'einen Vorschlag';
  const how = tools.length
    ? `Ruf für jeden angekündigten Punkt einmal ${tools.length > 1 ? 'das passende Werkzeug' : 'das Werkzeug'} auf (${tools.map(t => `\`${t}\``).join(', ')}).`
    : 'Ruf `final_answer` auf und gib jeden angekündigten Punkt im Feld `ideen` ab.';
  return `HINWEIS DER APP: Deine Antwort kündigt ${was} an, in diesem Durchgang wurde aber nichts davon abgegeben. Der Autor sieht darunter nichts. Hol es jetzt nach: ${how} Formuliere jeden Punkt eigenständig verständlich und häng ihn an die Stelle, die deine Antwort nennt (IDs nur aus Werkzeug-Ergebnissen oder dem Gespräch). Nichts Neues suchen oder lesen, keine weiteren Punkte erfinden, die Antwort nicht nochmals schreiben. Hast du keinen neuen Vorschlag gemeint, sondern zum Beispiel einen aus einer früheren Antwort, antworte nur mit dem Wort KEINE.`;
}

/** Widerspruch erst im Zusammenhang prüfen — alle fünf Chats. Die Belegprüfung des Servers
 *  deckt nur den Wortlaut der Zitate, nicht die Behauptung. `m`: toolMentions; ohne
 *  Lese-Werkzeug (Abschnitts-Chat: am Passagen-Block; klassische Pfade) bleibt nur die Frage an den Autor. */
export function contradictionRule(m = null) {
  const read = m ? m.list(['get_pages', 'quote_passage'], '` oder `') : '';
  return 'WIDERSPRUCH ERST PRÜFEN: Was sich in einem Ausschnitt beisst, kann zwei verschiedene Gegenstände, Sprecher oder Zeitpunkte meinen; das steht oft einige Sätze davor. Melde einen Widerspruch nur, wenn du die Umgebung beider Stellen gelesen hast.'
    + (read ? ` Fehlt sie dir, lies sie zuerst mit \`${read}\`.` : '')
    + ' Geht das nicht, stell es als Frage zum Nachprüfen, ohne eine Textänderung vorzugeben.';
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
