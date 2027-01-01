'use strict';
// search_chat_history — frühere Gespräche des Users zu diesem Buch (alle fünf
// Chats, db/chat-search.js#SEARCHABLE_KINDS) nach Wortlaut + Bedeutung, über dieselbe Pipeline wie die
// Verlaufssuche der Chat-Karten (lib/chat-search.js). Scope: ctx.bookId +
// ctx.userEmail; das laufende Gespräch (ctx.sessionId) ist ausgenommen — es steht
// ohnehin im Kontext. Ohne Embedding-Endpunkt bleibt die Wortlaut-Suche.

const { searchChatHistory } = require('../../../lib/chat-search');
const { SEARCHABLE_KINDS } = require('../../../db/chat-search');
const { clampInt, clip } = require('./shared');

const DEFAULT_LIMIT = 8;
const MAX_LIMIT = 20;
const SNIPPET_CHARS = 400;

async function tool_search_chat_history(input, ctx) {
  const query = String(input.query || '').trim();
  if (!query) return { error: 'query fehlt', errorKey: 'chat.toolError.missingParam', errorParams: { param: 'query' } };
  if (!ctx.userEmail) return { query, count: 0, results: [] };
  const scope = SEARCHABLE_KINDS.includes(input.scope) ? input.scope : 'all';
  const limit = clampInt(input.limit, DEFAULT_LIMIT, 1, MAX_LIMIT);

  const r = await searchChatHistory({
    bookId: ctx.bookId, userEmail: ctx.userEmail, query,
    kinds: scope === 'all' ? SEARCHABLE_KINDS : [scope],
    excludeSessionId: ctx.sessionId || null, limit, anyTermsFallback: true, signal: ctx.jobSignal,
  });
  const results = r.hits.map(h => ({
    session_id: h.session_id,
    kind: h.kind,
    ...(h.page_name ? { page_name: h.page_name } : {}),
    title: h.title,
    created_at: h.created_at,
    snippet: clip(h.plain, SNIPPET_CHARS),
  }));
  // Stand der Bedeutungssuche: ohne diese Felder läse das Modell eine reine
  // Wortlaut-Trefferliste als vollständig.
  const status = {};
  const partialHint = r.partial
    ? 'Kein früheres Gespräch enthält alle Suchwörter: die Treffer enthalten nur einzelne davon und können ein anderes Thema haben.' : '';
  if (r.partial) status.partial_match = true;
  if (r.semanticError) {
    status.semantic_unavailable = true;
    status.hint = 'Bedeutungssuche ausgefallen — nur Wortlaut-Treffer; anders formulierte frühere Gespräche fehlen.';
  } else if (r.pending > 0) {
    status.unindexed_rounds = r.pending;
    status.hint = `${r.pending} frühere Gesprächsrunde(n) sind noch nicht nach Bedeutung durchsuchbar (nur nach Wortlaut).`;
  } else if (!r.semantic) {
    status.hint = 'Keine Bedeutungssuche konfiguriert — nur Wortlaut-Treffer.';
  }
  if (partialHint) status.hint = [partialHint, status.hint].filter(Boolean).join(' ');
  return { query, count: results.length, ...status, results };
}

module.exports = { tool_search_chat_history };
