// Karte «Geteilte Links»: das Ablaufdatum bleibt beim Speichern stehen, «Kopiert»
// erscheint nur bei Erfolg, und die Zahlen eines Links landen nicht beim nächsten.
import { test } from 'node:test';
import assert from 'node:assert/strict';

let factory = null;
const sent = [];
globalThis.window = globalThis;
window.addEventListener = () => {};
window.removeEventListener = () => {};
window.dispatchEvent = () => true;
globalThis.document = { addEventListener() {}, querySelector: () => null, createElement: () => ({ style: {}, setAttribute() {} }), execCommand: () => false };
globalThis.Alpine = { data: (name, f) => { if (name === 'shareLinksCard') factory = f; }, store: () => ({ selectedBookId: '7' }) };
window.__app = { t: (k) => k, refreshShareLinkCounts() {} };
let clipboardOk = true;
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
  clipboard: { writeText: async () => { if (!clipboardOk) throw new Error('verweigert'); } },
} });
let respond = async () => ({});
globalThis.fetch = async (url, init) => {
  if (init?.body) sent.push(JSON.parse(init.body));
  return new Response(JSON.stringify(await respond(String(url))), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
globalThis.location = { origin: 'https://x.test' };

const { configureAppTimezone } = await import('../../public/js/utils/date.js');
configureAppTimezone('Europe/Zurich');
const { registerShareLinksCard } = await import('../../public/js/cards/share-links-card.js');
registerShareLinksCard();
const make = () => Object.assign(factory(), { loadLinks: async () => {} });

test('Ablaufdatum: öffnen und speichern verschiebt es nicht', async () => {
  const c = make();
  await c.startEdit({ token: 'a', expires_at: '2026-07-01T16:00:00.000Z', review: null });
  assert.equal(c.editExpiresAt, '2026-07-01T18:00');
  await c.saveEdit('a');
  assert.equal(sent.at(-1).expires_at, '2026-07-01T16:00:00.000Z');
});

test('«Kopiert» nur, wenn der Link in der Zwischenablage liegt', async () => {
  const c = make();
  clipboardOk = false;
  await c.copyLink('a');
  assert.equal(c.copiedToken, null);
  assert.equal(c.loadError, 'common.copyFailed');
  clipboardOk = true;
  await c.copyLink('a');
  assert.equal(c.copiedToken, 'a');
  clearTimeout(c._copiedTimer);
});

test('Statistik: späte Antwort des zuerst aufgeklappten Links fällt weg', async () => {
  const c = make();
  let release;
  const gate = new Promise((r) => { release = r; });
  respond = async (url) => {
    if (url.includes('/a/')) await gate;
    return url.includes('read-depth') ? { chapters: [{ chapter_id: url.includes('/a/') ? 1 : 2 }] } : { feedback: [] };
  };
  const first = c.toggleStats({ token: 'a' });
  await c.toggleStats({ token: 'b' });
  release();
  await first;
  assert.deepEqual(c.statsReadDepth, [{ chapter_id: 2 }]);
});
