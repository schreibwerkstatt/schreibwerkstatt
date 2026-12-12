// Aktueller Turn mit offenen Fragen — alle fünf Chats (Abschnitts-, Buch-,
// Recherche-, Plot-, Ideen-Chat).
//
// Blieb eine Frage ohne Antwort (Lauf abgebrochen oder gescheitert) und schreibt
// der Autor danach weiter, geht sie zusammen mit der neuen Nachricht als EIN
// User-Turn ans Modell (routes/jobs/shared/queries.js#splitCurrentTurn). Ohne
// Kennzeichnung läse das Modell zwei Fragen ohne Grenze und beantwortete womöglich
// die alte statt der neuen; ein Nachtrag («ich meinte …») verlöre ohne die alte
// Frage seinen Bezug.
//
// Steht nur im Turn, nie im System-Prompt: der bleibt über die Runden gleich
// (Prompt-Cache). Wortlaut deutsch wie alle Chat-Prompts — die Antwortsprache regelt
// chat-anrede.js (Sprache der letzten Nachricht des Autors).

/**
 * @param {string[]} pending  frühere Nachrichten ohne Antwort, älteste zuerst
 * @param {string} message    die aktuelle Nachricht
 * @returns {string}
 */
export function buildPendingTurn(pending, message) {
  const list = (Array.isArray(pending) ? pending : []).map(s => String(s ?? '').trim()).filter(Boolean);
  const msg = String(message ?? '');
  if (!list.length) return msg;
  const one = list.length === 1;
  return [
    `[Hinweis: Auf ${one ? 'die folgende frühere Nachricht' : 'die folgenden früheren Nachrichten'} des Autors kam keine Antwort (Lauf abgebrochen oder gescheitert). Ist die aktuelle Nachricht ein Nachtrag oder eine Korrektur dazu, lies beide als eine Frage; sonst beantworte die aktuelle Nachricht.]`,
    ...list.flatMap(p => ['=== FRÜHERE NACHRICHT OHNE ANTWORT ===', p]),
    '=== AKTUELLE NACHRICHT ===',
    msg,
  ].join('\n\n');
}
