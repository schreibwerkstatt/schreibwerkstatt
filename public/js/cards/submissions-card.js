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
import { isSelectedBook, loadToken } from './book-guard.js';
import { fetchJson, sendJson, formatIsoDay, localIsoDate } from '../utils.js';
import { scrollToWhenReady } from '../utils/scroll-when-ready.js';
import { tFetchError } from '../i18n.js';
import { actionMenuState, actionMenuMethods } from '../action-menu.js';
import { coverLetterState, coverLetterMethods } from './submissions-cover-letter.js';
import { submissionPackageState, submissionPackageMethods } from './submissions-package.js';
import { submissionHistoryState, submissionHistoryMethods } from './submissions-history.js';
import { submissionFindState, submissionFindMethods } from './submissions-find.js';
import { afterUnsaved, registerUnsaved } from '../unsaved.js';
import {
  SUBMISSION_KINDS, SUBMISSION_STATUSES, SUBMISSION_MATERIALS, SUBMISSION_FILTERS,
  CLOSED_SUBMISSION_STATUSES, RESPONSE_STATUSES,
  submissionStatusBadge, isFollowUpDue, isDeadlineDue, isSubmissionOpen, submissionNextDate, emptySubmissionDraft,
  draftAfterOwnPatch, draftFromSubmission, submissionBody, submissionCounts, submissionFilterCounts,
  matchesSubmissionFilter, submissionStatusOrder, submissionKindIcon,
  submissionDateIssue, statusDraftDates, quickStatusBody, isSentSubmissionStatus, daysBetween, addWeeksIso,
  LESEPROBE_UNITS, LESEPROBE_MAX_N, DEFAULT_LESEPROBE, LESEPROBE_COUNT_KEY,
} from '../book/submissions.js';

// Nachfass-Abstände (Wochen) für die Schnellwahl in Formular und Aktionsmenü.
const FOLLOW_UP_WEEKS = [4, 8, 12];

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
  deadline_on: 'submissions.field.deadlineOn',
  url: 'submissions.field.url',
  email: 'submissions.field.email',
  leseprobe: 'submissions.field.leseprobe',
  on_date: 'submissions.history.date',
  note: 'submissions.history.note',
};

export function registerSubmissionsCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('submissionsCard', () => ({
    // Aktionsmenü je Zeile (action-menu.js); Ziel = submission.id.
    ...actionMenuState(),
    // Anschreiben-Dialog je Einreichung (submissions-cover-letter.js).
    ...coverLetterState(),
    // Unterlagen-Paket als ZIP (submissions-package.js).
    ...submissionPackageState(),
    // Verlaufs-Dialog je Einreichung (submissions-history.js).
    ...submissionHistoryState(),
    // «Wo kann ich einreichen?» → Recherche-Chat (submissions-find.js).
    ...submissionFindState(),
    submissions: [],
    subError: '',
    subBusy: false,
    // Formular: null = zu, 'new' = Anlage, sonst die id der Einreichung.
    subEditingId: null,
    subDraft: emptySubmissionDraft(''),
    subFormError: '',
    // Request-Body beim Öffnen des Formulars: weicht der Entwurf ab, ist er ungespeichert.
    _subDraftBase: '',
    // Ein anderer Tab/Mitautor hat die offene Einreichung inzwischen gespeichert
    // (409): das Formular zeigt den Hinweis, erneutes Speichern überschreibt.
    subConflict: false,
    // Listenfilter (SUBMISSION_FILTERS); pro Buch nicht gemerkt.
    subFilter: 'all',
    _memos: {},
    // Kartenwurzel (aus verschachtelten Scopes zeigt this.$root sonst daneben).
    _subRootEl: null,
    // Lade-Token (book-guard.js#loadToken).
    _subLoadSeq: 0,
    _lifecycle: null,
    _unregisterRunning: null,

    init() {
      this._subRootEl = this.$el;
      // Offener Dialog hielte das Dokument inert, auch wenn die Karte zugeht.
      this.$watch(() => window.__app?.showSubmissionsCard, (v) => { if (!v) { this.leaveCoverLetter(); this.$refs.historyDialog?.close(); } });
      this._lifecycle = setupCardLifecycle(this, {
        name: 'submissions',
        showFlag: 'showSubmissionsCard',
        filterUsage: [{ scope: 'submissions', defaults: { subFilter: 'all' } }],
        load: () => this.loadSubmissions(),
        wake: () => this.loadSubmissions(),
        // Buchwechsel bei offener Karte (Browser-Zurück): Brief des alten Buchs sichern.
        beforeBookChanged: () => { this.$refs.historyDialog?.close(); this.leaveCoverLetter(); },
        // Buchwechsel: ein laufendes Paket gehört zum alten Buch (Poll stoppen).
        resetState: () => (this.closeSubmissionPackage(), {
          submissions: [],
          subError: '',
          subBusy: false,
          subEditingId: null,
          subDraft: emptySubmissionDraft(''),
          subFormError: '',
          subConflict: false,
          subFilter: 'all',
          ...submissionFindState(),
          _memos: {},
        }),
        resetStateView: () => ({
          subError: '',
          subEditingId: null,
          subFormError: '',
          subConflict: false,
        }),
      });
      // Ein laufender KI-Entwurf ist kein Formular, ginge beim Neuladen aber verloren.
      this._unregisterRunning = registerUnsaved({ own: true, dirty: () => !!this.clRunning });
    },

    /** Ungespeicherter Formular-Entwurf. */
    subFormDirty() {
      return this.subEditingId !== null && JSON.stringify(submissionBody(this.subDraft)) !== this._subDraftBase;
    },

    destroy() {
      this._unregisterRunning?.();
      this.closeActionMenu();
      this.closeSubmissionPackage();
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
        return false;
      }
    },

    // ── Anzeige ────────────────────────────────────────────────────────────
    _today() { return localIsoDate(); },

    // Alle Zeilen mit Anzeige- und Sortierfeldern; subVisibleRows() filtert.
    subRows() {
      const locale = window.Alpine.store('shell').uiLocale;
      // Der Tag gehört in die Deps: über Mitternacht offen wird «nachfassen» fällig.
      const today = this._today();
      return this._memo('rows', [this.submissions, locale, today], () => {
        const app = window.__app;
        return this.submissions.map(s => {
          const closed = CLOSED_SUBMISSION_STATUSES.includes(s.status);
          return {
            ...s,
            _kindLabel: app.t('submissions.kind.' + s.kind),
            _kindIcon: submissionKindIcon(s.kind),
            _statusLabel: app.t('submissions.status.' + s.status),
            _statusOrder: submissionStatusOrder(s.status),
            _due: isFollowUpDue(s, today) || isDeadlineDue(s, today),
            _nextText: this._subNextText(s, today),
            _closed: closed,
            // Sortierschlüssel als Datum: leeres Datum (null) sinkt in beide
            // Richtungen ans Ende (sortable-table.js#sortRows).
            _sent: s.sent_on || null,
            _next: submissionNextDate(s),
            _wait: this._subWaitText(s, today),
            _urlText: s.url ? s.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') : '',
            _notesPreview: this._subNotesPreview(s.notes),
          };
        });
      });
    },

    subVisibleRows() {
      const today = this._today();
      return this._memo('visible', [this.subRows(), this.subFilter, today],
        () => this.subRows().filter(s => matchesSubmissionFilter(s, this.subFilter, today)));
    },

    // Plakette unter dem Termin: Nachfassen fällig bzw. Zeit bis zum Einsendeschluss.
    _subNextText(s, today) {
      const app = window.__app;
      if (isFollowUpDue(s, today)) return app.t('submissions.due');
      if (!isDeadlineDue(s, today)) return '';
      const d = daysBetween(today, s.deadline_on);
      if (d < 0) return app.t('submissions.deadline.past');
      return d === 0 ? app.t('submissions.deadline.today') : app.tn('submissions.deadline.in', d);
    },

    // «seit 3 Wochen offen» / «Antwort nach 12 Tagen» — die Zahl, die man sonst
    // aus zwei Daten im Kopf rechnet.
    _subWaitText(s, today) {
      const app = window.__app;
      if (isSubmissionOpen(s)) {
        const d = daysBetween(s.sent_on, today);
        if (d === 0) return app.t('submissions.wait.today');
        return d != null && d > 0 ? app.t('submissions.wait.open', { span: this._subSpan(d) }) : '';
      }
      if (RESPONSE_STATUSES.includes(s.status)) {
        const d = daysBetween(s.sent_on, s.first_response_on || s.response_on);
        if (d === 0) return app.t('submissions.wait.sameDay');
        return d != null && d > 0 ? app.t('submissions.wait.answered', { span: this._subSpan(d) }) : '';
      }
      return '';
    },

    // Unter zwei Wochen in Tagen, darüber in ganzen Wochen.
    _subSpan(days) {
      const app = window.__app;
      return days < 14 ? app.tn('submissions.span.days', days) : app.tn('submissions.span.weeks', Math.floor(days / 7));
    },

    _subNotesPreview(notes) {
      const t = String(notes || '').replace(/\s+/g, ' ').trim();
      return t.length > 120 ? t.slice(0, 119) + '…' : t;
    },

    subCounts() {
      const today = this._today();
      return this._memo('counts', [this.submissions, today], () => submissionCounts(this.submissions, today));
    },

    // Kennzahl-Kacheln über der Tabelle.
    subStatTiles() {
      const c = this.subCounts();
      const app = window.__app;
      const span = (d) => (d == null ? '' : this._subSpan(d));
      return [
        { key: 'open', value: c.open, label: app.t('submissions.stat.open'),
          sub: [c.due ? app.tn('submissions.stat.openDue', c.due) : '',
            c.deadlines ? app.tn('submissions.stat.deadlines', c.deadlines) : ''].filter(Boolean).join(', ')
            || app.t('submissions.stat.openNone'),
          warn: c.due + c.deadlines > 0 },
        { key: 'zusage', value: c.zusage, label: app.t('submissions.stat.zusage'),
          sub: c.byStatus.angefordert ? app.tn('submissions.stat.requested', c.byStatus.angefordert) : '' },
        { key: 'absage', value: c.absage, label: app.t('submissions.stat.absage'),
          sub: c.byStatus.keine_antwort ? app.tn('submissions.stat.noAnswer', c.byStatus.keine_antwort) : '' },
        { key: 'time', value: c.responseDays == null ? '—' : span(c.responseDays), label: app.t('submissions.stat.responseTime'),
          sub: c.oldestOpenDays ? app.t('submissions.stat.oldestOpen', { span: span(c.oldestOpenDays) }) : '' },
      ];
    },

    // Verteilungsbalken: ein Segment je vorkommendem Status, in Ablauf-Reihenfolge.
    subDistSegments() {
      const c = this.subCounts();
      const app = window.__app;
      return SUBMISSION_STATUSES.filter(st => c.byStatus[st] > 0)
        .map(st => ({ status: st, n: c.byStatus[st], label: app.t('submissions.status.' + st) }));
    },

    subDistLabel() {
      return this.subDistSegments().map(s => `${s.label}: ${s.n}`).join(', ');
    },

    subFilterTabs() {
      const today = this._today();
      const counts = this._memo('filterCounts', [this.submissions, today], () => submissionFilterCounts(this.submissions, today));
      const app = window.__app;
      return SUBMISSION_FILTERS
        .filter(f => f === 'all' || f === this.subFilter || counts[f] > 0)
        .map(f => ({ key: f, n: counts[f], label: app.t('submissions.filter.' + f) }));
    },

    setSubFilter(f) {
      this.subFilter = this.subFilter === f && f !== 'all' ? 'all' : f;
    },

    // Hinweis-Streifen: fällige Nachfass-Termine und nahe Einsendeschlüsse, solange der Filter sie nicht schon zeigt.
    subDueBannerText() {
      const c = this.subCounts();
      if (this.subFilter === 'due') return '';
      const app = window.__app;
      return [
        c.due ? app.tn('submissions.dueBanner', c.due) : '',
        c.deadlines ? app.tn('submissions.deadlineBanner', c.deadlines) : '',
      ].filter(Boolean).join(' ');
    },

    subDay(iso) {
      return iso ? formatIsoDay(iso, window.Alpine.store('shell').uiLocale) : '—';
    },

    subKindIcon(kind) { return submissionKindIcon(kind); },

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

    subFollowUpWeeks() { return FOLLOW_UP_WEEKS; },

    // Schnellwahl im Formular: Nachfassen n Wochen nach dem Versand (ohne
    // Versanddatum ab heute).
    setSubDraftFollowUp(weeks) {
      this.subDraft.follow_up_on = addWeeksIso(this.subDraft.sent_on || this._today(), weeks);
    },

    // Statuswahl im Formular: Daten wie beim Schnellwechsel vorbelegen.
    onSubDraftStatus(status) {
      if (!status) return;
      this.subDraft.status = status;
      Object.assign(this.subDraft, statusDraftDates(this.subDraft, this.subEditingRow(), status, this._today()));
    },

    // Einfrier-Schalter nur bei Versand-Status (routes/submissions.js#_wantsFreeze).
    subIsSentStatus(status) { return isSentSubmissionStatus(status); },

    // Datumsreihenfolge live im Formular (der Server prüft dasselbe).
    subDraftDateIssue() {
      const field = submissionDateIssue(this.subDraft);
      if (!field) return '';
      const app = window.__app;
      return app.t('submissions.dateOrder', { field: app.t(SUBMISSION_FIELD_LABELS[field]) });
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

    // Schreibrecht im Buch (routes/submissions.js: editor). Viewer sehen die
    // Liste ohne Formular und Schnellwechsel; ihr Aktionsmenü trägt nur die
    // lesenden Einträge (Anschreiben lesen/Word, Unterlagen als ZIP — beides
    // serverseitig ab viewer).
    subCanEdit() { return window.__app.canEdit?.() !== false; },

    // ── Formular ───────────────────────────────────────────────────────────
    startCreateSubmission() {
      return afterUnsaved(() => {
        if (!this.subCanEdit()) return;
        this.subEditingId = 'new';
        this._setSubDraft(emptySubmissionDraft(this._today()));
        this.subFormError = '';
        this.subConflict = false;
        this._subRevealForm();
      });
    },

    startEditSubmission(s) {
      if (s && s.id === this.subEditingId) { this._subRevealForm(); return; }
      return afterUnsaved(() => {
        if (!s || !this.subCanEdit()) return;
        // Das Speichern davor kann die Zeile erneuert haben.
        s = this.submissions.find(x => x.id === s.id) || s;
        this.subEditingId = s.id;
        this._setSubDraft(draftFromSubmission(s));
        this.subFormError = '';
        this.subConflict = false;
        this._subRevealForm();
      });
    },

    _setSubDraft(draft) {
      this.subDraft = draft;
      this._subDraftBase = JSON.stringify(submissionBody(draft));
    },

    // Das Formular steht über der Tabelle: wer eine Zeile weiter unten
    // anklickt, sähe sonst nicht, dass es aufging.
    _subRevealForm() {
      const root = this._subRootEl;
      if (!root) return;
      scrollToWhenReady(() => {
        const el = root.querySelector('.submissions-form');
        return el && el.offsetParent !== null ? el : null;
      }, { block: 'nearest' });
    },

    cancelSubmissionEdit() {
      this.subEditingId = null;
      this.subFormError = '';
      this.subConflict = false;
    },

    subEditingRow() {
      return this.submissions.find(s => s.id === this.subEditingId) || null;
    },

    subCanSave() {
      return !this.subBusy && String(this.subDraft.recipient || '').trim() !== ''
        && !submissionDateIssue(this.subDraft);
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
        this.subConflict = false;
        await this.loadSubmissions();
      } catch (e) {
        if (e?.code === 'SUBMISSION_CONFLICT' || e?.body?.error_code === 'SUBMISSION_CONFLICT') {
          // Den fremden Stand als neue Basis nehmen: ein zweites Speichern
          // überschreibt ihn bewusst, «Übernehmen» lädt ihn ins Formular.
          const fresh = e.body?.submission;
          if (fresh?.updated_at) this.subDraft.expected_updated_at = fresh.updated_at;
          this.subConflict = true;
          this.subFormError = '';
          await this.loadSubmissions();
        } else {
          this.subFormError = this._subErrorText(e);
        }
      } finally {
        this.subBusy = false;
      }
    },

    // Konflikt: den gespeicherten Stand der anderen Seite ins Formular holen.
    takeSubmissionRemote() {
      const row = this.subEditingRow();
      if (!row) { this.cancelSubmissionEdit(); return; }
      this._setSubDraft(draftFromSubmission(row));
      this.subConflict = false;
    },

    // ── Schnellwechsel aus dem Aktionsmenü ─────────────────────────────────
    async _subPatch(s, body) {
      const bookId = window.Alpine.store('nav').selectedBookId;
      if (!s || !bookId || this.subBusy) return;
      this.subBusy = true;
      let failed = '';
      try {
        const before = this.submissions.find(x => x.id === s.id);
        const after = await sendJson(`/submissions/${bookId}/${s.id}`, 'PATCH', body);
        // Ein offenes Formular derselben Einreichung zieht mit, sonst meldet sein
        // Speichern einen Konflikt mit dem eigenen Schnellwechsel.
        if (this.subEditingId === s.id && isSelectedBook(bookId)) {
          const change = draftAfterOwnPatch(this.subDraft, before, after);
          Object.assign(this.subDraft, change);
          if (change.expected_updated_at) this._subDraftBase = JSON.stringify(submissionBody(draftFromSubmission(after)));
        }
      } catch (e) {
        failed = e?.body?.error_code === 'SUBMISSION_CONFLICT'
          ? window.__app.t('submissions.conflict.quick') : this._subErrorText(e);
      } finally {
        this.subBusy = false;
      }
      await this.loadSubmissions();
      // Erst nach dem Laden: das räumt `subError` ab.
      if (failed && isSelectedBook(bookId)) this.subError = failed;
    },

    setSubmissionStatus(s, status) {
      if (!s || s.status === status) return;
      return this._subPatch(s, quickStatusBody(s, status, this._today()));
    },

    // Nachfassen in n Wochen ab heute (die Einreichung ist schon unterwegs).
    setSubmissionFollowUp(s, weeks) {
      if (!s) return;
      const body = { follow_up_on: addWeeksIso(this._today(), weeks) };
      if (s.updated_at) body.expected_updated_at = s.updated_at;
      return this._subPatch(s, body);
    },

    subMenuStatuses() { return SUBMISSION_STATUSES; },

    // Nachfassen ergibt nur Sinn, solange die Antwort aussteht.
    subCanQuickFollowUp(s) { return isSubmissionOpen(s); },

    // Feldfehler des Servers (INVALID_VALUE + field) mit dem Feld-Label des
    // Formulars statt dem Spaltennamen.
    _subErrorText(e) {
      const code = e?.code || e?.body?.error_code;
      const field = code === 'INVALID_VALUE' || code === 'SUBMISSION_DATE_ORDER' ? e.body?.params?.field : null;
      const labelKey = field && SUBMISSION_FIELD_LABELS[field];
      if (!labelKey) return tFetchError(e);
      const app = window.__app;
      return app.t(code === 'SUBMISSION_DATE_ORDER' ? 'submissions.dateOrder' : 'submissions.invalidField',
        { field: app.t(labelKey) });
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
      if (ev?.type === 'contextmenu' && this.subEditingId === s.id) return;
      this.openActionMenu(ev, 'sub:' + s.id, s.id);
    },
    subMenuItem() {
      return this.submissions.find(s => s.id === this.actionMenuTarget) || null;
    },

    ...memoMethods,
    ...actionMenuMethods,
    // Verlangte Leseprobe im Formular: «keine Vorgabe» oder Kapitel/Normseiten.
    subLeseprobeUnitOptions() {
      const t = window.__app.t.bind(window.__app);
      return [{ value: '', label: t('submissions.leseprobe.unit.none') },
        ...LESEPROBE_UNITS.map(u => ({ value: u, label: t('submissions.leseprobe.unit.' + u) }))];
    },
    subLeseprobeMax() { return LESEPROBE_MAX_N; },
    // Erste Wahl einer Einheit belegt einen üblichen Umfang vor (3 Kapitel / 30 Normseiten).
    onSubLeseprobeUnit(unit) {
      if (unit && !(Number(this.subDraft.leseprobe_n) > 0)) {
        this.subDraft.leseprobe_n = unit === 'chapters' ? 3 : DEFAULT_LESEPROBE.n;
      }
    },
    subLeseprobeHint() {
      const app = window.__app;
      return this.subDraft.leseprobe_unit
        ? app.t('submissions.field.leseprobe.hint')
        : app.t('submissions.field.leseprobe.default', { unit: app.tn(LESEPROBE_COUNT_KEY[DEFAULT_LESEPROBE.unit], DEFAULT_LESEPROBE.n) });
    },
    ...coverLetterMethods,
    ...submissionPackageMethods,
    ...submissionHistoryMethods,
    ...submissionFindMethods,
  }));
}
