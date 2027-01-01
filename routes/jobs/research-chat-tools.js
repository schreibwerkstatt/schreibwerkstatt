'use strict';
// Werkzeuge des agentischen Recherche-Chats (mit Web-Suche).
// Rückwärtsgewandt: liest vorhandenes Material + Buch-Entitäten und SAMMELT
// Vorschläge — schreibt NIE Buchtext und persistiert NICHTS automatisch.
//
// Die Lese-Werkzeuge (Archiv, Passagen-Suche, Literatur-Register, Welt-Übersicht)
// teilt er mit den anderen Chats (./chat-tools/, Spalte `research` in
// public/js/prompts/chat-tools/access.js). Hier nur, was es allein im
// Recherche-Chat gibt:
//   `web_search` — beim Suchweg 'anthropic' Anthropics serverseitiges Tool ohne
//     Handler (die API führt es selbst aus); beim Suchweg 'searxng' laufen
//     `web_search` und `read_web_page` als Function-Tools über ./research-web-tools.js.
//   `propose_research_item` — sammelt nur in ctx.proposals; der User bestätigt
//     jeden Vorschlag im Frontend (POST /research/chat-proposal). Ob die URLs in
//     diesem Lauf tatsächlich abgerufen wurden, markiert der Job danach
//     (research-chat-helpers.js#markProposalUrls). Mit `item_id` schlägt es eine
//     Änderung an einem BESTEHENDEN Eintrag vor (./research-chat-change.js,
//     sammelt in ctx.changeProposals).
//   `propose_submission` — Verlag/Agentur/Ausschreibung als geplante Einreichung
//     oder ein Vergleichstitel (./research-chat-submission.js, ctx.submissionProposals).
//
// ctx = { bookId, userEmail, jobSignal, logger, offeredTools, proposals: [], changeProposals: [] }

const { _truncateResult, resultCapFor } = require('./chat-tools/shared');
const { executeTool: executeCatalogTool, TOOLS: CATALOG_TOOLS } = require('./chat-tools');
const {
  PROPOSAL_KINDS, TITLE_MAX, BODY_MAX, SOURCE_MAX,
  cleanStr, normalizeUrls, normalizeTags, normalizeTitleForMatch,
} = require('../../lib/research-validate');
const { findDuplicateItem } = require('../../db/research-items');
const { resolveProposalLinks } = require('../../db/research-link-resolve');
const { normalizeUrl } = require('../../lib/url-normalize');
const { WEB_TOOLS } = require('./research-web-tools');
const { snipText: _snip } = require('./chat-tools/tools-research');
const { proposeResearchChange } = require('./research-chat-change');
const { proposeIdeeCreate, dbIdeeAnchors } = require('./idee-create-proposal');
const { MAX_CHAT_IDEE_PROPOSALS } = require('../../lib/chat-idee-proposals');
const { proposeSubmission } = require('./research-chat-submission');

const MAX_PROPOSALS = 12;

// ── propose_research_item ────────────────────────────────────────────────────
// Persistiert NICHTS — sammelt nur in ctx.proposals; der User bestätigt im Frontend.
function tool_propose_research_item(input, ctx) {
  if (input.item_id != null && input.item_id !== '' && input.item_id !== 0) {
    if (!ctx.changeProposals) ctx.changeProposals = [];
    return proposeResearchChange(input, ctx, { maxProposals: MAX_PROPOSALS });
  }
  for (const k of ['append', 'status', 'archive', 'merge_item_id', 'beleg']) {
    if (input[k] != null && input[k] !== '' && input[k] !== false) {
      return { ok: false, error: `${k} gilt nur mit item_id (Änderung an einem bestehenden Eintrag).`, errorKey: 'chat.toolError.proposalRejected' };
    }
  }
  const kind = PROPOSAL_KINDS.has(input.kind) ? input.kind : 'note';
  const title = cleanStr(input.title, TITLE_MAX) || '';
  const body = cleanStr(input.body, BODY_MAX) || '';
  const source = cleanStr(input.source, SOURCE_MAX) || '';
  // Figuren/Orte als Schlagwort werden zur Verknüpfung (db/research-link-resolve.js).
  const { links, tags, unresolved } = resolveProposalLinks({ links: input.links, tags: normalizeTags(input.tags) }, ctx);

  // Normalisierung (http(s)-only, Dedup, Cap, Label) geteilt mit POST /research
  // über lib/research-validate — so kann der Vorschlag nicht andere Regeln
  // akzeptieren als das Speichern später durchlässt.
  const { urls, hadBadUrl } = normalizeUrls(input.urls);

  if (!title && !body && !urls.length) {
    return { ok: false, error: 'Vorschlag braucht mindestens Titel, Inhalt oder eine URL.', errorKey: 'chat.toolError.proposalEmpty' };
  }
  if (hadBadUrl && !urls.length) {
    return { ok: false, error: 'URLs müssen mit http:// oder https:// beginnen.', errorKey: 'chat.toolError.invalidParam', errorParams: { param: 'urls' } };
  }

  if ((ctx.proposals?.length || 0) + (ctx.changeProposals?.length || 0) >= MAX_PROPOSALS) {
    return { ok: false, error: `Maximal ${MAX_PROPOSALS} Vorschläge pro Antwort.`, errorKey: 'chat.toolError.proposalCap', errorParams: { max: MAX_PROPOSALS } };
  }
  // Wortgleicher Titel oder dieselbe URL (normalisiert: Tracking-Parameter, www.,
  // http/https) schon in DIESER Antwort vorgeschlagen → kein zweiter Knopf.
  const tNorm = normalizeTitleForMatch(title);
  if (tNorm && ctx.proposals.some(p => normalizeTitleForMatch(p.title) === tNorm)) {
    return { ok: false, error: 'Ein Vorschlag mit diesem Titel steht in dieser Antwort schon.', errorKey: 'chat.toolError.proposalDuplicate' };
  }
  const urlNorms = new Set(urls.map(u => normalizeUrl(u.url)).filter(Boolean));
  if (urlNorms.size && ctx.proposals.some(p => (p.urls || []).some(u => urlNorms.has(normalizeUrl(u.url))))) {
    return { ok: false, error: 'Ein Vorschlag mit dieser URL steht in dieser Antwort schon — ergänze ihn nicht doppelt.', errorKey: 'chat.toolError.proposalDuplicate' };
  }

  const proposal = { kind, title, body, urls, source, tags, ...(links.length ? { links } : {}) };
  // Abgleich mit dem Archiv (gleiche URL oder wortgleicher Titel): der Vorschlag
  // bleibt stehen, trägt aber die Id des bestehenden Eintrags — das Frontend
  // zeigt „schon im Board" statt eines blinden Speichern-Knopfs.
  const dup = findDuplicateItem(ctx.bookId, { urls, title });
  if (dup) {
    proposal.exists_item_id = dup.id;
    proposal.exists_match = dup.match;
  }
  ctx.proposals.push(proposal);
  return {
    ok: true, accepted_as_proposal: true, kind, title: title || urls[0]?.url || _snip(body, 60),
    ...(links.length ? { verknuepft_mit: links.map(l => l.label) } : {}),
    ...(unresolved.length ? { nicht_verknuepft: unresolved } : {}),
    ...(dup ? {
      already_in_archive: { id: dup.id, title: dup.title || '', match: dup.match },
      hinweis: 'Ein Eintrag mit dieser URL bzw. diesem Titel liegt schon im Archiv. Der User sieht das am Vorschlag; erwähne es in der Antwort.',
    } : {}),
  };
}

// ── propose_idee ─────────────────────────────────────────────────────────────
// Dasselbe Werkzeug und derselbe Handler wie im Buch-Chat (idee-create-proposal.js):
// eine Idee am Abschnitt (page_id aus search_passages), am Kapitel oder am Buch.
// Gesammelt in ctx.ideenProposals, NICHT in ctx.proposals — dort stehen die
// Fundstücke, deren Index POST /research/chat-proposal adressiert. Angeboten nur
// auf dem Suchweg Anthropic (buildResearchChatTools); über SearXNG kommen Ideen aus
// final_answer.ideen am Schreibkontext (consumeFinalAnswer).
function tool_propose_idee(input, ctx) {
  if (!ctx.ideeAnchors) ctx.ideeAnchors = dbIdeeAnchors(ctx.bookId);
  if (!ctx.ideenProposals) ctx.ideenProposals = [];
  return proposeIdeeCreate(input, { proposals: ctx.ideenProposals }, ctx.ideeAnchors, { maxPerAnswer: MAX_CHAT_IDEE_PROPOSALS });
}

// ── Dispatcher ───────────────────────────────────────────────────────────────
const OWN_TOOLS = {
  propose_research_item: tool_propose_research_item,
  propose_idee: tool_propose_idee,
  // Verlagsrecherche: Adressat oder Vergleichstitel, gesammelt in
  // ctx.submissionProposals (./research-chat-submission.js).
  propose_submission: proposeSubmission,
  ...WEB_TOOLS,
};

async function executeResearchTool(name, input, ctx) {
  // Ohne Manuskripttext (Suchweg SearXNG, ctx.manuscriptWithheld): frühere Buch- und
  // Abschnitts-Chats tragen Manuskript-Zitate — die Verlaufssuche bleibt auf
  // Recherche-Gespräche beschränkt, egal welchen scope das Modell wählt. Grund wie
  // beim zurückgehaltenen search_passages (research-chat.js).
  if (name === 'search_chat_history' && ctx?.manuscriptWithheld) input = { ...(input || {}), scope: 'research' };
  if (!OWN_TOOLS[name] && CATALOG_TOOLS[name]) return executeCatalogTool(name, input, ctx);
  const fn = OWN_TOOLS[name];
  // Nicht angebotene Werkzeuge weist schon der Loop ab (chat.toolError.notOffered);
  // das hier ist nur der Rückfall für einen Namen, den es gar nicht gibt.
  if (!fn) throw new Error(`Unbekanntes Werkzeug: ${name}`);
  const result = await fn(input || {}, ctx);
  // Derselbe Deckel, den der Loop pro Werkzeug anlegt — sonst kürzte diese Stufe
  // eine Seite, die der Job ausdrücklich grösser zulässt (pageResultCapChars).
  const pageCap = Number(ctx?.pageResultCapChars) || 0;
  return _truncateResult(result, name === 'read_web_page' && pageCap > 0 ? pageCap : resultCapFor(ctx));
}

module.exports = { executeResearchTool, OWN_TOOLS };
