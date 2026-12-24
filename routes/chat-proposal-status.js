'use strict';
// Status eines Chat-Vorschlags persistieren (context_info.proposals[i] der
// Assistant-Nachricht) — geteilt von Plot-Chat (PATCH /plot/chat-proposal) und
// den Ideen-Vorschlägen (PATCH /ideen/chat-proposal: Ideen-Chat sowie Abschnitts-,
// Buch- und Recherche-Chat, lib/chat-idee-proposals.js). Das Übernehmen selbst läuft im
// Frontend über die normalen Routen des jeweiligen Boards (gleiche Validierung
// wie jede Bearbeitung); hier wird nur festgehalten, DASS und WOMIT übernommen
// bzw. dass verworfen wurde — sonst stünde der Vorschlag nach einem Reload
// wieder offen da und der nächste Turn hielte ihn für unbearbeitet.
// Frontend-Gegenstück (ein Aufruf für alle Konsumenten):
// public/js/chat/proposal-status.js#persistProposalStatus.
//
// PATCH <mount>/chat-proposal
//   Body: { message_id, index, action: 'applied'|'discarded'|'reopen', applied_id? }
//   applied   → applied_at + applied_id (id des Angelegten bzw. Geänderten),
//               hebt ein „verworfen" auf. Schon übernommen → 409
//               PROPOSAL_ALREADY_APPLIED (Body trägt den gespeicherten
//               `proposal`, das Frontend übernimmt ihn als Stand) — ausser das
//               damit Angelegte gibt es nicht mehr (Undo, gelöscht;
//               `appliedExists` des Routers): dann ist erneutes Übernehmen
//               erlaubt und überschreibt applied_id.
//   discarded → status='discarded' (409, wenn schon übernommen)
//   claim     → claimed_at setzen, BEVOR das Frontend ins Board schreibt. Schon
//               übernommen → 409 PROPOSAL_ALREADY_APPLIED (wie oben). Schon
//               reserviert, aber nie als übernommen bestätigt → 409
//               PROPOSAL_CLAIMED: das Board wurde womöglich schon geschrieben
//               (zweiter Tab, oder der Status-PATCH eines früheren Versuchs ging
//               verloren); erst mit `force: true` wird neu reserviert.
//   unclaim   → claimed_at weg (Schreiben gescheitert)
// Konsumenten: Plot-Chat (PATCH /plot/chat-proposal), Ideen-Chat und die
// Ideen-Vorschläge aus Abschnitts-, Buch-, Recherche- und Plot-Chat (PATCH /ideen/chat-proposal).
//   reopen    → hebt „verworfen" auf
// Besitz über die Session (pro User) und deren `kind` — ein Plot-Vorschlag
// lässt sich nicht über die Ideen-Route setzen und umgekehrt.

const express = require('express');
const { db } = require('../db/schema');
const { toIntId } = require('../lib/validate');
const { guardBook, sessionEmail } = require('../lib/acl');
const { getOwnedSession } = require('../db/chat-sessions');
const { setContext } = require('../lib/log-context');
const logger = require('../logger');

const ACTIONS = new Set(['applied', 'discarded', 'reopen', 'claim', 'unclaim']);

/**
 * Router mit `PATCH /chat-proposal` für Sessions der Arten `kinds` (Buch-ACL editor).
 * `appliedExists(proposal, { bookId, userEmail })` → false, wenn das von einem
 * übernommenen Vorschlag Angelegte nicht mehr existiert (dann darf er erneut
 * übernommen werden); true/undefined = existiert bzw. nichts angelegt.
 * `accepts(proposal, session)` → false, wenn dieser Vorschlag nicht über diese
 * Route läuft (Recherche-Chat: nur `idee_create`, die Fundstücke haben ihre eigene).
 * `actions` → erlaubte Aktionen (Teilmenge von ACTIONS, Default alle). Wer das
 * Übernehmen serverseitig in einer eigenen Route erledigt (Einreichungs- und
 * Recherche-Änderungs-Vorschläge, makeChatProposalApply), erlaubt hier nur
 * `['discarded', 'reopen']` — sonst liesse sich ein Vorschlag per PATCH als
 * übernommen markieren, ohne dass etwas angelegt wurde.
 */
function makeChatProposalStatusRouter({ kinds, appliedExists = null, accepts = null, actions = null }) {
  const allowed = new Set(kinds);
  const allowedActions = actions ? new Set(actions.filter(a => ACTIONS.has(a))) : ACTIONS;
  const router = express.Router();
  const jsonBody = express.json();

  router.patch('/chat-proposal', jsonBody, (req, res) => {
    const userEmail = sessionEmail(req);
    const messageId = toIntId(req.body?.message_id);
    const index = Number.isInteger(req.body?.index) ? req.body.index : -1;
    const action = req.body?.action;
    if (!messageId || index < 0) return res.status(400).json({ error_code: 'INVALID_ID' });
    if (!allowedActions.has(action)) return res.status(400).json({ error_code: 'INVALID_ACTION' });

    const msg = db.prepare(
      "SELECT id, session_id FROM chat_messages WHERE id = ? AND role = 'assistant'"
    ).get(messageId);
    // Besitz über die Session (pro User). Fremde Nachricht = 404, kein 403.
    const session = msg ? getOwnedSession(msg.session_id, userEmail) : null;
    if (!session || !allowed.has(session.kind)) return res.status(404).json({ error_code: 'PROPOSAL_NOT_FOUND' });
    if (!guardBook(req, res, session.book_id, 'editor')) return;
    setContext({ book: session.book_id });

    let status = 200;
    let body = null;
    // Lesen + Schreiben in einer Transaktion: zwei schnelle Klicks auf verschiedene
    // Vorschläge derselben Nachricht dürfen sich nicht gegenseitig überschreiben.
    db.transaction(() => {
      const row = db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(messageId);
      let ci;
      try { ci = JSON.parse(row?.context_info || '{}') || {}; } catch { ci = {}; }
      const p = Array.isArray(ci.proposals) ? ci.proposals[index] : null;
      if (!p || (accepts && !accepts(p, session))) { status = 404; body = { error_code: 'PROPOSAL_NOT_FOUND' }; return; }
      const next = { ...p };
      if (action === 'applied') {
        if (p.applied_at) {
          const gone = appliedExists && appliedExists(p, { bookId: session.book_id, userEmail }) === false;
          if (!gone) { status = 409; body = { error_code: 'PROPOSAL_ALREADY_APPLIED', proposal: p }; return; }
        }
        next.applied_at = new Date().toISOString();
        const appliedId = toIntId(req.body?.applied_id);
        if (appliedId) next.applied_id = appliedId;
        delete next.status;
        delete next.claimed_at;
      } else if (action === 'claim') {
        if (p.applied_at) {
          const gone = appliedExists && appliedExists(p, { bookId: session.book_id, userEmail }) === false;
          if (!gone) { status = 409; body = { error_code: 'PROPOSAL_ALREADY_APPLIED', proposal: p }; return; }
        }
        if (p.claimed_at && !p.applied_at && req.body?.force !== true) {
          status = 409; body = { error_code: 'PROPOSAL_CLAIMED', proposal: p }; return;
        }
        next.claimed_at = new Date().toISOString();
      } else if (action === 'unclaim') {
        delete next.claimed_at;
      } else if (action === 'discarded') {
        if (p.applied_at) { status = 409; body = { error_code: 'PROPOSAL_ALREADY_APPLIED', proposal: p }; return; }
        next.status = 'discarded';
        delete next.claimed_at;
      } else {
        delete next.status;
      }
      ci.proposals[index] = next;
      db.prepare('UPDATE chat_messages SET context_info = ? WHERE id = ?').run(JSON.stringify(ci), messageId);
      body = { proposal: next };
    })();
    const tag = `msg=${messageId} index=${index} kind=${session.kind}`;
    if (status === 200) logger.info(`[chat-proposal] ${action} ${tag}${body?.proposal?.applied_id ? ` applied_id=${body.proposal.applied_id}` : ''}`);
    else logger.warn(`[chat-proposal] ${action} abgelehnt ${tag} (${body?.error_code})`);
    res.status(status).json(body);
  });

  return router;
}

module.exports = { makeChatProposalStatusRouter };
