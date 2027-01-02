// Alpine.data('chatHistorySearch') — «Frühere Gespräche» aller fünf Chats: die
// Liste in Schritten (list-window.js) und die Suche im eigenen Verlauf.
// `chatHistorySearch('page'|'book'|'research'|'plot'|'ideen', <label>SessionList())`,
// Markup: partials/chat-history.html.
// Server: GET /chat/search/:book_id (Wortlaut + Bedeutung, docs/chats.md#suche-im-verlauf).
//
// Ein Klick lädt das Gespräch über die Lade-Methode der umgebenden Karte
// (`load<Label>Session` aus makeChatMethods, Scope-Merge) und springt zur
// gefundenen Nachricht (chat-base.js, `jumpToMsgId`). Liegt ein Abschnitts-Treffer
// auf einem anderen Abschnitt, wird erst dorthin navigiert: der Seitenwechsel
// schliesst den Abschnitts-Chat, das Gespräch wird darum vor dem Wieder-Öffnen
// geladen — das Öffnen lädt dann nicht mehr das neueste Gespräch.
//
// Während der Suche steht das Layout still: die Verlaufs-Sektion behält ihre Höhe
// (`_holdHistHeight`), bis zur ersten Antwort steht ein Skelett an der Stelle der
// Liste, danach bleiben die alten Treffer gedimmt stehen, bis die neuen da sind.
// Why: die Liste verschwindet mit dem ersten Zeichen; ohne gehaltene Höhe fiele
// die Sektion zusammen, und Suchfeld bzw. Seite sprängen weg und wieder zurück.
// State-Namen mit `hist`-Präfix: sie teilen sich den Scope mit der Karte.

import { fetchJson } from '../utils.js';
import { tFetchError } from '../i18n.js';
import { listWindowState, listWindowMethods } from '../list-window.js';
import { scrollMotion } from '../utils/glide.js';

const MIN_CHARS = 2;
// Chat-Art → Lade-Methode der Karte (makeChatMethods: `load${label}Session`).
const LOAD_METHOD = {
  page: 'loadChatSession', book: 'loadBookChatSession', research: 'loadResearchChatSession',
  plot: 'loadPlotChatSession', ideen: 'loadIdeenChatSession',
};
const DEBOUNCE_MS = 350;
const PAGE = 5; // Gespräche je Schritt

export function registerChatHistorySearch() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('chatHistorySearch', (kind, sessionList) => ({
    sessionList,
    ...listWindowState(PAGE),
    ...listWindowMethods,
    histKind: LOAD_METHOD[kind] ? kind : 'page',
    histQuery: '',
    // Suche läuft/steht statt der Gesprächsliste. Gesetzt in onHistInput, NACH dem
    // Messen der Sektionshöhe — ein Getter auf histQuery blendete die Liste vorher aus.
    histActive: false,
    // Abschnitts-Chat: nur dieser Abschnitt ('page') oder alle Abschnitte ('book').
    histScope: 'page',
    histHits: [],
    histLoading: false,
    histNote: '',
    histError: '',
    _histGen: 0,
    _histTimer: null,
    _histEl: null,
    _histHidden: null,

    init() {
      this._histEl = this.$el;
      // Chat geschlossen: beim nächsten Öffnen steht die Liste wieder am Anfang, ohne alte Suche.
      const card = this.$el.closest('.card--chat');
      if (!card || typeof ResizeObserver === 'undefined') return;
      this._histHidden = new ResizeObserver(() => {
        if (card.getClientRects().length) return;
        Object.assign(this, listWindowState(PAGE));
        this.clearHistSearch();
      });
      this._histHidden.observe(card);
    },

    // Gewählt: eine Leiste scrollt als Ganzes, das Gespräch steht über der Liste.
    _showConversation() {
      this._histEl?.closest('.card--chat')?.scrollTo({ top: 0 });
    },
    openHistSession(id) {
      this._showConversation();
      return this.sessionList.load(id);
    },

    destroy() { clearTimeout(this._histTimer); this._histHidden?.disconnect(); },

    onHistInput() {
      clearTimeout(this._histTimer);
      if (this.histQuery.trim().length < MIN_CHARS) { this.clearHistSearch(false); return; }
      this._holdHistHeight();
      this.histActive = true;
      this._histGen++; // Antwort auf den vorigen Suchtext nicht mehr einblenden
      this.histLoading = true;
      this.histError = '';
      this._histTimer = setTimeout(() => this.runHistSearch(), DEBOUNCE_MS);
    },

    _holdHistHeight() {
      const el = this._histEl;
      if (this.histActive || !el) return;
      el.style.setProperty('--hist-hold-h', `${el.getBoundingClientRect().height}px`);
      el.classList.add('chat-hist-active');
    },

    // Erst lösen, wenn die Liste wieder steht: `x-show` blendet sie im nächsten
    // Frame ein, davor wäre die Sektion kurz leer.
    _releaseHistHeight() {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!this.histActive) this._histEl?.classList.remove('chat-hist-active');
      }));
    },

    // Liegt der erste Treffer ausserhalb des Bildes (Sektion am unteren Rand), die
    // Sektion knapp hereinholen; sonst bewegt sich nichts.
    _revealHistHits() {
      const r = this._histEl?.querySelector('.chat-hist-hit')?.getBoundingClientRect();
      if (r && r.bottom > window.innerHeight) this._histEl.scrollIntoView({ block: 'nearest', behavior: scrollMotion() });
    },

    setHistScope(scope) {
      if (this.histScope === scope) return;
      this.histScope = scope;
      if (this.histActive) this.runHistSearch();
    },

    clearHistSearch(resetQuery = true) {
      clearTimeout(this._histTimer);
      this._histGen++;
      if (resetQuery) this.histQuery = '';
      if (this.histActive) { this.histActive = false; this._releaseHistHeight(); }
      this.histHits = [];
      this.histLoading = false;
      this.histNote = '';
      this.histError = '';
    },

    async runHistSearch() {
      clearTimeout(this._histTimer); // Enter vor Ablauf der Wartezeit: nicht doppelt suchen
      const root = window.__app;
      const bookId = window.Alpine.store('nav').selectedBookId;
      const q = this.histQuery.trim();
      if (!bookId || q.length < MIN_CHARS) { this.histLoading = false; return; }
      const params = new URLSearchParams({ q, kind: this.histKind });
      if (this.histKind === 'page' && this.histScope === 'page') {
        if (!root.currentPage) { this.histLoading = false; return; }
        params.set('page_id', root.currentPage.id);
      }
      const g = ++this._histGen;
      this.histLoading = true;
      this.histError = '';
      try {
        const data = await fetchJson(`/chat/search/${bookId}?${params}`);
        if (g !== this._histGen) return;
        this.histHits = data.hits || [];
        this.$nextTick(() => requestAnimationFrame(() => this._revealHistHits()));
        this.histNote = data.semanticError
          ? root.t('chat.historySearch.semanticUnavailable')
          : (data.indexing ? root.tn('chat.historySearch.indexing', data.pending) : '');
      } catch (e) {
        if (g !== this._histGen) return;
        this.histHits = [];
        this.histError = root.t('common.errorColon') + tFetchError(e);
      } finally {
        if (g === this._histGen) this.histLoading = false;
      }
    },

    histHitTip(hit) {
      return window.__app.t(`chat.historySearch.match.${hit.match}`);
    },

    async openHistHit(hit) {
      this._showConversation();
      const opts = { jumpToMsgId: hit.message_id };
      if (this.histKind !== 'page') return this[LOAD_METHOD[this.histKind]](hit.session_id, opts);
      const root = window.__app;
      if (String(root.currentPage?.id) === String(hit.page_id)) return this.loadChatSession(hit.session_id, opts);
      await root.gotoPageById(hit.page_id);
      if (String(root.currentPage?.id) !== String(hit.page_id)) return; // Wechsel abgelehnt
      await this.loadChatSession(hit.session_id, opts);
      if (!root.showChatCard) await root.toggleChatCard();
    },
  }));
}
