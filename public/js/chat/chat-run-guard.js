// Lauf-Sperre beim Senden — Teil von makeChatMethods (chat-base.js), für alle
// fünf Chats gleich. Eine Karte fährt einen Job zur Zeit: gehört der laufende Job
// nicht zum Gespräch, in das gesendet werden soll (etwa noch das alte Gespräch,
// nachdem «Neu» geklickt wurde), geht die Frage weder dorthin noch ungesehen
// später raus. Der Text bleibt im Eingabefeld und die Statuszeile sagt warum.

export function makeRunGuard({ p, statusHtml }) {
  // Merkt einen abgelehnten Sendeversuch wegen Laufs in einem anderen Gespräch:
  // hält dessen konkreten Hinweis über den Fortschritt des laufenden Jobs und
  // das Ende von «Neu» hinweg. Räumt clear() ab, sobald der Lauf endet, die
  // Karte ein anderes Gespräch lädt oder ein Senden tatsächlich losgeht.
  let blockedElsewhere = false;

  // Statuszeile, solange die Karte einem Lauf folgt, der nicht im sichtbaren
  // Gespräch läuft (loadSession, onProgress, createSession).
  function elsewhereStatus() {
    const key = blockedElsewhere ? 'chat.notSentRunningElsewhere' : 'chat.runningElsewhere';
    this[p.status] = statusHtml('muted', window.__app.t(key));
  }

  function clear() { blockedElsewhere = false; }

  // Nach «Neu» in das frische Gespräch: läuft der Job des alten Gesprächs in
  // dieser Karte noch, bekommt die Statuszeile dessen Hinweis statt ''.
  function afterNewSession() {
    if (this[p.loading] && this[p.runningSessionId] != null && this[p.runningSessionId] !== this[p.sessionId]) {
      elsewhereStatus.call(this);
    } else {
      this[p.status] = '';
    }
  }

  // Vor dem Senden: true = nicht gesendet, Hinweis steht im Status. Erreicht
  // wird das nur, wenn `loading` für ein ANDERES Gespräch gilt (oder retryOf
  // mitten im eigenen Lauf): Nachträge im eigenen Lauf sind oben schon durch.
  function busyRefusal({ away, nachtrag, retryOf }) {
    if (!this[p.loading] || nachtrag) return false;
    if (!away && this[p.runningSessionId] === this[p.sessionId]) {
      if (retryOf) this[p.status] = statusHtml('muted', window.__app.t('error.CHAT_JOB_RUNNING'));
      return true;
    }
    blockedElsewhere = true;
    this[p.status] = statusHtml('muted', window.__app.t('chat.notSentRunningElsewhere'));
    return true;
  }

  // Nach dem Warten auf das Gespräch (`ensureSession`) läuft doch ein Lauf:
  // gehört er dem Ziel-Gespräch selbst (`runningHere`), gilt dessen Hinweis,
  // sonst der für den Lauf im alten/anderen Gespräch. `here` false = kein
  // Gespräch zustande gekommen (Text für den User wieder im Feld).
  function waitRefusal(here, msg, runningHere) {
    const root = window.__app;
    if (!String(this[p.input] || '').trim()) this[p.input] = msg;
    if (!here) {
      clear();
      this[p.status] = statusHtml('error', root.t('chat.draftNoSession'));
      return;
    }
    if (runningHere) {
      clear();
      this[p.status] = statusHtml('muted', root.t('error.CHAT_JOB_RUNNING'));
      return;
    }
    blockedElsewhere = true;
    this[p.status] = statusHtml('muted', root.t('chat.notSentRunningElsewhere'));
  }

  return { elsewhereStatus, clear, afterNewSession, busyRefusal, waitRefusal };
}
