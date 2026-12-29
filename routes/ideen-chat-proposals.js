'use strict';
// Ideen-Vorschläge aus Chats — gemountet unter /ideen (routes/ideen.js, vor `/:id`):
//   PATCH /ideen/chat-proposal  Status übernommen/verworfen/wieder offen
//     (Fabrik routes/chat-proposal-status.js). Sessions der Arten `ideen`
//     (Ideen-Chat) sowie `page`/`book` (Abschnitts- und Buch-Chat, deren
//     idee_create-Vorschläge: lib/chat-idee-proposals.js).
//   POST  /ideen/chat-proposal/beleg-check  Steht der Beleg eines «erledigt»-
//     Vorschlags (Ideen- und Abschnitts-Chat) noch im AKTUELLEN Abschnittstext? Das
//     Frontend fragt vor dem Übernehmen (public/js/chat/ideen-chat-proposals.js,
//     chat-idee-proposals.js); geprüft
//     mit derselben Normalisierung wie beim Vorschlagen
//     (routes/jobs/ideen-chat-tools.js#belegInPage). Kein KI-Call.
//   GET   /ideen/chat-proposals/open?book_id=  Vorschläge für neue Ideen aus allen
//     fünf Chats, weder festgehalten noch verworfen (lib/open-idee-proposals.js) —
//     Bereich «Aus Chats» im Ideen-Board. Web-only, nicht im Client-Vertrag.
// Deep-Doc: docs/ideen-chat.md

const express = require('express');
const { db } = require('../db/schema');
const { toIntId } = require('../lib/validate');
const { requireBook, sessionEmail } = require('../lib/acl');
const { listOpenIdeeProposals } = require('../lib/open-idee-proposals');
const { openProposal, readProposalContext } = require('./chat-proposal-apply');
const ideenDb = require('../db/ideen');
const { makeChatProposalStatusRouter } = require('./chat-proposal-status');
const { belegInPage } = require('./jobs/ideen-chat-tools');

// Gibt es die von einem übernommenen idee_create angelegte Idee noch? Nach dem
// Löschen darf der Vorschlag erneut übernommen werden.
function ideenAppliedExists(p, { bookId, userEmail }) {
  if (p?.type !== 'idee_create') return undefined;
  const row = p.applied_id ? ideenDb.getIdeeOwned(p.applied_id, userEmail) : null;
  return !!row && row.book_id === bookId;
}

const BELEG_KINDS = new Set(['ideen', 'page']);

const router = express.Router();
// Recherche- und Plot-Sessions tragen in `proposals` auch Fundstücke bzw.
// Board-Vorschläge (eigene Routen) — über diese Route nur ihre Ideen.
const IDEEN_ONLY_KINDS = new Set(['research', 'plot']);
router.use('/', makeChatProposalStatusRouter({
  kinds: ['ideen', 'page', 'book', 'research', 'plot'],
  appliedExists: ideenAppliedExists,
  accepts: (p, session) => !IDEEN_ONLY_KINDS.has(session.kind) || p?.type === 'idee_create',
}));

router.post('/chat-proposal/beleg-check', express.json(), async (req, res) => {
  // Belege tragen die idee_update des Ideen-Chats und des Abschnitts-Chats.
  const ctx = openProposal(req, res, BELEG_KINDS);
  if (!ctx) return;
  const { messageId, index, session } = ctx;
  const ci = readProposalContext(messageId);
  const p = Array.isArray(ci.proposals) ? ci.proposals[index] : null;
  if (!p) return res.status(404).json({ error_code: 'PROPOSAL_NOT_FOUND' });
  const pageId = toIntId(p.beleg?.page_id);
  if (!p.beleg?.text || !pageId) return res.json({ checked: false, found: null });
  res.json({ checked: true, found: await belegInPage(pageId, p.beleg.text, session.book_id) });
});

router.get('/chat-proposals/open', async (req, res) => {
  const bookId = requireBook(req, res, req.query.book_id, 'editor', 'INVALID_ID');
  if (!bookId) return;
  res.json(await listOpenIdeeProposals(bookId, sessionEmail(req)));
});

module.exports = { ideenChatProposalsRouter: router, ideenAppliedExists };
