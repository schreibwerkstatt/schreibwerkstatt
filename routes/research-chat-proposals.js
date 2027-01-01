'use strict';
// Speichern eines Recherche-Chat-Vorschlags (`propose_research_item`) ins Board.
//
// Eigener Weg statt `POST /research` aus dem Browser, weil drei Dinge in EINEM
// Schritt passieren müssen, sonst driftet der Zustand:
//   1. Fundstück anlegen (dieselbe Schreibsequenz wie POST /research: createItem)
//   2. verknüpfen: mit den Zielen des Vorschlags (`links`, beim Vorschlagen geprüft)
//      und optional mit der Seite/dem Kapitel (Kontext-Chip im Chat)
//   3. den Gespeichert-Status am Vorschlag persistieren
//      (`context_info.proposals[i].saved_item_id` der Assistant-Nachricht) —
//      sonst zeigt die Session nach einem Reload wieder „Speichern" und ein
//      zweiter Klick legt eine Dublette an.
// Der User darf Titel/Typ/Tags/Inhalt vor dem Speichern ändern und einzelne Links
// und Verknüpfungen weglassen (`edits`) — nur entfernen, nie hinzufügen: die URLs eines
// Vorschlags sind die, die der Job geprüft und markiert hat (`verified`).
//
// Deep-Doc: docs/recherche-chat.md („Speicher-Vorschläge").

const express = require('express');
const { db } = require('../db/schema');
const { toIntId } = require('../lib/validate');
const { openProposal, readProposalContext } = require('./chat-proposal-apply');
const {
  createItem, emitItem, urlDuplicateConflict, addItemLink,
} = require('../db/research-items');
const {
  PROPOSAL_KINDS, TITLE_MAX, BODY_MAX, SOURCE_MAX, cleanStr, normalizeUrls, normalizeTags, keptUrls,
} = require('../lib/research-validate');
const { keptLinks } = require('../db/research-link-resolve');
const logger = require('../logger');
// Bedeutungs-Index nach Textänderung: entprellt wie beim Abschnitt-Speichern, der
// Delta-Cache bettet nur das geänderte Fundstück neu ein.
const { scheduleAutoIndex } = require('./jobs/embed-index');

const router = express.Router();
const jsonBody = express.json();

// Nur diese beiden Kontexte bietet der Chip an; andere Ziele verknüpft der User im Board.
const CONTEXT_KINDS = new Set(['page', 'chapter']);
// Nur Vorschläge aus dem Recherche-Chat legen hier ein Fundstück an.
const RESEARCH_KIND = new Set(['research']);

/** URLs des Vorschlags, die in `keep` stehen (Vergleich normalisiert); `keep` kein
 *  Array → alle. Eine URL, die der Vorschlag nicht hat, fällt weg. */

/** Vorschlag + Bearbeitungen → Felder für createItem. Pure (unit-getestet über die Route).
 *  `edits.urls`: Teilmenge der Vorschlags-URLs (Strings oder { url }) — neue URLs
 *  werden ignoriert, die Labels bleiben die des Vorschlags. */
function mergeProposal(p, edits = {}) {
  const e = edits && typeof edits === 'object' ? edits : {};
  const pick = (k) => (typeof e[k] === 'string' ? e[k] : p[k]);
  return {
    kind: PROPOSAL_KINDS.has(e.kind) ? e.kind : (PROPOSAL_KINDS.has(p.kind) ? p.kind : 'note'),
    title: cleanStr(pick('title'), TITLE_MAX) || '',
    body: cleanStr(pick('body'), BODY_MAX) || '',
    source: cleanStr(p.source, SOURCE_MAX) || '',
    urls: keptUrls(normalizeUrls(p.urls).urls, e.urls),
    tags: normalizeTags(Array.isArray(e.tags) ? e.tags : p.tags),
  };
}

// POST /research/chat-proposal
// Body: { message_id, index, edits?: { title, body, kind, tags[], urls[], links[] },
//         link?: { target_kind: 'page'|'chapter', target_id }, allow_duplicate? }
// 200 { item, proposal } · 409 DUPLICATE_URL { existing_id } · 409 ALREADY_SAVED { item_id } · 409 PROPOSAL_DISCARDED
router.post('/chat-proposal', jsonBody, (req, res) => {
  const ctx = openProposal(req, res, RESEARCH_KIND);
  if (!ctx) return;
  const { messageId, index, bookId, userEmail } = ctx;
  const ci = readProposalContext(messageId);
  const proposals = Array.isArray(ci.proposals) ? ci.proposals : [];
  const p = proposals[index];
  // Nur neue Fundstücke (ohne `type`): Änderungen laufen über /apply, Ideen über
  // PATCH /ideen/chat-proposal — eine Änderung hier würde als neue Notiz angelegt.
  if (!p || p.type) return res.status(404).json({ error_code: 'PROPOSAL_NOT_FOUND' });
  if (p.saved_item_id && db.prepare('SELECT 1 FROM research_items WHERE id = ? AND book_id = ?').get(p.saved_item_id, bookId)) {
    return res.status(409).json({ error_code: 'ALREADY_SAVED', item_id: p.saved_item_id, params: { item_id: p.saved_item_id } });
  }
  // In einem anderen Tab verworfen: erst wieder öffnen, statt still anzulegen.
  if (p.status === 'discarded') return res.status(409).json({ error_code: 'PROPOSAL_DISCARDED' });

  const fields = mergeProposal(p, req.body?.edits);
  if (!fields.title && !fields.body && !fields.urls.length) return res.status(400).json({ error_code: 'EMPTY' });

  const link = req.body?.link;
  const linkKind = link && CONTEXT_KINDS.has(link.target_kind) ? link.target_kind : null;
  const linkId = linkKind ? toIntId(link.target_id) : null;
  if (link && (!linkKind || !linkId)) return res.status(400).json({ error_code: 'INVALID_TARGET' });

  if (fields.urls.length && req.body?.allow_duplicate !== true) {
    const conflict = urlDuplicateConflict(bookId, fields.urls);
    if (conflict) return res.status(409).json(conflict);
  }

  // `edits.links`: behaltene Verknüpfungen als `kind:id`.
  const links = keptLinks(p.links, req.body?.edits?.links);
  let itemId;
  let linkError = null;
  db.transaction(() => {
    itemId = createItem({ bookId, userEmail, ...fields });
    if (linkKind) linkError = addItemLink(itemId, bookId, linkKind, linkId);
    for (const l of links) linkError = addItemLink(itemId, bookId, l.target_kind, l.target_id) || linkError;
    // Gespeichert-Status am Vorschlag persistieren (frisch gelesen in derselben
    // Transaktion, damit ein paralleler Speichern-Klick eines anderen Index nicht
    // überschrieben wird).
    const fresh = db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(messageId);
    let ci2;
    try { ci2 = JSON.parse(fresh?.context_info || '{}') || {}; } catch { ci2 = {}; }
    if (Array.isArray(ci2.proposals) && ci2.proposals[index]) {
      ci2.proposals[index] = { ...ci2.proposals[index], saved_item_id: itemId };
      db.prepare('UPDATE chat_messages SET context_info = ? WHERE id = ?').run(JSON.stringify(ci2), messageId);
    }
  })();
  // Ein Ziel, das es nicht (mehr) im Buch gibt, ist kein
  // Grund, das schon gespeicherte Fundstück zu verwerfen — die Antwort meldet es.
  logger.info(`[research] chat-proposal msg=${messageId} idx=${index} → item=${itemId}${linkKind ? ` link=${linkKind}:${linkId}` : ''}${links.length ? ` links=${links.map(l => `${l.target_kind}:${l.target_id}`).join(',')}` : ''}${linkError ? ` (${linkError})` : ''}`);
  scheduleAutoIndex(bookId);
  res.json({
    item: emitItem(itemId),
    proposal: { ...p, saved_item_id: itemId },
    ...(linkError ? { link_error: linkError } : {}),
  });
});

module.exports = { researchChatProposalsRouter: router, mergeProposal };
