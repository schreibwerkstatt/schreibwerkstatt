// Alpine.data('headerSprint') — Schreibsprint-Knopf im Header (Partial
// header-sprint.html). Keine Karte: kein Show-Flag, kein setupCardLifecycle; der
// Knopf steht neben dem Heute-Ring, sobald ein Buch gewählt ist, und wirkt in
// jedem Editor, ohne Editor-Code anzufassen: der Startwert ist die Live-Summe
// des Buchs (root.tokEsts), danach zählen nur die eigenen Saves im Sprint-Buch.
// Maßgeblich zählt der Server (eigene Revisionen im Sprint-Fenster, jeder
// Client inkl. Mac-App): der Knopf fragt alle PROGRESS_POLL_MS nach
// (`/me/sprints/progress`), dazwischen schreiben die eigenen Web-Saves sofort
// gut (book/tree/stats.js#_syncPageStatsAfterSave → sprint-store.js#noteOwnSprintChars).
// Die Bilanz beim Abschluss rechnet der Server.
//
// State: Alpine.store('sprint') (cards/sprint-store.js) — überlebt Karten-,
// Buchwechsel und Reload und gleicht sich zwischen Tabs ab. Lokal nur die Uhr
// `now` (tickt 1×/s, solange ein Sprint läuft). Rechnung: public/js/sprint.js.
// Doku: docs/my-stats.md#sprints.
import { completeLiveBookStats, formatNumber } from '../utils/format.js';
import {
  sprintProgress, sprintResult, sprintEndMs, formatSprintClock, SPRINT_MIN_SECONDS, SPRINT_MAX_SECONDS,
  SPRINT_CHAR_PRESETS, SPRINT_MAX_MINUTES, SPRINT_MAX_GOAL_CHARS,
  clampSprintMinutes, nudgeSprintMinutes, dialAngleDelta, sprintDialGeometry,
  SPRINT_DIAL_MINUTES_PER_TURN,
} from '../sprint.js';
import { persistRunningSprint } from './sprint-store.js';
import { EVT } from '../events.js';

const store = () => window.Alpine.store('sprint');

// Abstand der Server-Abfrage eines laufenden Sprints (Saves anderer Geräte).
export const PROGRESS_POLL_MS = 20000;
// Höchste Wartezeit auf die Editor-Saves beim Abschluss.
export const FLUSH_TIMEOUT_MS = 8000;

// Zeichenstand eines laufenden Sprints: Start + eigene Saves seither.
const _charsNow = (r) => r.charsStart + (Number(r.ownChars) || 0);

// Timer-Rad: Mittelpunkt und Radius im festen viewBox 0 0 120 120.
const DIAL_C = 60;
const DIAL_R = 48;
// Wheel-Pixel bis zu einem Rast-Schritt (höchstens einer je Ereignis).
const WHEEL_STEP_PX = 40;
// Zwölf Striche (alle 5 Minuten), einmal berechnet; jeder vierte länger.
const DIAL_TICKS = Array.from({ length: 12 }, (_, i) => {
  const a = (i / 12) * 2 * Math.PI;
  const r1 = DIAL_R - (i % 3 === 0 ? 9 : 5);
  const r2 = DIAL_R - 2;
  const pt = (r) => `${(DIAL_C + r * Math.sin(a)).toFixed(2)} ${(DIAL_C - r * Math.cos(a)).toFixed(2)}`;
  return `M${pt(r1)}L${pt(r2)}`;
}).join('');

export function registerHeaderSprint() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('headerSprint', () => ({
    now: Date.now(),
    _timer: null,
    // Zeitpunkt der letzten Server-Abfrage + Re-Entry-Guard.
    _polledAt: 0,
    _polling: false,
    // Re-Entry-Guard der Ziel-Bestätigung; Listener-Abbau (visibilitychange).
    _confirming: false,
    _abort: null,
    dialTicks: DIAL_TICKS,
    dialC: DIAL_C,
    dialR: DIAL_R,
    _drag: null,
    _wheelAcc: 0,
    charPresets: SPRINT_CHAR_PRESETS,
    maxMinutes: SPRINT_MAX_MINUTES,
    maxGoalChars: SPRINT_MAX_GOAL_CHARS,

    init() {
      this.$watch(() => !!store().running, (on) => this._setTicking(on));
      this._setTicking(!!store().running);
      // Hintergrund-Tab fragt nicht ab; bei Rückkehr sofort.
      this._abort = new AbortController();
      document.addEventListener?.('visibilitychange', () => {
        if (document.visibilityState === 'visible' && store().running) {
          this._polledAt = 0;
          this._tick();
        }
      }, { signal: this._abort.signal });
    },

    destroy() {
      this._setTicking(false);
      this._abort?.abort();
      this._abort = null;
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
      const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      if (!hidden && this.now - this._polledAt >= PROGRESS_POLL_MS) this._pollProgress();
      const p = sprintProgress(r, _charsNow(r), this.now);
      if (!p?.done || s.saving) return;
      // Nur das Zeichenziel hängt an der Zählung; Zeitablauf und Obergrenze nicht.
      if (!p.timeUp && p.elapsed < SPRINT_MAX_SECONDS && p.goalReached) this._confirmGoalAndFinish();
      else this.finish();
    },

    // Eigene Zeichen laut Server (alle Geräte) → ownChars: Serverstand plus
    // die lokalen Gutschriften, die seit dem Absenden dazukamen (sonst nähme
    // eine Antwort einen gerade gutgeschriebenen Save wieder weg). Nur
    // übernehmen, wenn derselbe Sprint noch läuft. Liefert true bei Antwort;
    // Fehler (offline) lassen die lokale Zählung stehen.
    async _pollProgress() {
      const r = store().running;
      if (!r || this._polling) return false;
      this._polling = true;
      this._polledAt = this.now;
      const sentTotal = Number(r.localTotal) || 0;
      try {
        const q = new URLSearchParams({
          book_id: String(r.bookId), started_at: r.startedAt, client_now: new Date().toISOString(),
        });
        const res = await fetch('/me/sprints/progress?' + q, { credentials: 'same-origin' });
        if (!res.ok) return false;
        const { chars } = await res.json();
        const cur = store().running;
        if (!cur || cur.startedAt !== r.startedAt || !Number.isFinite(chars)) return false;
        const next = chars + ((Number(cur.localTotal) || 0) - sentTotal);
        if (next !== cur.ownChars) {
          store().running = { ...cur, ownChars: next };
          persistRunningSprint(store().running);
        }
        return true;
      } catch { return false; } finally {
        this._polling = false;
      }
    },

    // Zeichenziel lokal erreicht: erst beim Server nachfragen — die lokale
    // Gutschrift kann einen Save doppelt zählen, der in der Abfrage schon
    // steckte. Endet nur, wenn das Ziel danach noch steht; ohne Antwort
    // (offline) endet der Sprint auf den lokalen Stand.
    async _confirmGoalAndFinish() {
      if (this._confirming) return;
      this._confirming = true;
      try {
        const ok = await this._pollProgress();
        const r = store().running;
        if (!r) return;
        if (!ok || sprintProgress(r, _charsNow(r), Date.now())?.done) await this.finish();
      } finally {
        this._confirming = false;
      }
    },

    // Offene Editoren sofort speichern lassen (EVT.SPRINT_FLUSH) und darauf
    // warten, höchstens FLUSH_TIMEOUT_MS: Notebook- und Bucheditor speichern
    // sonst erst nach 60–120 s, und die Bilanz zählt der Server aus Revisionen.
    async _flushEditors() {
      const detail = { waits: [] };
      window.dispatchEvent?.(new CustomEvent(EVT.SPRINT_FLUSH, { detail }));
      if (!detail.waits.length) return;
      let timer;
      await Promise.race([
        Promise.allSettled(detail.waits),
        new Promise((res) => { timer = setTimeout(res, FLUSH_TIMEOUT_MS); }),
      ]);
      clearTimeout(timer);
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
      // Erst die Editoren speichern lassen, dann zählt der Server.
      s.saving = true;
      try { await this._flushEditors(); } finally { s.saving = false; }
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
          // client_now: Uhrenabgleich am Server (Start/Ende setzt diese Uhr).
          body: JSON.stringify({ ...body, client_now: new Date().toISOString() }),
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json().catch(() => ({}));
        // Der Server zählt die Zeichen (alle Geräte); seine Zahl gilt.
        const chars = Number.isFinite(data?.chars) ? data.chars : null;
        if (s.result && chars != null) {
          s.result = sprintResult({
            seconds: s.result.seconds, plannedSeconds: body.planned_seconds, goalChars: body.goal_chars,
            charsStart: body.chars_start, charsEnd: body.chars_start + chars,
          });
        }
        s.pending = null;
        if (s.result) s.result = { ...s.result, saved: true };
      } catch (e) {
        console.error('[sprint] speichern', e);
        s.error = window.__app.t('sprint.saveError');
      } finally {
        s.saving = false;
      }
    },

    // ── Timer-Rad (Zeitziel) ──
    // Ziehen dreht wie ein Küchenwecker (eine Umdrehung = 60 Minuten, mehrere
    // Umdrehungen bis zur Obergrenze), Mausrad und ±-Knöpfe rasten auf 5er,
    // Pfeiltasten ±1, Bild auf/ab ±5.
    dialMinutes() { return clampSprintMinutes(store().minutes); },
    dialGeo() { return sprintDialGeometry(store().minutes); },
    dialKnob() {
      const a = this.dialGeo().angle;
      return { x: DIAL_C + DIAL_R * Math.sin(a), y: DIAL_C - DIAL_R * Math.cos(a) };
    },
    dialValueText() { return window.__app.tn('sprint.goalTime', this.dialMinutes()); },
    dialNudge(dir) { store().minutes = nudgeSprintMinutes(store().minutes, dir); },
    _setMinutes(m) { store().minutes = clampSprintMinutes(m); },

    _pointerAngle(e, el) {
      const b = el.getBoundingClientRect();
      return Math.atan2(e.clientX - (b.left + b.width / 2), -(e.clientY - (b.top + b.height / 2)));
    },
    dialPointerDown(e) {
      if (e.button != null && e.button !== 0) return;
      const el = e.currentTarget;
      el.setPointerCapture?.(e.pointerId);
      el.focus?.({ preventScroll: true });
      this._drag = { el, angle: this._pointerAngle(e, el), value: this.dialMinutes() };
      e.preventDefault();
    },
    dialPointerMove(e) {
      const d = this._drag;
      if (!d) return;
      const a = this._pointerAngle(e, d.el);
      const raw = d.value + (dialAngleDelta(d.angle, a) / (2 * Math.PI)) * SPRINT_DIAL_MINUTES_PER_TURN;
      // Am Anschlag nicht weiterzählen, sonst muss man erst zurückdrehen.
      d.value = Math.min(SPRINT_MAX_MINUTES, Math.max(1, raw));
      d.angle = a;
      this._setMinutes(d.value);
    },
    dialPointerUp(e) {
      if (!this._drag) return;
      this._drag.el.releasePointerCapture?.(e.pointerId);
      this._drag = null;
    },
    // Eine Mausrad-Raste (Chromium 100 px, Firefox ~50 px) = ein Schritt;
    // Trackpads liefern viele kleine Deltas und sammeln bis zur Schwelle.
    dialWheel(e) {
      const dy = e.deltaMode === 1 ? e.deltaY * WHEEL_STEP_PX : e.deltaY;
      if (Math.sign(dy) !== Math.sign(this._wheelAcc)) this._wheelAcc = 0;
      this._wheelAcc += dy;
      if (Math.abs(this._wheelAcc) < WHEEL_STEP_PX) return;
      this._wheelAcc = 0;
      this.dialNudge(dy < 0 ? 1 : -1);
    },
    dialKey(e) {
      const m = this.dialMinutes();
      const map = {
        ArrowUp: () => this._setMinutes(m + 1), ArrowRight: () => this._setMinutes(m + 1),
        ArrowDown: () => this._setMinutes(m - 1), ArrowLeft: () => this._setMinutes(m - 1),
        PageUp: () => this.dialNudge(1), PageDown: () => this.dialNudge(-1),
        Home: () => this._setMinutes(1), End: () => this._setMinutes(SPRINT_MAX_MINUTES),
      };
      const fn = map[e.key];
      if (!fn) return;
      e.preventDefault();
      fn();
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
