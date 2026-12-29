'use strict';
// Unit (Temp-DB): Kontinuitäts-Persistenz und deterministische Kandidaten.
//  - saveContinuityCheck übernimmt „kein Fehler" (nie „erledigt") auf wiedererkannte
//    Befunde eines neuen Laufs und speichert die Seiten-Anker; ein aufgehobenes „kein
//    Fehler" bleibt über Folgeläufe aufgehoben; Befunde ohne auflösbares Kapitel erben.
//  - saveFaktencheckIssues verliert beim Ersetzen der faktenfehler-Zeilen deren Triage nicht.
//  - buildAttributeContradictions: „Auftritt nach dem Tod", keine Hochzeit als
//    Einmal-Ereignis, Welt-Fakten nur bei gleicher Kategorie und ähnlicher Aussage.

const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('continuity-triage');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test';

require('../../db/migrations').runMigrations();
const { db } = require('../../db/connection');
const continuity = require('../../db/continuity');
const { buildAttributeContradictions } = require('../../routes/jobs/komplett/pruefung/attribute-check');

const USER = 'triage@example.com';
const NOW = '2026-10-04T10:00:00.000Z';
let seq = 0;

function newBook() {
  const bookId = 8000 + (++seq);
  db.prepare('INSERT OR IGNORE INTO app_users (email, display_name) VALUES (?, ?)').run(USER, 'T');
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)')
    .run(bookId, 'Buch ' + bookId, NOW, NOW, USER);
  return bookId;
}
function addChapter(bookId, name, pos) {
  const id = 91000 + (++seq);
  db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, bookId, name, pos, NOW);
  return id;
}
function addPage(bookId, chapterId, name) {
  const id = 61000 + (++seq);
  db.prepare('INSERT INTO pages (page_id, book_id, chapter_id, page_name, body_html, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, bookId, chapterId, name, '<p>x</p>', NOW);
  return id;
}
function addFigur(bookId, figId, name) {
  db.prepare('INSERT INTO figures (book_id, fig_id, name, updated_at, user_email) VALUES (?, ?, ?, ?, ?)')
    .run(bookId, figId, name, NOW, USER);
  return db.prepare('SELECT id FROM figures WHERE book_id = ? AND fig_id = ?').get(bookId, figId).id;
}

function issue(stelle_a, stelle_b, extra = {}) {
  return {
    schwere: 'kritisch', typ: 'figur', beschreibung: 'Marek stirbt und lebt wieder.',
    stelle_a, stelle_b, empfehlung: 'Tod abschwächen.', figuren: ['Marek'], kapitel: ['Kap 3', 'Kap 5'], ...extra,
  };
}

test('neuer Lauf übernimmt „kein Fehler", aber nicht „erledigt"', () => {
  const bookId = newBook();
  const c3 = addChapter(bookId, 'Kap 3', 1);
  const c5 = addChapter(bookId, 'Kap 5', 2);
  const pageId = addPage(bookId, c3, 'Angriff');
  const chMap = { 'Kap 3': c3, 'Kap 5': c5 };
  const figMap = { Marek: 'fig_1' };
  addFigur(bookId, 'fig_1', 'Marek');

  const first = continuity.saveContinuityCheck(bookId, USER, 's', 'm', [
    issue('Kap 3: «Marek lag reglos unter den Trümmern»', 'Kap 5: «Marek öffnete die Tür und lachte»', { page_a_id: pageId }),
    issue('Kap 3: «Er trug den blauen Mantel»', 'Kap 5: «Der Mantel war grün»', { typ: 'objekt' }),
  ], figMap, chMap);
  const latest1 = continuity.getLatestContinuityCheck(bookId, USER);
  assert.equal(latest1.issues[0].page_a_id, pageId, 'Seiten-Anker gespeichert');
  assert.equal(first.normalizedIssues[0].dismissed, false);
  continuity.setContinuityIssueDismissed(latest1.issues[0].id, true);
  continuity.setContinuityIssueResolved(latest1.issues[1].id, true);

  continuity.saveContinuityCheck(bookId, USER, 's2', 'm', [
    issue('Kap 3: «Marek lag reglos unter den Trümmern des Hauses»', 'Kap 5: «Marek öffnete lachend die Tür»'),
    issue('Kap 3: «Er trug den blauen Mantel seines Vaters»', 'Kap 5: «Der Mantel war plötzlich grün»', { typ: 'objekt' }),
    issue('Kap 3: «Lena hatte keine Schwester»', 'Kap 5: «Lenas Schwester rief an»', { figuren: ['Lena'] }),
  ], figMap, chMap);
  const latest2 = continuity.getLatestContinuityCheck(bookId, USER);
  assert.notEqual(latest2.id, latest1.id);
  assert.deepEqual(latest2.issues.map(i => [i.dismissed, i.resolved]), [[true, false], [false, false], [false, false]],
    'wiedergefundener „erledigt"-Befund ist nicht behoben → offen');
});

const MAREK_A = 'Kap 3: «Marek lag reglos unter den Trümmern»';
const MAREK_B = 'Kap 5: «Marek öffnete die Tür und lachte»';

test('dismiss → Lauf 2 erbt → aufheben → Lauf 3 bleibt offen', () => {
  const bookId = newBook();
  const chMap = { 'Kap 3': addChapter(bookId, 'Kap 3', 1), 'Kap 5': addChapter(bookId, 'Kap 5', 2) };
  const figMap = { Marek: 'fig_1' };
  addFigur(bookId, 'fig_1', 'Marek');
  const run = () => {
    continuity.saveContinuityCheck(bookId, USER, 's', 'm', [issue(MAREK_A, MAREK_B)], figMap, chMap);
    return continuity.getLatestContinuityCheck(bookId, USER).issues[0];
  };
  continuity.setContinuityIssueDismissed(run().id, true);
  const second = run();
  assert.equal(second.dismissed, true, 'Lauf 2 erbt „kein Fehler"');
  continuity.setContinuityIssueDismissed(second.id, false);
  assert.equal(run().dismissed, false, 'Lauf 3 bleibt offen — die ältere verworfene Kopie zählt nicht');
  assert.equal(run().dismissed, false, 'auch Lauf 4');
});

test('zwei ähnliche neue Befunde erben nicht beide von einem alten', () => {
  const bookId = newBook();
  const chMap = { 'Kap 3': addChapter(bookId, 'Kap 3', 1), 'Kap 5': addChapter(bookId, 'Kap 5', 2) };
  const figMap = { Marek: 'fig_1' };
  addFigur(bookId, 'fig_1', 'Marek');
  continuity.saveContinuityCheck(bookId, USER, 's', 'm', [issue(MAREK_A, MAREK_B)], figMap, chMap);
  continuity.setContinuityIssueDismissed(continuity.getLatestContinuityCheck(bookId, USER).issues[0].id, true);
  const { normalizedIssues } = continuity.saveContinuityCheck(bookId, USER, 's', 'm', [
    issue(MAREK_A, 'Kap 5: «Marek öffnete die Tür und lachte laut über den Witz des Wirts»'),
    issue(MAREK_A, MAREK_B),
  ], figMap, chMap);
  assert.deepEqual(normalizedIssues.map(i => i.dismissed), [false, true], 'nur der beste Überlapp erbt');
});

test('Befund ohne auflösbares Kapitel («Gesamtbuch») erbt „kein Fehler"', () => {
  const bookId = newBook();
  const chMap = { 'Kap 3': addChapter(bookId, 'Kap 3', 1) };
  const figMap = { Marek: 'fig_1' };
  addFigur(bookId, 'fig_1', 'Marek');
  const it = issue(MAREK_A, MAREK_B, { kapitel: ['Gesamtbuch'] });
  continuity.saveContinuityCheck(bookId, USER, 's', 'm', [it], figMap, chMap);
  const first = continuity.getLatestContinuityCheck(bookId, USER).issues[0];
  assert.deepEqual(first.chapter_ids, [], 'kein Kapitel aufgelöst');
  continuity.setContinuityIssueDismissed(first.id, true);
  continuity.saveContinuityCheck(bookId, USER, 's', 'm', [it], figMap, chMap);
  assert.equal(continuity.getLatestContinuityCheck(bookId, USER).issues[0].dismissed, true);
  // gemischt: ein aufgelöstes + ein unaufgelöstes Kapitel
  const mixed = issue(MAREK_A, MAREK_B, { kapitel: ['Kap 3', 'Gesamtbuch'] });
  continuity.saveContinuityCheck(bookId, USER, 's', 'm', [mixed], figMap, chMap);
  continuity.setContinuityIssueDismissed(continuity.getLatestContinuityCheck(bookId, USER).issues[0].id, true);
  continuity.saveContinuityCheck(bookId, USER, 's', 'm', [mixed], figMap, chMap);
  assert.equal(continuity.getLatestContinuityCheck(bookId, USER).issues[0].dismissed, true);
});

test('Faktencheck-Ersetzung behält die Triage ihrer Befunde', () => {
  const bookId = newBook();
  const fakt = { schwere: 'mittel', typ: 'faktenfehler', beschreibung: 'Die Mauer fiel 1989.', stelle_a: 'Berliner Mauer: fiel 1987', stelle_b: '', quelle: 'https://example.org', figuren: [], kapitel: [] };
  continuity.saveFaktencheckIssues(bookId, USER, 'm', [fakt], {}, {});
  const id = continuity.getLatestContinuityCheck(bookId, USER).issues[0].id;
  continuity.setContinuityIssueDismissed(id, true);
  continuity.saveFaktencheckIssues(bookId, USER, 'm', [fakt], {}, {});
  const issues = continuity.getLatestContinuityCheck(bookId, USER).issues;
  assert.equal(issues.length, 1, 'alte faktenfehler-Zeile ersetzt');
  assert.equal(issues[0].dismissed, true);
});

test('buildAttributeContradictions: Auftritt nach dem Tod, keine Hochzeit, nur vergleichbare Welt-Fakten', () => {
  const bookId = newBook();
  const k1 = addChapter(bookId, 'Eins', 1);
  const k2 = addChapter(bookId, 'Zwei', 2);
  const k3 = addChapter(bookId, 'Drei', 3);
  const marek = addFigur(bookId, 'fig_m', 'Marek');
  const lena = addFigur(bookId, 'fig_l', 'Lena');
  const ev = db.prepare(`INSERT INTO figure_events (figure_id, datum, datum_year, ereignis, subtyp, chapter_id, datum_unsicher)
                         VALUES (?, ?, ?, ?, ?, ?, 0)`);
  ev.run(marek, '1944', 1944, 'stirbt im Bombenangriff', 'tod', k2);
  ev.run(lena, '1950', 1950, 'heiratet Paul', 'hochzeit', k1);
  ev.run(lena, '1960', 1960, 'heiratet Karl', 'hochzeit', k3);
  const scene = (titel, chapterId) => {
    const { lastInsertRowid } = db.prepare('INSERT INTO figure_scenes (book_id, user_email, titel, chapter_id, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(bookId, USER, titel, chapterId, NOW);
    db.prepare('INSERT INTO scene_figures (scene_id, figure_id) VALUES (?, ?)').run(lastInsertRowid, marek);
  };
  scene('Marek im Keller', k1);
  scene('Marek kehrt heim', k3);
  const fact = (kategorie, subjekt, text, chapterId) => {
    const { lastInsertRowid } = db.prepare('INSERT INTO world_facts (book_id, kategorie, subjekt, fakt, user_email) VALUES (?, ?, ?, ?, ?)')
      .run(bookId, kategorie, subjekt, text, USER);
    db.prepare('INSERT INTO world_fact_chapters (fact_id, chapter_id) VALUES (?, ?)').run(lastInsertRowid, chapterId);
  };
  fact('ort', 'Die Fabrik', 'liegt am südlichen Stadtrand', k1);
  fact('ort', 'Die Fabrik', 'liegt am nördlichen Stadtrand', k3);
  fact('organisation', 'Die Fabrik', 'beschäftigt 200 Arbeiter', k2);

  const cands = buildAttributeContradictions(bookId, USER, { chapterOrder: [k1, k2, k3] });
  const tod = cands.find(c => c.attribut === 'Lebendig/tot');
  assert.ok(tod, 'Tod-Kandidat vorhanden');
  assert.equal(tod.wertB.kapitel, 'Drei', 'nur die Szene NACH dem Tod');
  assert.ok(tod.hinweis);
  assert.equal(cands[0], tod, 'Tod-Kandidat zuerst');
  assert.equal(cands.some(c => /Hochzeit/.test(c.attribut)), false, 'Hochzeit ist wiederholbar');
  const fabrik = cands.filter(c => c.entity === 'Die Fabrik');
  assert.equal(fabrik.length, 1);
  assert.equal(fabrik[0].typ, 'ort');
  assert.match(fabrik[0].wertA.wert + fabrik[0].wertB.wert, /südlichen.*nördlichen|nördlichen.*südlichen/);

  assert.equal(buildAttributeContradictions(bookId, USER).some(c => c.attribut === 'Lebendig/tot'), false,
    'ohne Kapitelreihenfolge kein Tod-Kandidat');
});

// ── Verworfene Befunde (discard_reason): sichtbar, nie offen, nie Triage-Quelle ──
test('verworfene Befunde: getrennt geliefert, nicht offen, nicht übernommen, wiederherstellbar', () => {
  const bookId = newBook();
  const chMap = { 'Kap 3': addChapter(bookId, 'Kap 3', 1), 'Kap 5': addChapter(bookId, 'Kap 5', 2) };
  const figMap = { Marek: 'fig_1' };
  addFigur(bookId, 'fig_1', 'Marek');
  const { discardedIssues } = continuity.saveContinuityCheck(bookId, USER, 's', 'm',
    [issue('Kap 3: «Er trug den blauen Mantel»', 'Kap 5: «Der Mantel war grün»', { typ: 'objekt' })],
    figMap, chMap,
    [{ ...issue(MAREK_A, MAREK_B), discard: { reason: 'verify', detail: '  Rückblende   in Kap 5. ' } },
     { ...issue('Kap 3: «Lena lachte»', 'Kap 5: «Lena weinte»', { figuren: [] }), discard: { reason: 'entwarnung' } }]);
  assert.equal(discardedIssues.length, 2);
  const latest = continuity.getLatestContinuityCheck(bookId, USER);
  assert.equal(latest.issues.length, 1, 'nur der offene Befund steht in issues');
  assert.deepEqual(latest.discarded.map(d => [d.discard_reason, d.discard_detail, d.discarded, d.dismissed]),
    [['verify', 'Rückblende in Kap 5.', true, false], ['entwarnung', null, true, false]]);
  // In der DB tragen Verwürfe dismissed=1 — Leser offener Befunde (Buch-Chat filtert
  // `dismissed = 0`) lassen sie so ohne eigene Änderung aus.
  const raw = db.prepare('SELECT dismissed FROM continuity_issues WHERE id = ?').get(latest.discarded[0].id);
  assert.equal(raw.dismissed, 1);

  // Folge-Lauf meldet den verworfenen Marek-Befund als echten: er ist OFFEN, nicht
  // „kein Fehler" — ein Pipeline-Verwurf ist keine Entscheidung des Autors.
  continuity.saveContinuityCheck(bookId, USER, 's2', 'm', [issue(MAREK_A, MAREK_B)], figMap, chMap);
  const next = continuity.getLatestContinuityCheck(bookId, USER);
  assert.equal(next.issues[0].dismissed, false);
  assert.deepEqual(next.discarded, []);
});

test('„doch ein Fehler": Aufheben macht den Verwurf zum offenen Befund', () => {
  const bookId = newBook();
  const chMap = { 'Kap 3': addChapter(bookId, 'Kap 3', 1), 'Kap 5': addChapter(bookId, 'Kap 5', 2) };
  continuity.saveContinuityCheck(bookId, USER, 's', 'm', [], {}, chMap,
    [{ ...issue(MAREK_A, MAREK_B), discard: { reason: 'zitat' } }]);
  const d = continuity.getLatestContinuityCheck(bookId, USER).discarded[0];
  continuity.setContinuityIssueDismissed(d.id, false);
  const after = continuity.getLatestContinuityCheck(bookId, USER);
  assert.deepEqual(after.discarded, []);
  assert.equal(after.issues.length, 1);
  assert.equal(after.issues[0].dismissed, false);
  assert.equal(after.issues[0].resolved, false);
});

test('CHECK: discard_reason nur mit dismissed=1 und bekanntem Grund', () => {
  const bookId = newBook();
  continuity.saveContinuityCheck(bookId, USER, 's', 'm', [issue(MAREK_A, MAREK_B)], {}, {});
  const id = continuity.getLatestContinuityCheck(bookId, USER).issues[0].id;
  assert.throws(() => db.prepare("UPDATE continuity_issues SET discard_reason = 'verify' WHERE id = ?").run(id));
  assert.throws(() => db.prepare("UPDATE continuity_issues SET dismissed = 1, discard_reason = 'egal' WHERE id = ?").run(id));
});

// ── Ausgemusterte Figuren (stale) fallen aus F4- und Anachronismus-Daten ─────────
test('F4/Anachronismus: Ereignisse ausgemusterter Figuren zählen nicht (db/figures/active.js)', () => {
  const { listFigureDeathsWithChapterNames, listDatedLifeEventsWithChapterNames } = require('../../db/content-names');
  const { buildAnachronismusData } = require('../../routes/jobs/komplett/pruefung/anachronismus');
  const bookId = newBook();
  const k1 = addChapter(bookId, 'Eins', 1);
  const aktiv = addFigur(bookId, 'fig_a', 'Anna');
  const alt = addFigur(bookId, 'fig_x', 'Xaver');
  db.prepare('UPDATE figures SET stale = 1 WHERE id = ?').run(alt);
  const ev = db.prepare(`INSERT INTO figure_events (figure_id, datum, datum_year, ereignis, subtyp, chapter_id, datum_unsicher)
                         VALUES (?, ?, ?, ?, ?, ?, 0)`);
  ev.run(aktiv, '1970', 1970, 'stirbt', 'tod', k1);
  ev.run(alt, '1800', 1800, 'stirbt', 'tod', k1);
  ev.run(alt, '1790', 1790, 'geboren', 'geburt', k1);
  assert.deepEqual(listFigureDeathsWithChapterNames(bookId, USER).map(r => r.fig_name), ['Anna']);
  assert.deepEqual(listDatedLifeEventsWithChapterNames(bookId, USER).map(r => r.fig_name), ['Anna']);

  // Anachronismus-Fallback (noch kein Zeitstrahl): Spanne nur aus aktiven Figuren.
  db.prepare('INSERT INTO book_settings (book_id, zeitlinie_real, updated_at) VALUES (?, 1, ?)').run(bookId, NOW);
  db.prepare('INSERT INTO world_facts (book_id, kategorie, subjekt, fakt, user_email) VALUES (?, ?, ?, ?, ?)')
    .run(bookId, 'technik', 'Telefon', 'Anna telefoniert mit dem Handy', USER);
  const data = buildAnachronismusData(bookId, USER);
  assert.equal(data.minYear, 1970, 'Xavers 1790/1800 spannen keine Erzählzeit');
  assert.equal(data.maxYear, 1970);
});

test('Kapitel eines Befunds: verankerte Abschnitte schlagen den KI-Kapitelnamen', () => {
  const bookId = newBook();
  const cVater = addChapter(bookId, 'Der Vater', 1);
  const cUnauff = addChapter(bookId, 'Der Unauffällige', 2);
  // Abschnitt «Der Vater» liegt im Kapitel «Der Unauffällige».
  const pVater = addPage(bookId, cUnauff, 'Der Vater');
  const chMap = { 'Der Vater': cVater, 'Der Unauffällige': cUnauff };
  const { normalizedIssues } = continuity.saveContinuityCheck(bookId, USER, 's', 'm', [
    // beide Stellen verankert → nur das Anker-Kapitel, der falsche KI-Name fällt weg
    issue('Der Vater: «a»', 'Der Vater: «b»', { page_a_id: pVater, page_b_id: pVater, kapitel: ['Der Vater'] }),
    // nur Stelle A verankert → Anker + KI-Kapitel der unverankerten Stelle
    issue('Der Vater: «a»', 'Der Vater: «b»', { page_a_id: pVater, kapitel: ['Der Vater'], typ: 'objekt' }),
  ], {}, chMap);
  assert.deepEqual(normalizedIssues[0].chapter_ids, [cUnauff]);
  assert.deepEqual(normalizedIssues[0].kapitel, ['Der Unauffällige']);
  assert.deepEqual(normalizedIssues[1].chapter_ids.sort(), [cVater, cUnauff].sort());
});

test('offener Befund, den der neue Lauf nicht meldet, wird mitgeführt — bis zur Triage', () => {
  const bookId = newBook();
  const c3 = addChapter(bookId, 'Kap 3', 1);
  const c5 = addChapter(bookId, 'Kap 5', 2);
  const chMap = { 'Kap 3': c3, 'Kap 5': c5 };
  const figMap = { Marek: 'fig_1' };
  addFigur(bookId, 'fig_1', 'Marek');
  const tod = issue('Kap 3: «Marek lag reglos unter den Trümmern»', 'Kap 5: «Marek öffnete die Tür und lachte»');
  const mantel = issue('Kap 3: «Er trug den blauen Mantel»', 'Kap 5: «Der Mantel war grün»', { typ: 'objekt' });
  const tv = issue('Kap 3: «Sie schauten TV Total im August»', 'Kap 5: «1999»', { typ: 'anachronismus' });
  const fakt = issue('Kap 3: «Bern liegt am Meer»', '', { typ: 'faktenfehler' });

  continuity.saveContinuityCheck(bookId, USER, 's1', 'm', [tod, mantel, tv], figMap, chMap);
  const l1 = continuity.getLatestContinuityCheck(bookId, USER);
  continuity.setContinuityIssueResolved(l1.issues[1].id, true);   // Mantel: erledigt
  db.prepare("UPDATE continuity_issues SET recheck_verdict = 'weiterhin', recheck_reason = 'r' WHERE id = ?").run(l1.issues[2].id);
  continuity.saveFaktencheckIssues(bookId, USER, 'm', [fakt], figMap, chMap);

  // Lauf 2 meldet nur den Tod wieder: TV wird mitgeführt, Mantel (erledigt) und Faktenfehler nicht.
  const r2 = continuity.saveContinuityCheck(bookId, USER, 's2', 'm', [tod], figMap, chMap);
  assert.equal(r2.missingCount, 1);
  const l2 = continuity.getLatestContinuityCheck(bookId, USER);
  assert.deepEqual(l2.issues.map(i => i.typ), ['figur', 'anachronismus']);
  const carried = l2.issues[1];
  assert.ok(carried.missing_since, 'missing_since gesetzt');
  assert.equal(l2.issues[0].missing_since, null);
  assert.deepEqual(carried.chapter_ids.sort(), [c3, c5].sort());
  assert.deepEqual(carried.figuren, ['Marek']);
  assert.equal(carried.recheck?.verdict, 'weiterhin', 'Nachprüf-Urteil wandert mit');

  // Lauf 3 meldet wieder nichts dazu: mitgeführt mit unverändertem missing_since.
  continuity.saveContinuityCheck(bookId, USER, 's3', 'm', [tod], figMap, chMap);
  const l3 = continuity.getLatestContinuityCheck(bookId, USER);
  assert.equal(l3.issues[1].missing_since, carried.missing_since);

  // Lauf 4 findet ihn wieder: normaler Befund, kein Duplikat.
  continuity.saveContinuityCheck(bookId, USER, 's4', 'm', [tod, tv], figMap, chMap);
  const l4 = continuity.getLatestContinuityCheck(bookId, USER);
  assert.equal(l4.issues.length, 2);
  assert.equal(l4.issues[1].missing_since, null);

  // Triagiert (erledigt) → der nächste Lauf ohne ihn führt ihn nicht mehr mit.
  continuity.setContinuityIssueResolved(l4.issues[1].id, true);
  const r5 = continuity.saveContinuityCheck(bookId, USER, 's5', 'm', [tod], figMap, chMap);
  assert.equal(r5.missingCount, 0);
});

test('«geändert»: Faktencheck-Befund misst am eigenen Schreibzeitpunkt, nicht am älteren Check', () => {
  const bookId = newBook();
  const c = addChapter(bookId, 'Kap', 1);
  const p = addPage(bookId, c, 'Abschnitt');
  const CHECK_AT = '2026-10-05T10:00:00.000Z';
  const EDIT_AT = '2026-10-06T10:00:00.000Z';   // nach dem Check, vor dem Faktencheck
  const FAKT_AT = '2026-10-07T10:00:00.000Z';
  db.prepare('UPDATE pages SET updated_at = ? WHERE page_id = ?').run(EDIT_AT, p);
  const cid = db.prepare('INSERT INTO continuity_checks (book_id, user_email, checked_at, summary) VALUES (?, ?, ?, ?)')
    .run(bookId, USER, CHECK_AT, 's').lastInsertRowid;
  const ins = db.prepare(`INSERT INTO continuity_issues
    (check_id, book_id, user_email, schwere, typ, beschreibung, page_a_id, sort_order, updated_at)
    VALUES (?, ?, ?, 'mittel', ?, ?, ?, ?, ?)`);
  ins.run(cid, bookId, USER, 'zeitlinie', 'kont', p, 0, CHECK_AT);
  ins.run(cid, bookId, USER, 'faktenfehler', 'fakt', p, 1, FAKT_AT);
  const by = Object.fromEntries(continuity.getLatestContinuityCheck(bookId, USER).issues.map(i => [i.beschreibung, i]));
  assert.equal(by.kont.changed, true, 'Kontinuitäts-Befund: Abschnitt nach dem Check bearbeitet');
  assert.equal(by.fakt.changed, false, 'Faktencheck lief nach der Bearbeitung — nicht «geändert»');
});
