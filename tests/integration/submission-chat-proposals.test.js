'use strict';
// Integration: Verlagsrecherche im Recherche-Chat.
//   Werkzeug propose_submission (routes/jobs/research-chat-submission.js) —
//     sammelt nur, gleicht mit bestehenden Einreichungen/Vergleichstiteln ab.
//   POST /submissions/chat-proposal/apply (routes/submission-chat-proposals.js) —
//     geplante Einreichung bzw. Vergleichstitel; Doppelklick-Schutz; Besitz + ACL.
//   PATCH /submissions/chat-proposal — verwerfen/wieder öffnen.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

let ctx;
let db;
let srv;
const NOW = '2026-01-01T00:00:00.000Z';
const USER = 'autor@test.dev';

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  srv = await startApp({ user: USER, mount: (app) => {
    app.use('/submissions', require('../../routes/submission-chat-proposals'));
    app.use('/submissions', require('../../routes/submissions'));
  } });
});
test.after(async () => {
  if (srv) await srv.close();
  ctx.cleanup();
});
test.beforeEach(() => {
  srv.user = USER;
  for (const t of ['chat_messages', 'chat_sessions', 'book_submissions', 'book_publication', 'book_settings', 'book_access', 'books']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
});

function message(bookId, proposals, user = USER, kind = 'research') {
  const sid = db.prepare(
    'INSERT INTO chat_sessions (book_id, kind, user_email, created_at, last_message_at) VALUES (?, ?, ?, ?, ?)'
  ).run(bookId, kind, user, NOW, NOW).lastInsertRowid;
  return db.prepare(
    "INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, 'assistant', 'A', ?, ?)"
  ).run(sid, JSON.stringify({ mode: 'research', proposals }), NOW).lastInsertRowid;
}
const stored = (mid) => JSON.parse(db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(mid).context_info).proposals;
const apply = (mid, index, extra = {}) => srv.api('POST', '/submissions/chat-proposal/apply', { message_id: mid, index, ...extra });

const verlag = (over = {}) => ({
  type: 'submission_create',
  fields: { recipient: 'Kein & Aber', kind: 'verlag', contact: 'Lektorat', vorgaben: 'Exposé + 30 Normseiten per E-Mail', leseprobe: { unit: 'normseiten', n: 30 } },
  urls: [{ url: 'https://example.org/manuskripte', label: '', verified: true }],
  begruendung: 'Programm mit Familienromanen.',
  ...over,
});

test('Werkzeug: sammelt Adressat und Vergleichstitel, meldet Vorhandenes, weist Doppel und Unfug ab', async () => {
  const { proposeSubmission } = require('../../routes/jobs/research-chat-submission');
  const BOOK = 9201;
  seedBook({ id: BOOK, now: NOW });
  require('../../db/book-submissions').createSubmission(BOOK, { recipient: 'Diogenes', kind: 'verlag', status: 'gesendet', materials: [] });
  require('../../db/book-publication').patchMeta(BOOK, { vergleichstitel: 'Altes Land – Dörte Hansen (Knaus, 2015)' });
  const c = { bookId: BOOK, submissionProposals: [] };

  const r1 = proposeSubmission({ kind: 'verlag', name: 'diogenes ', url: 'https://diogenes.ch/x', vorgaben: 'nur über Agentur', leseprobe: { unit: 'normseiten', n: 20 } }, c);
  assert.equal(r1.ok, true);
  assert.ok(r1.already_tracked, 'bestehende Einreichung an denselben Adressaten erkannt');
  const r2 = proposeSubmission({ kind: 'vergleichstitel', name: 'Altes Land – Dörte Hansen (Knaus, 2015)' }, c);
  assert.equal(r2.ok, true);
  assert.equal(c.submissionProposals[1].exists_in_publication, true);
  assert.equal(proposeSubmission({ kind: 'verlag', name: 'Diogenes' }, c).errorKey, 'chat.toolError.proposalDuplicate');
  const past = proposeSubmission({ kind: 'wettbewerb', name: 'Preis Alt', frist: '2020-01-31' }, c);
  assert.equal(past.errorKey, 'chat.toolError.submissionDeadlinePast');
  assert.equal(proposeSubmission({ kind: 'wettbewerb', name: 'Preis Neu', frist: '2099-01-31', email: 'an@example.org', unterlagen: ['vita', 'leseprobe', 'geld'] }, c).ok, true);
  const neu = c.submissionProposals.pop().fields;
  assert.deepEqual([neu.deadline, neu.email, neu.materials], ['2099-01-31', 'an@example.org', ['leseprobe', 'vita']]);
  assert.equal(proposeSubmission({ kind: 'buchhandlung', name: 'X' }, c).errorKey, 'chat.toolError.invalidParam');
  assert.equal(proposeSubmission({ kind: 'agentur', name: 'Y', url: 'ftp://y' }, c).errorKey, 'chat.toolError.invalidParam');
  assert.equal(proposeSubmission({ kind: 'agentur', name: '  ' }, c).errorKey, 'chat.toolError.proposalEmpty');

  const p = c.submissionProposals[0];
  assert.equal(p.type, 'submission_create');
  assert.deepEqual(p.fields.leseprobe, { unit: 'normseiten', n: 20 });
  assert.equal(p.urls[0].url, 'https://diogenes.ch/x');
  assert.ok(p.exists_submission_id);
});

test('Übernehmen: geplante Einreichung mit Art, Kontakt, Leseprobe und Notizen; zweiter Klick → 409', async () => {
  const BOOK = 9202;
  seedBook({ id: BOOK, now: NOW });
  const mid = message(BOOK, [{ kind: 'note', title: 'Fundstück davor' }, verlag()]);

  const r = await apply(mid, 1, { edits: { notes: 'Vorgaben:\nExposé' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const s = r.json.submission;
  assert.equal(s.status, 'geplant');
  assert.equal(s.kind, 'verlag');
  assert.equal(s.recipient, 'Kein & Aber');
  assert.equal(s.contact, 'Lektorat');
  assert.deepEqual(s.leseprobe, { unit: 'normseiten', n: 30 });
  assert.ok(s.materials.includes('leseprobe'), 'verlangte Leseprobe ist angekreuzt, sonst löscht sie das erste Speichern im Formular');
  assert.equal(s.notes, 'Vorgaben:\nExposé');
  assert.equal(stored(mid)[1].applied_id, s.id);

  const again = await apply(mid, 1);
  assert.equal(again.status, 409);
  assert.equal(again.json.error_code, 'PROPOSAL_ALREADY_APPLIED');
  assert.equal(require('../../db/book-submissions').listSubmissions(BOOK).length, 1);

  // Einreichung gelöscht → erneut übernehmbar, ohne edits mit Notizen aus dem Vorschlag.
  await srv.api('DELETE', `/submissions/${BOOK}/${s.id}`);
  const third = await apply(mid, 1);
  assert.equal(third.status, 200);
  assert.match(third.json.submission.notes, /Exposé \+ 30 Normseiten[\s\S]*Familienromanen/);
  assert.equal(third.json.submission.url, 'https://example.org/manuskripte');
});

test('Vergleichstitel: als neue Zeile angehängt; Deckel → 400', async () => {
  const BOOK = 9203;
  seedBook({ id: BOOK, now: NOW });
  const pub = require('../../db/book-publication');
  pub.patchMeta(BOOK, { vergleichstitel: 'Altes Land – Dörte Hansen (Knaus, 2015)' });
  const mid = message(BOOK, [
    { type: 'vergleichstitel_add', fields: { text: 'Mittagsstunde – Dörte Hansen (Penguin, 2018)' }, urls: [] },
    { type: 'vergleichstitel_add', fields: { text: 'x'.repeat(300) }, urls: [] },
  ]);
  const r = await apply(mid, 0);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(pub.getMeta(BOOK).vergleichstitel, 'Altes Land – Dörte Hansen (Knaus, 2015)\nMittagsstunde – Dörte Hansen (Penguin, 2018)');

  pub.patchMeta(BOOK, { vergleichstitel: 'y'.repeat(1900) });
  const full = await apply(mid, 1);
  assert.equal(full.status, 400);
  assert.equal(full.json.error_code, 'VERGLEICHSTITEL_FULL');
  assert.equal(stored(mid)[1].applied_at, undefined);
});

test('PATCH kennt nur Verwerfen/Wieder öffnen: «applied»/«claim» ohne Einreichung → 400 INVALID_ACTION', async () => {
  const BOOK = 9206;
  seedBook({ id: BOOK, now: NOW });
  const mid = message(BOOK, [verlag()]);
  for (const action of ['applied', 'claim', 'unclaim']) {
    const r = await srv.api('PATCH', '/submissions/chat-proposal', { message_id: mid, index: 0, action, applied_id: 1 });
    assert.equal(r.status, 400, action);
    assert.equal(r.json.error_code, 'INVALID_ACTION');
  }
  assert.equal(stored(mid)[0].applied_at, undefined, 'nicht als übernommen markiert');
  assert.equal(stored(mid)[0].claimed_at, undefined);
  assert.equal((await apply(mid, 0)).status, 200, 'echtes Übernehmen legt weiter an');
});

test('Verwerfen/wieder öffnen; verworfen nicht übernehmbar; fremde Session, Viewer und falscher Typ abgewiesen', async () => {
  const BOOK = 9204;
  seedBook({ id: BOOK, now: NOW });
  const mid = message(BOOK, [{ kind: 'note', title: 'Fundstück' }, verlag()]);

  const d = await srv.api('PATCH', '/submissions/chat-proposal', { message_id: mid, index: 1, action: 'discarded' });
  assert.equal(d.status, 200, JSON.stringify(d.json));
  assert.equal((await apply(mid, 1)).json.error_code, 'PROPOSAL_DISCARDED');
  await srv.api('PATCH', '/submissions/chat-proposal', { message_id: mid, index: 1, action: 'reopen' });
  // Fundstück (ohne type) läuft nicht über diese Route.
  assert.equal((await apply(mid, 0)).status, 404);
  assert.equal((await srv.api('PATCH', '/submissions/chat-proposal', { message_id: mid, index: 0, action: 'discarded' })).status, 404);

  srv.user = 'eindringling@test.dev';
  assert.equal((await apply(mid, 1)).status, 404);

  // Eigene Session, aber nur Leserecht am Buch.
  const VIEW = 9205;
  seedBook({ id: VIEW, now: NOW, user: 'mitarbeit@test.dev', role: 'viewer' });
  const vmid = message(VIEW, [verlag()], 'mitarbeit@test.dev');
  srv.user = 'mitarbeit@test.dev';
  assert.equal((await apply(vmid, 0)).status, 403);

  // Session anderer Art (Buch-Chat) → 404.
  srv.user = USER;
  const bmid = message(BOOK, [verlag()], USER, 'book');
  assert.equal((await apply(bmid, 0)).status, 404);
});
