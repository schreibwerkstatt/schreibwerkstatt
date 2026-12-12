// Alpine.data('headerSprint') — Schreibsprint-Knopf im Header (Partial
// header-sprint.html). Keine Karte: kein Show-Flag, kein setupCardLifecycle; der
// Knopf steht neben dem Heute-Ring, sobald ein Buch gewählt ist, und wirkt in
// jedem Editor, ohne Editor-Code anzufassen: der Startwert ist die Live-Summe
// des Buchs (root.tokEsts), danach zählen nur die eigenen Saves im Sprint-Buch
// (book/tree/stats.js#_syncPageStatsAfterSave → sprint-store.js#noteOwnSprintChars).
//
// State: Alpine.store('sprint') (cards/sprint-store.js) — überlebt Karten-,
// Buchwechsel und Reload und gleicht sich zwischen Tabs ab. Lokal nur die Uhr
// `now` (tickt 1×/s, solange ein Sprint läuft). Rechnung: public/js/sprint.js.
// Doku: docs/my-stats.md#sprints.
import { completeLiveBookStats, formatNumber } from '../utils/format.js';
import {
  sprintProgress, sprintResult, sprintEndMs, formatSprintClock, SPRINT_MIN_SECONDS,
  SPRINT_TIME_PRESETS, SPRINT_CHAR_PRESETS, SPRINT_MAX_MINUTES, SPRINT_MAX_GOAL_CHARS,
} from '../sprint.js';
import { persistRunningSprint } from './sprint-store.js';

const store = () => window.Alpine.store('sprint');

// Zeichenstand eines laufenden Sprints: Start + eigene Saves seither.
const _charsNow = (r) => r.charsStart + (Number(r.ownChars) || 0);

export function registerHeaderSprint() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('headerSprint', () => ({
    now: Date.now(),
    _timer: null,
    timePresets: SPRINT_TIME_PRESETS,
    charPresets: SPRINT_CHAR_PRESETS,
    maxMinutes: SPRINT_MAX_MINUTES,
    maxGoalChars: SPRINT_MAX_GOAL_CHARS,

    init() {
      this.$watch(() => !!store().running, (on) => this._setTicking(on));
      this._setTicking(!!store().running);
    },

    destroy() {
      this._setTicking(false);
    },

    _setTicking(on) {
      if (on && !this._timer) {
        this._timer = setInterval(() => this._tick(), 1000);
        this._tick();
      } else if (!on && this._timer) {
        clearInterval(this._timer);
        this._timer = null;
      }
    },

    // Live-Summe eines Buchs; null, wenn ein anderes Buch gewählt ist oder die
    // Summe das Buch noch nicht ganz abdeckt (Buchwechsel lädt schrittweise).
    _liveChars(bookId) {
      if (!bookId || String(Alpine.store('nav').selectedBookId) !== String(bookId)) return null;
      return completeLiveBookStats(window.__app?.tokEsts, Alpine.store('nav').pages)?.chars ?? null;
    },

    _email() { return Alpine.store('session').currentUser?.email || null; },

    // Sprint eines anderen Kontos im selben Browser (localStorage ist nicht
    // pro Konto): nicht übernehmen, aber auch nicht löschen.
    _foreign(r) {
      const me = this._email();
      return !!(r?.user && me && r.user !== me);
    },

    _tick() {
      this.now = Date.now();
      const s = store();
      const r = s.running;
      if (!r) return;
      if (this._foreign(r)) { s.running = null; return; }
      if (sprintProgress(r, _charsNow(r), this.now)?.done && !s.saving) this.finish();
    },

    visible() {
      if (!Alpine.store('session').currentUser) return false;
      return !!(store().running || Alpine.store('nav').selectedBookId);
    },
    running() { return store().running; },
    progress() {
      const r = store().running;
      return r ? sprintProgress(r, _charsNow(r), this.now) : null;
    },
    canStart() {
      return this._liveChars(Alpine.store('nav').selectedBookId) != null;
    },
    otherBook() {
      const r = store().running;
      return !!r && String(Alpine.store('nav').selectedBookId) !== String(r.bookId);
    },
    canRetrySave() {
      const s = store();
      return !!s.pending && !s.saving && !s.running;
    },

    toggle() {
      const s = store();
      s.popoverOpen = !s.popoverOpen;
      if (s.popoverOpen && !s.pending) s.error = '';
    },
    close() { store().popoverOpen = false; },

    start() {
      const s = store();
      const bookId = Alpine.store('nav').selectedBookId;
      const chars = this._liveChars(bookId);
      if (chars == null || s.running) return;
      const minutes = Math.round(Number(s.minutes));
      const goal = Math.round(Number(s.goalChars));
      if (s.mode === 'time' && !(minutes >= 1 && minutes <= SPRINT_MAX_MINUTES)) return;
      if (s.mode === 'chars' && !(goal >= 1 && goal <= SPRINT_MAX_GOAL_CHARS)) return;
      s.result = null;
      s.pending = null;
      s.error = '';
      s.running = {
        bookId: String(bookId),
        user: this._email(),
        startedAt: new Date().toISOString(),
        plannedSeconds: s.mode === 'time' ? minutes * 60 : null,
        goalChars: s.mode === 'chars' ? goal : null,
        charsStart: chars,
        ownChars: 0,
      };
      persistRunningSprint(s.running);
      s.popoverOpen = false;
    },

    // Beenden (Knopf, Zeitablauf, Zeichenziel oder Obergrenze erreicht): Bilanz
    // zeigen und speichern. Ende = jetzt, aber nie nach der geplanten Zeit — wer
    // den Tab während eines 25-Minuten-Sprints schliesst, hat 25 Minuten gesprintet.
    // Unter einer Minute wird nichts gespeichert.
    async finish() {
      const s = store();
      const r = s.running;
      if (!r || s.saving) return;
      const endMs = sprintEndMs(r, Date.now());
      const seconds = Math.round((endMs - Date.parse(r.startedAt)) / 1000);
      const charsEnd = Math.max(0, _charsNow(r));
      s.running = null;
      persistRunningSprint(null);
      s.popoverOpen = true;
      if (seconds < SPRINT_MIN_SECONDS) {
        s.result = null;
        s.pending = null;
        s.error = window.__app.t('sprint.tooShort');
        return;
      }
      s.result = { ...sprintResult({ seconds, plannedSeconds: r.plannedSeconds, goalChars: r.goalChars, charsStart: r.charsStart, charsEnd }), saved: false };
      s.pending = {
        book_id: Number(r.bookId), started_at: r.startedAt, ended_at: new Date(endMs).toISOString(),
        planned_seconds: r.plannedSeconds, goal_chars: r.goalChars,
        chars_start: r.charsStart, chars_end: charsEnd,
      };
      await this._save();
    },

    // Bilanz bleibt bei einem Fehler stehen; «Erneut speichern» schickt
    // denselben Sprint (der Server erkennt ihn am Start wieder, kein Doppel).
    async retrySave() {
      if (!this.canRetrySave()) return;
      await this._save();
    },

    async _save() {
      const s = store();
      const body = s.pending;
      if (!body || s.saving) return;
      s.saving = true;
      s.error = '';
      try {
        const res = await fetch('/me/sprints', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        s.pending = null;
        if (s.result) s.result = { ...s.result, saved: true };
      } catch (e) {
        console.error('[sprint] speichern', e);
        s.error = window.__app.t('sprint.saveError');
      } finally {
        s.saving = false;
      }
    },

    discard() {
      const s = store();
      s.running = null;
      persistRunningSprint(null);
      s.result = null;
      s.pending = null;
      s.error = '';
    },

    newSprint() {
      const s = store();
      s.result = null;
      s.pending = null;
      s.error = '';
    },

    // ── Anzeige ──
    clockLabel() {
      const p = this.progress();
      if (!p) return '';
      if (p.remaining != null) return formatSprintClock(p.remaining);
      return this.signedChars(p.chars ?? 0);
    },
    fmt(n) { return formatNumber(n, Alpine.store('shell').uiLocale, 0); },
    signedChars(n) { return (n > 0 ? '+' : '') + this.fmt(n); },
    clock(seconds) { return formatSprintClock(seconds); },
    goalLabel() {
      const r = store().running;
      if (!r) return '';
      return r.plannedSeconds
        ? window.__app.tn('sprint.goalTime', Math.round(r.plannedSeconds / 60))
        : window.__app.tn('sprint.goalChars', r.goalChars);
    },
    buttonTip() {
      if (!store().running) return window.__app.t('sprint.open');
      return window.__app.t('sprint.runningTip', { goal: this.goalLabel() });
    },
  }));
}
