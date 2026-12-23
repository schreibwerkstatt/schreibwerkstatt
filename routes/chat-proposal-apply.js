'use strict';
// Gerüst der serverseitigen «Übernehmen»-Routen für Chat-Vorschläge, deren
// Schreiben und «übernommen» in EINER Transaktion laufen (der Server schreibt
// selbst, statt dass das Frontend über die Board-Routen geht): Änderungen an
// Fundstücken (POST /research/chat-proposal/apply, research-chat-changes.js)
// und die Verlagsrecherche (POST /submissions/chat-proposal/apply,
// submission-chat-proposals.js). Verwerfen/Wieder öffnen und der Status der
// übrigen Chats: Schwester-Fabrik chat-proposal-status.js.
//
// makeChatProposalApply({ kinds }) → {
//   open(req, res)  Body `{ message_id, index }` prüfen, Assistant-Nachricht laden,
//                   Besitz über die Chat-Session (pro User; fremd = 404), Session-Art
//                   aus `kinds`, Buch-ACL `editor`, Log-Kontext `book`. Antwortet
//                   selbst und liefert null bei 400 INVALID_ID / 404
//                   PROPOSAL_NOT_FOUND / 403; sonst { messageId, index, session,
//                   bookId, userEmail }.
//   read(messageId) context_info der Nachricht (kaputtes JSON → {}).
//   markApplied(ci, index, messageId, proposal, appliedId?)
//                   Vorschlag als übernommen festhalten (applied_at, applied_id,
//                   «verworfen» und Reservierung weg) und context_info schreiben.
//                   In der Transaktion der Route aufrufen. → der neue Vorschlag.
// }

const { db } = require('../db/schema');
const { toIntId } = require('../lib/validate');
const { guardBook, sessionEmail } = require('../lib/acl');
const { getOwnedSession } = require('../db/chat-sessions');
const { setContext } = require('../lib/log-context');

function readProposalContext(messageId) {
  const row = db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(messageId);
  try { return JSON.parse(row?.context_info || '{}') || {}; } catch { return {}; }
}

function makeChatProposalApply({ kinds }) {
  const allowed = new Set(kinds);

  function open(req, res) {
    const userEmail = sessionEmail(req);
    const messageId = toIntId(req.body?.message_id);
    const index = Number.isInteger(req.body?.index) ? req.body.index : -1;
    if (!messageId || index < 0) { res.status(400).json({ error_code: 'INVALID_ID' }); return null; }

    const msg = db.prepare("SELECT id, session_id FROM chat_messages WHERE id = ? AND role = 'assistant'").get(messageId);
    const session = msg ? getOwnedSession(msg.session_id, userEmail) : null;
    if (!session || !allowed.has(session.kind)) { res.status(404).json({ error_code: 'PROPOSAL_NOT_FOUND' }); return null; }
    const bookId = session.book_id;
    if (!guardBook(req, res, bookId, 'editor')) return null;
    setContext({ book: bookId });
    return { messageId, index, session, bookId, userEmail };
  }

  function markApplied(ci, index, messageId, proposal, appliedId = null) {
    const next = { ...proposal, applied_at: new Date().toISOString() };
    if (appliedId) next.applied_id = appliedId;
    delete next.status;
    delete next.claimed_at;
    ci.proposals[index] = next;
    db.prepare('UPDATE chat_messages SET context_info = ? WHERE id = ?').run(JSON.stringify(ci), messageId);
    return next;
  }

  return { open, read: readProposalContext, markApplied };
}

module.exports = { makeChatProposalApply, readProposalContext };
