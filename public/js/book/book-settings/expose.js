// Exposé-Reiter der Bucheinstellungen (docs/expose.md). Gespreadet in
// Alpine.data('bookSettingsCard'), Root-Zugriffe via window.__app.
//
// Gespeichert wird hier NUR, was der Job neu erzeugt (Logline, Kurzinhalt …)
// und die Autorfassung davon (PATCH /expose/:book/:id). Die Eckdaten zeigt der
// Reiter live aus dem Formular der Karte (Titel, Buchtyp, Publikation); der
// Klappentext ist das Feld bookPublication.description selbst — „übernehmen"
// setzt nur dieses Feld, gespeichert wird es wie alles andere über den
// Speichern-Knopf der Karte.

import { fetchJson, sendJson, EVT } from './_shared.js';
import { exposeProfil } from '../../prompts.js';
import { tFetchError } from '../../i18n.js';
import { escHtml } from '../../utils.js';
import { startPoll, runningJobStatus, isCancelledJob } from '../../cards/job-helpers.js';
import { formatRunDate, runRowAdapter } from '../../run-history.js';

const _clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));

export const exposeMethods = {
  exposeProfilActive() {
    return exposeProfil(this.bookSettingsBuchtyp || null);
  },

  // `keepDraft`: offene Autorfassung nicht ersetzen — nur Historie und
  // Normseiten auffrischen (ein neuer Lauf landet dann in der Historie).
  async loadExpose(bookId = this._selectedBookId(), { keepDraft = false } = {}) {
    if (!bookId) return;
    try {
      const data = await fetchJson(`/expose/${bookId}`);
      if (!this._isFormBook(bookId)) return;
      this.exposeHistory = data.history || [];
      this.exposeNormseiten = data.normseiten || 0;
      if (!keepDraft) this._setExposeRun(data.latest || null);
      this.exposeLoaded = true;
      this._exposeReattach(bookId);
    } catch (e) {
      // 403 für Rollen unter editor: der Reiter bleibt leer, kein Fehlerbanner.
      if (e?.status !== 403 && this._isFormBook(bookId)) this.exposeError = tFetchError(e);
    }
  },

  _setExposeRun(run) {
    this.exposeRun = run;
    this.exposeDraft = run ? _clone(run.edited || run.result) : null;
    this.exposeDirty = false;
    this.exposeAdopted = false;
  },

  async openExposeRun(id) {
    const bookId = this._formBookId;
    if (!bookId || (this.exposeRun?.id === id)) return;
    if (this.exposeDirty && !await window.__app.appConfirm({ message: window.__app.t('expose.discardEdits'), danger: true })) return;
    try {
      const run = await fetchJson(`/expose/${bookId}/${id}`);
      if (!this._isFormBook(bookId)) return;
      this._setExposeRun(run);
    } catch (e) {
      if (this._isFormBook(bookId)) this.exposeError = tFetchError(e);
    }
  },

  async generateExpose() {
    const bookId = this._formBookId;
    if (!bookId || this.exposeGenerating) return;
    this.exposeGenerating = true;
    this.exposeError = '';
    this.exposeUnchanged = false;
    this.exposeProgress = 0;
    this.exposeStatus = '';
    try {
      const data = await sendJson('/jobs/expose', 'POST', { book_id: Number(bookId) });
      window.dispatchEvent(new CustomEvent(EVT.JOB_ENQUEUED, { detail: { type: 'expose', jobId: data.jobId } }));
      this._exposePoll(data.jobId, bookId);
    } catch (e) {
      this.exposeGenerating = false;
      this.exposeError = tFetchError(e);
    }
  },

  _exposePoll(jobId, bookId) {
    const app = window.__app;
    startPoll(this, {
      timerProp: '_exposePollTimer',
      jobId,
      progressProp: 'exposeProgress',
      onProgress: (job) => {
        this.exposeStatus = runningJobStatus((k, p) => app.t(k, p),
          job.statusText, job.tokensIn, job.tokensOut, job.maxTokensOut,
          job.progress, job.tokensPerSec, job.statusParams);
      },
      onDone: (job) => this._exposeFinish(job, bookId),
      onError: (job) => this._exposeFinish(job, bookId),
      onNotFound: () => this._exposeIdle(),
    });
  },

  // Laufender Lauf nach Reload/Kartenwechsel: Fortschritt wieder anhängen (aus
  // der Job-Queue des Stores; ein schon beendeter Lauf kommt über job:finished).
  _exposeReattach(bookId) {
    if (this.exposeGenerating || this._exposePollTimer) return;
    const queued = window.Alpine?.store('jobs')?.jobQueueItems || [];
    const job = queued.find(j => j.type === 'expose' && String(j.bookId) === String(bookId));
    if (!job) return;
    this.exposeGenerating = true;
    this.exposeProgress = job.progress || 0;
    this._exposePoll(job.id, bookId);
  },

  _exposeIdle() {
    if (this._exposePollTimer) { clearInterval(this._exposePollTimer); this._exposePollTimer = null; }
    this.exposeGenerating = false;
    this.exposeProgress = 0;
    this.exposeStatus = '';
  },

  async _exposeFinish(job, bookId) {
    if (!this._isFormBook(bookId)) return;
    this._exposeIdle();
    if (!job) return;
    // Abbruch ist kein Fehler: neutrale Statuszeile im Fortschritt (escaped wie runningJobStatus).
    if (isCancelledJob(job)) { this.exposeStatus = escHtml(window.__app.t('job.cancelled')); return; }
    if (job.status === 'error') {
      this.exposeError = window.__app.t(job.error || 'common.unknownError', job.errorParams || {});
      return;
    }
    if (job.status !== 'done') return;
    if (job.result?.empty) { this.exposeError = window.__app.t('expose.empty'); return; }
    // Ungespeicherte Autorfassung nicht überfahren: ein neuer Lauf öffnet sich
    // nur, wenn nichts offen ist — sonst landet er in der Historie.
    const keepDraft = this.exposeDirty && !!this.exposeRun;
    await this.loadExpose(bookId, { keepDraft });
    if (keepDraft) this.exposeError = window.__app.t('expose.newRunBehindEdits');
    this.exposeUnchanged = !!job.result?.unchanged;
  },

  // job:finished (Handler in der Karte): fängt den Lauf ab, dessen Ende kein
  // eigener Poller sah (Reload, anderer Tab).
  onExposeJobFinished(detail) {
    if (!this._isFormBook(detail?.bookId)) return;
    if (this._exposePollTimer) return; // der eigene Poller meldet selbst
    return this._exposeFinish(detail.job, detail.bookId);
  },

  markExposeDirty() {
    this.exposeDirty = true;
    this.exposeSaved = false;
  },

  // Über den Kopf-Knopf der Karte mitgespeichert (save-paths.js).
  async saveExpose(bookId = this._formBookId) {
    if (!bookId || !this.exposeDirty || !this.exposeRun) return true;
    this.exposeSaving = true;
    this.exposeSaved = false;
    this.exposeError = '';
    const sent = JSON.stringify(this.exposeDraft);
    try {
      const data = await sendJson(`/expose/${bookId}/${this.exposeRun.id}`, 'PATCH', { edited: this.exposeDraft });
      if (this._isFormBook(bookId)) {
        // Während des Speicherns weitergetippt → Entwurf behalten, bleibt ungespeichert.
        if (JSON.stringify(this.exposeDraft) === sent) this._setExposeRun(data);
        else this.exposeRun = data;
        this.exposeHistory = this.exposeHistory.map(h => (h.id === data.id ? { ...h, has_edits: !!data.edited } : h));
      }
      this.exposeSaved = true;
      this._flash('exposeSaved');
      return true;
    } catch (e) {
      this.exposeError = tFetchError(e);
      return false;
    } finally {
      this.exposeSaving = false;
    }
  },

  async resetExposeToKi() {
    const bookId = this._formBookId;
    if (!bookId || !this.exposeRun) return;
    if (!await window.__app.appConfirm({ message: window.__app.t('expose.resetConfirm'), confirmLabel: window.__app.t('expose.resetToKi'), danger: true })) return;
    try {
      const data = await sendJson(`/expose/${bookId}/${this.exposeRun.id}`, 'PATCH', { edited: null });
      if (!this._isFormBook(bookId)) return;
      this._setExposeRun(data);
      this.exposeHistory = this.exposeHistory.map(h => (h.id === data.id ? { ...h, has_edits: false } : h));
    } catch (e) {
      this.exposeError = tFetchError(e);
    }
  },

  async deleteExposeRun(id) {
    const bookId = this._formBookId;
    if (!bookId || !await window.__app.appConfirm({ message: window.__app.t('expose.deleteConfirm'), confirmLabel: window.__app.t('expose.history.delete'), danger: true })) return;
    try {
      await sendJson(`/expose/${bookId}/${id}`, 'DELETE');
      if (!this._isFormBook(bookId)) return;
      if (this.exposeRun?.id === id) this._setExposeRun(null);
      await this.loadExpose(bookId);
    } catch (e) {
      this.exposeError = tFetchError(e);
    }
  },

  // Klappentext-Vorschlag ins Publikationsfeld (gespeichert über „Speichern").
  async adoptExposeKlappentext() {
    const text = (this.exposeDraft?.klappentext || '').trim();
    if (!text || !this.bookPublicationLoaded) return;
    const cur = (this.bookPublication.description || '').trim();
    if (cur && cur !== text && !await window.__app.appConfirm({ message: window.__app.t('expose.adoptConfirm'), confirmLabel: window.__app.t('expose.klappentext.adopt') })) return;
    this.bookPublication.description = text;
    this.exposeAdopted = true;
  },

  exposeKlappentextIsAdopted() {
    const t = (this.exposeDraft?.klappentext || '').trim();
    return !!t && t === (this.bookPublication?.description || '').trim();
  },

  // Eckdaten live aus dem Formular der Karte — nichts davon liegt im Exposé.
  exposeGenreLabel() {
    const t = this.bookSettingsBuchtypen().find(x => x.key === this.bookSettingsBuchtyp);
    return t?.label || '';
  },

  exposePovLabel() {
    return this.bookSettingsPovOptions().find(o => o.value === this.bookSettingsErzaehlperspektive)?.label || '';
  },

  exposeTempusLabel() {
    return this.bookSettingsTempusOptions().find(o => o.value === this.bookSettingsErzaehlzeit)?.label || '';
  },

  exposeWhen(ts) {
    return formatRunDate(ts);
  },

  // Zeile der Fassungs-Liste (run-history-row, DESIGN.md «Lauf-Verlauf»): Öffnen
  // lädt den Lauf in den Reiter (Rückfrage bei ungespeicherter Autorfassung),
  // Löschen fragt in deleteExposeRun nach.
  exposeRunRow() {
    return runRowAdapter(this, {
      expands: false, // lädt in den Reiter, klappt nicht unter der Zeile auf
      isOpen(r) { return this.exposeRun?.id === r.id; },
      toggle(r) { return this.openExposeRun(r.id); },
      remove(r) { return this.deleteExposeRun(r.id); },
      badges(r) { return [r.has_edits && { text: window.__app.t('expose.history.edited') }]; },
    });
  },

  // Word-Download des angezeigten Laufs (Autorfassung vor KI-Fassung; offene
  // Änderungen erst speichern — der Server kennt nur den gespeicherten Stand).
  exposeDocxUrl() {
    const bookId = this._formBookId;
    return bookId && this.exposeRun ? `/expose/${bookId}/${this.exposeRun.id}/docx` : null;
  },

  exposeWarnText(w) {
    return window.__app.t(w.key, w.params || {});
  },
};
