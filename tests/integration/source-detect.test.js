'use strict';
// Integration: Quellen-Erkennung (routes/jobs/source-detect.js).
//
// Geprueft wird die Kette zwischen Modell und Vorschlagsliste — genau das, was
// weder der Prompt-Unit-Test noch der Lookup-Unit-Test sieht: Normalisierung
// des Modell-Outputs, Dedup ueber Kapitel hinweg, Rueckwaertssuche der
// Fundstelle, Abgleich gegen die Bibliothek und die Lookup-Obergrenze.
//
// Der Register-Lookup laeuft ueber ein gestubbtes `fetch` — der Job darf in
// Tests keinen Fremd-Dienst anfassen.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap, waitForJob } = require('./_helpers/setup');

let ctx;
test.before(() => { ctx = bootstrap(); });
test.after(() => { ctx.cleanup(); });

const USER = 'tester@test.dev';

let _origFetch;
test.beforeEach(() => {
  ctx.mockAi.reset();
  ctx.dbSeed.reset();
  _origFetch = globalThis.fetch;
  // Default: kein Register erreichbar → alle Funde bleiben unbestaetigt. Tests,
  // die den Registerpfad brauchen, ueberschreiben das selbst.
  globalThis.fetch = async () => { throw new Error('kein Netz im Test'); };
  const { db } = require('../../db/connection');
  db.prepare('DELETE FROM book_source_links').run();
  db.prepare('DELETE FROM sources').run();
});
test.afterEach(() => { globalThis.fetch = _origFetch; });

/** Registriert die KI-Antwort des Erkennungs-Calls. */
function onDetect(respond) {
  ctx.mockAi.on(e => e.schemaKeys.includes('werke'), respond);
}

function runJob(bookId, opts = {}) {
  const jobId = ctx.shared.createJob('source-detect', bookId, USER, 'job.label.sourceDetect', null, bookId);
  const p = ctx.sourceDetect.runSourceDetectJob(jobId, bookId, USER, opts);
  return p.then(() => waitForJob(ctx.shared, jobId));
}

test('Fund wird normalisiert, die Fundstelle rueckwaerts gesucht', async () => {
  const BOOK_ID = 900;
  ctx.dbSeed.setBook({
    chapters: [{ id: 9010, book_id: BOOK_ID, name: 'Einleitung' }],
    pages: [{ id: 9020, book_id: BOOK_ID, chapter_id: 9010, name: 'Erste Seite', updated_at: '' }],
    pageBodies: {
      9020: '<p>Schon Kuhn hat in Die Struktur wissenschaftlicher Revolutionen gezeigt, '
          + 'dass Paradigmen springen. ' + 'Weiterer Text. '.repeat(40) + '</p>',
    },
  });

  onDetect({
    werke: [{
      typ: 'buch',
      titel: '  Die Struktur wissenschaftlicher   Revolutionen ',
      autoren: ['Thomas S. Kuhn'],
      jahr: 'um 1962',                       // Modell schreibt gern Prosa ins Jahresfeld
      container: '',
      erwaehnung: 'Schon Kuhn hat in Die Struktur wissenschaftlicher Revolutionen gezeigt',
    }],
  });

  const job = await runJob(BOOK_ID);
  assert.equal(job.status, 'done');
  const [v] = job.result.vorschlaege;

  assert.equal(v.title, 'Die Struktur wissenschaftlicher Revolutionen');  // Whitespace normalisiert
  assert.equal(v.year, '1962');                                          // Jahreszahl herausgezogen
  assert.deepEqual(v.authors, [{ family: 'Kuhn', given: 'Thomas S.' }]);
  assert.equal(v.csl_type, 'book');
  assert.equal(v.page_id, 9020);                                         // Fundstelle rueckwaerts gefunden
  assert.equal(v.chapter_name, 'Einleitung');
  assert.equal(v.verified, false);                                       // Register nicht erreichbar
  assert.equal(v.existing_source_id, null);
});

test('das Modell bekommt keine Metadaten-Felder zurueckgeschrieben', async () => {
  const BOOK_ID = 901;
  ctx.dbSeed.setBook({
    chapters: [{ id: 9011, book_id: BOOK_ID, name: 'K' }],
    pages: [{ id: 9021, book_id: BOOK_ID, chapter_id: 9011, name: 'S', updated_at: '' }],
    pageBodies: { 9021: '<p>' + 'Text. '.repeat(60) + '</p>' },
  });
  // Selbst wenn ein Provider zusaetzliche Felder halluziniert: sie duerfen den
  // Entwurf nicht erreichen — die Metadaten kommen ausschliesslich aus dem
  // Register.
  onDetect({
    werke: [{
      typ: 'buch', titel: 'Erfundenes Werk', autoren: [], jahr: '', container: '',
      erwaehnung: 'x', isbn: '9781111111111', publisher: 'Phantasieverlag', doi: '10.9999/fake',
    }],
  });

  const job = await runJob(BOOK_ID);
  const [v] = job.result.vorschlaege;
  assert.equal(v.isbn, null);
  assert.equal(v.publisher, null);
  assert.equal(v.doi, null);
});

test('ohne Titel und ohne Person kein Vorschlag', async () => {
  const BOOK_ID = 902;
  ctx.dbSeed.setBook({
    chapters: [{ id: 9012, book_id: BOOK_ID, name: 'K' }],
    pages: [{ id: 9022, book_id: BOOK_ID, chapter_id: 9012, name: 'S', updated_at: '' }],
    pageBodies: { 9022: '<p>' + 'Text. '.repeat(60) + '</p>' },
  });
  onDetect({ werke: [
    { typ: 'buch', titel: '   ', autoren: [], jahr: '1900', container: '', erwaehnung: 'x' },
    { typ: 'buch', titel: '', autoren: ['Michel Foucault'], jahr: '', container: '', erwaehnung: 'y' },
  ] });

  const job = await runJob(BOOK_ID);
  assert.equal(job.result.vorschlaege.length, 1);
  assert.equal(job.result.vorschlaege[0].title, null);
  assert.equal(job.result.vorschlaege[0].authors[0].family, 'Foucault');
});

test('bereits erfasste Quelle wird markiert, nicht geschluckt', async () => {
  const BOOK_ID = 903;
  ctx.dbSeed.setBook({
    chapters: [{ id: 9013, book_id: BOOK_ID, name: 'K' }],
    pages: [{ id: 9023, book_id: BOOK_ID, chapter_id: 9013, name: 'S', updated_at: '' }],
    pageBodies: { 9023: '<p>' + 'Text. '.repeat(60) + '</p>' },
  });
  const { createSource } = require('../../db/sources');
  const existing = createSource(USER, { csl_type: 'book', title: 'Der Prozess', authors: [{ family: 'Kafka' }] });

  onDetect({ werke: [
    { typ: 'buch', titel: 'der prozess', autoren: ['Franz Kafka'], jahr: '', container: '', erwaehnung: 'x' },
  ] });

  const job = await runJob(BOOK_ID);
  const [v] = job.result.vorschlaege;
  assert.equal(v.existing_source_id, existing.id);
  // Im Pool, aber diesem Buch nicht zugeordnet → die Karte bietet „zuordnen" an.
  assert.equal(v.existing_linked, false);
});

test('dasselbe Werk in zwei Kapiteln erscheint einmal', async () => {
  const BOOK_ID = 904;
  // Enges Token-Budget im Test-Bootstrap (_helpers/setup.js) → die zwei Kapitel
  // ueberschreiten SINGLE_PASS_LIMIT und laufen als mehrere Chunks. Der Mock liefert
  // in JEDEM Chunk dasselbe Werk — geprueft wird die Dedup ueber die Chunks hinweg.
  const filler = 'Ein langer Satz mit vielen Woertern zum Fuellen des Kontingents. '.repeat(900);
  ctx.dbSeed.setBook({
    chapters: [
      { id: 9014, book_id: BOOK_ID, name: 'Kap 1', position: 1 },
      { id: 9015, book_id: BOOK_ID, name: 'Kap 2', position: 2 },
    ],
    pages: [
      { id: 9024, book_id: BOOK_ID, chapter_id: 9014, name: 'S1', position: 1, updated_at: '' },
      { id: 9025, book_id: BOOK_ID, chapter_id: 9015, name: 'S2', position: 2, updated_at: '' },
    ],
    pageBodies: { 9024: `<p>${filler}</p>`, 9025: `<p>${filler}</p>` },
  });
  onDetect({ werke: [
    { typ: 'buch', titel: 'Das Kapital', autoren: ['Karl Marx'], jahr: '1867', container: '', erwaehnung: 'x' },
  ] });

  const job = await runJob(BOOK_ID);
  assert.ok(ctx.mockAi.log.length >= 2, 'Multi-Pass erwartet');
  assert.equal(job.result.vorschlaege.length, 1);
});

test('Registertreffer fuellt die Metadaten und setzt verified', async () => {
  const BOOK_ID = 905;
  ctx.dbSeed.setBook({
    chapters: [{ id: 9016, book_id: BOOK_ID, name: 'K' }],
    pages: [{ id: 9026, book_id: BOOK_ID, chapter_id: 9016, name: 'S', updated_at: '' }],
    pageBodies: { 9026: '<p>' + 'Text. '.repeat(60) + '</p>' },
  });
  onDetect({ werke: [
    { typ: 'buch', titel: 'Der Prozess', autoren: ['Franz Kafka'], jahr: '1925', container: '', erwaehnung: 'x' },
  ] });

  globalThis.fetch = async (url) => new Response(JSON.stringify({
    docs: [{
      title: 'Der Prozess', subtitle: 'Roman', author_name: ['Franz Kafka'],
      first_publish_year: 1925, publisher: ['Die Schmiede'], isbn: ['9783150094440'],
    }],
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });

  const job = await runJob(BOOK_ID);
  const [v] = job.result.vorschlaege;
  assert.equal(v.verified, true);
  assert.equal(v.register, 'openlibrary');
  assert.equal(v.title, 'Der Prozess: Roman');
  // Ein Suchtreffer ist ein Werk, keine Ausgabe: Verlag/ISBN gehoeren zu
  // irgendeiner der Ausgaben und werden nicht uebernommen (lib/source-lookup.js).
  assert.equal(v.publisher, null);
  assert.equal(v.isbn, null);
  assert.equal(job.result.verified, 1);
});

test('unerreichbares Register ist nicht fatal', async () => {
  const BOOK_ID = 906;
  ctx.dbSeed.setBook({
    chapters: [{ id: 9017, book_id: BOOK_ID, name: 'K' }],
    pages: [{ id: 9027, book_id: BOOK_ID, chapter_id: 9017, name: 'S', updated_at: '' }],
    pageBodies: { 9027: '<p>' + 'Text. '.repeat(60) + '</p>' },
  });
  onDetect({ werke: [
    { typ: 'buch', titel: 'Der Prozess', autoren: ['Franz Kafka'], jahr: '', container: '', erwaehnung: 'x' },
  ] });

  const job = await runJob(BOOK_ID);
  assert.equal(job.status, 'done');
  assert.equal(job.result.vorschlaege[0].verified, false);
});

test('fehlendes werke-Feld ist ein Fehler, leeres Array nicht', async () => {
  const BOOK_ID = 907;
  ctx.dbSeed.setBook({
    chapters: [{ id: 9018, book_id: BOOK_ID, name: 'K' }],
    pages: [{ id: 9028, book_id: BOOK_ID, chapter_id: 9018, name: 'S', updated_at: '' }],
    pageBodies: { 9028: '<p>' + 'Text. '.repeat(60) + '</p>' },
  });

  onDetect({ irgendwas: [] });
  const bad = await runJob(BOOK_ID);
  assert.equal(bad.status, 'error');

  ctx.mockAi.reset();
  onDetect({ werke: [] });
  const ok = await runJob(BOOK_ID);
  assert.equal(ok.status, 'done');
  assert.deepEqual(ok.result.vorschlaege, []);
});

// ── Lauf-Historie ────────────────────────────────────────────────────────────

test('ein Lauf mit Funden wird historisiert, ein leerer nicht', async () => {
  const BOOK_ID = 909;
  ctx.dbSeed.setBook({
    chapters: [{ id: 9040, book_id: BOOK_ID, name: 'K' }],
    pages: [{ id: 9041, book_id: BOOK_ID, chapter_id: 9040, name: 'S', updated_at: '' }],
    pageBodies: { 9041: '<p>' + 'Text. '.repeat(60) + '</p>' },
  });
  const { listDetectRuns, getDetectRun } = require('../../db/sources');

  onDetect({ werke: [
    { typ: 'buch', titel: 'Das Kapital', autoren: ['Karl Marx'], jahr: '1867', container: '', erwaehnung: 'x' },
  ] });
  const job = await runJob(BOOK_ID);
  assert.ok(job.result.runId, 'runId im Job-Payload erwartet');

  const runs = listDetectRuns(BOOK_ID, USER);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].found_count, 1);
  assert.equal(runs[0].scope, 'book');
  assert.equal(runs[0].scope_chapter_id, null);
  // Die Liste traegt bewusst kein result_json (grosse Laeufe, Kopfzeilen reichen).
  assert.ok(!('result_json' in runs[0]));

  const detail = getDetectRun(runs[0].id);
  assert.equal(detail.result.vorschlaege[0].title, 'Das Kapital');
  // Bibliotheks-Status wird NICHT mitgespeichert — er altert.
  assert.ok(!('existing_source_id' in detail.result.vorschlaege[0]));

  ctx.mockAi.reset();
  onDetect({ werke: [] });
  const leer = await runJob(BOOK_ID);
  assert.equal(leer.result.runId, null);
  assert.equal(listDetectRuns(BOOK_ID, USER).length, 1, 'leerer Lauf legt keine Zeile an');
});

test('Kapitel-Lauf haelt seinen Scope, ein geloeschtes Kapitel macht ihn nicht zum Buch-Lauf', async () => {
  const BOOK_ID = 910;
  ctx.dbSeed.setBook({
    chapters: [{ id: 9050, book_id: BOOK_ID, name: 'Kap X' }],
    pages: [{ id: 9051, book_id: BOOK_ID, chapter_id: 9050, name: 'S', updated_at: '' }],
    pageBodies: { 9051: '<p>' + 'Text. '.repeat(60) + '</p>' },
  });
  const { listDetectRuns, getDetectRun } = require('../../db/sources');
  const { db } = require('../../db/connection');

  onDetect({ werke: [
    { typ: 'buch', titel: 'Das Kapital', autoren: ['Karl Marx'], jahr: '', container: '', erwaehnung: 'x' },
  ] });
  const job = await runJob(BOOK_ID, { chapterId: 9050 });
  const run = getDetectRun(job.result.runId);
  assert.equal(run.scope, 'chapter');
  assert.equal(run.scope_chapter_id, 9050);
  assert.equal(run.scope_chapter_name, 'Kap X');   // Name kommt per JOIN, nicht als Snapshot

  db.prepare('DELETE FROM chapters WHERE chapter_id = ?').run(9050);
  const [after] = listDetectRuns(BOOK_ID, USER);
  assert.equal(after.scope, 'chapter', 'Scope bleibt — sonst laese sich der Lauf als Buch-Lauf');
  assert.equal(after.scope_chapter_id, null);
  assert.equal(after.scope_chapter_name, null);
});

test('Historie wird auf DETECT_RUN_KEEP begrenzt', () => {
  const BOOK_ID = 911;
  ctx.dbSeed.setBook({
    chapters: [{ id: 9060, book_id: BOOK_ID, name: 'K' }],
    pages: [{ id: 9061, book_id: BOOK_ID, chapter_id: 9060, name: 'S', updated_at: '' }],
    pageBodies: { 9061: '<p>kurz</p>' },
  });
  const { insertDetectRun, listDetectRuns, DETECT_RUN_KEEP } = require('../../db/sources');
  for (let i = 0; i < DETECT_RUN_KEEP + 4; i++) {
    insertDetectRun({ bookId: BOOK_ID, userEmail: USER, foundCount: i, result: { vorschlaege: [] } });
  }
  const runs = listDetectRuns(BOOK_ID, USER);
  assert.equal(runs.length, DETECT_RUN_KEEP);
  // Die neuesten bleiben: der aelteste Fund-Zaehler ist weg.
  assert.ok(runs.every(r => r.found_count >= 4));
});

test('Buch loeschen raeumt seine Laeufe mit weg (CASCADE)', () => {
  const BOOK_ID = 912;
  ctx.dbSeed.setBook({
    chapters: [{ id: 9070, book_id: BOOK_ID, name: 'K' }],
    pages: [{ id: 9071, book_id: BOOK_ID, chapter_id: 9070, name: 'S', updated_at: '' }],
    pageBodies: { 9071: '<p>kurz</p>' },
  });
  const { insertDetectRun, listDetectRuns } = require('../../db/sources');
  const { db } = require('../../db/connection');
  insertDetectRun({ bookId: BOOK_ID, userEmail: USER, foundCount: 1, result: { vorschlaege: [] } });
  assert.equal(listDetectRuns(BOOK_ID, USER).length, 1);
  db.prepare('DELETE FROM books WHERE book_id = ?').run(BOOK_ID);
  assert.equal(listDetectRuns(BOOK_ID, USER).length, 0);
});

test('Buch-Lauf mit Kapitel-ID ist per CHECK ausgeschlossen', () => {
  const BOOK_ID = 913;
  ctx.dbSeed.setBook({
    chapters: [{ id: 9080, book_id: BOOK_ID, name: 'K' }],
    pages: [{ id: 9081, book_id: BOOK_ID, chapter_id: 9080, name: 'S', updated_at: '' }],
    pageBodies: { 9081: '<p>kurz</p>' },
  });
  const { db } = require('../../db/connection');
  assert.throws(() => db.prepare(`
    INSERT INTO source_detect_runs (book_id, user_email, scope, scope_chapter_id, result_json)
    VALUES (?, ?, 'book', ?, '{}')
  `).run(BOOK_ID, USER, 9080), /CHECK/i);
});

test('annotateExisting rechnet den Bibliotheks-Status frisch', () => {
  const BOOK_ID = 914;
  ctx.dbSeed.setBook({
    chapters: [{ id: 9090, book_id: BOOK_ID, name: 'K' }],
    pages: [{ id: 9091, book_id: BOOK_ID, chapter_id: 9090, name: 'S', updated_at: '' }],
    pageBodies: { 9091: '<p>kurz</p>' },
  });
  const { annotateExisting } = ctx.sourceDetect;
  const { createSource, linkSource } = require('../../db/sources');
  const items = [{ title: 'Der Prozess' }, { title: 'Nie gehoertes Werk' }];

  // Vorher: nichts in der Bibliothek.
  let out = annotateExisting(items, USER, BOOK_ID);
  assert.equal(out[0].existing_source_id, null);
  assert.equal(out[0].existing_linked, false);

  // Erfasst, aber einem anderen Buch zugeordnet → bekannt, nicht verknuepft.
  const s = createSource(USER, { csl_type: 'book', title: 'Der Prozess' });
  out = annotateExisting(items, USER, BOOK_ID);
  assert.equal(out[0].existing_source_id, s.id);
  assert.equal(out[0].existing_linked, false);

  // Zugeordnet → verknuepft.
  linkSource(BOOK_ID, s.id, USER);
  out = annotateExisting(items, USER, BOOK_ID);
  assert.equal(out[0].existing_linked, true);
  assert.equal(out[1].existing_source_id, null, 'unbekanntes Werk bleibt unbekannt');
});

test('Kapitel-Scope durchsucht nur dieses Kapitel', async () => {
  const BOOK_ID = 908;
  ctx.dbSeed.setBook({
    chapters: [
      { id: 9019, book_id: BOOK_ID, name: 'Kap A', position: 1 },
      { id: 9029, book_id: BOOK_ID, name: 'Kap B', position: 2 },
    ],
    pages: [
      { id: 9030, book_id: BOOK_ID, chapter_id: 9019, name: 'A1', position: 1, updated_at: '' },
      { id: 9031, book_id: BOOK_ID, chapter_id: 9029, name: 'B1', position: 2, updated_at: '' },
    ],
    pageBodies: {
      9030: '<p>Nur in Kapitel A steht etwas. ' + 'Fuelltext. '.repeat(40) + '</p>',
      9031: '<p>Nur in Kapitel B steht etwas. ' + 'Fuelltext. '.repeat(40) + '</p>',
    },
  });
  onDetect({ werke: [] });

  const job = await runJob(BOOK_ID, { chapterId: 9019 });
  assert.equal(job.status, 'done');
  assert.equal(job.result.scopeName, 'Kap A');
  const prompt = ctx.mockAi.log.at(-1).prompt;
  assert.ok(prompt.includes('Nur in Kapitel A'));
  assert.ok(!prompt.includes('Nur in Kapitel B'));
});

// ── Abbruch, Kappung, Dedup ──────────────────────────────────────────────────

test('Abbruch waehrend des Register-Abgleichs historisiert keinen halben Lauf', async () => {
  const BOOK_ID = 920;
  ctx.dbSeed.setBook({
    chapters: [{ id: 9200, book_id: BOOK_ID, name: 'K' }],
    pages: [{ id: 9201, book_id: BOOK_ID, chapter_id: 9200, name: 'S', updated_at: '' }],
    pageBodies: { 9201: '<p>' + 'Text. '.repeat(60) + '</p>' },
  });
  const { listDetectRuns } = require('../../db/sources');
  onDetect({ werke: [
    { typ: 'buch', titel: 'Das Kapital', autoren: ['Karl Marx'], jahr: '1867', container: '', erwaehnung: 'x' },
    { typ: 'buch', titel: 'Der Prozess', autoren: ['Franz Kafka'], jahr: '1925', container: '', erwaehnung: 'y' },
  ] });
  const jobId = ctx.shared.createJob('source-detect', BOOK_ID, USER, 'job.label.sourceDetect', null, BOOK_ID);
  let seenSignal = null;
  globalThis.fetch = async (_url, init) => {
    seenSignal = init?.signal || null;
    ctx.shared.cancelJob(jobId, USER);   // User bricht mitten im ersten Lookup ab
    throw Object.assign(new Error('aborted'), { name: 'AbortError' });
  };
  ctx.shared.enqueueJob(jobId, () => ctx.sourceDetect.runSourceDetectJob(jobId, BOOK_ID, USER, {}));
  const job = await waitForJob(ctx.shared, jobId, { timeoutMs: 15000 });
  assert.equal(job.status, 'cancelled');
  assert.ok(seenSignal, 'Job-Signal erreicht den Register-Request');
  assert.equal(listDetectRuns(BOOK_ID, USER).length, 0, 'kein abgeschnittener Lauf in der Historie');
});

test('abgeschnittene Antwort im Single-Pass faellt auf Kapitel-Chunks zurueck', async () => {
  const BOOK_ID = 921;
  ctx.dbSeed.setBook({
    chapters: [
      { id: 9210, book_id: BOOK_ID, name: 'Kap 1', position: 1 },
      { id: 9211, book_id: BOOK_ID, name: 'Kap 2', position: 2 },
    ],
    pages: [
      { id: 9212, book_id: BOOK_ID, chapter_id: 9210, name: 'S1', position: 1, updated_at: '' },
      { id: 9213, book_id: BOOK_ID, chapter_id: 9211, name: 'S2', position: 2, updated_at: '' },
    ],
    pageBodies: { 9212: '<p>' + 'Erster Teil. '.repeat(30) + '</p>', 9213: '<p>' + 'Zweiter Teil. '.repeat(30) + '</p>' },
  });
  let calls = 0;
  onDetect((entry) => {
    calls++;
    // Der Buch-Prompt traegt beide Kapitel → abgeschnitten; je Kapitel passt es.
    if (entry.prompt.includes('Erster Teil') && entry.prompt.includes('Zweiter Teil')) {
      return { __raw: { text: '{"werke":[{"typ":"buch","titel":"Das Ka', truncated: true } };
    }
    return entry.prompt.includes('Erster Teil')
      ? { werke: [{ typ: 'buch', titel: 'Das Kapital', autoren: ['Karl Marx'], jahr: '1867', container: '', erwaehnung: 'a' }] }
      : { werke: [{ typ: 'buch', titel: 'Der Prozess', autoren: ['Franz Kafka'], jahr: '1925', container: '', erwaehnung: 'b' }] };
  });
  const job = await runJob(BOOK_ID);
  assert.equal(job.status, 'done', job.error);
  assert.equal(calls, 3, 'ein abgeschnittener Buch-Call + zwei Kapitel-Calls');
  assert.deepEqual(job.result.vorschlaege.map(v => v.title).sort(), ['Das Kapital', 'Der Prozess']);
});

test('Dedup-Schluessel trennt Buch- und Kapitel-Lauf', () => {
  const { sourceDetectDedupId } = ctx.sourceDetect;
  assert.notEqual(sourceDetectDedupId(5, null), sourceDetectDedupId(5, 7));
  assert.notEqual(sourceDetectDedupId(5, 7), sourceDetectDedupId(5, 8));
  assert.equal(sourceDetectDedupId(5, null), sourceDetectDedupId(5, undefined));
});

test('Register-Ausfall steht im Ergebnis, der Schutzschalter spart weitere Requests', async () => {
  const BOOK_ID = 930;
  ctx.dbSeed.setBook({
    chapters: [{ id: 9300, book_id: BOOK_ID, name: 'K' }],
    pages: [{ id: 9301, book_id: BOOK_ID, chapter_id: 9300, name: 'S', updated_at: '' }],
    pageBodies: { 9301: '<p>' + 'Text. '.repeat(60) + '</p>' },
  });
  const werke = ['Erstes Werk hier', 'Zweites Werk hier', 'Drittes Werk hier', 'Viertes Werk hier', 'Fuenftes Werk hier']
    .map(titel => ({ typ: 'buch', titel, autoren: [], jahr: '', container: '', erwaehnung: 'x' }));
  onDetect({ werke });
  let requests = 0;
  globalThis.fetch = async () => { requests++; throw new Error('Register down'); };

  const job = await runJob(BOOK_ID);
  assert.equal(job.status, 'done', job.error);
  const { REGISTER_TRIP } = require('../../lib/source-lookup');
  assert.equal(job.result.register_unavailable, true);
  assert.equal(job.result.register_failed, REGISTER_TRIP * 2);
  assert.equal(requests, REGISTER_TRIP * 2, 'nach dem Schalter kein Request mehr');
  assert.equal(job.result.vorschlaege.length, 5);
});

test('Register erreichbar: register_failed 0, register_unavailable false', async () => {
  const BOOK_ID = 931;
  ctx.dbSeed.setBook({
    chapters: [{ id: 9310, book_id: BOOK_ID, name: 'K' }],
    pages: [{ id: 9311, book_id: BOOK_ID, chapter_id: 9310, name: 'S', updated_at: '' }],
    pageBodies: { 9311: '<p>' + 'Text. '.repeat(60) + '</p>' },
  });
  onDetect({ werke: [{ typ: 'buch', titel: 'Ein Werk', autoren: [], jahr: '', container: '', erwaehnung: 'x' }] });
  globalThis.fetch = async () => new Response(JSON.stringify({ docs: [], message: { items: [] } }),
    { status: 200, headers: { 'Content-Type': 'application/json' } });
  const job = await runJob(BOOK_ID);
  assert.equal(job.result.register_failed, 0);
  assert.equal(job.result.register_unavailable, false);
});

test('dasselbe Werk mit und ohne Jahr ist ein Fund (mit Jahr)', async () => {
  const BOOK_ID = 932;
  ctx.dbSeed.setBook({
    chapters: [{ id: 9320, book_id: BOOK_ID, name: 'K' }],
    pages: [{ id: 9321, book_id: BOOK_ID, chapter_id: 9320, name: 'S', updated_at: '' }],
    pageBodies: { 9321: '<p>' + 'Text. '.repeat(60) + '</p>' },
  });
  onDetect({ werke: [
    { typ: 'buch', titel: 'Faust', autoren: ['Johann Wolfgang von Goethe'], jahr: '', container: '', erwaehnung: 'a' },
    { typ: 'buch', titel: 'Faust', autoren: ['Johann Wolfgang von Goethe'], jahr: '1808', container: '', erwaehnung: 'b' },
    { typ: 'buch', titel: 'Faust', autoren: ['Johann Wolfgang von Goethe'], jahr: '1832', container: '', erwaehnung: 'c' },
  ] });
  const job = await runJob(BOOK_ID);
  // Ohne Jahr geht im Fund mit Jahr auf; zwei verschiedene Jahre bleiben zwei.
  assert.deepEqual(job.result.vorschlaege.map(v => v.year).sort(), ['1808', '1832']);
});

test('Fundstelle wird trotz anderer Anfuehrungszeichen und Striche gefunden', async () => {
  const BOOK_ID = 933;
  ctx.dbSeed.setBook({
    chapters: [{ id: 9330, book_id: BOOK_ID, name: 'K' }],
    pages: [{ id: 9331, book_id: BOOK_ID, chapter_id: 9330, name: 'Fundseite', updated_at: '' }],
    pageBodies: { 9331: '<p>Schon in \u201EDer Prozess\u201C \u2013 so Kafka \u2013 heisst es, dass niemand schuldig sei. ' + 'Mehr. '.repeat(40) + '</p>' },
  });
  onDetect({ werke: [{
    typ: 'buch', titel: 'Der Prozess', autoren: ['Franz Kafka'], jahr: '', container: '',
    erwaehnung: 'Schon in "Der Prozess" - so Kafka - heisst es, dass niemand schuldig sei.',
  }] });
  const job = await runJob(BOOK_ID);
  assert.equal(job.result.vorschlaege[0].page_id, 9331);
});

test('Kappung: ein Kapitel wird rekursiv halbiert, bis jedes Stueck passt', async () => {
  const BOOK_ID = 934;
  const ids = [9341, 9342, 9343, 9344];
  const marks = ['Alpha', 'Beta', 'Gamma', 'Delta'];
  ctx.dbSeed.setBook({
    chapters: [{ id: 9340, book_id: BOOK_ID, name: 'Ein Kapitel' }],
    pages: ids.map((id, i) => ({ id, book_id: BOOK_ID, chapter_id: 9340, name: `S${i}`, position: i + 1, updated_at: '' })),
    pageBodies: Object.fromEntries(ids.map((id, i) => [id, `<p>${`Teil ${marks[i]}. `.repeat(30)}</p>`])),
  });
  onDetect((entry) => {
    const present = marks.filter(m => entry.prompt.includes(`Teil ${m}.`));
    // Mehr als ein Abschnitt im Prompt → die Antwort reisst ab.
    if (present.length > 1) return { __raw: { text: '{"werke":[{"typ":"buch","titel":"Das Ka', truncated: true } };
    return { werke: [{ typ: 'buch', titel: `Werk ${present[0]}`, autoren: [], jahr: '', container: '', erwaehnung: 'x' }] };
  });
  const job = await runJob(BOOK_ID);
  assert.equal(job.status, 'done', job.error);
  assert.deepEqual(job.result.vorschlaege.map(v => v.title).sort(), marks.map(m => `Werk ${m}`).sort());
});
