// Vorschläge des Plot-Chats (context_info.proposals einer Assistant-Nachricht):
// Zustand, Anzeige und Übernehmen. Gespreadet in plotCard (über plot-chat.js) —
// `this` ist die Plot-Karte, die Übernahme läuft über DIESELBEN /plot-Routen und
// Undo-Records wie jede Board-Bearbeitung (book/plot/history.js). Jeder Vorschlag
// wird einzeln übernommen; ein „alle übernehmen" gibt es bewusst nicht.
//
// Persistierter Status (PATCH /plot/chat-proposal): applied_at + applied_id bzw.
// status='discarded'. Transient am Vorschlagsobjekt: _applying, _error und
// _written/_appliedId (Board schon geschrieben, Status noch nicht — der nächste
// Klick holt nur den Status nach, proposal-status.js#applyProposalOnce).
// Format der Vorschläge: routes/jobs/plot-chat-tools.js (Kopfkommentar).
// Deep-Doc: docs/plot-chat.md

import { sendJson } from '../utils.js';
import { diffParts } from '../diff/diff-parts.js';
import { makeProposalApplyMethods, proposalBaseState } from './proposal-status.js';
import { sameBeatRelation } from '../book/plot/constants.js';
import { notifyIdeenChanged } from '../book/ideen-notify.js';

const CREATE_KIND = { beat_create: 'beat', act_create: 'act', thread_create: 'thread', relation_create: 'relation' };
const BOARD_LIST = { beat: 'beats', act: 'acts', thread: 'threads', relation: 'relations' };

function _exists(board, kind, id) {
  if (id == null) return false;
  return (board[BOARD_LIST[kind]] || []).some(x => x.id === id);
}

/** Beat-id einer Beziehungs-Seite (`from`/`to`): bestehender Beat oder der per
 *  *_beat_ref übernommene neue Beat derselben Antwort. null = (noch) keiner. */
export function relationBeatId(p, side, proposals, board) {
  const ref = p?.[`${side}_beat_ref`];
  if (ref) return refAppliedId(proposals, ref, 'beat', board);
  const id = p?.[`${side}_beat_id`];
  return _exists(board, 'beat', id) ? id : null;
}

/** Beat-id einer Verknüpfung Idee ↔ Beat (target_id oder target_ref). null = (noch) keiner. */
export function linkBeatId(p, proposals, board) {
  if (p?.target_ref) return refAppliedId(proposals, p.target_ref, 'beat', board);
  return _exists(board, 'beat', p?.target_id) ? p.target_id : null;
}

// id der Idee einer Verknüpfung: bestehend oder die übernommene neue derselben Antwort.
function _linkIdeeId(p, proposals) {
  const r = p.idee_ref ? proposals?.[p.idee_ref - 1] : null;
  return p.idee_ref ? (r?.applied_at ? r.applied_id : null) : p.idee_id;
}

// Ziel-Entität eines Änderungs-/Verschiebe-Vorschlags.
function _target(p) {
  if (p.type === 'beat_update' || p.type === 'beat_move') return { kind: 'beat', id: p.beat_id };
  if (p.type === 'act_update') return { kind: 'act', id: p.act_id };
  if (p.type === 'thread_update') return { kind: 'thread', id: p.thread_id };
  return null;
}

/** id, die ein act_ref/thread_ref liefert — nur wenn der referenzierte Vorschlag
 *  übernommen ist UND das Angelegte noch existiert. Sonst null. */
export function refAppliedId(proposals, ref, kind, board) {
  const r = Array.isArray(proposals) ? proposals[ref - 1] : null;
  if (!r || CREATE_KIND[r.type] !== kind || !r.applied_at) return null;
  return _exists(board, kind, r.applied_id) ? r.applied_id : null;
}

// Bezüge, ohne die ein Vorschlag sinnlos ist — Spiegel von DEPENDENT_REF_KEYS in
// routes/jobs/proposal-chat-shared.js. Positions-Bezüge (after_beat_ref,
// after_move_ref) zählen nicht: fällt der Bezug weg, landet der Beat am Ende.
const DEPENDENT_REF_KEYS = ['act_ref', 'thread_ref', 'from_beat_ref', 'to_beat_ref', 'idee_ref', 'target_ref'];

/** Verworfener Vorschlag derselben Antwort, an dem `p` (auch über eine Kette)
 *  hängt — dann entfällt `p`. null = keiner. Pure. */
export function discardedDependency(p, proposals, depth = 0) {
  if (!p || !Array.isArray(proposals) || depth > proposals.length) return null;
  for (const k of DEPENDENT_REF_KEYS) {
    const r = Number.isInteger(p[k]) ? proposals[p[k] - 1] : null;
    if (!r || r.applied_at) continue;
    if (r.status === 'discarded') return r;
    const deeper = discardedDependency(r, proposals, depth + 1);
    if (deeper) return deeper;
  }
  return null;
}

function _proposalName(r) {
  return r?.fields?.titel || r?.name || r?.labels?.beat || String(r?.fields?.content || '').slice(0, 60);
}

/** Beat, hinter den ein neuer bzw. verschobener Beat kommt: bestehender Beat oder
 *  der per after_beat_ref übernommene neue Beat derselben Antwort. null = ans
 *  Ende (Bezug fehlt, verworfen oder noch nicht übernommen). */
export function afterBeatId(p, proposals, board) {
  if (p?.after_beat_ref) return refAppliedId(proposals, p.after_beat_ref, 'beat', board);
  return p?.after_beat_id ?? null;
}

// Positions-Bezug, der noch offen ist: der Bezugs-Beat entsteht erst durch einen
// anderen Vorschlag dieser Antwort (after_beat_ref) bzw. kommt erst durch eine
// Verschiebung in die Zielzelle (after_move_ref). Übernimmt der User vorher,
// landete der Beat am Ende statt an seinem Platz → blockiert, bis der Bezug
// übernommen oder verworfen ist.
function _positionBlock(p, proposals) {
  for (const [k, key] of [['after_beat_ref', 'plot.chat.block.refBeat'], ['after_move_ref', 'plot.chat.block.refMove']]) {
    const r = Number.isInteger(p[k]) ? proposals[p[k] - 1] : null;
    if (r && proposalBaseState(r) === 'open') return { key, params: { name: _proposalName(r) } };
  }
  return null;
}

// Felder, die ein Beat-Vorschlag mit dem aktuellen Board vergleicht (Stale-Check).
function _beatValue(beat, k) {
  if (k === 'figure_ids') return [...(beat.fig_ids || [])].sort();
  if (k === 'draft_figure_ids') return [...(beat.draft_fig_ids || [])].sort();
  if (k === 'verworfen') return beat.verworfen ? 1 : 0;
  if (k === 'location_ids') return (beat.locations || []).map(l => l.id).sort();
  if (k === 'motif_ids') return (beat.motifs || []).map(m => m.id).sort();
  return beat[k] ?? null;
}
function _norm(k, v) {
  if (Array.isArray(v)) return JSON.stringify([...v].sort());
  if (k === 'beschreibung' || k === 'zeit') return JSON.stringify(v || null);
  return JSON.stringify(v ?? null);
}

/**
 * Zustand eines Vorschlags gegen das aktuelle Board. Pure (unit-getestet).
 * → { state: 'open'|'applied'|'discarded', removed, blocked: null|{ key, params },
 *     stale }
 *   removed — übernommen, aber das Angelegte ist nicht mehr da (Undo/gelöscht):
 *             wieder offen, erneut übernehmbar.
 *   blocked — offen, aber jetzt nicht übernehmbar (Ziel weg, Akt/Strang des
 *             Bezugs-Vorschlags noch nicht übernommen).
 *   stale   — Beat seit dem Vorschlag geändert (Hinweis, kein Block).
 */
export function proposalStatus(p, proposals, board) {
  const out = { state: 'open', removed: false, blocked: null, stale: false };
  if (!p) return out;
  const createKind = CREATE_KIND[p.type];
  const base = proposalBaseState(p);
  if (base === 'applied') {
    if (!createKind || _exists(board, createKind, p.applied_id)) { out.state = 'applied'; return out; }
    out.removed = true;
  } else if (base === 'discarded') {
    out.state = 'discarded';
    return out;
  }
  // Hängt an einem verworfenen Vorschlag: entfällt (Grund statt «übernimm zuerst»).
  const gone = discardedDependency(p, proposals);
  if (gone) {
    out.blocked = { key: 'plot.chat.block.refDiscarded', params: { name: _proposalName(gone) } };
    return out;
  }
  const tgt = _target(p);
  if (tgt && !_exists(board, tgt.kind, tgt.id)) {
    out.blocked = { key: `plot.chat.block.${tgt.kind}Gone` };
    return out;
  }
  if (p.act_ref) {
    if (!refAppliedId(proposals, p.act_ref, 'act', board)) {
      out.blocked = { key: 'plot.chat.block.refAct', params: { name: proposals[p.act_ref - 1]?.name || '' } };
      return out;
    }
  } else if (p.act_id != null && (p.type === 'beat_create' || p.type === 'beat_move') && !_exists(board, 'act', p.act_id)) {
    out.blocked = { key: 'plot.chat.block.actGone' };
    return out;
  }
  if (p.type === 'relation_create') {
    for (const side of ['from', 'to']) {
      const ref = p[`${side}_beat_ref`];
      if (ref && !relationBeatId(p, side, proposals, board)) {
        out.blocked = { key: 'plot.chat.block.refBeat', params: { name: proposals[ref - 1]?.fields?.titel || '' } };
        return out;
      }
      if (!ref && !relationBeatId(p, side, proposals, board)) {
        out.blocked = { key: 'plot.chat.block.beatGone' };
        return out;
      }
    }
    return out;
  }
  if (p.type === 'link_create') {
    if (!linkBeatId(p, proposals, board)) {
      out.blocked = p.target_ref
        ? { key: 'plot.chat.block.refBeat', params: { name: _proposalName(proposals[p.target_ref - 1]) } }
        : { key: 'plot.chat.block.beatGone' };
    } else if (!_linkIdeeId(p, proposals)) {
      out.blocked = { key: 'ideenBoard.chat.block.refIdee', params: { text: _proposalName(proposals[p.idee_ref - 1]) } };
    }
    return out;
  }
  if (p.thread_ref && !refAppliedId(proposals, p.thread_ref, 'thread', board)) {
    out.blocked = { key: 'plot.chat.block.refThread', params: { name: proposals[p.thread_ref - 1]?.name || '' } };
    return out;
  }
  if (p.thread_id != null && (p.type === 'beat_create' || p.type === 'beat_move' || p.type === 'act_create')
      && !_exists(board, 'thread', p.thread_id)) {
    out.blocked = { key: 'plot.chat.block.threadGone' };
    return out;
  }
  const pos = (p.type === 'beat_create' || p.type === 'beat_move') ? _positionBlock(p, proposals) : null;
  if (pos) {
    out.blocked = pos;
    return out;
  }
  if (p.type === 'beat_update' && p.before) {
    const beat = (board.beats || []).find(b => b.id === p.beat_id);
    out.stale = Object.keys(p.before).some(k => _norm(k, _beatValue(beat, k)) !== _norm(k, p.before[k]));
  } else if (p.type === 'beat_move' && p.before) {
    const beat = (board.beats || []).find(b => b.id === p.beat_id);
    out.stale = beat.act_id !== p.before.act_id || (beat.thread_id ?? null) !== (p.before.thread_id ?? null);
  }
  return out;
}

/**
 * Diff-Zeilen eines Beat-Änderungs-Vorschlags fürs Template. Pure.
 * → [{ key, before, after, diff? }]  diff = markierte Wort-Diff-Teile (diff/diff-parts.js) für Titel/Beschreibung
 */
export function beatUpdateRows(p) {
  if (p?.type !== 'beat_update') return [];
  const f = p.fields || {};
  const b = p.before || {};
  const L = p.labels || {};
  const rows = [];
  const text = (key) => {
    if (!(key in f)) return;
    const before = String(b[key] || '');
    const after = String(f[key] || '');
    rows.push({ key, before, after, diff: diffParts(before, after) });
  };
  text('titel');
  text('beschreibung');
  if ('status' in f) rows.push({ key: 'status', before: b.status || 'geplant', after: f.status, i18n: 'plot.status.' });
  if ('intensitaet' in f) rows.push({ key: 'intensitaet', before: b.intensitaet ?? '—', after: f.intensitaet ?? '—' });
  if ('zeit' in f) rows.push({ key: 'zeit', before: b.zeit || '—', after: f.zeit || '—' });
  if ('chapter_id' in f) rows.push({ key: 'chapter', before: L.chapter_before || '—', after: L.chapter || '—' });
  if ('figure_ids' in f || 'draft_figure_ids' in f) {
    rows.push({ key: 'figuren', before: (L.figuren_before || []).join(', ') || '—', after: (L.figuren || []).join(', ') || '—' });
  }
  if ('location_ids' in f) rows.push({ key: 'orte', before: (L.orte_before || []).join(', ') || '—', after: (L.orte || []).join(', ') || '—' });
  if ('motif_ids' in f) rows.push({ key: 'motive', before: (L.motive_before || []).join(', ') || '—', after: (L.motive || []).join(', ') || '—' });
  if ('verworfen' in f) rows.push({ key: 'verworfen', flag: f.verworfen ? 'on' : 'off' });
  return rows;
}

// Neue Position eines Beats in seiner Zelle: hinter after_beat_id, an den Anfang
// oder (Default) ans Ende. Mutiert sort_order lokal; Aufrufer persistiert.
function _placeInCell(ctx, beatId, actId, threadId, { afterBeatId = null, atStart = false } = {}) {
  const list = ctx.beatsForCell(actId, threadId).filter(b => b.id !== beatId);
  const beat = (ctx.beats || []).find(b => b.id === beatId);
  if (!beat) return;
  let idx = list.length;
  if (atStart) idx = 0;
  else if (afterBeatId != null) {
    const i = list.findIndex(b => b.id === afterBeatId);
    if (i >= 0) idx = i + 1;
  }
  list.splice(idx, 0, beat);
  list.forEach((b, i) => { b.sort_order = i; });
}

export const plotProposalMethods = {
  // Alle Vorschläge der Nachricht (Index = Index für PATCH /plot/chat-proposal);
  // Ideen (idee_create) rendert das geteilte Fragment chat-idee-vorschlaege.html.
  plotProposals(msg) {
    return Array.isArray(msg?.context_info?.proposals) ? msg.context_info.proposals : [];
  },

  plotHasBoardProposals(msg) {
    return this.plotProposals(msg).some(p => p?.type !== 'idee_create');
  },

  _plotBoardRef() {
    return { beats: this.beats || [], acts: this.acts || [], threads: this.threads || [], relations: this.relations || [] };
  },

  plotProposalStatus(msg, pi) {
    const list = this.plotProposals(msg);
    return proposalStatus(list[pi], list, this._plotBoardRef());
  },

  // Status-Werte sind Schlüssel (geplant/im_buch) — fürs Template übersetzt.
  plotProposalRows(p) {
    const t = (k) => window.__app.t(k);
    return beatUpdateRows(p).map(r => (r.i18n ? { ...r, before: t(r.i18n + r.before), after: t(r.i18n + r.after) } : r));
  },

  // Beziehungs-Vorschlag als Satz: «Titel A» bereitet vor «Titel B».
  plotProposalRelationText(p) {
    if (p?.type !== 'relation_create') return '';
    const t = (k, params) => window.__app.t(k, params);
    return t('plot.chat.relation', {
      from: p.labels?.from || '?', to: p.labels?.to || '?', typ: t(`plot.relation.type.${p.typ}`),
    });
  },

  plotProposalTypeLabel(p) {
    return window.__app.t(`plot.chat.type.${p?.type || 'beat_create'}`);
  },

  // Positions-Hinweis eines neuen Beats/Akts bzw. Ziels einer Verschiebung.
  plotProposalWhere(p) {
    const t = (k, params) => window.__app.t(k, params);
    const L = p?.labels || {};
    const parts = [];
    if (p.type === 'beat_create' || p.type === 'beat_move') {
      if (L.act) parts.push(t('plot.chat.where.act', { name: L.act }));
      if (L.thread) parts.push(t('plot.chat.where.thread', { name: L.thread }));
      else if (p.thread_id === null && p.type === 'beat_move' && L.from_thread) parts.push(t('plot.chat.where.noThread'));
    }
    if (p.type === 'act_create' && L.thread) parts.push(t('plot.chat.where.thread', { name: L.thread }));
    if (L.after) parts.push(t('plot.chat.where.after', { name: L.after }));
    else if (p.at_start) parts.push(t('plot.chat.where.start'));
    return parts.join(', ');
  },

  // Herkunft einer Verschiebung („aus Akt X · Strang Y").
  plotProposalFrom(p) {
    if (p?.type !== 'beat_move') return '';
    const t = (k, params) => window.__app.t(k, params);
    const L = p.labels || {};
    return [L.from_act ? t('plot.chat.where.act', { name: L.from_act }) : '',
      L.from_thread ? t('plot.chat.where.thread', { name: L.from_thread }) : ''].filter(Boolean).join(', ');
  },

  // Ziel-Beat eines übernommenen Vorschlags (für „Im Board zeigen").
  plotProposalBeatId(p, msg = null) {
    if (p?.type === 'beat_create') return p.applied_id || null;
    if (p?.type === 'beat_update' || p?.type === 'beat_move') return p.beat_id;
    if (p?.type === 'relation_create') return relationBeatId(p, 'from', this.plotProposals(msg), this._plotBoardRef());
    if (p?.type === 'link_create') return linkBeatId(p, this.plotProposals(msg), this._plotBoardRef());
    return null;
  },

  // Ziel eines übernommenen Vorschlags im Board: { kind: 'beat'|'act'|'thread',
  // row } — null, wenn es (noch) nicht oder nicht mehr da ist.
  plotProposalTarget(p, msg = null) {
    const kind = /^(act|thread)_/.exec(p?.type || '')?.[1] || 'beat';
    const id = kind === 'beat' ? this.plotProposalBeatId(p, msg) : (p.applied_id || p[`${kind}_id`]);
    const row = id ? (this[BOARD_LIST[kind]] || []).find(x => x.id === id) : null;
    return row ? { kind, row } : null;
  },

  // «Im Board zeigen» — der einzige Weg aus dem Chat, der die Ansicht verstellt
  // (Filter ab, Akt auf, Archiv ein, scrollen).
  showPlotProposal(p, msg = null) {
    const target = this.plotProposalTarget(p, msg);
    if (!target) return;
    this.setPlotView?.('board');
    if (target.kind === 'beat') this._revealBeat(target.row);
    else if (target.kind === 'act') this._revealAct(target.row.id, { scroll: true });
    else this._scrollToPlotLane(target.row.id);
  },

  // Verbirgt die aktuelle Ansicht das Ziel? Speist den Hinweis an der Karte.
  plotProposalHidden(p, msg = null) {
    const target = this.plotProposalTarget(p, msg);
    if (target?.kind === 'beat') return this._beatHiddenInView(target.row);
    if (target?.kind === 'act') return this._actHiddenInView(target.row.id);
    return false;
  },

  // plotProposalCanApply / applyPlotProposal / discardPlotProposal / plotProposalView
  ...makeProposalApplyMethods({
    url: '/plot/chat-proposal',
    chat: 'plot',
    names: { list: 'plotProposals', status: 'plotProposalStatus', canApply: 'plotProposalCanApply', apply: 'applyPlotProposal', discard: 'discardPlotProposal', view: 'plotProposalView' },
    view: {
      appliedKey: 'plot.chat.applied', reapplyKey: 'plot.chat.reapply', staleKey: 'plot.chat.stale', removedKey: 'plot.chat.removed',
      typeLabel: 'plotProposalTypeLabel',
      show: { can: 'plotProposalTarget', run: 'showPlotProposal', labelKey: 'plot.chat.show' },
      hidden: { is: 'plotProposalHidden', key: 'plot.chat.hidden' },
    },
    applyKey: 'plot.chat.applyError',
    statusKey: 'plot.chat.statusError',
    locked() { return !!this._inHistoryFlight; },
    // Schreiben wie jede Board-Mutation melden (plot/mutation.js): ein stiller
    // Reload, der schon unterwegs ist, holt neu; ein aufgeschobener läuft danach.
    setBusy(flag) { this._historySetBusy(flag); },
    afterBusy() { this._flushPendingWake(); },
    openEdit: {
      errorKey: 'plot.chat.editOpen',
      commit() {
        if (this.editingBeatId == null) return true;
        const beat = this.beats.find(b => b.id === this.editingBeatId);
        return beat ? this.commitEditBeat(beat) : this.cancelEditBeat();
      },
    },
    write(p, list) { return this._applyPlotProposalByType(p, list); },
    // Der Kern leert `errorMessage` nach dem Schreiben; ein Platzierungsfehler
    // (Vorschlag übernommen, Reihenfolge nicht) soll trotzdem sichtbar bleiben.
    afterWrite(p) {
      if (p._placeError) { this.errorMessage = p._placeError; p._placeError = ''; }
    },
  }),

  // Nach jedem await prüft `g.ok()` (book/plot/mutation.js), ob das Board noch
  // dasselbe ist (Buchwechsel, Reload). Wenn nicht: das Geschriebene gilt als
  // übernommen (ID zurück, sonst legte ein zweiter Klick es doppelt an), aber
  // nichts landet im jetzt gezeigten Board oder dessen Historie.
  async _applyPlotProposalByType(p, list) {
    const board = this._plotBoardRef();
    const g = this._mutationScope();
    const bookId = g.bookId;
    const actId = p.act_ref ? refAppliedId(list, p.act_ref, 'act', board) : p.act_id;
    const threadId = p.thread_ref ? refAppliedId(list, p.thread_ref, 'thread', board) : (p.thread_id ?? null);

    if (p.type === 'beat_create') {
      const beat = await sendJson('/plot/beats', 'POST', { book_id: bookId, act_id: actId, thread_id: threadId, ...p.fields });
      if (!g.ok()) return beat.id;
      this.beats = [...this.beats, beat];
      this._memos = {};
      this._recordCreate('beat', beat.id);
      const afterId = afterBeatId(p, list, board);
      if (afterId || p.at_start) {
        _placeInCell(this, beat.id, actId, threadId, { afterBeatId: afterId, atStart: p.at_start });
        this.beats = [...this.beats];
        this._memos = {};
        if (!await this._persistCells([{ actId, threadId }])) p._placeError = this.errorMessage;
        if (!g.ok()) return beat.id;
      }
      window.__app.refreshPlotBeatCounts?.();
      this.loadTimeChecks();
      this._flashApplied(beat.id);
      return beat.id;
    }

    if (p.type === 'beat_update') {
      const beat = this.beats.find(b => b.id === p.beat_id);
      const snap = this._beatFieldSnapshot(beat);
      const before = {};
      for (const k of Object.keys(p.fields)) {
        before[k] = k === 'verworfen' ? (beat.verworfen ? 1 : 0) : snap[k];
      }
      const updated = await sendJson(`/plot/beats/${p.beat_id}`, 'PATCH', p.fields);
      if (!g.ok()) return p.beat_id;
      this._replaceBeat({ ...updated, occ_count: beat.occ_count, occ_top: beat.occ_top });
      this._recordBeatFields(p.beat_id, before, { ...p.fields });
      window.__app.refreshPlotBeatCounts?.();
      this._flashApplied(p.beat_id);
      return p.beat_id;
    }

    if (p.type === 'beat_move') {
      const beat = this.beats.find(b => b.id === p.beat_id);
      const placeBefore = this._snapshotPlacements();
      const fromCell = { actId: beat.act_id, threadId: beat.thread_id ?? null };
      beat.act_id = actId;
      beat.thread_id = threadId;
      _placeInCell(this, beat.id, actId, threadId, { afterBeatId: afterBeatId(p, list, board), atStart: p.at_start });
      this.beats
        .filter(b => b.act_id === fromCell.actId && (b.thread_id ?? null) === fromCell.threadId && b.id !== beat.id)
        .sort((a, b) => a.sort_order - b.sort_order)
        .forEach((b, i) => { b.sort_order = i; });
      this.beats = [...this.beats];
      this._memos = {};
      const same = fromCell.actId === actId && fromCell.threadId === threadId;
      const ok = await this._persistCells(same ? [{ actId, threadId }] : [fromCell, { actId, threadId }]);
      if (!g.ok()) return beat.id;
      if (!ok) throw new Error('persist');
      this._recordBeatPlace(placeBefore);
      this._flashApplied(beat.id);
      return beat.id;
    }

    if (p.type === 'act_create') {
      const act = await sendJson('/plot/acts', 'POST', { book_id: bookId, name: p.name, thread_id: threadId });
      if (!g.ok()) return act.id;
      this.acts = [...this.acts, act];
      this._memos = {};
      this._recordCreate('act', act.id);
      // Der Akt existiert ab hier — scheitert nur die Platzierung, gilt der
      // Vorschlag trotzdem als übernommen (sonst legte ein zweiter Klick einen
      // zweiten Akt an). Die lokal umnummerierten Positionen wären dann nicht
      // persistiert: Board neu laden (leert auch die Historie).
      if (p.after_act_id || p.at_start) {
        try {
          await this._placePlotAct(act, p);
        } catch (e) {
          if (!g.ok()) return act.id;
          // Meldung über den Reload retten (loadBoard leert sie sonst) und über
          // afterWrite nach dem Kern-Reset wieder zeigen.
          p._placeError = this._plotErrorText(e);
          await this.loadBoard({ keepError: true });
        }
        if (!g.ok()) return act.id;
      }
      return act.id;
    }

    if (p.type === 'act_update') {
      const act = this.acts.find(a => a.id === p.act_id);
      const updated = await sendJson(`/plot/acts/${p.act_id}`, 'PATCH', { name: p.name });
      if (!g.ok()) return p.act_id;
      this.acts = this.acts.map(a => (a.id === updated.id ? updated : a));
      this._memos = {};
      this._recordActFields(p.act_id, { name: act.name }, { name: p.name });
      return p.act_id;
    }

    if (p.type === 'thread_create') {
      const thread = await sendJson('/plot/threads', 'POST', {
          book_id: bookId, name: p.name,
          ...(p.figure_id ? { figure_id: p.figure_id } : {}),
          ...(p.draft_figure_id ? { draft_figure_id: p.draft_figure_id } : {}),
        });
      if (!g.ok()) return thread.id;
      this.threads = [...this.threads, thread];
      this._memos = {};
      this._recordCreate('thread', thread.id);
      return thread.id;
    }

    if (p.type === 'thread_update') {
      const t = this.threads.find(x => x.id === p.thread_id);
      const before = {};
      for (const k of Object.keys(p.fields)) {
        before[k] = k === 'figure_id' ? (t.fig_id || null) : (t[k] ?? null);
      }
      const updated = await sendJson(`/plot/threads/${p.thread_id}`, 'PATCH', p.fields);
      if (!g.ok()) return p.thread_id;
      this.threads = this.threads.map(x => (x.id === updated.id ? updated : x));
      this._memos = {};
      this._recordThreadFields(p.thread_id, before, { ...p.fields });
      return p.thread_id;
    }
    if (p.type === 'relation_create') {
      const fromId = relationBeatId(p, 'from', list, board);
      const toId = relationBeatId(p, 'to', list, board);
      // Inzwischen von Hand angelegt: nichts schreiben, nur als übernommen
      // vermerken — und kein Undo-Record, sonst löschte Undo die Kante des Users.
      const had = (this.relations || []).find(r => sameBeatRelation(
        { from: r.from_beat_id, to: r.to_beat_id, typ: r.typ }, { from: fromId, to: toId, typ: p.typ }));
      if (had) return had.id;
      const rel = await sendJson('/plot/beat-relations', 'POST', { book_id: bookId, from_beat_id: fromId, to_beat_id: toId, typ: p.typ });
      if (!g.ok()) return rel.id;
      if (!(this.relations || []).some(r => r.id === rel.id)) {
        this.relations = [...(this.relations || []), rel];
        this._recordCreate('relation', rel.id);
      }
      this._memos = {};
      this._flashApplied(fromId);
      return rel.id;
    }
    if (p.type === 'link_create') {
      const ideeId = _linkIdeeId(p, list);
      const beatId = linkBeatId(p, list, board);
      await sendJson(`/ideen/${ideeId}/links`, 'POST', { target_kind: 'beat', target_id: beatId });
      notifyIdeenChanged();
      if (!g.ok()) return ideeId;
      this.loadIdeaBacklinks('beat');
      this._flashApplied(beatId);
      return ideeId;
    }
    throw new Error(`unknown proposal type ${p.type}`);
  },

  // Übernommenen Beat kurz hervorheben, ohne die Ansicht zu verstellen: wer
  // mehrere Vorschläge nacheinander übernimmt, behält Filter und Scrollposition.
  _flashApplied(beatId) {
    this.$nextTick(() => this.flashBeat(beatId));
  },

  // Strang-Zeile im Grid in den Blick holen.
  _scrollToPlotLane(threadId) {
    this._revealThread(threadId);
    this.$nextTick(() => this.$root?.querySelector(`[data-plot-cell][data-thread-id="${threadId}"]`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' }));
  },

  // Neuen Akt hinter after_act_id bzw. an den Anfang seines Bereichs stellen.
  // Nicht als eigener Undo-Record: das Undo des Anlegens entfernt den Akt samt
  // seinem Platz in der Reihenfolge.
  async _placePlotAct(act, p) {
    const scope = act.thread_id ?? null;
    const ordered = this.acts
      .filter(a => (a.thread_id ?? null) === scope && a.id !== act.id)
      .sort((a, b) => a.position - b.position);
    let idx = ordered.length;
    if (p.at_start) idx = 0;
    else if (p.after_act_id) {
      const i = ordered.findIndex(a => a.id === p.after_act_id);
      if (i >= 0) idx = i + 1;
    }
    ordered.splice(idx, 0, act);
    ordered.forEach((a, i) => { a.position = i; });
    const byId = new Map(ordered.map(a => [a.id, a]));
    this.acts = this.acts.map(a => byId.get(a.id) || a);
    this._memos = {};
    await sendJson('/plot/acts/order', 'PUT', { book_id: Alpine.store('nav').selectedBookId, order: ordered.map(a => a.id) });
  },
};
