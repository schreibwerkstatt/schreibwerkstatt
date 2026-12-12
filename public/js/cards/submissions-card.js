// Alpine.data('submissionsCard') — Einreichungen eines Buchs: an wen das
// Manuskript ging, mit welchen Unterlagen, welche Antwort kam, wann nachgefasst
// wird. Pro Buch, für alle Mitarbeiter sichtbar. Doku: docs/einreichungen.md.
// Server: routes/submissions.js. Reine Helfer: public/js/book/submissions.js.
//
// Beim Speichern mit «Textstand einfrieren» legt der Server eine Fassung an
// (oder verknüpft die letzte, wenn der Text seither gleich ist) — so weiss die
// Autorin später, welche Version die Agentur gelesen hat.

import { setupCardLifecycle } from './card-lifecycle.js';
import { memoMethods } from './card-memo.js';
import { loadToken } from './book-guard.js';
import { fetchJson, sendJson, formatIsoDay, localIsoDate } from '../utils.js';
import { tFetchError } from '../i18n.js';
import { actionMenuState, actionMenuMethods } from '../action-menu.js';
import {
  SUBMISSION_KINDS, SUBMISSION_STATUSES, SUBMISSION_MATERIALS,
  submissionStatusBadge, isFollowUpDue, emptySubmissionDraft,
  draftFromSubmission, submissionBody, submissionCounts,
} from '../book/submissions.js';

// Server-Feldname → Label-Key des Formulars (für Feldfehler).
const SUBMISSION_FIELD_LABELS = {
  recipient: 'submissions.field.recipient',
  kind: 'submissions.field.kind',
  contact: 'submissions.field.contact',
  status: 'submissions.field.status',
  materials: 'submissions.field.materials',
  sent_on: 'submissions.field.sentOn',
  follow_up_on: 'submissions.field.followUpOn',
  response_on: 'submissions.field.responseOn',
  notes: 'submissions.field.notes',
};

export function registerSubmissionsCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('submissionsCard', () => ({
    // Aktionsmenü je Zeile (action-menu.js); Ziel = submission.id.
    ...actionMenuState(),
    submissions: [],
    subError: '',
    subBusy: false,
    // Formular: null = zu, 'new' = Anlage, sonst die id der Einreichung.
    subEditingId: null,
    subDraft: emptySubmissionDraft(''),
    subFormError: '',
    _memos: {},
    // Lade-Token (book-guard.js#loadToken).
    _subLoadSeq: 0,
    _lifecycle: null,

    init() {
      this._lifecycle = setupCardLifecycle(this, {
        name: 'submissions',
        showFlag: 'showSubmissionsCard',
        load: () => this.loadSubmissions(),
        wake: () => this.loadSubmissions(),
        resetState: () => ({
          submissions: [],
          subError: '',
          subBusy: false,
          subEditingId: null,
          subDraft: emptySubmissionDraft(''),
          subFormError: '',
          _memos: {},
        }),
        resetStateView: () => ({
          subError: '',
          subEditingId: null,
          subFormError: '',
        }),
      });
    },

    destroy() {
      this.closeActionMenu();
      this._lifecycle?.destroy();
    },

    async loadSubmissions() {
      const bookId = window.Alpine.store('nav').selectedBookId;
      if (!bookId) return;
      const isCurrent = loadToken(this, '_subLoadSeq', bookId);
      try {
        const data = await fetchJson(`/submissions/${bookId}`);
        if (!isCurrent()) return;
        this.submissions = Array.isArray(data?.submissions) ? data.submissions : [];
        this._memos = {};
        this.subError = '';
      } catch (e) {
        if (!isCurrent()) return;
        this.subError = tFetchError(e);
      }
    },

    // ── Anzeige ────────────────────────────────────────────────────────────
    _today() { return localIsoDate(); },

    subRows() {
      const locale = window.Alpine.store('shell').uiLocale;
      // Der Tag gehört in die Deps: über Mitternacht offen wird «nachfassen» fällig.
      const today = this._today();
      return this._memo('rows', [this.submissions, locale, today], () => {
        const app = window.__app;
        return this.submissions.map(s => ({
          ...s,
          _kindLabel: app.t('submissions.kind.' + s.kind),
          _statusLabel: app.t('submissions.status.' + s.status),
          _due: isFollowUpDue(s, today),
          // Sortierschlüssel: leeres Datum ans Ende statt an den Anfang.
          _sent: s.sent_on || '',
          _followUp: s.follow_up_on || '',
        }));
      });
    },

    subCounts() {
      const today = this._today();
      return this._memo('counts', [this.submissions, today], () => submissionCounts(this.submissions, today));
    },

    subCountsLine() {
      const c = this.subCounts();
      const app = window.__app;
      const parts = [app.tn('submissions.count.total', c.total)];
      if (c.open) parts.push(app.tn('submissions.count.open', c.open));
      if (c.due) parts.push(app.tn('submissions.count.due', c.due));
      if (c.zusage) parts.push(app.tn('submissions.count.zusage', c.zusage));
      return parts.join(' · ');
    },

    subDay(iso) {
      return iso ? formatIsoDay(iso, window.Alpine.store('shell').uiLocale) : '—';
    },

    subStatusBadge(status) { return submissionStatusBadge(status); },

    subKindOptions() {
      const app = window.__app;
      return SUBMISSION_KINDS.map(k => ({ value: k, label: app.t('submissions.kind.' + k) }));
    },

    subStatusOptions() {
      const app = window.__app;
      return SUBMISSION_STATUSES.map(s => ({ value: s, label: app.t('submissions.status.' + s) }));
    },

    subMaterials() { return SUBMISSION_MATERIALS; },

    subMaterialLabels(s) {
      const app = window.__app;
      return (s.materials || []).map(m => app.t('submissions.material.' + m)).join(', ');
    },

    toggleSubMaterial(m) {
      const list = this.subDraft.materials;
      this.subDraft.materials = list.includes(m) ? list.filter(x => x !== m) : [...list, m];
    },

    // Wer den Verlag nach book_publication übernimmt: bei Verlagen, und bei
    // einer Zusage (Agentur-Zusage bleibt Agentur — dort entscheidet der User).
    subCanAdoptPublisher(s) {
      return !!s && s.kind === 'verlag' && s.status === 'zusage';
    },

    // ── Formular ───────────────────────────────────────────────────────────
    startCreateSubmission() {
      this.subEditingId = 'new';
      this.subDraft = emptySubmissionDraft(this._today());
      this.subFormError = '';
    },

    startEditSubmission(s) {
      if (!s) return;
      this.subEditingId = s.id;
      this.subDraft = draftFromSubmission(s);
      this.subFormError = '';
    },

    cancelSubmissionEdit() {
      this.subEditingId = null;
      this.subFormError = '';
    },

    subEditingRow() {
      return this.submissions.find(s => s.id === this.subEditingId) || null;
    },

    subCanSave() {
      return !this.subBusy && String(this.subDraft.recipient || '').trim() !== '';
    },

    async saveSubmission() {
      if (!this.subCanSave()) return;
      const bookId = window.Alpine.store('nav').selectedBookId;
      if (!bookId) return;
      const body = submissionBody(this.subDraft);
      const isNew = this.subEditingId === 'new';
      this.subBusy = true;
      this.subFormError = '';
      try {
        if (isNew) await sendJson(`/submissions/${bookId}`, 'POST', body);
        else await sendJson(`/submissions/${bookId}/${this.subEditingId}`, 'PATCH', body);
        this.subEditingId = null;
        await this.loadSubmissions();
      } catch (e) {
        this.subFormError = this._subErrorText(e);
      } finally {
        this.subBusy = false;
      }
    },

    // Feldfehler des Servers (INVALID_VALUE + field) mit dem Feld-Label des
    // Formulars statt dem Spaltennamen.
    _subErrorText(e) {
      const field = e?.code === 'INVALID_VALUE' ? e.body?.params?.field : null;
      const labelKey = field && SUBMISSION_FIELD_LABELS[field];
      if (!labelKey) return tFetchError(e);
      const app = window.__app;
      return app.t('submissions.invalidField', { field: app.t(labelKey) });
    },

    async deleteSubmission(s) {
      if (!s || this.subBusy) return;
      const app = window.__app;
      const ok = await app.appConfirm({
        message: app.t('submissions.delete.confirm', { recipient: s.recipient }),
        confirmLabel: app.t('common.delete'),
        danger: true,
      });
      if (!ok) return;
      const bookId = window.Alpine.store('nav').selectedBookId;
      this.subBusy = true;
      try {
        await sendJson(`/submissions/${bookId}/${s.id}`, 'DELETE');
        if (this.subEditingId === s.id) this.subEditingId = null;
        await this.loadSubmissions();
      } catch (e) {
        this.subError = tFetchError(e);
      } finally {
        this.subBusy = false;
      }
    },

    // Verlag ins Publikations-Impressum übernehmen (book_publication.publisher,
    // CLAUDE.md «Buch-Metadaten haben genau einen Ort»).
    async adoptSubmissionPublisher(s) {
      if (!s || this.subBusy) return;
      const app = window.__app;
      const ok = await app.appConfirm({
        message: app.t('submissions.adoptPublisher.confirm', { publisher: s.recipient }),
        confirmLabel: app.t('submissions.adoptPublisher'),
      });
      if (!ok) return;
      const bookId = window.Alpine.store('nav').selectedBookId;
      this.subBusy = true;
      try {
        await sendJson(`/publication/${bookId}`, 'PUT', { publisher: s.recipient });
        await app.appAlert({ message: app.t('submissions.adoptPublisher.done', { publisher: s.recipient }) });
      } catch (e) {
        this.subError = tFetchError(e);
      } finally {
        this.subBusy = false;
      }
    },

    openSubmissionSnapshots() {
      window.__app.toggleSnapshotsCard?.();
    },

    // ── Aktionsmenü ────────────────────────────────────────────────────────
    // Im Formular dieser Zeile bleibt der native Rechtsklick (Textfelder).
    subOpenMenu(ev, s) {
      if (this.subEditingId === s.id) return;
      this.openActionMenu(ev, 'sub:' + s.id, s.id);
    },
    subMenuItem() {
      return this.submissions.find(s => s.id === this.actionMenuTarget) || null;
    },

    ...memoMethods,
    ...actionMenuMethods,
  }));
}
