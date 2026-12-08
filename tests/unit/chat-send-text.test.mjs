// chat-base.js#send<L>Text: vorgegebenen Text senden (Schnellauftrag im
// Abschnitts-Chat, «Erneut fragen» im Buch-Chat), ohne den Entwurf im Eingabefeld
// zu verlieren — auch wenn das Senden abgelehnt wird.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis.window || {};
globalThis.window.addEventListener = globalThis.window.addEventListener || (() => {});
globalThis.window.removeEventListener = globalThis.window.removeEventListener || (() => {});
globalThis.window.__app = { t: (k) => `T(${k})`, tn: (k, n) => `${k}:${n}` };
const { chatMethods } = await import('../../public/js/chat/chat.js');

test('Schnellauftrag: sendet den vorformulierten Text, Entwurf bleibt stehen', async () => {
  let sent = null;
  const card = {
    ...chatMethods,
    chatLoading: false, chatInput: 'mein Entwurf',
    // Wie chat-base.js: Eingabe synchron lesen und leeren, dann asynchron senden.
    async sendChatMessage() { sent = this.chatInput; this.chatInput = ''; await Promise.resolve(); },
  };
  await card.askChatQuick('chat.quick.ending');
  assert.equal(sent, 'T(chat.quick.ending)');
  assert.equal(card.chatInput, 'mein Entwurf');
});

test('Schnellauftrag abgelehnt (Lauf in anderem Tab): Entwurf bleibt, kein Auftragstext im Feld', async () => {
  const card = {
    ...chatMethods,
    chatLoading: false, chatInput: 'mein Entwurf',
    async sendChatMessage() { /* früher Abbruch: Eingabe nicht geleert */ },
  };
  await card.askChatQuick('chat.quick.title');
  assert.equal(card.chatInput, 'mein Entwurf');
});

test('Ideen-Chat-Schnellstart: sendet den Auftrag, Entwurf bleibt stehen', async () => {
  const { ideenChatMethods } = await import('../../public/js/chat/ideen-chat.js');
  let sent = null;
  const card = {
    ...ideenChatMethods,
    ideenChatLoading: false, ideenChatInput: 'mein Entwurf',
    async sendIdeenChatMessage() { sent = this.ideenChatInput; this.ideenChatInput = ''; await Promise.resolve(); },
  };
  await card.askIdeenChat('ideen.chat.quick.done');
  assert.equal(sent, 'T(ideen.chat.quick.done)');
  assert.equal(card.ideenChatInput, 'mein Entwurf');
});
