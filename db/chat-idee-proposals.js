'use strict';
// Antworten mit neuen Ideen-Vorschlägen (context_info.proposals, `idee_create`)
// eines Users in einem Buch — Rohdaten für lib/open-idee-proposals.js.
// Zwei Schritte statt einer Abfrage: context_info trägt den ganzen Werkzeug-
// Verlauf und kann gross sein; der Aufrufer liest sie einzeln und gibt
// dazwischen den Event-Loop frei.

const { db } = require('./connection');

const _stmtAnswers = db.prepare(`
  SELECT m.id AS message_id, m.session_id, m.created_at, s.kind, s.page_id AS session_page_id
    FROM chat_messages m
    JOIN chat_sessions s ON s.id = m.session_id
   WHERE s.book_id = ? AND s.user_email = ? AND m.role = 'assistant'
   ORDER BY m.id ASC
`);

/** Antworten aller fünf Chats, älteste zuerst (ohne context_info). */
function listChatAnswers(bookId, userEmail) {
  return _stmtAnswers.all(bookId, userEmail);
}

const _stmtContext = db.prepare(`
  SELECT context_info FROM chat_messages WHERE id = ? AND context_info LIKE '%"idee_create"%'
`).pluck();

/** Vorschläge einer Antwort (alle Arten, Index = Index in proposals) oder []. */
function proposalsWithIdeen(messageId) {
  const raw = _stmtContext.get(messageId);
  if (!raw) return [];
  try {
    const list = JSON.parse(raw)?.proposals;
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

module.exports = { listChatAnswers, proposalsWithIdeen };
