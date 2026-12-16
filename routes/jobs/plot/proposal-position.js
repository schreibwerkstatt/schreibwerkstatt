'use strict';
// Plot-Chat: Zelle und Position eines Beat-Vorschlags (neuer Beat, Verschiebung)
// gegen das Board UND die bisherigen Vorschläge derselben Antwort. Eine Antwort
// darf aufeinander aufbauen: «53 hinter 101 verschieben, dann 78 hinter 53» —
// 53 liegt dann (nach Übernahme der ersten Verschiebung) in der Zielzelle. Und ein
// neuer Beat bekommt seinen Strang nie still «ohne Strang», wenn das Buch Stränge
// hat. Verwendet von routes/jobs/plot-chat-tools.js. Deep-Doc: docs/plot-chat.md

const { posInt: _int } = require('../../../lib/proposal-input');
const { err: _err, refProposal } = require('../proposal-chat-shared');

// Zelle eines Vorschlags bzw. Ziels: bestehender Akt/Strang (id) oder ein neuer
// dieser Antwort (ref). Gleich, wenn der Schlüssel gleich ist.
function cellKey(c) {
  const act = c.act_ref ? `r${c.act_ref}` : `a${c.act_id ?? '-'}`;
  const thread = c.thread_ref ? `r${c.thread_ref}` : `t${c.thread_id ?? '-'}`;
  return `${act}|${thread}`;
}
const propCell = (p) => ({ act_id: p.act_id ?? null, act_ref: p.act_ref ?? null, thread_id: p.thread_id ?? null, thread_ref: p.thread_ref ?? null });

// Wo liegt ein bestehender Beat, wenn die bisherigen Vorschläge DIESER Antwort
// übernommen sind? Die letzte Verschiebung gewinnt. → { cell, moveRef }
// (moveRef = ref der Verschiebung, null = Board-Stand). So kann eine Kette von
// Verschiebungen in dieselbe Zelle aufeinander aufbauen («53 hinter 101, dann 78
// hinter 53») statt still ans Ende zu fallen.
function beatCellNow(beat, ctx) {
  for (let i = ctx.proposals.length - 1; i >= 0; i--) {
    const p = ctx.proposals[i];
    if (p.type === 'beat_move' && p.beat_id === beat.id) return { cell: propCell(p), moveRef: p.ref };
  }
  return { cell: { act_id: beat.act_id, act_ref: null, thread_id: beat.thread_id ?? null, thread_ref: null }, moveRef: null };
}

// Position in der Zielzelle: hinter after_beat_id (bestehender Beat — liegt er
// erst durch eine frühere Verschiebung dieser Antwort dort, merkt sich der
// Vorschlag deren ref als after_move_ref), hinter after_beat_ref (neuer Beat
// dieser Antwort in derselben Zelle), an den Anfang oder (ohne Angabe) ans Ende.
function validAfter(input, cell, ctx, state, movingId = null) {
  const afterRef = _int(input.after_beat_ref);
  const after = _int(input.after_beat_id);
  if (afterRef && after) return _err('Entweder after_beat_id ODER after_beat_ref.', 'conflict');
  if (afterRef) {
    const r = refProposal(ctx, afterRef, 'beat_create', 'after_beat_ref');
    if (r.error) return r;
    if (cellKey(propCell(r.p)) !== cellKey(cell)) {
      return _err(`after_beat_ref ${afterRef} («${r.p.fields?.titel || ''}») liegt nicht in der Zielzelle (Akt/Strang) — wähle einen Beat derselben Zelle oder lass die Position weg.`, 'wrongCell');
    }
    return { after_beat_ref: r.ref, at_start: false, label: r.p.fields?.titel || '' };
  }
  if (!after) return { at_start: input.at_start === true };
  if (after === movingId) return _err('after_beat_id darf nicht der verschobene Beat selbst sein.', 'conflict');
  const b = state.beatById.get(after);
  if (!b) return _err(`Beat #${after} gibt es nicht.`, 'unknown');
  const { cell: bc, moveRef } = beatCellNow(b, ctx);
  if (cellKey(bc) !== cellKey(cell)) {
    return _err(`Beat #${after} liegt nicht in der Zielzelle (Akt/Strang)${moveRef ? ' — eine frühere Verschiebung dieser Antwort legt ihn woandershin' : ''}. Wähle einen Beat derselben Zelle, schlage zuerst seine Verschiebung dorthin vor (dann gilt er als dort), oder lass after_beat_id weg.`, 'wrongCell');
  }
  return { after_beat_id: after, ...(moveRef ? { after_move_ref: moveRef } : {}), at_start: false, label: b.titel };
}

// Positionsfelder für den gespeicherten Vorschlag.
function posFields(pos) {
  return {
    ...(pos.after_beat_id ? { after_beat_id: pos.after_beat_id } : {}),
    ...(pos.after_move_ref ? { after_move_ref: pos.after_move_ref } : {}),
    ...(pos.after_beat_ref ? { after_beat_ref: pos.after_beat_ref } : {}),
    ...(pos.at_start ? { at_start: true } : {}),
  };
}

// Strang eines neuen Beats ohne thread_id/thread_ref/ohne_strang:
//   1. der Strang des Bezugs-Beats (after_beat_id — dort, wo er nach den
//      Verschiebungen dieser Antwort liegt — bzw. after_beat_ref), wenn er im
//      selben Akt liegt: «hinter diesem Beat derselben Zelle»;
//   2. ein strang-eigener Akt bestimmt seinen Strang selbst;
//   3. sonst nicht raten: hat das Buch Stränge, muss das Modell sagen, wohin
//      (thread_id oder ohne_strang) — sonst landete ein Beat der Kette eines
//      Strangs still in «ohne Strang». Der klassische Pfad hat keine Runde zum
//      Korrigieren: dort bleibt «ohne Strang» der Rückfall.
// → { thread_id|thread_ref, label } | null (ohne Strang) | { error }
function inferThread(input, actRes, ctx, state) {
  const sameAct = (c) => (actRes.act_ref ? c.act_ref === actRes.act_ref : (c.act_ref == null && c.act_id === actRes.act_id));
  const fromCell = (c) => {
    if (c.thread_ref) return { thread_ref: c.thread_ref, label: ctx.proposals[c.thread_ref - 1]?.name };
    if (c.thread_id != null) return { thread_id: c.thread_id, label: state.threadById.get(c.thread_id)?.name };
    return null;
  };
  const afterRef = _int(input.after_beat_ref);
  if (afterRef) {
    const p = ctx.proposals[(ctx.seqToRef ? ctx.seqToRef[afterRef] : afterRef) - 1];
    if (p?.type === 'beat_create' && sameAct(propCell(p))) return fromCell(propCell(p));
  }
  const ref = state.beatById.get(_int(input.after_beat_id));
  if (ref) {
    const { cell } = beatCellNow(ref, ctx);
    if (sameAct(cell)) return fromCell(cell);
  }
  const ownThread = actRes.act ? (actRes.act.thread_id ?? null) : (actRes.refThread ?? null);
  if (ownThread != null) return { thread_id: ownThread, label: state.threadById.get(ownThread)?.name };
  const hasThreads = (state.threads || []).length > 0 || ctx.proposals.some(p => p.type === 'thread_create');
  if (!hasThreads || ctx.classic) return null;
  const names = (state.threads || []).slice(0, 12).map(t => `${t.name} (thread_id ${t.id})`).join(', ');
  return _err(`Neuer Beat: in welchen Strang? Gib thread_id (bzw. thread_ref) an oder ohne_strang: true für «ohne Strang»${names ? ` — Stränge: ${names}` : ''}.`, 'missing');
}

module.exports = { cellKey, propCell, beatCellNow, validAfter, posFields, inferThread };
