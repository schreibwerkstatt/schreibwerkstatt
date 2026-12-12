// Einreichungen: Frontend-Helfer (public/js/book/submissions.js) und der
// Gleichlauf ihrer Werte-Listen mit dem Server (db/book-submissions.js).
// Doku: docs/einreichungen.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SUBMISSION_KINDS, SUBMISSION_STATUSES, SUBMISSION_MATERIALS, CLOSED_SUBMISSION_STATUSES,
  isFollowUpDue, isSubmissionOpen, submissionBody, draftFromSubmission, submissionCounts,
  submissionStatusBadge,
} from '../../public/js/book/submissions.js';

const ROOT = new URL('../../', import.meta.url).pathname;

// Die Server-Datei lädt die DB beim require — darum die Listen aus dem Text lesen.
function serverList(name) {
  const src = readFileSync(ROOT + 'db/book-submissions.js', 'utf8');
  const m = src.match(new RegExp(`const ${name} = \\[([^\\]]*)\\]`));
  assert.ok(m, `${name} in db/book-submissions.js`);
  return [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]);
}

test('Werte-Listen spiegeln den Server', () => {
  assert.deepEqual(SUBMISSION_KINDS, serverList('KINDS'));
  assert.deepEqual(SUBMISSION_STATUSES, serverList('STATUSES'));
  assert.deepEqual(SUBMISSION_MATERIALS, serverList('MATERIALS'));
  assert.deepEqual(CLOSED_SUBMISSION_STATUSES, serverList('CLOSED_STATUSES'));
});

test('Werte-Listen spiegeln den CHECK der Migration', () => {
  const mig = readFileSync(ROOT + 'db/migrations/0388-book-submissions.js', 'utf8');
  for (const v of [...SUBMISSION_KINDS, ...SUBMISSION_STATUSES]) assert.match(mig, new RegExp(`'${v}'`));
});

test('jede Art, jeder Status, jede Unterlage hat ein Label in beiden Sprachen', () => {
  for (const loc of ['de', 'en']) {
    const msgs = JSON.parse(readFileSync(ROOT + `public/js/i18n/${loc}.json`, 'utf8'));
    for (const k of SUBMISSION_KINDS) assert.ok(msgs['submissions.kind.' + k], `${loc} kind ${k}`);
    for (const s of SUBMISSION_STATUSES) assert.ok(msgs['submissions.status.' + s], `${loc} status ${s}`);
    for (const m of SUBMISSION_MATERIALS) assert.ok(msgs['submissions.material.' + m], `${loc} material ${m}`);
  }
});

test('Nachfassen fällig nur bei offener Antwort und erreichtem Datum', () => {
  const s = (status, follow_up_on) => ({ status, follow_up_on });
  assert.equal(isFollowUpDue(s('gesendet', '2026-12-12'), '2026-12-12'), true);
  assert.equal(isFollowUpDue(s('angefordert', '2026-12-01'), '2026-12-12'), true);
  assert.equal(isFollowUpDue(s('gesendet', '2026-12-13'), '2026-12-12'), false);
  assert.equal(isFollowUpDue(s('absage', '2026-12-01'), '2026-12-12'), false);
  assert.equal(isFollowUpDue(s('geplant', '2026-12-01'), '2026-12-12'), false);
  assert.equal(isFollowUpDue(s('gesendet', null), '2026-12-12'), false);
  assert.equal(isSubmissionOpen({ status: 'zurueckgezogen' }), false);
});

test('Request-Body: Leerstrings → null, Unterlagen in Katalog-Reihenfolge, kein Einfrieren bei «geplant»', () => {
  const body = submissionBody({
    recipient: '  Agentur Nord ', kind: 'agentur', contact: ' ', status: 'gesendet',
    materials: ['vita', 'expose', 'quatsch'], sent_on: '2026-12-01', follow_up_on: '', response_on: '',
    notes: '', freeze: true,
  });
  assert.deepEqual(body, {
    recipient: 'Agentur Nord', kind: 'agentur', contact: null, status: 'gesendet',
    materials: ['expose', 'vita'], sent_on: '2026-12-01', follow_up_on: null, response_on: null,
    notes: null, freeze: true,
  });
  assert.equal(submissionBody({ ...body, status: 'geplant', freeze: true }).freeze, false);
});

test('Entwurf aus bestehender Einreichung friert nur beim Wechsel weg von «geplant» ein', () => {
  const base = { recipient: 'X', kind: 'verlag', materials: ['expose'] };
  // Geplant, noch ohne Fassung: wer sie jetzt auf «gesendet» stellt, schickt den heutigen Text.
  const planned = draftFromSubmission({ ...base, status: 'geplant', snapshot_id: null });
  assert.equal(planned.freeze, true);
  assert.equal(submissionBody({ ...planned, status: 'gesendet' }).freeze, true);
  assert.equal(submissionBody(planned).freeze, false, 'bleibt geplant: nichts einfrieren');
  // Längst gesendet, ohne Fassung: eine Status-Änderung friert NICHT still den heutigen Text ein.
  const sent = draftFromSubmission({ ...base, status: 'gesendet', snapshot_id: null });
  assert.equal(sent.freeze, false);
  assert.equal(submissionBody({ ...sent, status: 'absage' }).freeze, false);
  assert.equal(draftFromSubmission({ ...base, status: 'geplant', snapshot_id: 7 }).freeze, false);
});

test('Kopfzahlen und Plaketten', () => {
  const list = [
    { status: 'gesendet', follow_up_on: '2026-12-01' },
    { status: 'angefordert', follow_up_on: null },
    { status: 'zusage' },
    { status: 'geplant' },
  ];
  assert.deepEqual(submissionCounts(list, '2026-12-12'), { total: 4, open: 2, due: 1, zusage: 1 });
  assert.equal(submissionStatusBadge('zusage'), 'badge-ok');
  assert.equal(submissionStatusBadge('absage'), 'badge-err');
  assert.equal(submissionStatusBadge('unbekannt'), 'badge-neutral');
});
