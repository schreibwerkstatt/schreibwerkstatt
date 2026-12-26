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

test('Formular: «geplant» trägt kein vorbelegtes Versanddatum; ein selbst gesetztes geht erst bei «geplant» weg', () => {
  const c = factory();
  c.$refs = {};
  c._today = () => '2026-12-01';
  c.startCreateSubmission();
  assert.equal(c.subDraft.sent_on, '2026-12-01');
  c.onSubDraftStatus('geplant');
  assert.equal(c.subDraft.sent_on, '');
  c.onSubDraftStatus('gesendet');
  assert.equal(c.subDraft.sent_on, '2026-12-01');
  c.onSubDraftStatus('keine_antwort');
  assert.equal(c.subDraft.sent_on, '', 'vorbelegtes Heute stimmt bei «keine Antwort» nicht');
  c.onSubDraftStatus('gesendet');
  c.subDraft.sent_on = '2026-10-01';
  c.onSubDraftStatus('keine_antwort');
  assert.equal(c.subDraft.sent_on, '2026-10-01', 'eigenes Datum bleibt');
});

test('Formular: neue Antwort nach einer früheren bekommt ihr eigenes Datum', () => {
  const c = factory();
  c.$refs = {};
  c._today = () => '2026-03-10';
  c.submissions = [{ id: 4, recipient: 'A', status: 'angefordert', kind: 'agentur', materials: [], sent_on: '2026-01-01', response_on: '2026-01-05' }];
  c.startEditSubmission(c.submissions[0]);
  c.onSubDraftStatus('zusage');
  assert.equal(c.subDraft.response_on, '2026-03-10');
});

test('Formular: ungespeicherte Eingaben zählen als ungespeicherte Arbeit', () => {
  const c = factory();
  c.$refs = {};
  c.startCreateSubmission();
  assert.equal(c.subHasUnsaved(), false);
  c.subDraft.recipient = 'Verlag';
  assert.equal(c.subHasUnsaved(), true);
  c.cancelSubmissionEdit();
  assert.equal(c.subHasUnsaved(), false);
});

test('Formular: Status ausprobiert und zurück — die gespeicherten Daten sind wieder da', () => {
  const c = factory();
  c.$refs = {};
  c._today = () => '2026-12-26';
  const row = { id: 5, recipient: 'A', status: 'angefordert', kind: 'agentur', materials: [],
    sent_on: '2026-11-01', follow_up_on: '2027-01-10', response_on: '2026-12-01' };
  const dates = () => [c.subDraft.sent_on, c.subDraft.follow_up_on, c.subDraft.response_on];
  c.submissions = [row];
  for (const via of [['geplant'], ['zusage'], ['geplant', 'gesendet', 'zusage']]) {
    c.startEditSubmission(row);
    // Der Combobox-Wert steht vor dem Handler schon im Entwurf (x-model).
    for (const st of [...via, 'angefordert']) { c.subDraft.status = st; c.onSubDraftStatus(st); }
    assert.deepEqual(dates(), ['2026-11-01', '2027-01-10', '2026-12-01'], via.join(' → '));
    assert.equal(c.subHasUnsaved(), false, 'nichts geändert');
  }
  // Im Formular korrigierte Daten überstehen den Umweg ebenso.
  c.startEditSubmission(row);
  c.subDraft.sent_on = '2026-11-05';
  c.onSubDraftStatus('geplant');
  c.onSubDraftStatus('angefordert');
  assert.deepEqual(dates(), ['2026-11-05', '2027-01-10', '2026-12-01']);
  // Unterwegs getipptes Versanddatum bleibt.
  c.onSubDraftStatus('zusage');
  c.subDraft.sent_on = '2026-11-08';
  c.onSubDraftStatus('angefordert');
  assert.deepEqual(dates(), ['2026-11-08', '2027-01-10', '2026-12-01']);
});

test('Verlaufs-Eintrag bei offenem Formular derselben Einreichung: kein Schein-Konflikt, neuer Termin', async () => {
  const row = { id: 6, recipient: 'A', status: 'angefordert', kind: 'agentur', materials: [],
    sent_on: '2026-11-01', follow_up_on: '2026-12-01', response_on: '2026-11-20', updated_at: 'v1' };
  const open = () => {
    const c = factory();
    c.$refs = {};
    c._today = () => '2026-12-26';
    c.submissions = [row];
    c.startEditSubmission(row);
    c.subDraft.notes = 'getippt';
    Object.assign(c, { histSubId: 6, histBookId: '7' });
    return c;
  };
  const send = (c, submission) => c._histSend(async () => ({ submission, events: [] }));
  const next = { ...row, follow_up_on: '2027-02-20', updated_at: 'v2' };

  let c = open();
  await send(c, next);
  assert.equal(c.subDraft.expected_updated_at, 'v2');
  assert.equal(c.subDraft.follow_up_on, '2027-02-20');
  assert.equal(c.subDraft.notes, 'getippt');

  c = open();
  c.subDraft.follow_up_on = '2027-01-15';
  await send(c, next);
  assert.equal(c.subDraft.follow_up_on, '2027-01-15', 'selbst getippter Termin bleibt');

  // Hat ein anderer Tab dazwischen gespeichert, bleibt der Konflikt sichtbar.
  c = open();
  await send(c, { ...next, recipient: 'Fremd geändert' });
  assert.equal(c.subDraft.expected_updated_at, 'v1');
});
