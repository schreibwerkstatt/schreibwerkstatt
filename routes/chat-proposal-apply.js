'use strict';
// Gerüst der serverseitigen «Übernehmen»-Routen für Chat-Vorschläge, deren
// Schreiben und «übernommen» in EINER Transaktion laufen (der Server schreibt
// selbst, statt dass das Frontend über die Board-Routen geht): Änderungen an
// Fundstücken (POST /research/chat-proposal/apply, research-chat-changes.js)
// und die Verlagsrecherche (POST /submissions/chat-proposal/apply,
// submission-chat-proposals.js). Verwerfen/Wieder öffnen und der Status der
// übrigen Chats: Schwester-Fabrik chat-proposal-status.js.
//
// openProposal(req, res, kinds, { precheck? }) — der gemeinsame Vorspann ALLER
//   Vorschlags-Routen (auch PATCH-Status, Fundstück anlegen, Beleg-Check): Body
//   `{ message_id, index }` prüfen (400 INVALID_ID; danach optional `precheck()` →
//   400 mit dem gelieferten Code), Assistant-Nachricht laden, Besitz über die
//   Chat-Session (pro User; fremd = 404 PROPOSAL_NOT_FOUND, kein 403 — die Existenz
//   fremder Nachrichten wird nicht bestätigt), Session-Art aus `kinds`, Buch-ACL
//   `editor` (setzt den Log-Kontext `book`). Antwortet selbst und liefert dann null,
//   sonst { messageId, index, session, bookId, userEmail }.
//
// makeChatProposalApply({ kinds }) → {
//   open(req, res)  openProposal mit den `kinds` der Fabrik: Body `{ message_id, index }` prüfen, Assistant-Nachricht laden,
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
const { parseJsonCol } = require('../lib/json-col');

function readProposalContext(messageId) {
  const row = db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(messageId);
  return parseJsonCol(row?.context_info) || {};
}

function openProposal(req, res, kinds, { precheck = null } = {}) {
  const userEmail = sessionEmail(req);
  const messageId = toIntId(req.body?.message_id);
  const index = Number.isInteger(req.body?.index) ? req.body.index : -1;
  if (!messageId || index < 0) { res.status(400).json({ error_code: 'INVALID_ID' }); return null; }
  const code = precheck ? precheck() : null;
  if (code) { res.status(400).json({ error_code: code }); return null; }

  const msg = db.prepare("SELECT id, session_id FROM chat_messages WHERE id = ? AND role = 'assistant'").get(messageId);
  const session = msg ? getOwnedSession(msg.session_id, userEmail) : null;
  if (!session || !kinds.has(session.kind)) { res.status(404).json({ error_code: 'PROPOSAL_NOT_FOUND' }); return null; }
  const bookId = session.book_id;
  if (!guardBook(req, res, bookId, 'editor')) return null;
  return { messageId, index, session, bookId, userEmail };
}

function makeChatProposalApply({ kinds }) {
  const allowed = new Set(kinds);
  const open = (req, res) => openProposal(req, res, allowed);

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

module.exports = { makeChatProposalApply, openProposal, readProposalContext };
