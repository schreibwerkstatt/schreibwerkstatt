// Abgleich des offenen Gesprächs mit anderen Tabs/Geräten — alle fünf Chats
// (Teil von makeChatMethods, docs/live-sync.md).
//
// Auslöser:
//   BOOK_META_CHANGED, Bereich `chat`  Frage gestellt, Session angelegt/gelöscht;
//                                      auch nach Reconnect/Tab-Rückkehr
//   JOB_FINISHED dieses Chat-Typs      Antwort ist da (auch ohne Event-Stream)
// Läuft in der offenen Session ein Job, hängt loadSession den Poller an — ab dann
// kommen Fortschritt und Antwort wie bei einem eigenen Lauf.

import { trackLayout } from '../usage-layout.js';
import { fetchJson } from '../utils.js';
import { EVT } from '../events.js';
import { handleNewChatHotkey } from './chat-new-hotkey.js';
import { chatOrigin as origin, dialogOpen, leaveSplitHandle } from '../app/pane-focus.js';
import { boardChatOpen, boardChatZoomed, setBoardChatZoom } from './board-chat.js';
import { handleOpenChatHotkey, handleLeaveChatKey, handleAsideZoomHotkey } from './chat-open-hotkey.js';
import { takeCardRequest } from '../cards/card-request.js';
import { chatJumpKey } from './chat-jump.js';
import { moveLayout } from '../app/layout-move.js';

const idsOf = (msgs) => (msgs || []).map(m => m.id).join(',');

// deps: { props, gen, shownSession, loadSessions, loadSession, runningInQueue }
export function addChatLive(m, cfg, deps) {
  const { props: p, gen, shownSession, loadSessions, loadSession, runningInQueue } = deps;
  const L = cfg.label;

  // Offenes Gespräch still nachziehen: neu geladen wird nur, wenn der Server
  // andere Nachrichten hat oder ein Lauf hinzugekommen ist. Eingabefeld bleibt.
  const syncShown = m[`_sync${L}Shown`] = async function () {
    const id = shownSession(this);
    // Eigener Lauf (der Poller lädt am Ende selbst), eigenes Senden unterwegs oder
    // eine nicht gesendete Nachricht im Verlauf: nichts überschreiben.
    const untouchable = () => (this[p.loading] && (this[p.runningSessionId] == null || this[p.runningSessionId] === id))
      || (this[p.messages] || []).some(x => x.sendError);
    if (id == null || untouchable()) return;
    const g = gen(this);
    try {
      const data = await fetchJson('/chat/session/' + id);
      if (gen(this) !== g || shownSession(this) !== id || untouchable()) return;
      const changed = idsOf(data.messages) !== idsOf(this[p.messages]);
      if (!changed && !runningInQueue(id)) return;
      await loadSession.call(this, id, { jumpToMsgId: this._hitMsgId || null });
    } catch (e) {
      console.error(`[sync${L}]`, e);
    }
  };

  // Sprung zu einer Antwort (chat-jump.js) abholen. Öffnen der Karte und das Event
  // können beide kommen: der zweite Aufruf wartet auf den ersten, statt daneben das
  // jüngste Gespräch zu laden. → true, wenn ein Gespräch dasteht.
  const jumpKey = chatJumpKey(cfg.activeJobType);
  const IN_FLIGHT = `_${L}JumpInFlight`;
  const takeJump = m[`_take${L}Jump`] = function () {
    if (this[IN_FLIGHT]) return this[IN_FLIGHT];
    const r = takeCardRequest(jumpKey);
    if (!r) return Promise.resolve(false);
    this[IN_FLIGHT] = Promise.all([
      loadSessions.call(this), loadSession.call(this, r.sessionId, { jumpToMsgId: r.messageId }),
    ]).then(() => shownSession(this) === r.sessionId).finally(() => { this[IN_FLIGHT] = null; });
    return this[IN_FLIGHT];
  };

  const cardReady = (ctx) => !!window.__app?.[cfg.cardFlag] && cfg.canOpen(ctx);
  const visible = (ctx) => cardReady(ctx) && (!cfg.board || boardChatOpen(cfg.board));

  // Von der Karte in init() aufgerufen, `signal` aus setupCardLifecycle.
  m[`_bind${L}Live`] = function (signal) {
    window.addEventListener(EVT.BOOK_META_CHANGED, (e) => {
      if (!e.detail?.kinds?.includes('chat') || !visible(this)) return;
      loadSessions.call(this);
      syncShown.call(this);
    }, { signal });
    window.addEventListener(EVT.JOB_FINISHED, (e) => {
      if (e.detail?.type !== cfg.activeJobType || !visible(this)) return;
      loadSessions.call(this);
      if (String(e.detail.dedupId) === String(shownSession(this))) syncShown.call(this);
    }, { signal });
    window.addEventListener(EVT.CARD_REQUEST, (e) => {
      if (e.detail?.key !== jumpKey || !cardReady(this)) return;
      // Panel zu: Aufklappen holt den Sprung über onVisible ab.
      if (cfg.board && !boardChatOpen(cfg.board)) this[`toggle${L}`]();
      else takeJump.call(this);
    }, { signal });
    const input = () => this.$root?.querySelector(cfg.inputSelector || '.chat-input');
    // ⌘/Strg+Shift+1 für die Panels neben einer Werkstatt; Abschnitts- und
    // Buch-Chat öffnet der Root (chat-open-hotkey.js).
    if (cfg.board) {
      window.addEventListener('keydown', (e) => {
        if (!cardReady(this) || dialogOpen()) return;
        const isOpen = () => boardChatOpen(cfg.board);
        const toggle = () => this[`toggle${L}`]();
        handleOpenChatHotkey(e, { isOpen, toggle, input, origin });
        handleLeaveChatKey(e, { isOpen, input, origin });
        handleAsideZoomHotkey(e, { isOpen, toggle, zoom: (v) => {
          moveLayout(() => {
            setBoardChatZoom(cfg.board, v);
            if (!boardChatZoomed(cfg.board)) return;
            leaveSplitHandle();
            trackLayout('zoom', cfg.activeJobType.replace('-chat', ''));
          });
        } });
      }, { signal });
    }
    // ⌘/Strg+Shift+O; ein offener Dialog (Palette, Rückfrage) liegt darüber.
    window.addEventListener('keydown', (e) => {
      if (!visible(this) || dialogOpen()) return;
      handleNewChatHotkey(e, {
        input,
        busy: () => !!this[p.loading],
        start: () => this[`startNew${L}Session`](),
      });
    }, { signal });
  };
}
