'use strict';
// Vorschlag «neue Idee» (idee_create) der agentischen Vorschlags-Chats — eine
// Quelle für Ideen-Chat (propose_idee ohne idee_id) und Plot-Chat (propose_idee:
// Prüfpunkte und offene Entscheidungen, die das Board nicht trägt). Validiert den
// Anker gegen das Buch und sammelt EINEN Vorschlag in ctx.proposals; geschrieben
// wird nichts — der User erfasst ihn über POST /ideen.
//
// Gespeichertes Format (gleich dem des Abschnitts-, Buch- und Recherche-Chats,
// lib/chat-idee-proposals.js):
//   { type: 'idee_create', fields: { content, page_id?|chapter_id? },
//     labels: { anchor, anchor_kind } | {} }      — ohne Anker = Buch-Idee

const { str: _str, posInt: _int } = require('../../lib/proposal-input');
const { ideeProposalKey } = require('../../lib/chat-idee-proposals');
const { canonicalIdeeAnchor } = require('../../lib/idee-anchor');
const { err: _err, pushProposal: _push } = require('./proposal-chat-shared');

const MAX_CONTENT = 4000; // = routes/ideen.js MAX_LEN

/**
 * Anker aus page_id/chapter_id gegen das Buch prüfen.
 * `anchors` = { pageById: Map(id → { name }), chapterNames: Map(id → Pfad) }.
 * → { page_id } | { chapter_id } | {} (keiner = Buch) | { error }
 */
function resolveIdeeAnchor(input, anchors) {
  const pageId = _int(input.page_id);
  const chapterId = _int(input.chapter_id);
  if (pageId && chapterId) return _err('Entweder page_id ODER chapter_id — eine Idee hängt an höchstens einem Anker.', 'conflict');
  if (pageId) {
    if (!anchors.pageById.has(pageId)) return _err(`Abschnitt #${pageId} gehört nicht zu diesem Buch. Nutze eine page_id aus Gliederung, Treffern oder gelesenen Abschnitten.`, 'notInBook');
    return { page_id: pageId };
  }
  if (chapterId) {
    if (!anchors.chapterNames.has(chapterId)) return _err(`Kapitel #${chapterId} gehört nicht zu diesem Buch. Nutze eine chapter_id aus Board oder Gliederung.`, 'notInBook');
    // Einabschnitts-Kapitel: derselbe Ort wie sein Abschnitt, die Idee hängt am Abschnitt.
    const c = canonicalIdeeAnchor({ kind: 'chapter', id: chapterId });
    if (c.kind === 'page' && anchors.pageById.has(c.id)) return { page_id: c.id };
    return { chapter_id: chapterId };
  }
  return {};
}

/** Anzeige-Name eines Ankers (Abschnitt bzw. Kapitel) oder null = Buch. */
function ideeAnchorLabel(anchors, { page_id, chapter_id }) {
  if (page_id) return anchors.pageById.get(page_id)?.name || `#${page_id}`;
  if (chapter_id) return anchors.chapterNames.get(chapter_id) || `#${chapter_id}`;
  return null;
}

/**
 * Neue Idee als Vorschlag sammeln. Dieselbe Idee am selben Ort zweimal in einer
 * Antwort: nicht doppelt, Quittung mit der ref des ersten.
 * @param {object} input  { content, page_id?, chapter_id?, begruendung? }
 * @param {object} ctx    Lauf-Kontext mit `proposals`
 * @param {object} anchors { pageById, chapterNames }
 * @param {{ maxPerAnswer?: number }} [opts]  Deckel nur für idee_create dieser Antwort
 */
function proposeIdeeCreate(input, ctx, anchors, { maxPerAnswer = Infinity } = {}) {
  const content = _str(input.content, MAX_CONTENT);
  if (!content) return _err('Neue Idee braucht content (Stichpunkt, keine Prosa).', 'missing');
  const anchor = resolveIdeeAnchor(input, anchors);
  if (anchor.error) return anchor;
  const key = ideeProposalKey({ content, ...anchor });
  const dup = ctx.proposals.find(p => p.type === 'idee_create' && ideeProposalKey(p.fields) === key);
  if (dup) return { ok: true, ref: dup.ref, hinweis: `Dieselbe Idee ist schon als Vorschlag ref ${dup.ref} gesammelt — nicht doppelt.` };
  if (ctx.proposals.filter(p => p.type === 'idee_create').length >= maxPerAnswer) {
    return _err(`Höchstens ${maxPerAnswer} neue Ideen pro Antwort — nimm die wichtigsten.`, 'limit');
  }
  const label = ideeAnchorLabel(anchors, anchor);
  return _push(ctx, {
    type: 'idee_create',
    fields: { content, ...anchor },
    labels: label ? { anchor: label, anchor_kind: anchor.page_id ? 'page' : 'chapter' } : {},
  }, input);
}

module.exports = { resolveIdeeAnchor, ideeAnchorLabel, proposeIdeeCreate, MAX_IDEE_CONTENT: MAX_CONTENT };
