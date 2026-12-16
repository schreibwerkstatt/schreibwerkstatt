'use strict';
// Integration: `list_continuity_issues` reicht den Triage- und Aktualitäts-Stand
// eines Befunds an die agentischen Chats weiter — sonst nennt der Chat erledigte
// oder von der Pipeline verworfene Befunde als offene Probleme und weiss nicht,
// ob die Stelle seit der Prüfung bearbeitet wurde.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');

let ctx;
let TOOLS;
let db;

const BOOK = 9301;
const U = 'alice@example.com';
const CHECK_AT = '2026-03-01T10:00:00.000Z';
const BEFORE = '2026-02-01T10:00:00.000Z';
const AFTER = '2026-03-10T10:00:00.000Z';
const FAKT_AT = '2026-03-20T10:00:00.000Z';

const call = (input = {}, offered = null) => TOOLS.list_continuity_issues(input, {
  bookId: BOOK, userEmail: U, inputBudgetChars: 100000,
  ...(offered ? { offeredTools: new Set(offered) } : {}),
});

function seed() {
  ctx.dbSeed.setBook({
    books: [{ id: BOOK, name: 'Kontinuität' }],
    chapters: [
      { id: 93011, book_id: BOOK, name: 'Alt', position: 1 },
      { id: 93012, book_id: BOOK, name: 'Neu', position: 2 },
    ],
    pages: [
      { id: 930101, book_id: BOOK, name: 'Unberührt', chapter_id: 93011, position: 1, updated_at: BEFORE },
      { id: 930102, book_id: BOOK, name: 'Bearbeitet', chapter_id: 93012, position: 1, updated_at: AFTER },
    ],
    pageBodies: { 930101: '<p>a</p>', 930102: '<p>b</p>' },
  });
  const check = db.prepare('INSERT INTO continuity_checks (book_id, checked_at, summary, user_email) VALUES (?, ?, ?, ?)')
    .run(BOOK, CHECK_AT, 's', U).lastInsertRowid;
  const ins = db.prepare(`INSERT INTO continuity_issues
    (check_id, book_id, user_email, schwere, typ, beschreibung, sort_order, resolved, dismissed, discard_reason,
     page_a_id, page_b_id, recheck_verdict, recheck_reason, recheck_beleg, recheck_at, missing_since, updated_at)
    VALUES (@check, ${BOOK}, '${U}', 'mittel', @typ, @b, @sort, @resolved, @dismissed, @discard,
     @pa, @pb, @verdict, @reason, @beleg, @recheck_at, @missing, @updated)`);
  const base = { check, typ: 'zeitlinie', resolved: 0, dismissed: 0, discard: null, pa: null, pb: null, verdict: null,
    reason: null, beleg: null, recheck_at: null, missing: null, updated: CHECK_AT };
  // sort_order: der erledigte steht vorne und muss hinter die offenen wandern.
  ins.run({ ...base, b: 'erledigt', sort: 0, resolved: 1, pa: 930101 });
  ins.run({ ...base, b: 'offen-unberuehrt', sort: 1, pa: 930101, pb: 930101 });
  ins.run({ ...base, b: 'offen-bearbeitet', sort: 2, pa: 930101, pb: 930102 });
  // Pipeline-Verwurf: per Schema-CHECK immer dismissed = 1 — bleibt draussen.
  ins.run({ ...base, b: 'verworfen', sort: 3, dismissed: 1, discard: 'verify' });
  ins.run({ ...base, b: 'mitgefuehrt', sort: 4, pa: 930101, missing: '2026-02-15T00:00:00.000Z',
    verdict: 'weiterhin', reason: 'steht noch da', beleg: 'a', recheck_at: '2026-02-20T00:00:00.000Z' });
  // Kein Abschnitt verankert → Kapitel entscheidet.
  const ohne = ins.run({ ...base, b: 'kapitel-bearbeitet', sort: 5 }).lastInsertRowid;
  db.prepare('INSERT INTO continuity_issue_chapters (issue_id, chapter_id, sort_order) VALUES (?, ?, 0)').run(ohne, 93012);
  // Faktencheck nach dem Kontinuitätscheck angehängt: sein eigener Stand zählt.
  ins.run({ ...base, b: 'fakt', typ: 'faktenfehler', sort: 6, pb: 930102, updated: FAKT_AT });
}

test.before(() => {
  ctx = bootstrap();
  TOOLS = require('../../routes/jobs/chat-tools').TOOLS;
  db = require('../../db/connection').db;
  seed();
});
test.after(() => { ctx.cleanup(); });

const byText = (r) => Object.fromEntries(r.issues.map(i => [i.beschreibung, i]));

test('list_continuity_issues: Pipeline-Verwürfe fehlen, erledigte stehen markiert am Ende', () => {
  const r = call();
  const names = r.issues.map(i => i.beschreibung);
  assert.ok(!names.includes('verworfen'), 'Pipeline-Verwurf ist kein Befund');
  assert.equal(names.at(-1), 'erledigt');
  assert.equal(byText(r).erledigt.erledigt, true);
  assert.equal(byText(r)['offen-unberuehrt'].erledigt, undefined);
  assert.equal(r.total, 6);
  assert.equal(r.offen, 5);
  assert.match(r.hint, /erledigt/);
});

test('list_continuity_issues: changed_since_check je Abschnitt, Kapitel-Fallback, Faktencheck-Stand', () => {
  const m = byText(call());
  assert.equal(m['offen-unberuehrt'].changed_since_check, undefined);
  assert.equal(m['offen-bearbeitet'].changed_since_check, true);
  assert.equal(m['kapitel-bearbeitet'].changed_since_check, true);
  // Seite 930102 wurde vor dem Faktencheck bearbeitet, nicht danach.
  assert.equal(m.fakt.changed_since_check, undefined);
  // Nachprüfung (recheck_at) ist der Bezugspunkt, nicht der Check.
  assert.equal(m.mitgefuehrt.changed_since_check, undefined);
});

test('list_continuity_issues: Abschnitte, Nachprüfung und «nicht mehr gemeldet» im Ergebnis', () => {
  const m = byText(call());
  assert.deepEqual(m['offen-bearbeitet'].abschnitt_a, { page_id: 930101, page_name: 'Unberührt' });
  assert.deepEqual(m['offen-bearbeitet'].abschnitt_b, { page_id: 930102, page_name: 'Bearbeitet' });
  assert.equal(m['kapitel-bearbeitet'].abschnitt_a, undefined);
  assert.equal(m.mitgefuehrt.nicht_mehr_gemeldet_seit, '2026-02-15T00:00:00.000Z');
  assert.deepEqual(m.mitgefuehrt.nachpruefung,
    { urteil: 'weiterhin', begruendung: 'steht noch da', beleg: 'a', am: '2026-02-20T00:00:00.000Z' });
});

test('list_continuity_issues: Hinweis nennt quote_passage nur, wenn angeboten', () => {
  assert.match(call({}, ['list_continuity_issues', 'quote_passage']).hint, /quote_passage/);
  assert.doesNotMatch(call({}, ['list_continuity_issues']).hint, /quote_passage/);
});
