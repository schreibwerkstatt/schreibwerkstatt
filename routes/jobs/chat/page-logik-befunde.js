'use strict';
// Werkzeug `propose_widerspruch` der Logik-Prüfung im Abschnitts-Chat
// (./page-logik-agent.js): prüft und sammelt EINEN Widerspruch.
//
// Beide Zitate müssen im aktuellen Text stehen (strenger Abgleich,
// lib/quote-verify.js; Heuhaufen wie beim «erledigt»-Beleg des Ideen-Chats). Ein
// Befund ohne belegte Gegenstelle geht als Fehler ans Modell zurück und erreicht
// den Autor nie. **Why:** ein erfundener Widerspruch kostet mehr als ein
// übersehener — der Autor sucht die Stelle oder ändert richtigen Text.
//
// Die Behebung landet in den Formaten, die die Karte schon übernehmen kann:
//   ctx.befunde[]      { n, erklaerung, gewissheit, zitat, page_id, page_name, zitat_dort }
//   ctx.vorschlaege[]  { original, ersatz, typ: 'korrektur', befund: n }  (Spalte `vorschlaege`)
//   ctx.proposals[]    idee_create + befund: n                          (context_info.proposals)
// Ein Widerspruch trägt höchstens EINE Behebung (ctx.behoben): zwei gleichzeitig
// übernommen, stünde er andersherum wieder da. Ohne Behebung kann der Autor ihn
// selbst als Idee festhalten (offeneBefundIdeen).
// Geschrieben wird nichts.

const contentStore = require('../../../lib/content-store');
const { textMatch } = require('../../../lib/esm-bridge');
const { quoteFoundIn, normalizeForQuoteMatch } = require('../../../lib/quote-verify');
const { str, posInt } = require('../../../lib/proposal-input');
const { swissSpelling } = require('../../../lib/swiss-spelling');
const { err } = require('../proposal-chat-shared');
const { proposeIdeeCreate } = require('../idee-create-proposal');
const { pageQuoteHaystack } = require('../ideen-chat-tools');
const { _sanitizeVorschlaege, VORSCHLAEGE_MAX } = require('./shared');

const WIDERSPRUCH_TOOL = 'propose_widerspruch';
const MAX_BEFUNDE = VORSCHLAEGE_MAX; // = Prompt-Zahl public/js/prompts/chat-caps.js
const MAX_ERKLAERUNG = 1500;
const MAX_ZITAT = 500;

/** Vergleichstext eines Abschnitts, pro Lauf einmal geladen. */
async function _haystack(ctx, pageId) {
  if (!ctx.haystacks.has(pageId)) {
    const page = await contentStore.loadPage(pageId);
    ctx.haystacks.set(pageId, pageQuoteHaystack(page?.html));
  }
  return ctx.haystacks.get(pageId);
}

/** Textersetzung prüfen → { behebt, vorschlag? } (ohne vorschlag: schon gesammelt) |
 *  {} (keine angegeben) | { error }. */
async function _korrektur(input, ctx) {
  const hasOrig = !!str(input.original, Infinity);
  const hasErs = !!str(input.ersatz, Infinity);
  if (!hasOrig && !hasErs) return {};
  if (hasOrig !== hasErs) return err('original und ersatz gehören zusammen — gib beide an oder keines.', 'missing');
  const ersatz = ctx.swiss ? swissSpelling(input.ersatz) : input.ersatz;
  const [vorschlag] = _sanitizeVorschlaege([{ original: input.original, ersatz, typ: 'korrektur' }]);
  if (!vorschlag) return err('ersatz ist gleich wie original — das ändert nichts.', 'noChange');
  const { countInText } = await textMatch();
  const n = countInText(ctx.pageText, vorschlag.original);
  if (n === 0) return err('original steht so nicht im geprüften Abschnitt. Eine Ersetzung geht nur dort, zeichengenau.', 'evidence');
  if (n > 1) return err(`original kommt im Abschnitt ${n}-mal vor. Nimm ein längeres, eindeutiges Stück.`, 'ambiguous');
  // Zwei Befunde können dieselbe Stelle betreffen: dieselbe Ersetzung zählt einmal,
  // zwei verschiedene schlössen sich beim Übernehmen gegenseitig aus.
  const same = ctx.vorschlaege.find(v => v.original === vorschlag.original);
  if (same && same.ersatz !== vorschlag.ersatz) return err(`Für diese Stelle gibt es schon eine andere Ersetzung (Widerspruch ${same.befund}). Lass original/ersatz hier weg.`, 'conflict');
  return same ? { behebt: true } : { vorschlag, behebt: true };
}

/**
 * Einen Widerspruch prüfen und sammeln.
 * @param {object} input  Argumente des Modells (public/js/prompts/page-logik.js)
 * @param {object} ctx    { pageId, pageText, haystacks: Map, befunde, vorschlaege,
 *                          befundKeys: Map(Schlüssel → n), behoben: Set(n),
 *                          proposals, ideeAnchors, ideenAllowed, swiss }
 */
async function proposeWiderspruch(input, ctx) {
  const erklaerung = str(input?.erklaerung, MAX_ERKLAERUNG);
  const zitat = str(input?.zitat_hier, MAX_ZITAT);
  const zitatDort = str(input?.zitat_dort, MAX_ZITAT);
  if (!erklaerung || !zitat || !zitatDort) return err('erklaerung, zitat_hier und zitat_dort sind Pflicht.', 'missing');

  const pageId = input.page_id == null ? ctx.pageId : posInt(input.page_id);
  if (!pageId || !ctx.ideeAnchors.pageById.has(pageId)) {
    return err(`Abschnitt #${input.page_id} gehört nicht zu diesem Buch. Nutze eine page_id aus einem Werkzeug-Ergebnis.`, 'notInBook');
  }
  const samePage = pageId === ctx.pageId;
  const key = [normalizeForQuoteMatch(zitat), pageId, normalizeForQuoteMatch(zitatDort)].join('\u0000');
  if (samePage && normalizeForQuoteMatch(zitat) === normalizeForQuoteMatch(zitatDort)) {
    return err('Beide Zitate sind dieselbe Stelle. Ein Widerspruch braucht zwei verschiedene.', 'conflict');
  }
  // Schon gemeldet: nur eine nachgereichte Behebung zählt noch.
  const bekannt = ctx.befundKeys.get(key) ?? null;
  const mitBehebung = ['original', 'ersatz', 'idee'].some(k => str(input[k], Infinity));
  if (bekannt && (!mitBehebung || ctx.behoben.has(bekannt))) return { ok: true, ref: bekannt, hinweis: 'Dieser Widerspruch ist schon gemeldet — nicht doppelt.' };
  if (!bekannt && ctx.befunde.length >= MAX_BEFUNDE) return err(`Höchstens ${MAX_BEFUNDE} Widersprüche pro Antwort — schliesse jetzt mit final_answer ab.`, 'limit');

  if (!quoteFoundIn(zitat, await _haystack(ctx, ctx.pageId), { strict: true })) {
    return err('zitat_hier steht so nicht im geprüften Abschnitt. Zitiere zeichengenau, mindestens drei Wörter.', 'evidence');
  }
  if (!quoteFoundIn(zitatDort, await _haystack(ctx, pageId), { strict: true })) {
    return err(`zitat_dort steht so nicht in Abschnitt #${pageId}. Lies die Stelle und zitiere zeichengenau — ohne belegte Gegenstelle ist es kein Widerspruch.`, 'evidence');
  }

  const korrektur = await _korrektur(input, ctx);
  if (korrektur.error) return korrektur;

  const n = bekannt ?? ctx.befunde.length + 1;
  // Ersetzung und Idee zugleich: die geprüfte Ersetzung gilt.
  const ideeText = korrektur.behebt ? '' : str(input.idee, Infinity);
  if (ideeText) {
    if (!ctx.ideenAllowed) return err('Ideen sind für diese Rolle nicht freigegeben — nenne die Änderung in der erklaerung.', 'notAllowed');
    // Swiss: context_info.proposals schreibt die Schleife selbst um (loop.js).
    const before = ctx.proposals.length;
    const r = proposeIdeeCreate({ content: ideeText, page_id: pageId }, ctx, ctx.ideeAnchors);
    if (r.error) return r;
    if (ctx.proposals.length > before) ctx.proposals.at(-1).befund = n;
  }
  if (korrektur.vorschlag) ctx.vorschlaege.push({ ...korrektur.vorschlag, befund: n });
  if (korrektur.behebt || ideeText) ctx.behoben.add(n);
  if (bekannt) return { ok: true, ref: n, hinweis: `Behebung zu Widerspruch ${n} ergänzt.` };
  ctx.befundKeys.set(key, n);
  ctx.befunde.push({
    n,
    erklaerung: ctx.swiss ? swissSpelling(erklaerung) : erklaerung,
    gewissheit: input.gewissheit === 'sicher' ? 'sicher' : 'moeglich',
    zitat,
    page_id: pageId,
    page_name: ctx.ideeAnchors.pageById.get(pageId)?.name || null,
    zitat_dort: zitatDort,
  });
  return { ok: true, ref: n, hinweis: 'Widerspruch gesammelt — der Autor sieht ihn unter der Antwort. Nicht wiederholen.' };
}

/**
 * Widersprüche ohne Behebung als Idee am geprüften Abschnitt, die der Autor am
 * Widerspruch selbst erfasst (Fragment chat-logik-befunde.html). `aus_befund`:
 * kein Vorschlag des Modells — nicht in der Ideen-Liste, nicht im Verlauf.
 */
function offeneBefundIdeen(ctx) {
  if (!ctx.ideenAllowed) return [];
  const anchor = ctx.ideeAnchors.pageById.get(ctx.pageId)?.name || '';
  return ctx.befunde.filter(b => !ctx.behoben.has(b.n)).map(b => ({
    type: 'idee_create',
    fields: {
      content: [b.erklaerung, `«${b.zitat}»`, `${b.page_name || `#${b.page_id}`}: «${b.zitat_dort}»`].join('\n'),
      page_id: ctx.pageId,
    },
    labels: { anchor, anchor_kind: 'page' },
    befund: b.n,
    aus_befund: true,
  }));
}

module.exports = { proposeWiderspruch, offeneBefundIdeen, WIDERSPRUCH_TOOL, MAX_BEFUNDE };
