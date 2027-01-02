// Feature-Usage-Tracking am Root.
// Erfasst Karten-Öffnungen via $watch auf den Show-Flags (rising edge), POSTet
// pro User an /usage/track (der Server schreibt daraus auch `card.open`).
// Dazu Sitzungsstart und Editor-Sitzungen als Nutzungs-Events
// (trackUsageEvent, docs/usage-events.md). Lädt /usage/recent beim Login; die
// Liste wird ausschliesslich von der Command-Palette gelesen (Section „Zuletzt",
// Recency-Bonus der Treffer). Hero-Trigger ruft openPalette().

import { FEATURES, CARD_ONLY_USAGE, featureByKey } from './cards/feature-registry.js';
import { fetchJson } from './utils.js';
import { loadToken } from './cards/book-guard.js';
import { EVT } from './events.js';
import { trackUsageEvent, flushUsageEventQueue } from './usage-event.js';
import { onReconnect } from './app/boot/reachability.js';
import { installUsageSourceTracking, takeGestureSource } from './usage-source.js';
import { boardChatOpen } from './chat/board-chat.js';
import { visibleClock, visibleSecSince, setPanelOpen, closeAllPanels, setPageView, setPageEditing } from './usage-sessions.js';

// Einmal-Quelle fuer den naechsten /usage/track-Call einer Karte. Die Palette
// markiert vor dem Toggle; gezaehlt wird weiterhin nur vom Show-Flag-Watch,
// der die Quelle verbraucht. Modul-lokal statt Root-State: rein transient,
// nichts rendert davon.
let _pendingUsageSource = null;
export function markNextUsageSource(key, source) {
  _pendingUsageSource = { key, source };
}

// Sender und Sitzungs-Buchhaltung liegen in eigenen Modulen (usage-event.js,
// usage-sessions.js), damit Unterkarten sie ohne die Karten-Registry laden.
export { trackUsageEvent };

// Vorschlag aus einem der fuenf Chats uebernommen/verworfen/wieder geoeffnet/
// rueckgaengig gemacht, mit bearbeitetem Text uebernommen (`edited`, zusaetzlich zu
// `applied`) oder beim Uebernehmen gescheitert (`failed`, Grund in `extra.reason`).
// `chat`: page|book|research|plot|ideen; `kind`: Vorschlagstyp
// (korrektur, idee_create, beat_update, note …); `count` > 1 bei «alle».
export function trackChatProposal(chat, action, kind, count = 1, extra = {}) {
  if (count > 0) trackUsageEvent('chat.proposal', { chat, action, kind: kind || undefined, count, ...extra });
}

function _viewportClass() {
  const w = window.innerWidth || 0;
  return w < 640 ? 'mobile' : (w < 1024 ? 'tablet' : 'desktop');
}

// Laufende Editor-Sitzung (welcher der drei Editoren, seit wann) und offene
// Karten (Feature-Key → Start auf der sichtbaren Uhr). Modul-lokal: rein
// transient, nichts rendert davon.
let _editorSession = null;
const _openCards = new Map();

// Chats neben einer Werkstatt: Flag der Karte, Board (chat/board-chat.js), Werkzeug.
const BOARD_CHATS = [
  ['showPlotCard', 'plot', 'plot-chat'],
  ['showIdeenBoardCard', 'ideen', 'ideen-chat'],
  ['showRechercheCard', 'recherche', 'research-chat'],
];
// Name eines Paars samt seinen zwei Leisten; die Reihenfolge oben/unten zählt nicht.
const pairKey = (kind, slots) => `${kind}:${[...slots].sort().join('.')}`;

// Länge der Recency-Liste (Deckel von GET /usage/recent).
export const RECENT_FEATURES_MAX = 20;

export const featuresUsageMethods = {
  // Wird in init() aufgerufen, sobald Alpine $watch bereitsteht.
  setupFeatureUsageWatchers() {
    if (this._featureUsageWatchersInstalled) return;
    this._featureUsageWatchersInstalled = true;
    // Quelle jeder Karten-Öffnung aus der letzten Geste (usage-source.js).
    installUsageSourceTracking();

    // Palette-Karten (FEATURES) plus Karten ohne Palette-Eintrag (Avatar-Menu,
    // Seitenbaum, Admin): letztere zaehlen in der Messung, nicht in der Recency-Liste.
    const tracked = [
      ...FEATURES.map(f => ({ key: f.key, flag: f.flag, cardOnly: false })),
      ...CARD_ONLY_USAGE.map(c => ({ key: c.key, flag: c.flag, cardOnly: true })),
    ];
    for (const { key, flag, cardOnly } of tracked) {
      // $watch liefert (newVal, oldVal) — false→true ist Öffnen.
      // true→false schliesst die Sitzung mit sichtbarer Dauer (`card.close`).
      this.$watch(flag, (val, old) => {
        if (val && !old) {
          this._trackFeatureUsage(key, { cardOnly });
          _openCards.set(key, { since: visibleClock(), bookId: this.$store.nav?.selectedBookId || null });
        } else if (!val && old) {
          this._closeCardSession(key);
        }
      });
    }

    trackUsageEvent('session.start', {
      surface: window.matchMedia?.('(display-mode: standalone)')?.matches ? 'pwa' : 'browser',
      viewport: _viewportClass(),
      winW: window.innerWidth, winH: window.innerHeight,
      screenW: window.screen?.width, screenH: window.screen?.height,
      locale: this.$store.shell?.uiLocale,
    }, null);
    this._setupEditorSessionTracking();
    this._setupPageViewTracking();
    this._setupPanelTracking();
    // Offline gepufferte Events nachsenden, sobald Netz bzw. Server wieder da
    // sind (usage-event.js); den Puffer vom letzten Mal schickt app-init.js
    // nach dem Config-Load, wenn das Konto feststeht.
    onReconnect(() => flushUsageEventQueue());
    // Tab zu / App in den Hintergrund (iOS beendet dort ohne weiteres Signal):
    // offene Karten abschliessen. Nach Rückkehr aus dem bfcache neu beginnen.
    window.addEventListener('pagehide', () => {
      for (const key of [..._openCards.keys()]) this._closeCardSession(key);
    });
    window.addEventListener('pageshow', (e) => {
      if (!e.persisted) return;
      for (const f of [...FEATURES, ...CARD_ONLY_USAGE]) {
        if (this[f.flag] && !_openCards.has(f.key)) _openCards.set(f.key, { since: visibleClock(), bookId: this.$store.nav?.selectedBookId || null });
      }
    });
  },

  _closeCardSession(key) {
    const cur = _openCards.get(key);
    if (!cur) return;
    _openCards.delete(key);
    trackUsageEvent('card.close', { feature: key, durationSec: visibleSecSince(cur.since) }, cur.bookId);
  },

  // Abschnitts-Besuche (`page.view`, usage-sessions.js): offener Abschnitt der
  // Einzelansicht (Lese-/Edit-/Fokusmodus). Der Bucheditor zeigt einen Strom
  // statt eines Abschnitts — solange er offen ist, läuft kein Besuch.
  _setupPageViewTracking() {
    const current = () => (this.showBookEditorCard ? null : (this.currentPage?.id ?? null));
    const sync = () => setPageView(current(), { bookId: this.$store.nav?.selectedBookId || null, editing: !!this.editMode });
    this.$watch(current, sync);
    this.$watch(() => !!this.editMode, (on) => setPageEditing(on));
    window.addEventListener('pagehide', () => setPageView(null));
    window.addEventListener('pageshow', (e) => { if (e.persisted) sync(); });
    sync();
  },

  // Werkzeuge der Leiste neben dem Editor, Befundliste und Kommentarleiste
  // (`panel.open`/`panel.close`). Suchen/Ersetzen und Revisionsansicht halten
  // ihren Offen-Zustand in Unterkarten und melden selbst (setPanelOpen).
  _rootPanels() {
    // Sichtbarkeit, nicht Belegung: `asideSlot` bleibt stehen, während die
    // Leiste mit ihrer Wirtskarte ausgeblendet ist (app-root-getters.js).
    const open = [];
    if (this.editorAsideOpen) {
      open.push(...[this.asideSlot, this.asideSecond].filter(s => s && s !== this.asideBehindAblage));
    }
    if (this.kapitelAsideOpen) open.push('ideen-chapter');
    for (const [flag, board, panel] of BOARD_CHATS) if (this[flag] && boardChatOpen(board)) open.push(panel);
    const dock = this.ablageDock();
    if (open.length > 1) open.push(pairKey('pair', open));
    // Neben dem Notebook-Editor steht die Ablage auch allein in der Spalte: kein Paar.
    else if (open.length && dock && dock !== 'top') open.push(pairKey('pair-ablage', ['ablage', open[0]]));
    if (dock) open.push('ablage');
    if (this.showEditorCard && this.checkDone) open.push('lektorat');
    if (this.showEditorCard && this.pageCommentRailOpen && !this.commentsTucked) open.push('comments');
    return open;
  },

  _setupPanelTracking() {
    let prev = [];
    const sync = () => {
      const next = this._rootPanels();
      const editor = this._activeEditor() === 'focus' ? 'focus' : (this.showBookEditorCard ? 'book'
        : (this.showEditorCard || this.showKapitelReviewCard ? 'notebook' : null));
      for (const p of prev) if (!next.includes(p)) setPanelOpen(p, false);
      for (const p of next) setPanelOpen(p, true, editor);
      prev = next;
    };
    this.$watch(() => this._rootPanels().join(','), sync);
    window.addEventListener('pagehide', () => { closeAllPanels(); prev = []; });
    window.addEventListener('pageshow', (e) => { if (e.persisted) sync(); });
    sync();
  },

  // Welcher der drei Editoren gerade offen ist. Bucheditor vor Fokus vor Notebook:
  // der Fokusmodus laeuft innerhalb des Notebook-Edit-Modus (editMode bleibt an),
  // gezaehlt wird aber nur die innerste Flaeche.
  _activeEditor() {
    if (this.showBookEditorCard) return 'book';
    if (this.focusActive) return 'focus';
    if (this.editMode) return 'notebook';
    return null;
  },

  // Eine Sitzung je Editor: `editor.open` beim Betreten, `editor.close` mit
  // Dauer beim Verlassen oder Wechsel. Ein einziger Watch auf die abgeleitete
  // Flaeche statt Hooks in den drei Editoren — deren Ein-/Ausgaenge sind
  // mehrere (Teardown, Seitenwechsel, Fokus-Exit setzt editMode direkt).
  _setupEditorSessionTracking() {
    const switchTo = (next) => {
      if (_editorSession && _editorSession.editor !== next) {
        // Sichtbare Zeit (usage-sessions.js): ein Tab im Hintergrund zählt nicht.
        const durationSec = visibleSecSince(_editorSession.since);
        trackUsageEvent('editor.close', { editor: _editorSession.editor, durationSec }, _editorSession.bookId);
        _editorSession = null;
      }
      if (next && !_editorSession) {
        const bookId = this.$store.nav?.selectedBookId || null;
        _editorSession = { editor: next, since: visibleClock(), bookId };
        trackUsageEvent('editor.open', { editor: next }, bookId);
      }
    };
    this.$watch(() => this._activeEditor(), switchTo);
    // Tab zu / App in den Hintergrund (iOS beendet dort ohne weiteres Signal):
    // Sitzung abschliessen, beim Zurueckkehren neu beginnen.
    window.addEventListener('pagehide', () => switchTo(null));
    window.addEventListener('pageshow', (e) => { if (e.persisted) switchTo(this._activeEditor()); });
  },

  async _trackFeatureUsage(key, { cardOnly = false } = {}) {
    // Quelle: die Markierung der Palette, wenn sie zu genau dieser Oeffnung
    // gehoert, sonst die letzte Geste (Seitenbaum, Kopfzeile, Kuerzel …) bzw.
    // 'auto' ohne Geste kurz davor (usage-source.js). Die Geste wird in jedem
    // Fall verbraucht.
    const pending = _pendingUsageSource;
    _pendingUsageSource = null;
    const gesture = takeGestureSource();
    const source = pending?.key === key ? pending.source : gesture;
    try {
      await fetch('/usage/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, source, book_id: this.$store.nav.selectedBookId || null }),
        credentials: 'same-origin',
      });
    } catch (e) {
      // Tracking ist Best-Effort, niemals UI blockieren.
    }
    // Liste lokal sofort umsortieren (kein Roundtrip nötig). Karten ohne
    // Palette-Eintrag gehoeren nicht in die «Zuletzt»-Liste.
    if (!cardOnly) this._bumpRecentFeatureKey(key);
  },

  // Custom-Event an die Reichweitenmessung (Plausible). No-op, solange Analytics
  // aus ist — dann existiert window.plausible gar nicht.
  //
  // Properties sind Dimensionen, keine Messwerte: Plausible zaehlt Ereignisse und
  // aggregiert keine Zahlen. Dauer, Tokenverbrauch und Karten-Oeffnungen liegen
  // first-party in page_stats bzw. /usage/track und in der Admin-Usage-Karte —
  // sie hier zu spiegeln erzeugte nur eine zweite Wahrheit.
  trackAnalytics(event, props = null) {
    try { window.plausible?.(event, props ? { props } : undefined); }
    catch (e) { /* Tracking ist Best-Effort, niemals UI blockieren. */ }
  },

  // Audit-Event an /me/event POSTen. Server loggt unter Allowlist
  // (siehe routes/usersettings.js#AUDIT_EVENTS). Best-Effort, niemals throwen.
  logAuditEvent(event, meta = null) {
    try {
      fetch('/me/event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event, meta }),
        credentials: 'same-origin',
      }).catch(() => {});
    } catch (e) { /* swallow */ }
  },

  _bumpRecentFeatureKey(key) {
    this.$store.hints?.markCardUsed(key); // Feature-Tipps für schon Genutztes entfallen
    const cur = Array.isArray(this.recentFeatureKeys) ? this.recentFeatureKeys.slice() : [];
    const idx = cur.indexOf(key);
    if (idx !== -1) cur.splice(idx, 1);
    cur.unshift(key);
    this.recentFeatureKeys = cur.slice(0, RECENT_FEATURES_MAX);
  },

  // Die zuletzt genutzten Karten, jüngste zuerst — nur getrackte, ohne Defaults.
  // Bewusst mehr als die drei der «Zuletzt»-Sektion: die Palette filtert erst
  // nach Buchtyp/Rolle (palette-sections.js#recentFeatures) und füllt dann mit
  // DEFAULT_RECENT_KEYS auf, und die Rangfolge gibt Suchtreffern einen
  // Recency-Bonus (#recencyBonus).
  async loadRecentFeatures() {
    try {
      const rows = await fetchJson(`/usage/recent?limit=${RECENT_FEATURES_MAX}`);
      this.recentFeatureKeys = (Array.isArray(rows) ? rows : [])
        .map(r => r.feature_key)
        .filter(k => featureByKey(k))
        .slice(0, RECENT_FEATURES_MAX);
    } catch (e) {
      this.recentFeatureKeys = [];
    }
  },

  // Letzte N Seiten des aktuellen Buchs (Command-Palette „Zuletzt"-Sektion).
  // Wird bei Buch-Wechsel + nach Tracking-Bumps neu geladen.
  async loadRecentPages(bookId) {
    if (!bookId) { this.recentPageIds = []; return; }
    const isCurrent = loadToken(this, '_recentPagesSeq', bookId);
    try {
      const rows = await fetchJson(`/usage/page/recent?book_id=${encodeURIComponent(bookId)}&limit=5`);
      if (!isCurrent()) return;
      this.recentPageIds = (Array.isArray(rows) ? rows : [])
        .map(r => r.page_id)
        .filter(Number.isFinite);
    } catch (e) {
      if (isCurrent()) this.recentPageIds = [];
    }
  },

  // Best-Effort-Tracking. Aufgerufen aus selectPage(). Lokale Liste wird
  // sofort umsortiert, damit Palette ohne Roundtrip aktuell ist.
  _trackPageUsage(pageId, bookId) {
    if (!pageId || !bookId) return;
    try {
      fetch('/usage/page/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ page_id: pageId, book_id: bookId }),
        credentials: 'same-origin',
      }).catch(() => {});
    } catch {}
    const cur = Array.isArray(this.recentPageIds) ? this.recentPageIds.slice() : [];
    const idx = cur.indexOf(pageId);
    if (idx !== -1) cur.splice(idx, 1);
    cur.unshift(pageId);
    this.recentPageIds = cur.slice(0, 5);
  },

  openPalette() {
    window.dispatchEvent(new CustomEvent(EVT.PALETTE_OPEN));
  },
};
