// Einreichungen: Frontend-Helfer (public/js/book/submissions.js) und der
// Gleichlauf ihrer Werte-Listen mit dem Server (db/book-submissions.js).
// Doku: docs/einreichungen.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SUBMISSION_KINDS, SUBMISSION_STATUSES, SUBMISSION_MATERIALS, CLOSED_SUBMISSION_STATUSES,
  SENT_SUBMISSION_STATUSES, isFollowUpDue, isSubmissionOpen, submissionBody, draftFromSubmission, submissionCounts,
  submissionStatusBadge, submissionStatusOrder, daysBetween, addWeeksIso, submissionDateIssue,
  statusDateDefaults, quickStatusBody, statusDraftDates, submissionUrl, isDeadlineDue, submissionNextDate, submissionDueSummary,
  SUBMISSION_EVENT_KINDS, submissionEventKinds, packageNeedsTextChoice, packageDefaultText, matchesSubmissionFilter, submissionFilterCounts, SUBMISSION_FILTERS,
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
  assert.deepEqual(SENT_SUBMISSION_STATUSES, serverList('SENT_STATUSES'));
});

test('Verlaufsarten: Server, CHECK, Label und Werkzeug des Recherche-Chats', async () => {
  const src = readFileSync(ROOT + 'db/submission-events.js', 'utf8').match(/MANUAL_EVENT_KINDS = \[([^\]]*)\]/)[1];
  assert.deepEqual(SUBMISSION_EVENT_KINDS, [...src.matchAll(/'([^']+)'/g)].map(x => x[1]));
  const mig = readFileSync(ROOT + 'db/migrations/0419-submission-history.js', 'utf8');
  for (const v of [...SUBMISSION_EVENT_KINDS, ...SUBMISSION_STATUSES]) assert.match(mig, new RegExp(`'${v}'`));
  for (const loc of ['de', 'en']) {
    const msgs = JSON.parse(readFileSync(ROOT + `public/js/i18n/${loc}.json`, 'utf8'));
    for (const k of SUBMISSION_EVENT_KINDS) assert.ok(msgs['submissions.event.' + k], `${loc} ${k}`);
  }
  const { SUBMISSION_PROPOSAL_MATERIALS } = await import('../../public/js/prompts/recherche-submission.js');
  assert.deepEqual(SUBMISSION_PROPOSAL_MATERIALS, SUBMISSION_MATERIALS);
});

test('Einsendeschluss: nah oder vorbei zählt nur bei geplanten; nächster Termin; Übersicht', () => {
  const p = (deadline_on, status = 'geplant') => ({ status, deadline_on, follow_up_on: '2026-12-01' });
  const today = '2026-12-12';
  assert.equal(isDeadlineDue(p('2026-12-26'), today), true);
  assert.equal(isDeadlineDue(p('2026-12-27'), today), false);
  assert.equal(isDeadlineDue(p('2026-12-01'), today), true, 'verpasst bleibt sichtbar');
  assert.equal(isDeadlineDue(p('2026-12-13', 'gesendet'), today), false);
  assert.equal(isDeadlineDue(p(null), today), false);
  assert.equal(submissionNextDate(p('2026-12-26')), '2026-12-26');
  assert.equal(submissionNextDate(p('2026-12-26', 'gesendet')), '2026-12-01');
  assert.deepEqual(submissionDueSummary([p('2026-12-20'), p('2026-12-13', 'gesendet'), p('2027-05-01')], today), { due: 2, latest: '2026-12-06' });
  assert.deepEqual(submissionDueSummary([], today), { due: 0, latest: null });
});

test('Übersicht: jeder neu fällige Termin macht den weggeklickten Hinweis wieder neu', () => {
  const spaet = { status: 'geplant', deadline_on: '2026-12-26' };               // fällig seit 12.12.
  const nachfassen = { status: 'gesendet', follow_up_on: '2026-12-14' };         // fällig ab 14.12.
  const vorher = submissionDueSummary([spaet, nachfassen], '2026-12-12').latest;
  const nachher = submissionDueSummary([spaet, nachfassen], '2026-12-14').latest;
  assert.ok(nachher > vorher, `${vorher} → ${nachher}`);
  // Erst jetzt erfasst, Frist schon nah: fällig ab dem Erfassen, nicht rückwirkend.
  const neu = { status: 'geplant', deadline_on: '2026-12-20', created_at: '2026-12-16T09:00:00.000Z' };
  assert.equal(submissionDueSummary([spaet, nachfassen, neu], '2026-12-16').latest, '2026-12-16T09:00:00.000Z');
  // Frist erst später eingetragen: der Vorwarn-Beginn liegt vor dem Wegklicken,
  // die Änderung danach.
  const plan = { status: 'geplant', deadline_on: '2027-01-02', created_at: '2026-12-01T09:00:00.000Z', updated_at: '2026-12-29T09:00:00.000Z' };
  const alt = submissionDueSummary([{ status: 'gesendet', follow_up_on: '2026-12-20' }], '2026-12-28').latest;
  assert.ok(submissionDueSummary([{ status: 'gesendet', follow_up_on: '2026-12-20' }, plan], '2026-12-29').latest > alt);
});

test('Link: ohne Schema wird https ergänzt; «geplant» schickt keine Versanddaten', () => {
  assert.equal(submissionUrl(' verlag.ch/manuskripte '), 'https://verlag.ch/manuskripte');
  assert.equal(submissionUrl('http://a.ch'), 'http://a.ch');
  assert.equal(submissionUrl(''), null);
  const b = submissionBody({ recipient: 'X', kind: 'verlag', status: 'geplant', sent_on: '2026-12-01', response_on: '2026-12-02', follow_up_on: '2026-12-03', deadline_on: '2027-01-31' });
  assert.deepEqual([b.sent_on, b.response_on, b.follow_up_on, b.deadline_on], [null, null, null, '2027-01-31']);
  assert.equal(statusDraftDates({ sent_on: '2026-12-12', sent_auto: '2026-12-12' }, null, 'geplant', '2026-12-12').sent_on, '');
});

test('Paket fragt nur, wenn Text enthalten und eine Fassung da ist; nach «angefordert» der heutige', () => {
  assert.equal(packageNeedsTextChoice({ snapshot_id: 3, materials: ['leseprobe'] }), true);
  assert.equal(packageNeedsTextChoice({ snapshot_id: 3, materials: ['expose'] }), false);
  assert.equal(packageNeedsTextChoice({ snapshot_id: null, materials: ['manuskript'] }), false);
  assert.equal(packageDefaultText({ status: 'angefordert' }), 'live');
  assert.equal(packageDefaultText({ status: 'gesendet' }), 'snapshot');
  assert.deepEqual(submissionEventKinds({ status: 'geplant' }), ['notiz']);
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
    deadline_on: null, url: null, email: null, notes: null, leseprobe: null, freeze: true,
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
  const c = submissionCounts(list, '2026-12-12');
  assert.deepEqual({ total: c.total, open: c.open, due: c.due, zusage: c.zusage, absage: c.absage, closed: c.closed },
    { total: 4, open: 2, due: 1, zusage: 1, absage: 0, closed: 1 });
  assert.equal(c.byStatus.geplant, 1);
  assert.equal(submissionStatusBadge('zusage'), 'badge-ok');
  assert.equal(submissionStatusBadge('absage'), 'badge-err');
  assert.equal(submissionStatusBadge('unbekannt'), 'badge-neutral');
});

test('Antwortzeit: Median über beantwortete, längste offene Wartezeit', () => {
  const list = [
    { status: 'absage', sent_on: '2026-01-01', response_on: '2026-01-11' },
    { status: 'zusage', sent_on: '2026-01-01', response_on: '2026-01-31' },
    { status: 'angefordert', sent_on: '2026-02-01', response_on: '2026-02-21' },
    { status: 'keine_antwort', sent_on: '2026-01-01', response_on: '2026-12-01' }, // ohne Antwort: zählt nicht
    { status: 'gesendet', sent_on: '2026-11-01' },
    { status: 'gesendet', sent_on: null },
  ];
  const c = submissionCounts(list, '2026-12-01');
  assert.equal(c.responseDays, 20);
  assert.equal(c.oldestOpenDays, 303, '«mehr angefordert» wartet weiter');
  assert.equal(submissionCounts([], '2026-12-01').responseDays, null);
});

test('Kalendertage: Abstand, Wochen addieren, ungültig → null/leer', () => {
  assert.equal(daysBetween('2026-02-28', '2026-03-01'), 1);
  assert.equal(daysBetween('2026-03-28', '2026-03-30'), 2, 'Zeitumstellung verschiebt nichts');
  assert.equal(daysBetween(null, '2026-03-01'), null);
  assert.equal(addWeeksIso('2026-12-23', 4), '2027-01-20');
  assert.equal(addWeeksIso('', 4), '');
});

test('Status-Spalte sortiert im Ablauf, nicht alphabetisch', () => {
  const order = ['absage', 'geplant', 'zusage', 'gesendet'].sort((a, b) => submissionStatusOrder(a) - submissionStatusOrder(b));
  assert.deepEqual(order, ['geplant', 'gesendet', 'zusage', 'absage']);
});

test('Datumsreihenfolge: Nachfassen und Antwort nicht vor dem Versand', () => {
  assert.equal(submissionDateIssue({ sent_on: '2026-03-01', follow_up_on: '2026-02-01' }), 'follow_up_on');
  assert.equal(submissionDateIssue({ sent_on: '2026-03-01', response_on: '2026-02-28' }), 'response_on');
  assert.equal(submissionDateIssue({ sent_on: '2026-03-01', response_on: '2026-03-01', follow_up_on: '2026-04-01' }), null);
  assert.equal(submissionDateIssue({ sent_on: '', response_on: '2020-01-01' }), null, 'ohne Versand nichts zu prüfen');
});

test('Statuswechsel füllt leere Daten, behält vorhandene, friert «geplant → gesendet» ein', () => {
  const today = '2026-12-23';
  assert.deepEqual(statusDateDefaults({ sent_on: '', response_on: '' }, 'gesendet', today), { sent_on: today });
  assert.deepEqual(statusDateDefaults({ sent_on: '2026-10-01', response_on: '' }, 'absage', today), { response_on: today });
  assert.deepEqual(statusDateDefaults({ sent_on: '2026-10-01', response_on: '2026-11-01' }, 'zusage', today), {});
  assert.deepEqual(statusDateDefaults({ sent_on: '2026-10-01' }, 'keine_antwort', today), {}, 'keine Antwort → kein Antwortdatum');
  assert.deepEqual(statusDateDefaults({}, 'geplant', today), {});

  const planned = { status: 'geplant', sent_on: null, snapshot_id: null, updated_at: 'T1' };
  assert.deepEqual(quickStatusBody(planned, 'gesendet', today),
    { status: 'gesendet', sent_on: today, freeze: true, expected_updated_at: 'T1' });
  const sent = { status: 'gesendet', sent_on: '2026-10-01', snapshot_id: null, updated_at: 'T2' };
  assert.deepEqual(quickStatusBody(sent, 'absage', today),
    { status: 'absage', response_on: today, expected_updated_at: 'T2' }, 'längst gesendet friert nicht still ein');
});

test('Filter: offen, fällig, abgeschlossen, geplant', () => {
  const today = '2026-12-12';
  const list = [
    { status: 'gesendet', follow_up_on: '2026-12-01' },
    { status: 'angefordert' },
    { status: 'absage' },
    { status: 'geplant' },
  ];
  assert.deepEqual(submissionFilterCounts(list, today), { all: 4, open: 2, due: 1, closed: 1, planned: 1 });
  assert.equal(matchesSubmissionFilter(list[2], 'open', today), false);
  for (const f of SUBMISSION_FILTERS) assert.equal(typeof matchesSubmissionFilter(list[0], f, today), 'boolean');
});

test('Bearbeiten trägt den Stand mit (Konflikt-Erkennung)', () => {
  const d = draftFromSubmission({ recipient: 'X', status: 'gesendet', updated_at: '2026-12-01T10:00:00.000Z' });
  assert.equal(submissionBody(d).expected_updated_at, '2026-12-01T10:00:00.000Z');
  assert.equal('expected_updated_at' in submissionBody({ ...d, expected_updated_at: null }), false);
});

test('Leseprobe-Vorgabe: Einheiten und Default spiegeln Server und Paket-Job', async () => {
  const { LESEPROBE_UNITS, LESEPROBE_MAX_N, DEFAULT_LESEPROBE, submissionLeseprobe } = await import('../../public/js/book/submissions.js');
  const { createRequire } = await import('node:module');
  const lp = createRequire(import.meta.url)('../../lib/leseprobe.js');
  assert.deepEqual(LESEPROBE_UNITS, lp.LESEPROBE_UNITS);
  assert.equal(LESEPROBE_MAX_N, lp.LESEPROBE_MAX_N);
  const job = readFileSync(ROOT + 'routes/jobs/submission-package.js', 'utf8');
  assert.match(job, new RegExp(`DEFAULT_LESEPROBE = Object\\.freeze\\(\\{ unit: '${DEFAULT_LESEPROBE.unit}', n: ${DEFAULT_LESEPROBE.n} \\}\\)`));

  const d = { materials: ['leseprobe'], leseprobe_unit: 'chapters', leseprobe_n: 3 };
  assert.deepEqual(submissionLeseprobe(d), { unit: 'chapters', n: 3 });
  assert.equal(submissionLeseprobe({ ...d, materials: [] }), null, 'ohne angekreuzte Leseprobe keine Vorgabe');
  assert.equal(submissionLeseprobe({ ...d, leseprobe_unit: '' }), null);
  assert.equal(submissionLeseprobe({ ...d, leseprobe_n: 0 }), null);
  assert.equal(submissionLeseprobe({ ...d, leseprobe_n: 99999 }).n, 5000);
  assert.deepEqual(submissionBody({ ...d, recipient: 'X', status: 'gesendet' }).leseprobe, { unit: 'chapters', n: 3 });
  assert.deepEqual(draftFromSubmission({ leseprobe: { unit: 'normseiten', n: 50 } }).leseprobe_n, 50);
});

test('Versanddatum und Einfrieren nur bei Versand-Status, nicht bei «zurückgezogen»/«keine Antwort»', () => {
  const today = '2026-12-24';
  assert.deepEqual(SENT_SUBMISSION_STATUSES, ['gesendet', 'angefordert', 'zusage', 'absage']);
  assert.deepEqual(statusDateDefaults({}, 'zurueckgezogen', today), {}, 'zurückgezogen: nichts ging heute raus');
  assert.deepEqual(statusDateDefaults({}, 'keine_antwort', today), {}, 'keine Antwort: Versand liegt zurück');
  assert.deepEqual(statusDateDefaults({}, 'gesendet', today), { sent_on: today });

  const planned = { status: 'geplant', sent_on: null, snapshot_id: null, updated_at: 'T1' };
  assert.deepEqual(quickStatusBody(planned, 'zurueckgezogen', today),
    { status: 'zurueckgezogen', expected_updated_at: 'T1' });
  assert.deepEqual(quickStatusBody(planned, 'keine_antwort', today),
    { status: 'keine_antwort', expected_updated_at: 'T1' });

  const draft = draftFromSubmission({ recipient: 'X', kind: 'verlag', status: 'geplant', snapshot_id: null });
  assert.equal(submissionBody({ ...draft, status: 'zurueckgezogen' }).freeze, false);
  assert.equal(submissionBody({ ...draft, status: 'keine_antwort' }).freeze, false);
  assert.equal(submissionBody({ ...draft, status: 'zusage' }).freeze, true);
});

test('neue Antwort nach Nachreichung («gesendet» dazwischen) ist von heute, eine von Hand eingetragene bleibt', async () => {
  const { statusDateDefaults, statusDraftDates, draftFromSubmission } = await import('../../public/js/book/submissions.js');
  const row = { status: 'gesendet', sent_on: '2026-01-01', response_on: '2026-02-01', first_response_on: '2026-02-01' };
  assert.equal(statusDateDefaults(row, 'absage', '2026-03-10').response_on, '2026-03-10');
  assert.equal(statusDraftDates(draftFromSubmission(row), row, 'absage', '2026-03-10').response_on, '2026-03-10');
  // Ohne frühere Antwort im Verlauf hat der User das Datum selbst eingetragen.
  const typed = { ...row, first_response_on: null };
  assert.equal(statusDateDefaults(typed, 'absage', '2026-03-10').response_on, undefined);
  assert.equal(statusDraftDates({ ...draftFromSubmission(row), response_on: '2026-03-05' }, row, 'absage', '2026-03-10').response_on, undefined);
});
