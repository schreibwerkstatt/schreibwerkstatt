// Vorbelegte Frage an den Recherche-Chat (public/js/chat/research-chat-ask.js):
// sie gehört zu dem Buch, das beim Fragen offen war.
import test from 'node:test';
import assert from 'node:assert/strict';

const listeners = {};
let selectedBookId = 7;
globalThis.window = {
  addEventListener: (n, fn) => { listeners[n] = fn; },
  dispatchEvent: () => true,
  __app: { showRechercheCard: true },
  Alpine: { store: (name) => (name === 'nav' ? { selectedBookId } : { researchChatEnabled: true }) },
};
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const { installResearchChatAskBridge, takePendingResearchAsk, RESEARCH_CHAT_ASK } = await import('../../public/js/chat/research-chat-ask.js');
installResearchChatAskBridge();

test('Frage wird für das offene Buch abgeholt, einmalig', () => {
  listeners[RESEARCH_CHAT_ASK]({ detail: { question: 'Wann fuhr der erste Zug?' } });
  assert.equal(takePendingResearchAsk(7)?.question, 'Wann fuhr der erste Zug?');
  assert.equal(takePendingResearchAsk(7), null);
});

test('Buch gewechselt, bevor die Karte die Frage abholt → verfällt', () => {
  listeners[RESEARCH_CHAT_ASK]({ detail: { question: 'Frage zu Buch 7' } });
  selectedBookId = 8;
  assert.equal(takePendingResearchAsk(8), null);
  selectedBookId = 7;
});
