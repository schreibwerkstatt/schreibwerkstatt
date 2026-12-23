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
window.__app = { t: (k) => k, tn: (k, n) => `${k}:${n}`, canEdit: () => true };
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

test('Sortierschlüssel: leeres Versanddatum ist null (sinkt in beide Richtungen ans Ende)', async () => {
  const { sortRows } = await import('../../public/js/sortable-table.js');
  const c = factory();
  c._today = () => '2026-12-12';
  c.submissions = [
    { id: 1, status: 'geplant', kind: 'agentur', sent_on: null, materials: [] },
    { id: 2, status: 'gesendet', kind: 'agentur', sent_on: '2026-11-01', materials: [] },
    { id: 3, status: 'gesendet', kind: 'agentur', sent_on: '2026-12-01', materials: [] },
  ];
  const rows = c.subRows();
  assert.deepEqual(sortRows(rows, '_sent', 'asc', 'date').map(r => r.id), [2, 3, 1]);
  assert.deepEqual(sortRows(rows, '_sent', 'desc', 'date').map(r => r.id), [3, 2, 1]);
});

test('Filter wirkt auf die Tabellenzeilen, zweiter Klick hebt ihn auf', () => {
  const c = factory();
  c._today = () => '2026-12-12';
  c.submissions = [
    { id: 1, status: 'gesendet', kind: 'agentur', follow_up_on: '2026-12-01', materials: [] },
    { id: 2, status: 'absage', kind: 'verlag', materials: [] },
  ];
  c.setSubFilter('due');
  assert.deepEqual(c.subVisibleRows().map(r => r.id), [1]);
  c.setSubFilter('due');
  assert.equal(c.subFilter, 'all');
  assert.equal(c.subVisibleRows().length, 2);
  assert.match(c.subDueBannerText(), /submissions\.dueBanner:1/);
});
