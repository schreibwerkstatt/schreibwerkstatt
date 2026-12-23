// Verlagsrecherche-Vorschläge im Recherche-Chat (public/js/chat/research-chat-submissions.js):
// Zustand gegen die Einreichungen des Buchs. Eine übernommene Einreichung, die
// inzwischen gelöscht ist, steht wieder offen und lässt sich erneut übernehmen
// (Server: routes/submission-chat-proposals.js#_submissionGone) — wie im Plot-
// und Ideen-Chat (removed).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { submissionProposalStatus, researchSubmissionMethods } from '../../public/js/chat/research-chat-submissions.js';

const applied = { type: 'submission_create', applied_at: '2026-12-01T00:00:00Z', applied_id: 7, fields: { recipient: 'Verlag' } };

test('übernommen und Einreichung vorhanden → applied', () => {
  assert.deepEqual(submissionProposalStatus(applied, [7, 8]), { state: 'applied', removed: false });
});

test('übernommen, Einreichung gelöscht → wieder offen (removed)', () => {
  assert.deepEqual(submissionProposalStatus(applied, [8]), { state: 'open', removed: true });
});

test('Bestand noch nicht geladen → bleibt übernommen (nichts doppelt anbieten)', () => {
  assert.deepEqual(submissionProposalStatus(applied, null), { state: 'applied', removed: false });
});

test('Vergleichstitel legt nichts mit id an → bleibt übernommen', () => {
  const t = { type: 'vergleichstitel_add', applied_at: '2026-12-01T00:00:00Z', fields: { text: 'X' } };
  assert.deepEqual(submissionProposalStatus(t, []), { state: 'applied', removed: false });
});

test('offen / verworfen unverändert', () => {
  assert.deepEqual(submissionProposalStatus({ type: 'submission_create' }, []), { state: 'open', removed: false });
  assert.deepEqual(submissionProposalStatus({ type: 'submission_create', status: 'discarded' }, []), { state: 'discarded', removed: false });
});

test('Karte: gelöschte Einreichung → Übernehmen möglich, Verwerfen nicht (Server lehnt es ab)', () => {
  const card = { ...researchSubmissionMethods, researchSubmissionIds: [8] };
  assert.equal(card.researchSubmissionState(applied), 'open');
  assert.equal(card.researchSubmissionCanDiscard(applied), false);
  card.researchSubmissionIds = [7];
  assert.equal(card.researchSubmissionState(applied), 'applied');
  assert.equal(card.researchSubmissionCanDiscard({ type: 'submission_create' }), true);
});
