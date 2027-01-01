// Adapter-Methoden aus makeChatMethods (chat-base.js) für die geteilten
// Chat-Fragmente — alle fünf Chats:
//   <l>SessionList()   → chat-session-list.html
//   <l>SendButton()    → chat-send-btn.html (Senden / Stopp / belegt)
//   open<L>Question() / retryOpen<L>Question() → «Erneut fragen»
//   <l>EmptyState()    → chat-empty.html (leeres Gespräch: Erklärung + Beispielfragen)
// `m` ist das Methoden-Objekt des Chats; die Adapter rufen dessen Methoden
// (is<L>SessionRunning, send<L>Message, cancel<L>Run, …) zur Laufzeit.

export function addChatAdapters(m, cfg) {
  const p = cfg.props;
  const L = cfg.label;
  // Adapter für das Fragment chat-session-list.html: `chatHistorySearch('page', chatSessionList())`.
  m[`${L[0].toLowerCase()}${L.slice(1)}SessionList`] = function () {
    const call = (name) => (id) => m[name].call(this, id);
    return { sessions: () => this[p.sessions], activeId: () => this[p.sessionId],
      running: call(`is${L}SessionActive`), deleteDisabled: call(`is${L}SessionRunning`),
      load: call(`load${L}Session`), remove: call(`delete${L}Session`), untitledKey: cfg.untitledKey || 'chat.previewEmpty' };
  };
  // Letzte Frage des Gesprächs ohne Antwort (Lauf gescheitert oder abgebrochen)
  // — dann bietet die Karte «Erneut fragen» an. null, solange etwas läuft.
  m[`open${L}Question`] = function () {
    const msgs = this[p.messages];
    const last = msgs[msgs.length - 1];
    if (this[p.loading] || !last || last.role !== 'user' || !last.id || last.sendError) return null;
    return m[`is${L}SessionActive`].call(this, this[p.sessionId]) ? null : last;
  };
  // Schickt die offene Frage noch einmal ab; ein angefangener Entwurf im
  // Eingabefeld bleibt stehen. Verbraucht `send<L>Message` die Frage nicht
  // (früher Abbruch), kommt sie in die Liste zurück.
  m[`retryOpen${L}Question`] = async function () {
    const q = m[`open${L}Question`].call(this);
    if (!q) return;
    const draft = this[p.input];
    const sessionId = this[p.sessionId];
    this[p.messages].splice(this[p.messages].length - 1, 1);
    this[p.input] = q.content;
    try {
      await this[`send${L}Message`]({ retryOf: q.id, clientMsgId: q._clientMsgId });
    } finally {
      // Ein Nachladen während des Sendens kann die Frage schon wieder gebracht
      // haben, und ein gescheitertes Senden hinterlässt seinen Platzhalter.
      if (this[p.input] === q.content && this[p.sessionId] === sessionId) {
        // Dessen Kennung bleibt an der Frage: der Server erkennt daran ein
        // Senden, das doch angekommen war.
        const stub = this[p.messages].find(x => x.sendError && x.content === q.content);
        if (stub) q._clientMsgId = stub.clientMsgId;
        const rest = this[p.messages].filter(x => x.id !== q.id && !(x.sendError && x.content === q.content));
        this[p.messages] = [...rest, q];
      }
      if (this[p.sessionId] === sessionId) this[p.input] = draft;
    }
  };
  // Adapter für das Fragment chat-empty.html: `x-data="{ chatEmpty: <l>EmptyState() }"`
  // um die Include-Stelle im Verlauf. `cfg.emptyText(ctx)` liefert `[key, params]`
  // der Erklärung, `cfg.starters` die Basis-Keys der Beispielfragen: `<key>` ist
  // der gesendete Auftrag, `<key>Label` die Knopf-Beschriftung. Ein Klick sendet
  // sofort (send<L>Text, chat-base.js), ein Entwurf im Eingabefeld bleibt stehen.
  m[`${L[0].toLowerCase()}${L.slice(1)}EmptyState`] = function () {
    const t = (...a) => window.__app.t(...a);
    return {
      show: () => this[p.messages].length === 0 && !this[p.loading],
      text: () => t(...cfg.emptyText(this)),
      starters: () => cfg.starters || [],
      busy: () => !!this[p.loading] || m[`is${L}SessionActive`].call(this, this[p.sessionId]),
      ask: (key) => (this[p.loading] ? null : this[`send${L}Text`](t(key))),
    };
  };
  // Adapter für das Fragment chat-send-btn.html: `x-data="{ sendBtn: chatSendButton() }"`
  // an der `.chat-input-row`. Ein Knopf, vier Zustände (wie ChatGPT/Claude):
  //   'stop' — die offene Session läuft und die Karte pollt den Job → Klick bricht ab;
  //   'nachtrag' — wie 'stop', aber im Eingabefeld steht Text → Klick schickt ihn als
  //            Nachtrag (der Lauf wird ersetzt, beide Fragen werden beantwortet);
  //   'busy' — Job läuft woanders (andere Session dieser Karte, anderer Tab,
  //            Warteschlange) oder Senden ist noch nicht beim Job angekommen → Spinner, gesperrt;
  //   'send' — Pfeil, gesperrt bei leerem Eingabefeld.
  m[`${L[0].toLowerCase()}${L.slice(1)}SendButton`] = function () {
    const mode = () => {
      const sid = this[p.sessionId];
      if (m[`is${L}SessionRunning`].call(this, sid)) return String(this[p.input] || '').trim() ? 'nachtrag' : 'stop';
      if (this[p.loading] || m[`is${L}SessionActive`].call(this, sid)) return 'busy';
      return 'send';
    };
    return {
      mode,
      disabled: () => {
        const md = mode();
        return md === 'busy' || (md === 'send' && !String(this[p.input] || '').trim());
      },
      click: () => (mode() === 'stop' ? this[`cancel${L}Run`]() : this[`send${L}Message`]()),
      // Eingabefeld: während des eigenen Laufs frei (Nachtrag tippen), gesperrt
      // nur bei 'busy' (Lauf anderswo, Senden noch unterwegs).
      inputDisabled: () => mode() === 'busy',
      // Tooltip/Name je Zustand (i18n-Key); 'busy' und 'send' tragen keinen Tipp.
      labelKey: () => ({ stop: 'chat.cancelRun', nachtrag: 'chat.sendNachtrag' })[mode()] || 'chat.send',
      tipKey: () => ({ stop: 'chat.cancelRunTip', nachtrag: 'chat.sendNachtragTip' })[mode()] || null,
    };
  };
}
