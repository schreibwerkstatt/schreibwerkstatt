'use strict';
// Modus einer Frage im Abschnitts-Chat (POST /jobs/chat, optionales `mode`):
//   'logik'  — «Logik prüfen»: der ganze Abschnitt gegen das ganze Buch
//   'folgen' — «Folgen prüfen»: nur die Folgen der Änderungen seit Gesprächsbeginn
// Steht als context_info.page_chat_mode an der Frage («Erneut fragen» behält ihn);
// der Job liest ihn von dort. Mit Modus läuft der agentische Pfad
// (./page-logik-agent.js), ohne der klassische (./page-chat.js).

const { db } = require('../../../db/schema');
const { resolveProvider, providerSupportsTools } = require('../../../lib/ai');

const PAGE_CHAT_MODES = new Set(['logik', 'folgen']);

function requestedPageChatMode(userMsgId) {
  try {
    const row = db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(userMsgId);
    const mode = row?.context_info ? JSON.parse(row.context_info)?.page_chat_mode : null;
    return PAGE_CHAT_MODES.has(mode) ? mode : null;
  } catch { return null; }
}

/** Vorprüfung im POST-Handler: null (weiter) oder die Fehlerantwort. Ohne
 *  Werkzeuge gibt es keine Prüfung gegen das Buch — dann ein klarer Fehler statt
 *  einer Antwort, die nur so aussieht. */
function pageChatModeBlock(mode, userEmail) {
  if (mode == null) return null;
  if (!PAGE_CHAT_MODES.has(mode)) return { status: 400, error_code: 'PAGE_CHAT_MODE_INVALID' };
  if (!providerSupportsTools(resolveProvider({ userEmail }))) return { status: 422, error_code: 'PAGE_CHAT_MODE_UNAVAILABLE' };
  return null;
}

/** Kontext der neuen Frage. `replacedContext`: Kontext der Frage, deren Lauf dieser
 *  Nachtrag abgelöst hat — ihr Modus gilt weiter, sonst beantwortete der klassische
 *  Pfad eine Logik-Prüfung ohne Werkzeuge. */
function pageChatModeContext(mode, replacedContext = null) {
  const m = mode ?? replacedContext?.page_chat_mode;
  return PAGE_CHAT_MODES.has(m) ? { page_chat_mode: m } : null;
}

function runPageChatJobDispatch(jobId, sessionId, userMsgId, message, userEmail) {
  const run = requestedPageChatMode(userMsgId)
    ? require('./page-logik-agent').runPageLogikJob
    : require('./page-chat').runChatJob;
  return run(jobId, sessionId, userMsgId, message, userEmail);
}

module.exports = { PAGE_CHAT_MODES, requestedPageChatMode, pageChatModeBlock, pageChatModeContext, runPageChatJobDispatch };
