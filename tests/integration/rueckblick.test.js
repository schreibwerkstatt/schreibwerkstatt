'use strict';
// Integration test: Tagebuch-Rückblick (rueckblick.js) — Single-Pass, Map-Reduce
// über Monate, Cache-HIT, Leerzustand, kein content-store-Write.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap, waitForJob } = require('./_helpers/setup');

let ctx;
test.before(() => { ctx = bootstrap(); });
test.after(() => { ctx.cleanup(); });

test.beforeEach(() => {
  ctx.mockAi.reset();
  ctx.dbSeed.reset();
});

function rueckblickResponse(summary = 'Ein ruhiger Monat.') {
  return {
    themen: [{ label: 'Arbeit', haeufigkeit: 2, belege: ['2024-03-04'] }],
    personen: [{ name: 'Anna', haeufigkeit: 3 }],
    orte: [{ name: 'Zürich', haeufigkeit: 1 }],
    bemerkenswerteTage: [{ datum: '2024-03-15', begruendung: 'großer Tag' }],
    zusammenfassung: summary,
  };
}

// Diary-Seiten: page_name = 'YYYY-MM-DD'. Ein Kapitel pro Jahr genügt.
function seedDiary(bookId, dates, { charsPerEntry = 60, updatedAt = '2024-12-31T10:00:00Z', bodies = {} } = {}) {
  const chapters = [{ id: bookId * 10, book_id: bookId, name: '2024' }];
  const pages = [];
  const pageBodies = {};
  dates.forEach((d, i) => {
    const pid = bookId * 100 + i;
    pages.push({ id: pid, book_id: bookId, chapter_id: bookId * 10, name: d, updated_at: updatedAt });
    pageBodies[pid] = bodies[d] || ('<p>' + `Heute war ein Tag. `.repeat(charsPerEntry) + '</p>');
  });
  ctx.dbSeed.setBook({ chapters, pages, pageBodies });
}

test('Single-Pass: ein Monat → 1 AI-Call, Ergebnis + Cache-Zeile', async () => {
  const BOOK_ID = 700;
  seedDiary(BOOK_ID, ['2024-03-04', '2024-03-15', '2024-03-22']);

  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung') && e.schemaKeys.includes('themen'),
    rueckblickResponse());

  const jobId = ctx.shared.createJob('rueckblick', BOOK_ID, 'tester@test.dev', 'job.label.rueckblick', { zeitraum: '2024-03' }, `${BOOK_ID}:2024-03`);
  ctx.shared.enqueueJob(jobId, () =>
    ctx.rueckblick.runRueckblickJob(jobId, BOOK_ID, 'tester@test.dev', '2024-03'));
  const job = await waitForJob(ctx.shared, jobId);

  assert.equal(job.status, 'done', `expected done, got ${job.status}: ${job.error || ''}`);
  assert.equal(job.result.rueckblick.zusammenfassung, 'Ein ruhiger Monat.');
  assert.equal(job.result.entryCount, 3);
  assert.equal(ctx.mockAi.log.length, 1);

  const cacheRow = ctx.dbSchema.db.prepare(
    'SELECT pages_sig FROM tagebuch_rueckblick_cache WHERE book_id = ? AND user_email = ? AND zeitraum = ?'
  ).get(BOOK_ID, 'tester@test.dev', '2024-03');
  assert.ok(cacheRow, 'Cache-Zeile fehlt nach 1. Run');

  // History-Zeile geschrieben (dauerhaft, re-öffenbar).
  const histRows = ctx.dbSchema.db.prepare(
    'SELECT zeitraum, result_json FROM tagebuch_rueckblicke WHERE book_id = ? AND user_email = ?'
  ).all(BOOK_ID, 'tester@test.dev');
  assert.equal(histRows.length, 1, 'eine History-Zeile nach 1. Run');
  assert.equal(histRows[0].zeitraum, '2024-03');
  assert.equal(JSON.parse(histRows[0].result_json).zusammenfassung, 'Ein ruhiger Monat.');
});

test('History: identischer Re-Run (Cache-HIT) dedupliziert, neues Ergebnis schreibt Zeile', async () => {
  const BOOK_ID = 707;
  const histCount = () => ctx.dbSchema.db.prepare(
    'SELECT COUNT(*) AS n FROM tagebuch_rueckblicke WHERE book_id = ? AND user_email = ?'
  ).get(BOOK_ID, 'tester@test.dev').n;

  seedDiary(BOOK_ID, ['2024-09-01', '2024-09-08']);
  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung'), rueckblickResponse());

  for (let i = 0; i < 2; i++) {
    const jobId = ctx.shared.createJob('rueckblick', BOOK_ID, 'tester@test.dev', 'job.label.rueckblick', { zeitraum: '2024-09' }, `${BOOK_ID}:2024-09_${i}`);
    ctx.shared.enqueueJob(jobId, () =>
      ctx.rueckblick.runRueckblickJob(jobId, BOOK_ID, 'tester@test.dev', '2024-09'));
    const job = await waitForJob(ctx.shared, jobId);
    assert.equal(job.status, 'done');
    assert.equal(job.result.fromCache, i === 1, `Lauf ${i}: fromCache=${i === 1}`);
  }
  // Cache-HIT im 2. Lauf → nur 1 AI-Call; identisches result_json → keine Duplikat-Zeile.
  assert.equal(ctx.mockAi.log.length, 1, 'Cache-HIT: kein 2. AI-Call');
  assert.equal(histCount(), 1, 'identischer Re-Run dedupliziert → eine History-Zeile');

  // Inhaltlich neuer Lauf (neuer Eintrag bricht den Cache, neue Zusammenfassung)
  // → zweite History-Zeile.
  ctx.mockAi.reset();
  seedDiary(BOOK_ID, ['2024-09-01', '2024-09-08', '2024-09-20']);
  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung'), rueckblickResponse('Ein bewegter Monat.'));
  const jobId3 = ctx.shared.createJob('rueckblick', BOOK_ID, 'tester@test.dev', 'job.label.rueckblick', { zeitraum: '2024-09' }, `${BOOK_ID}:2024-09_c`);
  ctx.shared.enqueueJob(jobId3, () =>
    ctx.rueckblick.runRueckblickJob(jobId3, BOOK_ID, 'tester@test.dev', '2024-09'));
  const job3 = await waitForJob(ctx.shared, jobId3);
  assert.equal(job3.status, 'done');
  assert.equal(job3.result.fromCache, false, 'neuer Eintrag → Cache-MISS');
  assert.equal(histCount(), 2, 'neues Ergebnis → zweite History-Zeile');
});

test('Zeitraum-Filter: nur Einträge des gewählten Monats', async () => {
  const BOOK_ID = 701;
  seedDiary(BOOK_ID, ['2024-03-04', '2024-03-15', '2024-04-02', '2023-12-31']);

  let seenEntryCount = null;
  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung'), (entry) => {
    // Prompt enthält die Einträge — zähle die Datums-Header des Monats März.
    // Einträge als Tags mit datum-Attribut (public/js/prompts/book-text-format.js).
    seenEntryCount = (entry.prompt.match(/datum="2024-03-/g) || []).length;
    return rueckblickResponse();
  });

  const jobId = ctx.shared.createJob('rueckblick', BOOK_ID, 'tester@test.dev', 'job.label.rueckblick', { zeitraum: '2024-03' }, `${BOOK_ID}:2024-03`);
  ctx.shared.enqueueJob(jobId, () =>
    ctx.rueckblick.runRueckblickJob(jobId, BOOK_ID, 'tester@test.dev', '2024-03'));
  const job = await waitForJob(ctx.shared, jobId);

  assert.equal(job.status, 'done');
  assert.equal(job.result.entryCount, 2, 'nur die zwei März-Einträge');
  assert.equal(seenEntryCount, 2);
});

test('Map-Reduce: Jahr über mehrere große Monate → Monats-Calls + Reduce', async () => {
  const BOOK_ID = 702;
  // 3 Monate × große Einträge → totalChars (~120K) überschreitet SINGLE_PASS_LIMIT
  // (113400 aus dem Test-Token-Budget in _helpers/setup.js).
  seedDiary(BOOK_ID, ['2024-01-10', '2024-02-10', '2024-03-10'], { charsPerEntry: 2110 });

  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung'), rueckblickResponse('Jahr.'));

  const jobId = ctx.shared.createJob('rueckblick', BOOK_ID, 'tester@test.dev', 'job.label.rueckblick', { zeitraum: '2024' }, `${BOOK_ID}:2024`);
  ctx.shared.enqueueJob(jobId, () =>
    ctx.rueckblick.runRueckblickJob(jobId, BOOK_ID, 'tester@test.dev', '2024'));
  const job = await waitForJob(ctx.shared, jobId, { timeoutMs: 8000 });

  assert.equal(job.status, 'done', `expected done, got ${job.status}: ${job.error || ''}`);
  assert.equal(ctx.mockAi.log.length, 4, '3 Monats-Analysen + 1 Reduce');
  assert.equal(job.result.rueckblick.zusammenfassung, 'Jahr.');
});

test('Map-Reduce: ein einzelner überlanger Monat wird größenbasiert gechunkt', async () => {
  const BOOK_ID = 708;
  // Alle Einträge im selben Monat (byMonth.size == 1), Summe > SINGLE_PASS_LIMIT →
  // kein Monats-Split möglich, also Größen-Chunking statt eines übergroßen Single-Pass.
  seedDiary(BOOK_ID, ['2024-03-01', '2024-03-08', '2024-03-15', '2024-03-22'], { charsPerEntry: 2110 });

  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung'), rueckblickResponse('März.'));

  const jobId = ctx.shared.createJob('rueckblick', BOOK_ID, 'tester@test.dev', 'job.label.rueckblick', { zeitraum: '2024-03' }, `${BOOK_ID}:2024-03`);
  ctx.shared.enqueueJob(jobId, () =>
    ctx.rueckblick.runRueckblickJob(jobId, BOOK_ID, 'tester@test.dev', '2024-03'));
  const job = await waitForJob(ctx.shared, jobId, { timeoutMs: 8000 });

  assert.equal(job.status, 'done', `expected done, got ${job.status}: ${job.error || ''}`);
  assert.equal(job.result.entryCount, 4);
  // Mehr als ein Call beweist: kein Single-Pass, obwohl nur ein Monat vorliegt.
  assert.ok(ctx.mockAi.log.length > 1, `erwartet Map-Reduce (>1 Call), war ${ctx.mockAi.log.length}`);
  assert.equal(job.result.rueckblick.zusammenfassung, 'März.');
});

test('Map-Reduce: ein überlanger Monat im Jahreslauf wird zusätzlich nach Grösse geteilt', async () => {
  const BOOK_ID = 721;
  // Januar allein (~120K) liegt über dem Budget je Teil (perChunk ≈ 56K), der
  // Februar ist klein. Ohne Teilung ginge der Januar als ein Call hinaus.
  seedDiary(BOOK_ID, ['2024-01-05', '2024-01-15', '2024-01-25', '2024-02-10'],
    { charsPerEntry: 2110, bodies: { '2024-02-10': '<p>Kurz.</p>' } });
  const sizes = [];
  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung'), ({ prompt }) => {
    if (prompt.includes('<verdichtete_facetten')) return { bemerkenswerteTage: [], zusammenfassung: 'Jahr.' };
    sizes.push((prompt.match(/datum="/g) || []).length);
    return rueckblickResponse('Teil.');
  });
  const job = await runRb(BOOK_ID, '2024', 'y');
  assert.equal(job.status, 'done', job.error || '');
  assert.ok(sizes.length >= 3, `Januar geteilt erwartet, Teil-Calls: ${JSON.stringify(sizes)}`);
  assert.ok(sizes.every(n => n <= 2), `kein Teil mit allen drei Januar-Einträgen: ${JSON.stringify(sizes)}`);
});

test('checked_at: Stand der gelesenen Einträge, nicht der Zeitpunkt des Speicherns', async () => {
  const BOOK_ID = 722;
  seedDiary(BOOK_ID, ['2024-05-01']);
  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung'), rueckblickResponse());
  const before = new Date().toISOString();
  const job = await runRb(BOOK_ID, '2024-05', 'a');
  assert.equal(job.status, 'done', job.error || '');
  const row = ctx.dbSchema.db.prepare(
    'SELECT created_at, checked_at FROM tagebuch_rueckblicke WHERE book_id = ?').get(BOOK_ID);
  assert.ok(row.checked_at, 'Insert setzt den Stand');
  assert.ok(row.checked_at >= before && row.checked_at <= row.created_at, JSON.stringify(row));
});

test('entry_count: Snapshot beim Insert, Touch nach reinem Lösch-Vorgang', async () => {
  const BOOK_ID = 709;
  const latest = () => ctx.dbSchema.db.prepare(
    `SELECT entry_count FROM tagebuch_rueckblicke WHERE book_id = ? AND user_email = ?
     ORDER BY created_at DESC, id DESC LIMIT 1`
  ).get(BOOK_ID, 'tester@test.dev');
  const histCount = () => ctx.dbSchema.db.prepare(
    'SELECT COUNT(*) AS n FROM tagebuch_rueckblicke WHERE book_id = ? AND user_email = ?'
  ).get(BOOK_ID, 'tester@test.dev').n;

  seedDiary(BOOK_ID, ['2024-10-01', '2024-10-08', '2024-10-20']);
  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung'), rueckblickResponse());

  const jobId1 = ctx.shared.createJob('rueckblick', BOOK_ID, 'tester@test.dev', 'job.label.rueckblick', { zeitraum: '2024-10' }, `${BOOK_ID}:2024-10_a`);
  ctx.shared.enqueueJob(jobId1, () =>
    ctx.rueckblick.runRueckblickJob(jobId1, BOOK_ID, 'tester@test.dev', '2024-10'));
  await waitForJob(ctx.shared, jobId1);
  assert.equal(latest().entry_count, 3, 'Insert speichert Eintrags-Snapshot');
  assert.equal(histCount(), 1);

  // Einen Eintrag löschen (Cache-MISS durch geänderten pages_sig), AI liefert
  // identisches Ergebnis → keine neue Zeile, aber entry_count-Snapshot wird aktualisiert.
  // Direktes SQL-Delete (der Seed ist additiv — Reseed würde die Seite nicht entfernen).
  ctx.dbSchema.db.prepare('DELETE FROM pages WHERE page_id = ?').run(BOOK_ID * 100 + 2);
  const jobId2 = ctx.shared.createJob('rueckblick', BOOK_ID, 'tester@test.dev', 'job.label.rueckblick', { zeitraum: '2024-10' }, `${BOOK_ID}:2024-10_b`);
  ctx.shared.enqueueJob(jobId2, () =>
    ctx.rueckblick.runRueckblickJob(jobId2, BOOK_ID, 'tester@test.dev', '2024-10'));
  const job2 = await waitForJob(ctx.shared, jobId2);
  assert.equal(job2.status, 'done');
  assert.equal(job2.result.fromCache, false, 'gelöschter Eintrag → Cache-MISS');
  assert.equal(histCount(), 1, 'identisches Ergebnis → keine Duplikat-Zeile');
  assert.equal(latest().entry_count, 2, 'Touch aktualisiert den Snapshot auf die neue Anzahl');
});

test('Cache-HIT: identischer 2. Lauf → 0 AI-Calls', async () => {
  const BOOK_ID = 703;
  seedDiary(BOOK_ID, ['2024-05-01', '2024-05-09']);
  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung'), rueckblickResponse());

  const jobId1 = ctx.shared.createJob('rueckblick', BOOK_ID, 'tester@test.dev', 'job.label.rueckblick', { zeitraum: '2024-05' }, `${BOOK_ID}:2024-05`);
  ctx.shared.enqueueJob(jobId1, () =>
    ctx.rueckblick.runRueckblickJob(jobId1, BOOK_ID, 'tester@test.dev', '2024-05'));
  const job1 = await waitForJob(ctx.shared, jobId1);
  assert.equal(job1.status, 'done');
  assert.equal(ctx.mockAi.log.length, 1);

  const jobId2 = ctx.shared.createJob('rueckblick', BOOK_ID, 'tester@test.dev', 'job.label.rueckblick', { zeitraum: '2024-05' }, `${BOOK_ID}:2024-05_b`);
  ctx.shared.enqueueJob(jobId2, () =>
    ctx.rueckblick.runRueckblickJob(jobId2, BOOK_ID, 'tester@test.dev', '2024-05'));
  const job2 = await waitForJob(ctx.shared, jobId2);
  assert.equal(job2.status, 'done');
  assert.equal(job2.result.rueckblick.zusammenfassung, 'Ein ruhiger Monat.');
  assert.equal(ctx.mockAi.log.length, 1, 'Cache-HIT: kein neuer AI-Call');
});

test('Leerer Zeitraum → result.empty, kein AI-Call', async () => {
  const BOOK_ID = 704;
  seedDiary(BOOK_ID, ['2024-03-04']);

  const jobId = ctx.shared.createJob('rueckblick', BOOK_ID, 'tester@test.dev', 'job.label.rueckblick', { zeitraum: '2024-08' }, `${BOOK_ID}:2024-08`);
  ctx.shared.enqueueJob(jobId, () =>
    ctx.rueckblick.runRueckblickJob(jobId, BOOK_ID, 'tester@test.dev', '2024-08'));
  const job = await waitForJob(ctx.shared, jobId);

  assert.equal(job.status, 'done');
  assert.equal(job.result.empty, true);
  assert.equal(ctx.mockAi.log.length, 0);
});

test('Pflichtfeld zusammenfassung fehlt → failJob', async () => {
  const BOOK_ID = 705;
  seedDiary(BOOK_ID, ['2024-06-01']);
  ctx.mockAi.on(() => true, { themen: [], personen: [], orte: [], bemerkenswerteTage: [] });

  const jobId = ctx.shared.createJob('rueckblick', BOOK_ID, 'tester@test.dev', 'job.label.rueckblick', { zeitraum: '2024-06' }, `${BOOK_ID}:2024-06`);
  ctx.shared.enqueueJob(jobId, () =>
    ctx.rueckblick.runRueckblickJob(jobId, BOOK_ID, 'tester@test.dev', '2024-06'));
  const job = await waitForJob(ctx.shared, jobId);

  assert.equal(job.status, 'error');
  assert.equal(job.error, 'job.error.rueckblickNoSummary');
});

test('kein content-store-Write: Buchinhalt bleibt unverändert', async () => {
  const BOOK_ID = 706;
  seedDiary(BOOK_ID, ['2024-07-01', '2024-07-02']);
  const before = ctx.dbSchema.db.prepare('SELECT page_id, body_html, updated_at FROM pages WHERE book_id = ? ORDER BY page_id').all(BOOK_ID);

  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung'), rueckblickResponse());
  const jobId = ctx.shared.createJob('rueckblick', BOOK_ID, 'tester@test.dev', 'job.label.rueckblick', { zeitraum: '2024-07' }, `${BOOK_ID}:2024-07`);
  ctx.shared.enqueueJob(jobId, () =>
    ctx.rueckblick.runRueckblickJob(jobId, BOOK_ID, 'tester@test.dev', '2024-07'));
  const job = await waitForJob(ctx.shared, jobId);
  assert.equal(job.status, 'done');

  const after = ctx.dbSchema.db.prepare('SELECT page_id, body_html, updated_at FROM pages WHERE book_id = ? ORDER BY page_id').all(BOOK_ID);
  assert.deepEqual(after, before, 'Seiteninhalt/updated_at unverändert (Job ist rein lesend)');
});

test('Belegprüfung: Daten ausserhalb der Einträge fallen, haeufigkeit aus den Belegen', async () => {
  const BOOK_ID = 710;
  seedDiary(BOOK_ID, ['2024-11-02', '2024-11-09']);
  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung'), {
    themen: [
      { label: 'Garten', haeufigkeit: 7, belege: ['2024-11-02', '2024-11-30'] },
      { label: 'Erfunden', haeufigkeit: 1, belege: ['2023-01-01'] },
    ],
    personen: [{ name: 'Anna', haeufigkeit: 3 }],
    orte: [],
    bemerkenswerteTage: [{ datum: '2024-11-09', begruendung: 'echt' }, { datum: '2024-11-15', begruendung: 'erfunden' }],
    zusammenfassung: 'November.',
  });

  const jobId = ctx.shared.createJob('rueckblick', BOOK_ID, 'tester@test.dev', 'job.label.rueckblick', { zeitraum: '2024-11' }, `${BOOK_ID}:2024-11`);
  ctx.shared.enqueueJob(jobId, () =>
    ctx.rueckblick.runRueckblickJob(jobId, BOOK_ID, 'tester@test.dev', '2024-11'));
  const job = await waitForJob(ctx.shared, jobId);

  assert.equal(job.status, 'done', `expected done, got ${job.status}: ${job.error || ''}`);
  const r = job.result.rueckblick;
  assert.deepEqual(r.themen, [{ label: 'Garten', haeufigkeit: 1, belege: ['2024-11-02'] }]);
  assert.deepEqual(r.personen, [], 'Person ohne Beleg entfällt');
  assert.deepEqual(r.bemerkenswerteTage.map(t => t.datum), ['2024-11-09']);

  // Gespeichert wird das geprüfte Ergebnis (History + Cache).
  const hist = ctx.dbSchema.db.prepare(
    'SELECT result_json FROM tagebuch_rueckblicke WHERE book_id = ? AND user_email = ?'
  ).get(BOOK_ID, 'tester@test.dev');
  assert.deepEqual(JSON.parse(hist.result_json).themen, r.themen);
});

function runRb(bookId, zeitraum, tag) {
  const jobId = ctx.shared.createJob('rueckblick', bookId, 'tester@test.dev', 'job.label.rueckblick', { zeitraum }, `${bookId}:${zeitraum}_${tag}`);
  ctx.shared.enqueueJob(jobId, () => ctx.rueckblick.runRueckblickJob(jobId, bookId, 'tester@test.dev', zeitraum));
  return waitForJob(ctx.shared, jobId, { timeoutMs: 8000 });
}

test('Speichern ohne Textänderung: Cache-HIT trotz neuem updated_at, Rückblick als unverändert bestätigt', async () => {
  const BOOK_ID = 711;
  seedDiary(BOOK_ID, ['2024-11-01', '2024-11-08']);
  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung'), rueckblickResponse());
  const first = await runRb(BOOK_ID, '2024-11', 'a');
  assert.equal(first.status, 'done');
  const row = () => ctx.dbSchema.db.prepare(
    'SELECT checked_at FROM tagebuch_rueckblicke WHERE book_id = ? AND zeitraum = ?').get(BOOK_ID, '2024-11');
  const erstellt = row().checked_at;
  assert.ok(erstellt, 'frisch erstellt: Stand = Zeitpunkt des Lesens');

  seedDiary(BOOK_ID, ['2024-11-01', '2024-11-08'], { updatedAt: '2025-01-05T10:00:00Z' });
  const second = await runRb(BOOK_ID, '2024-11', 'b');
  assert.equal(second.status, 'done');
  assert.equal(second.result.fromCache, true, 'Inhalts-Hash statt updated_at → kein neuer KI-Call');
  assert.equal(ctx.mockAi.log.length, 1);
  assert.ok(row().checked_at > erstellt, 'Stand nachgeführt → Aktualität springt zurück auf aktuell');
});

test('Textsuche im Job: Personen-Belege um Nennungen im Text ergänzt', async () => {
  const BOOK_ID = 712;
  seedDiary(BOOK_ID, ['2024-06-01', '2024-06-02', '2024-06-03'], { bodies: {
    '2024-06-01': '<p>Mit Anna am See.</p>',
    '2024-06-02': '<p>Annas Brief kam.</p>',
    '2024-06-03': '<p>Allein zu Hause.</p>',
  } });
  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung'), {
    themen: [], orte: [], bemerkenswerteTage: [], zusammenfassung: 'Juni.',
    personen: [{ name: 'Anna (Schwester)', aliase: [], belege: ['2024-06-01'] }],
  });
  const job = await runRb(BOOK_ID, '2024-06', 'a');
  assert.equal(job.status, 'done', job.error || '');
  const anna = job.result.rueckblick.personen[0];
  assert.equal(anna.name, 'Anna', 'Klammer-Zusatz aus dem Namen');
  assert.deepEqual(anna.belege, ['2024-06-01', '2024-06-02']);
  assert.equal(anna.haeufigkeit, 2);
});

test('Jahresrückblick übernimmt die Monats-Teilergebnisse: nur der Synthese-Call', async () => {
  const BOOK_ID = 713;
  seedDiary(BOOK_ID, ['2024-01-10', '2024-01-20', '2024-02-10']);
  const calls = [];
  // Der Antwort-Handler sieht nur Prompt/System — der Synthese-Prompt trägt die
  // bereits zusammengeführten Facetten.
  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung'), ({ prompt }) => {
    const synth = prompt.includes('<verdichtete_facetten');
    calls.push(synth ? 'synth' : 'voll');
    if (synth) return { bemerkenswerteTage: [], zusammenfassung: 'Jahr.' };
    const tag = /datum="(\d{4}-\d{2}-\d{2})"/.exec(prompt)[1];
    return { ...rueckblickResponse('Monat.'), themen: [{ label: 'Arbeit', belege: [tag] }] };
  });
  for (const m of ['2024-01', '2024-02']) assert.equal((await runRb(BOOK_ID, m, 'm')).status, 'done');
  assert.deepEqual(calls, ['voll', 'voll']);

  const year = await runRb(BOOK_ID, '2024', 'y');
  assert.equal(year.status, 'done', year.error || '');
  assert.deepEqual(calls, ['voll', 'voll', 'synth'], 'beide Monate aus dem Cache → nur die Synthese');
  assert.equal(year.result.rueckblick.zusammenfassung, 'Jahr.');
  assert.ok(year.result.rueckblick.themen.length > 0, 'Facetten aus den Monaten zusammengeführt');

  // Ein Monat ändert sich → sein Teilergebnis gilt nicht mehr: Single-Pass über das Jahr.
  seedDiary(BOOK_ID, ['2024-01-10', '2024-01-20', '2024-02-10'], { bodies: { '2024-02-10': '<p>Ganz neu.</p>' } });
  const year2 = await runRb(BOOK_ID, '2024', 'y2');
  assert.equal(year2.status, 'done');
  assert.deepEqual(calls.slice(3), ['voll'], 'nicht alle Monate aktuell → normaler Weg');
});

test('Jahresrückblick: ein nur aufs Jahr datierter Eintrag verwirft die Monats-Teilergebnisse nicht', async () => {
  const BOOK_ID = 714;
  seedDiary(BOOK_ID, ['2024-01-10', '2024-02-10', '2024 Jahresnotiz']);
  const calls = [];
  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung'), ({ prompt }) => {
    if (prompt.includes('<verdichtete_facetten')) { calls.push('synth'); return { bemerkenswerteTage: [], zusammenfassung: 'Jahr.' }; }
    const z = /<eintraege zeitraum="([^"]+)"/.exec(prompt)[1];
    calls.push(z);
    return { ...rueckblickResponse('Teil.'), themen: [], bemerkenswerteTage: [] };
  });
  for (const m of ['2024-01', '2024-02']) assert.equal((await runRb(BOOK_ID, m, 'm')).status, 'done');
  assert.deepEqual(calls, ['2024-01', '2024-02']);

  const year = await runRb(BOOK_ID, '2024', 'y');
  assert.equal(year.status, 'done', year.error || '');
  assert.deepEqual(calls.slice(2), ['2024', 'synth'], 'nur der Eintrag ohne Monat neu, die Monate aus dem Cache');
  assert.equal(year.result.entryCount, 3);
  const parts = ctx.dbSchema.db.prepare(
    "SELECT zeitraum FROM tagebuch_rueckblick_cache WHERE book_id = ? AND zeitraum LIKE '%#part' ORDER BY 1").all(BOOK_ID);
  assert.deepEqual(parts.map(r => r.zeitraum), ['2024-01#part', '2024-02#part'], 'kein Teilergebnis für die Rest-Gruppe');
});

test('Eintragszahl wie die Coverage: leerer Tag und ausgeschlossenes Kapitel zählen mit', async () => {
  const BOOK_ID = 715;
  seedDiary(BOOK_ID, ['2024-04-01', '2024-04-02', '2024-04-03'], { bodies: { '2024-04-03': '<p></p>' } });
  // Zweites, vom Export ausgeschlossenes Kapitel mit einem Eintrag desselben Monats.
  ctx.dbSeed.setBook({
    chapters: [{ id: BOOK_ID * 10 + 1, book_id: BOOK_ID, name: 'Privat' }],
    pages: [{ id: BOOK_ID * 100 + 50, book_id: BOOK_ID, chapter_id: BOOK_ID * 10 + 1, name: '2024-04-20', updated_at: '2024-12-31T10:00:00Z' }],
    pageBodies: { [BOOK_ID * 100 + 50]: '<p>Privater Eintrag mit Clara.</p>' },
  });
  ctx.dbSchema.db.prepare('UPDATE chapters SET excluded = 1 WHERE chapter_id = ?').run(BOOK_ID * 10 + 1);
  let prompt = '';
  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung'), (e) => { prompt = e.prompt; return rueckblickResponse(); });

  const job = await runRb(BOOK_ID, '2024-04', 'a');
  assert.equal(job.status, 'done', job.error || '');
  assert.ok(prompt.includes('Clara'), 'ausgeschlossenes Kapitel wird gelesen');
  const { rueckblickCoverage } = require('../../routes/history/reviews');
  const bucket = rueckblickCoverage(BOOK_ID, 'tester@test.dev').months['2024-04'];
  assert.equal(bucket.entries, 4);
  assert.equal(job.result.entryCount, 4);
  assert.equal(bucket.rueckblick.stale, false, 'frisch erstellt ist nicht veraltet');
});

test('Vorgänger-Rückblick: der letzte vorhandene derselben Körnung, auch über eine Lücke', async () => {
  const BOOK_ID = 716;
  seedDiary(BOOK_ID, ['2024-01-10', '2024-04-10']);
  const prompts = [];
  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung'), (e) => {
    prompts.push(e.prompt);
    return { ...rueckblickResponse('Teil.'), themen: [{ label: 'Umzug nach Basel', belege: [/datum="([\d-]+)"/.exec(e.prompt)[1]] }] };
  });
  assert.equal((await runRb(BOOK_ID, '2024-01', 'a')).status, 'done');
  assert.ok(!prompts[0].includes('<vorheriger_rueckblick'), 'kein Vorgänger vorhanden');
  assert.equal((await runRb(BOOK_ID, '2024-04', 'b')).status, 'done');
  assert.match(prompts[1], /<vorheriger_rueckblick zeitraum="2024-01"/);
  assert.match(prompts[1], /Umzug nach Basel/);
  assert.match(prompts[1], /Lücke|ohne Rückblick/, 'Abstand wird benannt');
});

test('Jahresrückblick: Synthese ordnet Monats-Labels zu einem Thema, Belege vereinigt', async () => {
  const BOOK_ID = 717;
  seedDiary(BOOK_ID, ['2024-01-10', '2024-02-10']);
  const labels = { '2024-01-10': 'Kulturpessimismus und Zivilisationskritik', '2024-02-10': 'Untergang des Abendlandes' };
  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung'), ({ prompt }) => {
    if (prompt.includes('<verdichtete_facetten')) {
      return { themen: [{ label: 'Kulturkritik', quellLabels: Object.values(labels) }], bemerkenswerteTage: [], zusammenfassung: 'Jahr.' };
    }
    const tag = /datum="(\d{4}-\d{2}-\d{2})"/.exec(prompt)[1];
    return { ...rueckblickResponse('Monat.'), personen: [], orte: [], bemerkenswerteTage: [], themen: [{ label: labels[tag], belege: [tag] }] };
  });
  for (const m of ['2024-01', '2024-02']) assert.equal((await runRb(BOOK_ID, m, 'm')).status, 'done');
  const year = await runRb(BOOK_ID, '2024', 'y');
  assert.equal(year.status, 'done', year.error || '');
  assert.deepEqual(year.result.rueckblick.themen.map(t => [t.label, t.belege, t.haeufigkeit]),
    [['Kulturkritik', ['2024-01-10', '2024-02-10'], 2]]);
});

test('Umdatierter Eintrag: neuer KI-Lauf statt Cache-Treffer mit gestrichenen Belegen', async () => {
  const BOOK_ID = 718;
  const bodies = { '2024-05-07': '<p>Gleicher Text.</p>', '2024-05-08': '<p>Gleicher Text.</p>' };
  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung'), ({ prompt }) => {
    const tag = /datum="([\d-]+)"/.exec(prompt)[1];
    return { themen: [{ label: 'Umzug', belege: [tag] }], personen: [], orte: [], bemerkenswerteTage: [{ datum: tag, begruendung: 'x' }], zusammenfassung: 'Mai.' };
  });
  seedDiary(BOOK_ID, ['2024-05-07'], { bodies });
  assert.equal((await runRb(BOOK_ID, '2024-05', 'a')).status, 'done');
  seedDiary(BOOK_ID, ['2024-05-08'], { bodies }); // gleiche id, gleicher Text, anderer Name
  const job = await runRb(BOOK_ID, '2024-05', 'b');
  assert.equal(job.result.fromCache, false);
  assert.deepEqual(job.result.rueckblick.themen.map(t => t.belege), [['2024-05-08']]);
  assert.equal(job.result.rueckblick.bemerkenswerteTage.length, 1);
});

test('Jahr in einem einzigen Monat, zu gross: ein Stück überschreibt das Monats-Teilergebnis nicht', async () => {
  const BOOK_ID = 719;
  const gross = '<p>' + 'Heute war ein Tag. '.repeat(1900) + '</p>'; // ein Eintrag je Stück, aber unter dem Budget je Teil
  const names = ['2024-06 Notizen', '2024-06-10', '2024-06-20', '2024-06-25'];
  seedDiary(BOOK_ID, names, { bodies: Object.fromEntries(names.map(n => [n, gross])) });
  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung'), { ...rueckblickResponse('Teil.'), themen: [], bemerkenswerteTage: [] });
  const sig = () => ctx.dbSchema.db.prepare(
    "SELECT pages_sig FROM tagebuch_rueckblick_cache WHERE book_id = ? AND zeitraum = '2024-06#part'").get(BOOK_ID)?.pages_sig;
  assert.equal((await runRb(BOOK_ID, '2024-06', 'm')).status, 'done');
  const before = sig();
  assert.ok(before);
  assert.equal((await runRb(BOOK_ID, '2024', 'y')).status, 'done');
  assert.equal(sig(), before);
});
