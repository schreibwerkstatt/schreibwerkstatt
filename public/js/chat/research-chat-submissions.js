// Vorschläge der Verlagsrecherche im Recherche-Chat (`type` submission_create /
// vergleichstitel_add, Werkzeug `propose_submission`) — Methoden, gespreadet über
// researchChatMethods in die rechercheCard.
//
// Jeder Vorschlag einzeln: Übernehmen schreibt über POST
// /submissions/chat-proposal/apply (Server legt die geplante Einreichung an bzw.
// hängt den Vergleichstitel an und hält «übernommen» in derselben Transaktion
// fest). Verwerfen/Wieder öffnen über PATCH /submissions/chat-proposal
// (persistProposalStatus). Der Index ist der ECHTE Index in context_info.proposals.
// Notizen der Einreichung setzt das Frontend beschriftet in der Sprache des Users
// zusammen (der Server kennt sie nicht).
// Ist eine übernommene Einreichung inzwischen gelöscht, steht der Vorschlag wieder
// offen («Erneut übernehmen», wie `removed` im Plot- und Ideen-Chat); dafür lädt
// die Karte die ids der Einreichungen mit jeder Session (researchSubmissionIds).
import { sendJson, fetchJson, formatIsoDay } from '../utils.js';
import { trackChatProposal } from '../features-usage.js';
import { persistProposalStatus, proposalBaseState } from './proposal-status.js';
import { openBookSettingsTab } from '../book/book-settings/open-tab.js';

const TYPES = new Set(['submission_create', 'vergleichstitel_add']);
const STATUS_URL = '/submissions/chat-proposal';
const _key = (msg, idx) => `sub:${msg?.id ?? 'x'}:${idx}`;

/** Notizen einer geplanten Einreichung: Vorgaben und Begründung, beschriftet
 *  (Link, E-Mail, Frist und Unterlagen haben eigene Felder). */
export function submissionProposalNotes(p, t) {
  const parts = [];
  if (p?.fields?.vorgaben) parts.push(`${t('recherche.chat.submission.field.vorgaben')}:\n${p.fields.vorgaben}`);
  if (p?.begruendung) parts.push(`${t('recherche.chat.submission.field.begruendung')}: ${p.begruendung}`);
  return parts.join('\n\n');
}

/** Zustand gegen die Einreichungen des Buchs. Pure (unit-getestet).
 *  `submissionIds` = ids der Einreichungen, null = noch nicht geladen (dann bleibt
 *  ein übernommener Vorschlag übernommen — nichts doppelt anbieten).
 *  → { state: 'open'|'applied'|'discarded', removed } — removed: übernommen, aber
 *  die angelegte Einreichung ist gelöscht; wieder offen, erneut übernehmbar. */
export function submissionProposalStatus(p, submissionIds) {
  const base = proposalBaseState(p);
  if (base === 'applied' && p?.type === 'submission_create' && Array.isArray(submissionIds)
      && !submissionIds.includes(p.applied_id)) {
    return { state: 'open', removed: true };
  }
  return { state: base, removed: false };
}

/** Karten-State (rechercheCard): ids der Einreichungen des Buchs, null = ungeladen. */
export function researchSubmissionCardState() {
  return { researchSubmissionIds: null };
}

const _hasAppliedCreate = (messages) => (messages || []).some(m =>
  (m?.context_info?.proposals || []).some(p => p?.type === 'submission_create' && p.applied_at));

export const researchSubmissionMethods = {
  // Nach dem Laden einer Session (research-chat.js, onAfterSessionLoad): nur wenn
  // dort eine Einreichung übernommen wurde. Fehlschlag → bleibt ungeladen (übernommen).
  async _loadResearchSubmissionIds() {
    this.researchSubmissionIds = null;
    const bookId = window.Alpine?.store('nav')?.selectedBookId;
    if (!bookId || !_hasAppliedCreate(this.researchChatMessages)) return;
    try {
      const data = await fetchJson('/submissions/' + bookId);
      if (String(window.Alpine?.store('nav')?.selectedBookId) !== String(bookId)) return;
      this.researchSubmissionIds = (data?.submissions || []).map(s => s.id);
    } catch (e) {
      console.error('[research-chat-submissions] Einreichungen laden:', e);
    }
  },
  researchSubmissionProposals(msg) {
    return ((msg?.context_info?.proposals) || [])
      .map((p, idx) => ({ p, idx }))
      .filter(({ p }) => TYPES.has(p?.type));
  },
  researchSubmissionStatus(p) { return submissionProposalStatus(p, this.researchSubmissionIds); },
  researchSubmissionState(p) { return this.researchSubmissionStatus(p).state; },
  /** Verwerfen nur, solange nichts übernommen ist — auch nicht bei gelöschter
   *  Einreichung (der Vorschlag trägt applied_at, der Server lehnt mit 409 ab). */
  researchSubmissionCanDiscard(p) {
    const st = this.researchSubmissionStatus(p);
    return st.state === 'discarded' || (st.state === 'open' && !st.removed);
  },
  researchSubmissionApplyLabel(p) {
    const t = window.__app.t;
    if (this.researchSubmissionStatus(p).removed) return t('recherche.chat.submission.reapply');
    return t(p?.type === 'vergleichstitel_add' ? 'recherche.chat.submission.titleApply' : 'recherche.chat.submission.apply');
  },
  researchSubmissionLabel(p) {
    const t = window.__app.t;
    const state = this.researchSubmissionState(p);
    const title = p?.type === 'vergleichstitel_add';
    if (state === 'applied') return t(title ? 'recherche.chat.submission.titleApplied' : 'recherche.chat.submission.applied');
    if (state === 'discarded') return t('chat.discarded');
    return t(title ? 'recherche.chat.submission.titleSuggestion' : `recherche.chat.submission.kind.${p.fields?.kind || 'verlag'}`);
  },
  researchSubmissionName(p) { return p?.fields?.recipient || p?.fields?.text || ''; },
  researchSubmissionDeadline(p) {
    return p?.fields?.deadline ? formatIsoDay(p.fields.deadline, window.Alpine.store('shell').uiLocale) : '';
  },
  researchSubmissionMaterials(p) {
    return (p?.fields?.materials || []).map(m => window.__app.t('submissions.material.' + m)).join(', ');
  },
  researchSubmissionLeseprobe(p) {
    const lp = p?.fields?.leseprobe;
    if (!lp) return '';
    return window.__app.tn(lp.unit === 'chapters' ? 'recherche.chat.submission.leseprobeChapters' : 'recherche.chat.submission.leseprobeNormseiten', lp.n);
  },
  researchSubmissionNote(p) {
    const st = this.researchSubmissionStatus(p);
    if (st.state === 'applied') return '';
    const t = window.__app.t;
    if (st.removed) return t('recherche.chat.submission.removed');
    if (p?.exists_submission_id) return t('recherche.chat.submission.exists');
    if (p?.exists_in_publication) return t('recherche.chat.submission.titleExists');
    return '';
  },
  isResearchSubmissionBusy(msg, idx) { return !!this._proposalSaving[_key(msg, idx)]; },

  _setSubmissionError(msg, idx, error) {
    const p = msg?.context_info?.proposals?.[idx];
    if (p) this._replaceResearchProposal(msg, idx, { ...p, _error: error || undefined });
  },
  _submissionBusy(msg, idx, on) {
    const next = { ...this._proposalSaving };
    if (on) next[_key(msg, idx)] = true;
    else delete next[_key(msg, idx)];
    this._proposalSaving = next;
  },

  async applyResearchSubmission(msg, idx) {
    const app = window.__app;
    const p = msg?.context_info?.proposals?.[idx];
    if (!msg?.id || !p || this.researchSubmissionState(p) !== 'open' || this.isResearchSubmissionBusy(msg, idx)) return;
    this._submissionBusy(msg, idx, true);
    this._setSubmissionError(msg, idx, null);
    try {
      const edits = p.type === 'submission_create' ? { notes: submissionProposalNotes(p, app.t) } : {};
      const res = await sendJson('/submissions/chat-proposal/apply', 'POST', { message_id: msg.id, index: idx, edits });
      const saved = res?.proposal || { ...p, applied_at: new Date().toISOString() };
      // Neu angelegte Einreichung in den Bestand, sonst gälte sie gleich als gelöscht.
      if (saved.applied_id && Array.isArray(this.researchSubmissionIds) && !this.researchSubmissionIds.includes(saved.applied_id)) {
        this.researchSubmissionIds = [...this.researchSubmissionIds, saved.applied_id];
      }
      this._replaceResearchProposal(msg, idx, saved);
      trackChatProposal('research', 'applied', p.type);
    } catch (e) {
      const code = e?.body?.error_code;
      if (e?.status === 409 && code === 'PROPOSAL_ALREADY_APPLIED' && e.body?.proposal) {
        // Der Server sieht die Einreichung noch (anderer Tab hat neu angelegt): Bestand nachladen.
        this._replaceResearchProposal(msg, idx, e.body.proposal);
        this._loadResearchSubmissionIds();
        return;
      }
      const key = code === 'VERGLEICHSTITEL_FULL' ? 'recherche.chat.submission.error.full'
        : (code === 'PROPOSAL_DISCARDED' ? 'error.PROPOSAL_DISCARDED' : 'recherche.chat.submission.error.generic');
      this._setSubmissionError(msg, idx, app.t(key, e?.body?.params || {}));
    } finally {
      this._submissionBusy(msg, idx, false);
    }
  },

  async toggleDiscardResearchSubmission(msg, idx) {
    const app = window.__app;
    const p = msg?.context_info?.proposals?.[idx];
    if (!p || this.isResearchSubmissionBusy(msg, idx)) return;
    const discard = this.researchSubmissionState(p) !== 'discarded';
    this._submissionBusy(msg, idx, true);
    try {
      const saved = await persistProposalStatus(STATUS_URL, msg, idx, discard ? 'discarded' : 'reopen');
      const { status: _drop, _error: _oldError, ...rest } = p;
      this._replaceResearchProposal(msg, idx, saved ? { ...rest, ...saved } : rest);
      trackChatProposal('research', discard ? 'discarded' : 'reopened', p.type);
    } catch {
      this._setSubmissionError(msg, idx, app.t('recherche.chat.submission.error.generic'));
    } finally {
      this._submissionBusy(msg, idx, false);
    }
  },

  // Nach dem Übernehmen: zur Einreichungen- bzw. Publikationskarte.
  openResearchSubmissionTarget(p) {
    const app = window.__app;
    if (p?.type === 'vergleichstitel_add') {
      openBookSettingsTab('publication');
      return;
    }
    if (!app.showSubmissionsCard) app.toggleSubmissionsCard();
  },
};
