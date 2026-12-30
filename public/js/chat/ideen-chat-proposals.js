// Vorschläge des Ideen-Chats (context_info.proposals einer Assistant-Nachricht):
// Zustand, Anzeige und Übernehmen. Gespreadet in ideenBoardCard (über
// ideen-chat.js) — `this` ist das Ideen-Board, die Übernahme läuft über
// DIESELBEN /ideen-Routen wie jede Board-Bearbeitung (gleiche Server-
// Validierung: Stufen, Anker-Regeln, Buch-Prüfung). Jeder Vorschlag wird einzeln
// übernommen; ein „alle übernehmen" gibt es bewusst nicht.
//
// Persistierter Status (PATCH /ideen/chat-proposal): applied_at + applied_id bzw.
// status='discarded'. Transient am Vorschlagsobjekt: _applying, _error,
// _written/_appliedId (Board geschrieben, Status noch nicht —
// proposal-status.js#applyProposalOnce) und _belegMissing (der Beleg eines
// «erledigt» stand beim Übernehmen nicht mehr im Abschnitt).
// Format der Vorschläge: routes/jobs/ideen-chat-tools.js (Kopfkommentar).
// Deep-Doc: docs/ideen-chat.md

import { sendJson } from '../utils.js';
import { tFetchError } from '../i18n.js';
import { diffParts } from '../diff/diff-parts.js';
import { makeProposalApplyMethods, proposalBaseState } from './proposal-status.js';
import { bookStill } from '../cards/book-guard.js';
import { IDEE_OPEN_STATUSES } from '../book/ideen-shared.js';

function _find(ideen, id) {
  return id == null ? null : (ideen || []).find(i => i.id === id) || null;
}

/** id der Idee, die ein idee_ref liefert — nur wenn das referenzierte
 *  idee_create übernommen ist UND die Idee noch existiert. Sonst null. */
export function refAppliedIdeeId(proposals, ref, ideen) {
  const r = Array.isArray(proposals) ? proposals[ref - 1] : null;
  if (!r || r.type !== 'idee_create' || !r.applied_at) return null;
  return _find(ideen, r.applied_id) ? r.applied_id : null;
}

/**
 * Zustand eines Vorschlags gegen den aktuellen Board-Bestand. Pure (unit-getestet).
 * → { state: 'open'|'applied'|'discarded', removed, blocked: null|{ key, params }, stale }
 *   removed — übernommen, aber die angelegte Idee ist weg: wieder offen.
 *   blocked — offen, aber jetzt nicht übernehmbar (Idee weg, Bezugs-Idee noch nicht
 *             übernommen, Stufe abgeschaltet, Idee inzwischen abgeschlossen, schon verknüpft).
 *   stale   — Idee seit dem Vorschlag geändert (Hinweis, kein Block).
 */
export function ideenProposalStatus(p, proposals, ideen, stages = null) {
  const out = { state: 'open', removed: false, blocked: null, stale: false };
  if (!p) return out;
  const base = proposalBaseState(p);
  if (base === 'applied') {
    if (p.type !== 'idee_create' || _find(ideen, p.applied_id)) { out.state = 'applied'; return out; }
    out.removed = true;
  } else if (base === 'discarded') {
    out.state = 'discarded';
    return out;
  }
  if (p.type === 'idee_update') {
    const idee = _find(ideen, p.idee_id);
    if (!idee) { out.blocked = { key: 'ideenBoard.chat.block.ideeGone' }; return out; }
    const f = p.fields || {};
    if (f.status && f.status !== idee.status && Array.isArray(stages) && !stages.includes(f.status)) {
      out.blocked = { key: 'ideenBoard.chat.block.stageInactive', params: { status: f.status } };
      return out;
    }
    // Ortswechsel und Anker lösen (page_id = chapter_id = null) nur für offene Ideen.
    if (('page_id' in f || 'chapter_id' in f) && !IDEE_OPEN_STATUSES.includes(idee.status)) {
      out.blocked = { key: 'ideenBoard.chat.block.closed' };
      return out;
    }
    const b = p.before || {};
    out.stale = Object.keys(b).some(k => (idee[k] ?? null) !== (b[k] ?? null));
    return out;
  }
  if (p.type === 'idee_merge') {
    const keep = _find(ideen, p.idee_id);
    if (!keep) { out.blocked = { key: 'ideenBoard.chat.block.ideeGone' }; return out; }
    const sources = (p.merge_ids || []).map(id => _find(ideen, id));
    if (sources.some(s => !s)) { out.blocked = { key: 'ideenBoard.chat.block.mergeGone' }; return out; }
    if (!IDEE_OPEN_STATUSES.includes(keep.status) && sources.some(s => IDEE_OPEN_STATUSES.includes(s.status))) {
      out.blocked = { key: 'ideenBoard.chat.block.mergeClosed' };
      return out;
    }
    // Die aufgehenden Ideen werden gelöscht: wurde eine seit dem Vorschlag
    // geändert, ginge der neue Text verloren — neu vorschlagen lassen statt still löschen.
    const srcBefore = p.before?.sources;
    if (srcBefore && sources.some(s => (s.content ?? null) !== (srcBefore[s.id] ?? null))) {
      out.blocked = { key: 'ideenBoard.chat.block.mergeSourceChanged' };
      return out;
    }
    out.stale = (keep.content ?? null) !== (p.before?.content ?? null);
    return out;
  }
  if (p.type === 'link_create') {
    let ideeId = p.idee_id;
    if (p.idee_ref) {
      ideeId = refAppliedIdeeId(proposals, p.idee_ref, ideen);
      if (!ideeId) {
        const ref = proposals?.[p.idee_ref - 1];
        // Neue Idee verworfen: die Verknüpfung entfällt (statt «übernimm zuerst»).
        const key = ref?.status === 'discarded' && !ref.applied_at ? 'ideenBoard.chat.block.refDiscarded' : 'ideenBoard.chat.block.refIdee';
        out.blocked = { key, params: { text: String(ref?.fields?.content || '').slice(0, 60) } };
        return out;
      }
    }
    const idee = _find(ideen, ideeId);
    if (!idee) { out.blocked = { key: 'ideenBoard.chat.block.ideeGone' }; return out; }
    if ((idee.links || []).some(l => l.target_kind === p.target_kind && l.target_id === p.target_id)) {
      out.blocked = { key: 'ideenBoard.chat.block.linkExists' };
    }
  }
  return out;
}

/**
 * Diff-Zeilen eines Änderungs-Vorschlags fürs Template. Pure.
 * → [{ key, before, after, diff? }]  diff = markierte Wort-Diff-Teile (diff/diff-parts.js) für den Text
 */
export function ideeUpdateRows(p) {
  if (p?.type === 'idee_merge') {
    if (!('content' in (p.fields || {}))) return [];
    const before = String(p.before?.content || '');
    const after = String(p.fields.content || '');
    return [{ key: 'content', before, after, diff: diffParts(before, after) }];
  }
  if (p?.type !== 'idee_update') return [];
  const f = p.fields || {};
  const b = p.before || {};
  const L = p.labels || {};
  const rows = [];
  if ('status' in f) rows.push({ key: 'status', before: b.status || '', after: f.status, status: true });
  if ('page_id' in f || 'chapter_id' in f) rows.push({ key: 'anchor', before: L.anchor_before || '', after: L.anchor || '' });
  if ('content' in f) {
    const before = String(b.content || '');
    const after = String(f.content || '');
    rows.push({ key: 'content', before, after, diff: diffParts(before, after) });
  }
  return rows;
}

/**
 * Beleg eines Ideen-Vorschlags (idee_update mit `beleg`: «erledigt»/«verworfen»
 * stützen sich auf eine Textstelle DES VORSCHLAGS-ZEITPUNKTS) gegen den aktuellen
 * Abschnitt prüfen — Server, gleiche Normalisierung wie beim Vorschlagen.
 * Geteilt von Ideen-Chat und Abschnitts-Chat (chat-idee-proposals.js).
 * → true = übernehmen. Fehlt der Beleg, markiert `_belegMissing` und fragt nach;
 * ein Prüf-Fehler (offline, Server) setzt `_error` und bricht ab, statt
 * ungeprüft zu übernehmen. `statusLabel(status)` beschriftet die Stufe.
 */
export async function confirmIdeeBeleg(msg, pi, p, statusLabel) {
  if (p?.type !== 'idee_update' || !p.beleg?.text) return true;
  const app = window.__app;
  let r;
  try {
    r = await sendJson('/ideen/chat-proposal/beleg-check', 'POST', { message_id: msg.id, index: pi });
  } catch (e) {
    p._error = tFetchError(e);
    return false;
  }
  p._belegMissing = r?.checked === true && r.found === false;
  if (!p._belegMissing) return true;
  return !!(await app.appConfirm({
    message: app.t('ideenBoard.chat.belegGoneConfirm', { status: statusLabel(p.fields?.status || 'erledigt') }),
  }));
}

export const ideenProposalMethods = {
  ideenProposals(msg) {
    return Array.isArray(msg?.context_info?.proposals) ? msg.context_info.proposals : [];
  },

  ideenProposalStatus(msg, pi) {
    const list = this.ideenProposals(msg);
    return ideenProposalStatus(list[pi], list, this.ideen || [], this.stages);
  },

  ideenProposalRows(p) { return ideeUpdateRows(p); },

  ideenProposalTypeLabel(p) {
    return window.__app.t(`ideenBoard.chat.type.${p?.type || 'idee_create'}`);
  },

  ideenProposalLinkKind(p) {
    return window.__app.t(`ideen.link.kind.${p?.target_kind}`);
  },

  // Idee, die ein übernommener Vorschlag betrifft — null, wenn sie nicht (mehr) da ist.
  ideenProposalTarget(p, msg = null) {
    let id = p?.idee_id;
    if (p?.type === 'idee_create') id = p.applied_id;
    else if (p?.idee_ref) id = refAppliedIdeeId(this.ideenProposals(msg), p.idee_ref, this.ideen);
    return _find(this.ideen, id);
  },

  showIdeenProposal(p, msg = null) {
    const idee = this.ideenProposalTarget(p, msg);
    if (idee) this.revealIdee(idee.id);
  },

  // Hinweis «ausgeblendet» an der Karte. Nicht bei einer Stufen-Änderung: wer
  // Erledigte ausblendet, will sie nicht sehen.
  ideenProposalHidden(p, msg = null) {
    if (p?.fields?.status) return false;
    const idee = this.ideenProposalTarget(p, msg);
    return !!idee && this.ideeHiddenInView(idee);
  },

  // ideenProposalCanApply / applyIdeenProposal / discardIdeenProposal / ideenProposalView
  ...makeProposalApplyMethods({
    url: '/ideen/chat-proposal',
    chat: 'ideen',
    names: { list: 'ideenProposals', status: 'ideenProposalStatus', canApply: 'ideenProposalCanApply', apply: 'applyIdeenProposal', discard: 'discardIdeenProposal', view: 'ideenProposalView' },
    view: {
      appliedKey: 'ideenBoard.chat.applied', reapplyKey: 'ideenBoard.chat.reapply', staleKey: 'ideenBoard.chat.stale', removedKey: 'ideenBoard.chat.removed',
      typeLabel: 'ideenProposalTypeLabel',
      show: { can: 'ideenProposalTarget', run: 'showIdeenProposal', labelKey: 'ideenBoard.chat.show' },
      hidden: { is: 'ideenProposalHidden', key: 'ideenBoard.chat.hidden' },
      // Status-Keys der Stufen im Blockier-Grund übersetzen.
      blockedParams(params) { return params.status ? { ...params, status: this.statusLabel(params.status) } : params; },
    },
    applyKey: 'ideenBoard.chat.applyError',
    statusKey: 'ideenBoard.chat.statusError',
    openEdit: {
      errorKey: 'ideenBoard.chat.editOpen',
      async commit() {
        if (this.editingId == null) return true;
        const idee = _find(this.ideen, this.editingId);
        if (!idee) this.cancelEdit();
        else await this.commitEdit(idee);
        return this.editingId == null;
      },
    },
    async confirmFirst(msg, pi, p) {
      if (!(await confirmIdeeBeleg(msg, pi, p, (s) => this.statusLabel(s)))) return false;
      // Zusammenführen löscht die aufgehenden Ideen — einmal ausdrücklich bestätigen.
      if (p.type !== 'idee_merge') return true;
      const app = window.__app;
      return !!(await app.appConfirm({
        message: app.tn('ideenBoard.chat.mergeConfirm', (p.merge_ids || []).length),
        confirmLabel: app.t('ideenBoard.chat.mergeConfirmLabel'),
        danger: true,
      }));
    },
    write(p, list) { return this._applyIdeenProposalByType(p, list); },
    async afterWrite() {
      this._memos = {};
      this._publishCounts();
      await this._ensureBoardSortables();
    },
    // Nur kurz hervorheben; die Ansicht verstellt erst «Im Board zeigen».
    afterApply(p, id) { if (id != null) this.flashIdee(id); },
  }),

  // Ein Schreibweg je Art, über die regulären /ideen-Routen. Wirft bei Fehler
  // (fetchJson) — die Server-Prüfung gilt unverändert.
  async _applyIdeenProposalByType(p, list) {
    const bookId = Alpine.store('nav').selectedBookId;
    // Buch während des Schreibens gewechselt: übernommen gilt es, das neue Brett bleibt unberührt.
    const still = bookStill();
    if (p.type === 'idee_create') {
      const f = p.fields || {};
      const row = await sendJson('/ideen', 'POST', {
          book_id: bookId, content: f.content,
          ...(f.page_id ? { page_id: f.page_id } : {}),
          ...(f.chapter_id ? { chapter_id: f.chapter_id } : {}),
          // Herkunft für die Board-Anzeige; die Dublette sperrt hier schon
          // applyProposalOnce (Status am Vorschlag), darum ohne Schlüssel.
          source: { kind: 'chat_ideen' },
        });
      if (still()) this.ideen = [row, ...(this.ideen || [])];
      return row.id;
    }
    if (p.type === 'idee_update') {
      const f = p.fields || {};
      const body = {};
      for (const k of ['content', 'status', 'page_id', 'chapter_id']) if (k in f) body[k] = f[k];
      const row = await sendJson(`/ideen/${p.idee_id}`, 'PATCH', body);
      if (still()) this._replaceIdee(row);
      return p.idee_id;
    }
    if (p.type === 'idee_merge') {
      const f = p.fields || {};
      const r = await sendJson(`/ideen/${p.idee_id}/merge`, 'POST', { source_ids: p.merge_ids, ...('content' in f ? { content: f.content } : {}) });
      if (!still()) return p.idee_id;
      const removed = new Set(r.removed_ids || []);
      this.ideen = (this.ideen || []).filter(i => !removed.has(i.id));
      this._replaceIdee(r.idee);
      return p.idee_id;
    }
    if (p.type === 'link_create') {
      const ideeId = p.idee_ref ? refAppliedIdeeId(list, p.idee_ref, this.ideen) : p.idee_id;
      const row = await sendJson(`/ideen/${ideeId}/links`, 'POST', { target_kind: p.target_kind, target_id: p.target_id });
      if (still()) this._replaceIdee(row);
      return ideeId;
    }
    throw new Error(`unknown proposal type ${p.type}`);
  },
};
