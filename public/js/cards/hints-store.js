// Alpine.store('hints') — einmalige Feature-Tipps (`.feature-tip`, DESIGN.md
// „Feature-Tipp"): Ideen-Board → Ideen-Chat, Buchorganizer → Buch-Chat,
// Übersicht → «Nächste Schritte». Weggeklickt wird serverseitig pro User
// (app_users.onboarding_state.hints über PATCH /me/onboarding { dismissHint }),
// damit ein Tipp auf jedem Gerät weg bleibt. Dazu, was der User schon nutzt
// (`used` derselben Antwort, in der Sitzung nachgeführt): ein Tipp für eine
// Funktion, die er kennt, entfällt.
//
// Geladen zusammen mit dem Welcome-Banner (app-onboarding.js#_loadOnboardingWelcome,
// eine Anfrage). Bis dahin ist kein Tipp offen — sonst blitzte ein schon
// weggeklickter Tipp beim Start kurz auf.

export function registerHintsStore() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.store('hints', {
    loaded: false,
    dismissed: {},
    usedCards: {},   // Feature-Key → true (je geöffnet)
    usedChats: {},   // `${kind}:${bookId}` → true (Gespräch mit Nachrichten)

    setDismissed(keys) {
      const next = {};
      for (const k of Array.isArray(keys) ? keys : []) next[k] = true;
      this.dismissed = next;
      this.loaded = true;
    },

    // Zusammenführen statt ersetzen: beim Start kann schon eine Karte offen sein.
    setUsed(used) {
      for (const k of used?.cards || []) this.markCardUsed(k);
      for (const [kind, ids] of Object.entries(used?.chats || {})) for (const id of ids) this.markChatUsed(kind, id);
    },
    markCardUsed(key) {
      if (!this.usedCards[key]) this.usedCards = { ...this.usedCards, [key]: true };
    },
    markChatUsed(kind, bookId) {
      const key = `${kind}:${bookId}`;
      if (!this.usedChats[key]) this.usedChats = { ...this.usedChats, [key]: true };
    },
    cardUsed(key) { return !!this.usedCards[key]; },
    /** Eigenes Gespräch dieser Art — im Buch, ohne `bookId` in irgendeinem. */
    chatUsed(kind, bookId = null) {
      if (bookId != null) return !!this.usedChats[`${kind}:${bookId}`];
      return Object.keys(this.usedChats).some(k => k.startsWith(`${kind}:`));
    },

    isOpen(key) {
      return this.loaded && !this.dismissed[key];
    },

    async dismiss(key) {
      this.dismissed = { ...this.dismissed, [key]: true };
      try {
        await fetch('/me/onboarding', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dismissHint: key }),
        });
      } catch { /* non-fatal — lokal bleibt der Tipp weg */ }
    },
  });
}

/** `onSessionsChanged`-Hook eines Buch-weiten Chats (chat/chat-base.js): sein
 *  Buch als genutzt vermerken, sobald ein Gespräch mit Nachrichten da ist. */
export function noteChatUsed(kind, sessionsProp) {
  return function () {
    const bookId = this[sessionsProp]?.[0]?.book_id;
    if (bookId != null) window.Alpine?.store('hints')?.markChatUsed(kind, bookId);
  };
}
