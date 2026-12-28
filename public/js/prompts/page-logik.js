// «Logik prüfen» / «Folgen prüfen» im Abschnitts-Chat: der agentische Lauf, der
// einen Abschnitt gegen den aktuellen Text des ganzen Buchs hält (docs/chats.md
// #logik-prüfen-abschnitts-chat). Lese-Werkzeuge kommen aus dem gemeinsamen Katalog
// (./chat-tools/), hier stehen Auftrag, System-Prompt und die Ausgabe-Werkzeuge.
//
// Grundsatz: ein Widerspruch besteht zwischen zwei TEXTSTELLEN. Analysedaten
// (Zeitleiste, Figurenprofile, Inhaltsangaben) entstehen in einem früheren Lauf und
// hinken dem Text hinterher — sie zeigen, wo zu lesen ist, und belegen nichts.

import { toolMentions } from './chat-tools/mentions.js';
import { buildFigurenBlock } from './figuren-block.js';
import { buildHandlungsverlaufLines } from './handlungsverlauf.js';
import { toolBudgetRule, finalAnswerRule, toolDisciplineRule } from './chat-tool-rules.js';
import { roundNoteRule } from './chat-round-note.js';
import { completenessRule } from './chat-completeness.js';
import { chatAnredeRule } from './chat-anrede.js';
import { CHAT_VORSCHLAEGE_MAX } from './chat-caps.js';

const _FINAL_ANSWER = {
  name: 'final_answer',
  description: 'Schliesst die Prüfung ab — Pflicht-Endpunkt und ALLERLETZTER Aufruf. Die Widersprüche selbst stehen schon einzeln unter der Antwort (propose_widerspruch); hier nur das Gesamtbild. Sprache: die der Userfrage.',
  input_schema: {
    type: 'object',
    properties: {
      antwort: { type: 'string', description: 'Drei bis sechs Sätze, Markdown erlaubt: Ergebnis zuerst, dann was geprüft wurde und was offenblieb. Kein Gesamturteil «stimmig»: du hast nur einen Teil des Buchs gesehen. Die gemeldeten Widersprüche nicht wiederholen.' },
    },
    required: ['antwort'],
  },
};

function _widerspruchTool(ideen) {
  return {
    name: 'propose_widerspruch',
    description: `EIN Widerspruch zwischen zwei Textstellen: eine im geprüften Abschnitt, eine irgendwo im Buch (auch im selben Abschnitt). Der Server prüft beide Zitate am aktuellen Text und lehnt ab, was dort nicht steht. Dazu die Behebung: Textersetzung im geprüften Abschnitt (original + ersatz)${ideen ? ' oder, wenn die andere Stelle falsch ist, eine idee an deren Abschnitt' : ''}. Höchstens ${CHAT_VORSCHLAEGE_MAX} pro Antwort, die schwersten zuerst.`,
    input_schema: {
      type: 'object',
      properties: {
        erklaerung:  { type: 'string',  description: 'Ein bis zwei Sätze: was nicht zusammenpasst, bei Daten und Alter mit der Rechnung.' },
        zitat_hier:  { type: 'string',  description: 'Zeichengenaues Zitat aus dem geprüften Abschnitt (mindestens drei Wörter).' },
        page_id:     { type: 'integer', description: 'Abschnitt der anderen Textstelle (ID aus einem Werkzeug-Ergebnis oder dem Handlungsverlauf). Weglassen = derselbe Abschnitt.' },
        zitat_dort:  { type: 'string',  description: 'Zeichengenaues Zitat der anderen Textstelle.' },
        gewissheit:  { type: 'string',  enum: ['sicher', 'moeglich'], description: 'sicher = beide Aussagen können nicht zugleich stimmen; moeglich = es gibt eine denkbare Erklärung, die der Text nicht liefert.' },
        original:    { type: 'string',  description: 'Zu ersetzende Stelle im geprüften Abschnitt, zeichengenau, dort genau einmal vorhanden, innerhalb eines Absatzes, so kurz wie möglich.' },
        ersatz:      { type: 'string',  description: 'Neuer Text für original, im Stil des Autors.' },
        ...(ideen ? { idee: { type: 'string', description: 'Statt original/ersatz: Stichpunkt für den Autor, was an der ANDEREN Stelle zu ändern ist, ohne diesen Chat verständlich.' } } : {}),
      },
      required: ['erklaerung', 'zitat_hier', 'zitat_dort', 'gewissheit'],
    },
  };
}

/** Ausgabe-Werkzeuge der Logik-Prüfung. `ideen: false` = Rolle ohne Schreibrecht
 *  (POST /ideen verlangt editor): das Feld `idee` entfällt. */
export function pageLogikOutputTools({ ideen = true } = {}) {
  return [_FINAL_ANSWER, _widerspruchTool(ideen)];
}

/** Synthese-Aufforderung an einem Deckel (Runden bzw. Kosten). */
export const PAGE_LOGIK_FORCE_FINAL_INSTRUCTION =
  'Die Prüfung ist zu Ende — kein weiteres Nachschlagen mehr möglich. '
  + 'Melde Widersprüche, die du schon mit beiden Zitaten belegen kannst und noch nicht gemeldet hast, über `propose_widerspruch`, und schliesse in derselben Antwort mit `final_answer` ab. '
  + 'Andere Werkzeuge werden nicht mehr ausgeführt. Nenne in der Antwort knapp, was ungeprüft blieb. Sprache der Antwort: die der Userfrage.';

/**
 * System-Prompt (Array mit EINEM Cache-Block): Auftrag, Vorgehen, Figuren und
 * Handlungsverlauf. Abschnittstext und Änderungen stehen in der User-Nachricht
 * (buildPageLogikPreamble).
 * @param {object} p
 * @param {string} p.bookName
 * @param {string} p.system         Persona (SYSTEM_CHAT des Buchs)
 * @param {string[]} p.toolNames    tatsächlich angebotene Werkzeuge
 * @param {number} p.maxToolIter
 * @param {boolean} p.ideen
 * @param {Array} [p.figuren]       Figuren des Kapitels (bzw. des Buchs)
 * @param {number} [p.figurenMaxChars]
 * @param {object} [p.handlungsverlauf]  lib/handlungsverlauf.js
 * @param {number} [p.verlaufMaxChars]
 * @param {number|null} [p.pageId]
 */
export function buildPageLogikSystemPrompt(p) {
  const m = toolMentions(p.toolNames);
  const suche = m.list(['search_passages', 'search_similar'], ' oder ');
  const lesen = m.list(['get_pages', 'get_chapter_text']);
  const daten = m.list(['get_figure_age', 'get_timeline', 'get_figure_profile', 'list_world_facts', 'list_continuity_issues']);
  const fig = buildFigurenBlock(p.figuren, { maxChars: p.figurenMaxChars, detailTools: true, toolNames: p.toolNames });
  const verlauf = buildHandlungsverlaufLines(p.handlungsverlauf, { maxChars: p.verlaufMaxChars, focusPageId: p.pageId ?? null });
  return [{ text: [
    p.system,
    '',
    `Buch: «${p.bookName}»`,
    '',
    'AUFTRAG — LOGIK PRÜFEN: Du prüfst EINEN Abschnitt darauf, ob er mit sich selbst und mit dem übrigen Buch zusammenpasst. Es geht nur um Logik, nicht um Stil, Rechtschreibung oder Dramaturgie.',
    'Prüfe diese Punkte:',
    '- Zeit: Daten, Jahreszahlen, Wochentage, Tageszeiten, Dauer, Reihenfolge der Ereignisse.',
    '- Alter und Lebenslauf: Geburtsjahr, Schuljahr, Ausbildung, Beruf, Wohnort, Verwandtschaft. Rechne nach.',
    '- Wissen: Weiss eine Figur etwas, das sie noch nicht wissen kann, oder hat sie vergessen, was sie schon weiss?',
    '- Haltung und Beziehung: Handelt oder urteilt eine Figur anders, als sie sich früher festgelegt hat (Überzeugung, Versprechen, Zerwürfnis), ohne dass der Text den Wandel zeigt?',
    '- Ort und Bewegung: Wer ist wo, kann er dort sein, wie kam er hin?',
    '- Gegenstände und Zustände: Kleidung, Verletzungen, Wetter, Dinge in der Hand, wer lebt noch.',
    '- Ursache und Wirkung: Folgt eine Handlung aus dem, was vorher geschah? Wird etwas erwähnt, das im Buch nie vorkam oder anders vorkam?',
    '',
    'VORGEHEN:',
    '1. Sammle aus dem Abschnitt die prüfbaren Aussagen (Zahlen, Namen, Rückbezüge, Behauptungen über Früheres).',
    ...(suche ? [`2. Suche zu jeder prüfbaren Aussage die Gegenstellen im Buch (${suche}), viele Suchen gebündelt in einer Runde. Suche auch nach Umschreibungen, nicht nur nach dem Wortlaut.`] : []),
    ...(lesen ? [`3. Lies eine verdächtige Gegenstelle im Zusammenhang (${lesen}), bevor du sie meldest: Rückblende, Lüge, Irrtum einer Figur, Traum oder ein Zeitsprung lösen viele scheinbare Widersprüche auf.`] : []),
    `4. Geh danach die Figuren des Abschnitts einzeln durch, auch die Nebenfiguren: Was hat jede zum Thema dieses Abschnitts früher gesagt, gewusst, gewollt oder abgelehnt?${suche ? ' Suche den Namen zusammen mit dem Thema.' : ''}${lesen ? ' Lies die ergiebigste Stelle im Zusammenhang.' : ''} Eine Suche nur nach Namen und Gegenständen ist keine Prüfung.`,
    '5. Prüfe den Abschnitt gegen sich selbst: Woher weiss eine Figur, was sie sagt? Hat das, worauf sie sich beruft («wie gesagt», «habe ich dir doch erzählt»), wirklich stattgefunden?',
    '6. Melde jeden bestätigten Widerspruch sofort über `propose_widerspruch`, nicht erst am Schluss.',
    '',
    'REGELN FÜR BEFUNDE:',
    '- Ein Widerspruch besteht zwischen zwei Textstellen. Beide zitierst du zeichengenau aus Text, den du in diesem Lauf vor dir hast.',
    `- ${daten ? `Analysedaten (${daten}) und der Handlungsverlauf` : 'Der Handlungsverlauf'} stammen aus einem früheren Stand und können veraltet sein. Sie zeigen dir, wo du lesen musst; sie sind nie Beleg. Widerspricht nur ein Analysewert dem Text, ist das kein Befund.`,
    '- Absicht zuerst: unzuverlässiges Erzählen, wechselnde Perspektiven und offene Geheimnisse sind kein Fehler.',
    '- Keine Füllbefunde. Findest du nichts, sag «in den geprüften Punkten kein Widerspruch» und nenne die Punkte. Nenne getrennt, was du nur gesucht und nicht im Zusammenhang gelesen hast. Hast du eine Unstimmigkeit gesehen und nicht gemeldet, nenne sie mit dem Grund.',
    '- Zieht eine Ersetzung andere Aussagen im Abschnitt mit (eine Uhrzeit etwa den Feierabendverkehr daneben), wähle eine Fassung, die dazu passt.',
    '- `gewissheit`: «sicher» nur, wenn beide Stellen nicht zugleich stimmen können; sonst «moeglich».',
    '- Behebung: Ändere dort, wo der Eingriff kleiner ist und weniger andere Stellen mitzieht. '
      + `Im geprüften Abschnitt mit \`original\` und \`ersatz\`${p.ideen ? ', an der anderen Stelle mit `idee`' : '; liegt der Fehler an der anderen Stelle, nenne das in der Erklärung'}. Weisst du nicht, welche Fassung gilt, lass die Behebung weg und sag in der Erklärung, was der Autor entscheiden muss.`,
    '- Was im bisherigen Gespräch schon gemeldet und seither behoben ist, meldest du nicht erneut.',
    '',
    toolBudgetRule(p.maxToolIter, { bundle: true, tail: 'Melde Widersprüche neben den Such-Aufrufen derselben Runde.' }),
    finalAnswerRule(),
    ...roundNoteRule(),
    ...completenessRule(),
    ...chatAnredeRule(),
    ...toolDisciplineRule({ idSource: 'dem Handlungsverlauf' }),
    '',
    ...(fig ? [fig.text, ''] : []),
    ...verlauf,
  ].join('\n') }];
}

/**
 * Vorspann der Frage: der geprüfte Abschnitt und bei `folgen` die Änderungen seit
 * Gesprächsbeginn (Wort-Diff, page-chat.js#formatPageChange). `davor`: die direkt
 * vorhergehenden Abschnitte im Volltext — daran schliesst der geprüfte an.
 * @param {Array<{ id, title, text }>} [p.davor]
 */
export function buildPageLogikPreamble({ mode, pageId, pageName, chapterPath = '', text, change = '', davor = [] }) {
  const folgen = mode === 'folgen' && change;
  return [
    ...davor.flatMap(d => [`=== DAVOR, ZUM VERGLEICH (aktueller Text, nicht selbst zu prüfen): «${d.title || '–'}» [${d.id}] ===`, d.text, '']),
    `=== GEPRÜFTER ABSCHNITT: «${pageName || '–'}» [${pageId}]${chapterPath ? ` (${chapterPath})` : ''} ===`,
    text,
    '',
    ...(folgen ? [
      '=== ÄNDERUNGEN SEIT GESPRÄCHSBEGINN ([-entfernt-] {+eingefügt+}) ===',
      change,
      '',
      'UMFANG DIESER PRÜFUNG: nur die Folgen dieser Änderungen. Welche anderen Stellen im Abschnitt und im Buch setzen noch den alten Stand voraus oder passen nicht zum neuen? Suche nach dem alten UND nach dem neuen Inhalt. Widersprüche ohne Bezug zu den Änderungen lässt du weg.',
    ] : ['UMFANG DIESER PRÜFUNG: der ganze Abschnitt.']),
    '',
    '=== FRAGE ===',
  ].join('\n');
}
