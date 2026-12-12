// Einreichungen-Karte (submissionsCard) ohne Browser: die Markierung «nachfassen»
// hängt am heutigen Tag. Bleibt die Karte über Mitternacht offen, muss der Memo
// den neuen Tag sehen. Doku: docs/einreichungen.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';

let factory = null;
globalThis.window = globalThis.window || {};
const stores = { nav: { selectedBookId: '7' }, shell: { uiLocale: 'de' } };
window.Alpine = { data: (name, f) => { if (name === 'submissionsCard') factory = f; }, store: (n) => stores[n] };
globalThis.Alpine = window.Alpine;
window.__app = { t: (k) => k, tn: (k, n) => `${k}:${n}` };
window.addEventListener = window.addEventListener || (() => {});
window.removeEventListener = window.removeEventListener || (() => {});
window.dispatchEvent = window.dispatchEvent || (() => true);

const { registerSubmissionsCard } = await import('../../public/js/cards/submissions-card.js');
registerSubmissionsCard();

test('Nachfassen: über Mitternacht offene Karte markiert am neuen Tag', () => {
  const c = factory();
  c.submissions = [{ id: 1, status: 'gesendet', kind: 'agentur', follow_up_on: '2026-12-13', materials: [] }];
  let today = '2026-12-12';
  c._today = () => today;
  assert.equal(c.subCounts().due, 0);
  assert.equal(c.subRows()[0]._due, false);
  today = '2026-12-13';
  assert.equal(c.subCounts().due, 1, 'Zähler bleibt auf dem Stand von gestern');
  assert.equal(c.subRows()[0]._due, true, 'Zeile bleibt auf dem Stand von gestern');
});
