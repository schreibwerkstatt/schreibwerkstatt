'use strict';
// Ideen des Autors im Plot-Chat: die offenen Ideen als Vorspann-Block und das
// Vorschlags-Werkzeug `propose_idee_link` (Idee ↔ Beat). Ideen sind user-privat — jede
// Lesung läuft über db/ideen.js mit der E-Mail des Users. Der Vorschlag hat dasselbe
// Format wie im Ideen-Chat (`link_create`, ideen-chat-tools.js); neu ist nur
// `target_ref` auf einen neuen Beat derselben Antwort.

const { listBoardIdeen } = require('../../db/ideen');
const { isOpenIdeeStatus } = require('../../lib/ideen-status');
const { posInt: _int } = require('../../lib/proposal-input');
const { err: _err, pushProposal: _push, refProposal, oneLine } = require('./proposal-chat-shared');

const TEXT_MAX = 160;
const LABEL_MAX = 120;
const REST_RESERVE = 60;

function _ort(i) {
  if (i.page_id != null) return `am Abschnitt «${oneLine(i.page_name, 60)}» [page#${i.page_id}]`;
  if (i.chapter_id != null) return `am Kapitel «${oneLine(i.chapter_name, 60)}» [chapter#${i.chapter_id}]`;
  return 'am Buch';
}

/**
 * Offene Ideen (offen / in Arbeit), eine Zeile je Idee, aufs Zeichenbudget; der Rest
 * wird gezählt. → { text, trimmed }
 */
function openIdeenOutline(ideen, { budgetChars = Infinity } = {}) {
  const lines = (ideen || []).filter(i => isOpenIdeeStatus(i.status)).map((i) => {
    const links = (i.links || []).map(l => `«${oneLine(l.label, 60)}»`);
    return `- [idee#${i.id}] «${oneLine(i.content, TEXT_MAX)}»; ${_ort(i)}${i.status === 'in_arbeit' ? '; in Arbeit' : ''}${links.length ? `; verknüpft: ${links.join(', ')}` : ''}`;
  });
  const full = lines.join('\n');
  if (full.length <= budgetChars) return { text: full, trimmed: false };
  let len = 0, n = 0;
  while (n < lines.length && len + lines[n].length + 1 <= budgetChars - REST_RESERVE) { len += lines[n].length + 1; n++; }
  return { text: [...lines.slice(0, n), `(+ ${lines.length - n} weitere offene Ideen)`].join('\n'), trimmed: true };
}

function _ideeById(ctx) {
  if (!ctx._ideeById) ctx._ideeById = new Map((ctx.ideen || listBoardIdeen(ctx.bookId, ctx.userEmail)).map(i => [i.id, i]));
  return ctx._ideeById;
}

// Seite der Verknüpfung: { id | ref, label } oder { error }.
function _idee(input, ctx) {
  const n = _int(input.idee_ref);
  if (n) {
    const r = refProposal(ctx, n, 'idee_create', 'idee_ref');
    return r.error ? r : { ref: r.ref, label: oneLine(r.p.fields?.content, LABEL_MAX) };
  }
  const id = _int(input.idee_id);
  if (!id) return _err('idee_id (oder idee_ref) ist Pflicht.', 'missing');
  const row = _ideeById(ctx).get(id);
  if (!row) return _err(`Idee #${id} gibt es nicht. Nutze eine idee#-Nummer aus der Liste der offenen Ideen.`, 'unknown');
  if (!isOpenIdeeStatus(row.status)) return _err(`Idee #${id} ist ${row.status} — verknüpft werden nur offene Ideen.`, 'notAllowed');
  return { id, row, label: oneLine(row.content, LABEL_MAX) };
}

function _beat(input, ctx, state) {
  const n = _int(input.beat_ref);
  if (n) {
    const r = refProposal(ctx, n, 'beat_create', 'beat_ref');
    return r.error ? r : { ref: r.ref, label: r.p.fields?.titel || '' };
  }
  const id = _int(input.beat_id);
  if (!id) return _err('beat_id (oder beat_ref) ist Pflicht.', 'missing');
  const b = state.beatById.get(id);
  if (!b) return _err(`Beat #${id} gibt es nicht. Nutze eine Beat-id aus dem Board.`, 'unknown');
  if (b.verworfen) return _err('Verworfene Beats bekommen keine Verknüpfung — wähle einen anderen Beat.', 'notAllowed');
  return { id, label: b.titel };
}

function proposeIdeeLink(input, ctx, state) {
  const idee = _idee(input, ctx);
  if (idee.error) return idee;
  const beat = _beat(input, ctx, state);
  if (beat.error) return beat;
  if (idee.id && beat.id && (idee.row.links || []).some(l => l.target_kind === 'beat' && l.target_id === beat.id)) {
    return _err(`Idee #${idee.id} ist mit Beat #${beat.id} schon verknüpft.`, 'duplicate');
  }
  const link = {
    ...(idee.ref ? { idee_ref: idee.ref } : { idee_id: idee.id }),
    target_kind: 'beat',
    ...(beat.ref ? { target_ref: beat.ref } : { target_id: beat.id }),
  };
  const same = (p) => p.type === 'link_create' && ['idee_id', 'idee_ref', 'target_id', 'target_ref'].every(k => p[k] === link[k]);
  if (ctx.proposals.some(same)) return _err('Diese Verknüpfung hast du in dieser Antwort schon vorgeschlagen.', 'duplicate');
  return _push(ctx, { type: 'link_create', ...link, labels: { idee: idee.label, target: beat.label } }, input);
}

module.exports = { openIdeenOutline, proposeIdeeLink };
