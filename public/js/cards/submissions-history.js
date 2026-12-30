// Verlauf einer Einreichung — Slice der Karte «Einreichungen»
// (submissions-card.js), Dialog im Fragment submissions-history.html.
// Doku: docs/einreichungen.md#verlauf. Server: routes/submission-events.js.
//
// Statuswechsel schreibt der Server selbst in den Verlauf; hier trägt der User ein,
// was dazwischen geschah: nachgefasst, nachgereicht (mit Textstand), Notiz.

import { fetchJson, sendJson } from '../utils.js';
import { submissionEventKinds, addWeeksIso, draftAfterOwnChange, draftFromSubmission, submissionBody } from '../book/submissions.js';
import { isSelectedBook, selectedBookId } from './book-guard.js';

// Nächster Nachfass-Termin nach einem Nachfassen oder Nachreichen.
const NEXT_FOLLOW_UP_WEEKS = 8;

const emptyDraft = () => ({ kind: 'notiz', on_date: '', note: '', follow_up_on: '', freeze: true });

export function submissionHistoryState() {
  return {
    histSubId: null,
    histBookId: null,
    histEvents: [],
    histLoading: false,
    histBusy: false,
    histError: '',
    histDraft: emptyDraft(),
  };
}

export const submissionHistoryMethods = {
  histSubmission() { return (this.submissions || []).find(s => s.id === this.histSubId) || null; },

  /** `kind`: Schritt, der im Eintrag-Formular vorgewählt ist. */
  async openSubmissionHistory(sub, kind = null) {
    const bookId = selectedBookId();
    if (!bookId || !sub) return;
    Object.assign(this, submissionHistoryState(), { histSubId: sub.id, histBookId: bookId, histLoading: true });
    this._histResetDraft(kind);
    const dlg = this.$refs.historyDialog;
    if (dlg && !dlg.open) dlg.showModal();
    try {
      const d = await fetchJson(`/submissions/${bookId}/${sub.id}/events`);
      if (this.histSubId === sub.id) this.histEvents = d.events || [];
    } catch (e) {
      if (this.histSubId === sub.id) this.histError = this._subErrorText(e);
    } finally {
      if (this.histSubId === sub.id) this.histLoading = false;
    }
  },

  onHistoryClosed() { Object.assign(this, submissionHistoryState()); },

  historyHasInput() { return this.histSubId !== null && String(this.histDraft.note || '').trim() !== ''; },

  async requestCloseHistory() {
    if (this.historyHasInput() && !await window.__app.appConfirm({
      message: window.__app.t('submissions.history.discard'), danger: true,
    })) return;
    this.$refs.historyDialog?.close();
  },

  _histResetDraft(kind = null) {
    const kinds = submissionEventKinds(this.histSubmission());
    this.histDraft = { ...emptyDraft(), kind: kinds.includes(kind) ? kind : kinds[0], on_date: this._today() };
    this.onHistKind(this.histDraft.kind);
  },

  // Nach dem Nachfassen und Nachreichen beginnt das Warten neu.
  onHistKind(kind) {
    if (!kind) return;
    this.histDraft.follow_up_on = kind === 'notiz' ? '' : addWeeksIso(this._today(), NEXT_FOLLOW_UP_WEEKS);
  },

  histKindOptions() {
    return submissionEventKinds(this.histSubmission())
      .map(k => ({ value: k, label: window.__app.t('submissions.event.' + k) }));
  },

  histLabel(ev) {
    const app = window.__app;
    const manual = ['nachgefasst', 'nachgereicht', 'notiz'].includes(ev.kind);
    return app.t((manual ? 'submissions.event.' : 'submissions.status.') + ev.kind);
  },

  histCanSave() {
    const d = this.histDraft;
    return !this.histBusy && !this.histLoading && !!d.on_date && (d.kind !== 'notiz' || String(d.note).trim() !== '');
  },

  async _histSend(run) {
    const subId = this.histSubId;
    const bookId = this.histBookId;
    this.histBusy = true;
    this.histError = '';
    try {
      const d = await run(`/submissions/${bookId}/${subId}/events`);
      if (!isSelectedBook(bookId)) return false;
      // Die Zeile trägt danach Nachfass-Termin, Textstand und `updated_at` neu —
      // ein offenes Formular derselben Einreichung zieht mit.
      if (this.subEditingId === subId) {
        const change = draftAfterOwnChange(this.subDraft, this.subEditingRow(), d.submission);
        Object.assign(this.subDraft, change);
        if (change.expected_updated_at) this._subDraftBase = JSON.stringify(submissionBody(draftFromSubmission(d.submission)));
      }
      this.submissions = this.submissions.map(s => (s.id === subId ? d.submission : s));
      // Der Verlauf selbst gehört nur ins noch offene Panel.
      if (this.histSubId !== subId) return false;
      this.histEvents = d.events || [];
      return true;
    } catch (e) {
      if (this.histSubId === subId) this.histError = this._subErrorText(e);
      return false;
    } finally {
      if (this.histSubId === subId) this.histBusy = false;
    }
  },

  async saveHistoryEvent() {
    if (!this.subCanEdit() || !this.histCanSave()) return;
    const { kind, on_date, note, follow_up_on, freeze } = this.histDraft;
    const body = { kind, on_date, note };
    if (kind !== 'notiz') body.follow_up_on = follow_up_on || null;
    if (kind === 'nachgereicht') body.freeze = !!freeze;
    if (await this._histSend(url => sendJson(url, 'POST', body))) this._histResetDraft();
  },

  async deleteHistoryEvent(ev) {
    if (!this.subCanEdit() || this.histBusy) return;
    const app = window.__app;
    const ok = await app.appConfirm({
      message: app.t('submissions.history.deleteConfirm', { label: this.histLabel(ev), date: this.subDay(ev.on_date) }),
      confirmLabel: app.t('common.delete'), danger: true,
    });
    if (ok && this.histSubId !== null) await this._histSend(url => sendJson(`${url}/${ev.id}`, 'DELETE'));
  },
};
