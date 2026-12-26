// Feature-Tipps werden nicht für schon Genutztes angeboten: Alpine.store('hints')
// (cards/hints-store.js) kennt geöffnete Karten und Bücher mit eigenem Gespräch,
// der Willkommens-Tipp (app-onboarding.js) endet mit der letzten Etappe.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const stores = {};
globalThis.window = globalThis;
globalThis.Alpine = { store: (k, v) => (v === undefined ? stores[k] : (stores[k] = v)) };
const { registerHintsStore } = await import('../../public/js/cards/hints-store.js');
const { appOnboardingMethods } = await import('../../public/js/app/app-onboarding.js');

function freshStore() { registerHintsStore(); return stores.hints; }

test('Karten und Chats: Serverstand und laufende Sitzung', () => {
  const h = freshStore();
  assert.equal(h.cardUsed('ideenBoard'), false);
  h.markCardUsed('bookOrganizer');          // vor der Serverantwort
  h.setUsed({ cards: ['ideenBoard'], chats: { ideen: [7] } });
  assert.equal(h.cardUsed('ideenBoard'), true);
  assert.equal(h.cardUsed('bookOrganizer'), true, 'früher Vermerk bleibt');
  assert.equal(h.chatUsed('ideen'), true);
  assert.equal(h.chatUsed('ideen', '7'), true, 'ID als String');
  assert.equal(h.chatUsed('ideen', 8), false);
  assert.equal(h.chatUsed('book'), false);
  h.markChatUsed('book', 8);
  assert.equal(h.chatUsed('book', 8), true);
});

async function welcome(steps, state = {}) {
  const ctx = { ...appOnboardingMethods, onboardingWelcome: false, $store: { hints: freshStore() } };
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ state, steps }) });
  await ctx._loadOnboardingWelcome();
  return ctx.onboardingWelcome;
}

test('Willkommens-Tipp: nicht mehr, wenn alle Etappen erledigt sind', async () => {
  assert.equal(await welcome({ book: true, page: true, lektorat: true, share: true }), false);
  assert.equal(await welcome({ book: true, page: true, lektorat: true, share: false }), true);
  assert.equal(await welcome({ book: false }, { welcomeDismissed: true }), false);
});
