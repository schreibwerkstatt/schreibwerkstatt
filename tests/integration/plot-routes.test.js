'use strict';
// Integration: Plot-Werkstatt-Routen (routes/plot.js) — Validierung + Struktur-
// Integrität über HTTP:
//  - POST/PATCH /plot/beats: INVALID_INTENSITAET / INVALID_STATUS / INVALID_FLAG,
//    Antwort trägt occ_count + occ_top wie GET /plot
//  - PATCH /plot/acts: archiviert nur true/false/0/1
//  - POST /plot/acts mit thread_id: nur für geforkte Stränge (THREAD_NOT_FORKED)
//  - PUT /plot/beats/order + /plot/acts/order: 400 mit error_code, nichts geschrieben
//  - Strang-Figurenbindung exklusiv (THREAD_FIGURE_CONFLICT, gegenseitiges Leeren)
//  - GET /plot/time-check: Chronologie pro Lane, geerbte Strang-Hauptfigur
//  - GET /plot/links: Gegenrichtung je Achse, pro (Buch, User), Reader 403
//  - Fremd-Zugriff (:id-Routen → 404), fremde/unbekannte Referenzen → 400
//    (THREAD_NOT_FOUND, FIGURE_NOT_FOUND, CHAPTER_NOT_FOUND), Feld-Typen
//    (INVALID_FIELD), Guard vor Feld-Validierung (BOOKID_REQ/403), Strang-Reorder,
//    Kanten-Fehler (nur Validierungs-Codes 400), geerbtes Kapitel im Indikator

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const OWNER = 'autor@test.dev';
const OTHER = 'eindringling@test.dev';
const BOOK = 9521;
const NOW = '2026-01-01T00:00:00.000Z';

let ctx; let db; let srv; let plotDb;

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  plotDb = require('../../db/plot');
  seedBook({ id: BOOK, name: 'Plotbuch', user: OWNER, now: NOW });
  require('../../db/book-access').grantAccess(BOOK, OTHER, 'editor', OWNER);

  srv = await startApp({ user: OWNER, mount: (app) => {
    app.use('/plot', require('../../routes/plot'));
    app.use((err, _req, res, _next) => { res.status(500).json({ error_code: 'INTERNAL', message: err.message }); });
  } });
});
test.after(async () => { if (srv) await srv.close(); ctx.cleanup(); });

test('GET /plot: beatAnchor.ranAt ist null, solange nie verankert wurde', async () => {
  const r = await srv.api('GET', `/plot?book_id=${BOOK}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.beatAnchor.ranAt, null);
});

test('POST /beats: Validierung + Anker-Felder in der Antwort', async () => {
  const act = (await srv.api('POST', '/plot/acts', { book_id: BOOK, name: 'Akt V' })).json;
  for (const [patch, code] of [
    [{ intensitaet: 7 }, 'INVALID_INTENSITAET'],
    [{ intensitaet: 'x' }, 'INVALID_INTENSITAET'],
    [{ intensitaet: 2.5 }, 'INVALID_INTENSITAET'],
    [{ status: 'fertig' }, 'INVALID_STATUS'],
    [{ verworfen: 'false' }, 'INVALID_FLAG'],
  ]) {
    const r = await srv.api('POST', '/plot/beats', { book_id: BOOK, act_id: act.id, titel: 'X', ...patch });
    assert.equal(r.status, 400, JSON.stringify(patch));
    assert.equal(r.json.error_code, code);
  }
  const ok = await srv.api('POST', '/plot/beats', { book_id: BOOK, act_id: act.id, titel: 'Gut', intensitaet: '3', verworfen: false });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.intensitaet, 3);
  assert.equal(ok.json.occ_count, 0);
  assert.deepEqual(ok.json.occ_top, []);
});

test('PATCH /beats: Validierung, Antwort mit occ_count/occ_top aus dem Ist-Index', async () => {
  const act = (await srv.api('POST', '/plot/acts', { book_id: BOOK, name: 'Akt P' })).json;
  const beat = (await srv.api('POST', '/plot/beats', { book_id: BOOK, act_id: act.id, titel: 'P', status: 'im_buch' })).json;
  assert.equal((await srv.api('PATCH', `/plot/beats/${beat.id}`, { intensitaet: 0 })).json.error_code, 'INVALID_INTENSITAET');
  assert.equal((await srv.api('PATCH', `/plot/beats/${beat.id}`, { verworfen: 'ja' })).json.error_code, 'INVALID_FLAG');
  assert.equal((await srv.api('PATCH', `/plot/beats/${beat.id}`, { status: 'x' })).json.error_code, 'INVALID_STATUS');
  db.prepare("INSERT INTO pages (page_id, book_id, page_name, updated_at) VALUES (952101, ?, 'Seite P', ?)").run(BOOK, NOW);
  plotDb.replaceBeatOccurrences(beat.id, BOOK, [{ kind: 'page', pageId: 952101, score: 0.7, snippet: 'da', source: 'semantic' }]);
  const r = await srv.api('PATCH', `/plot/beats/${beat.id}`, { intensitaet: null, verworfen: 0 });
  assert.equal(r.status, 200);
  assert.equal(r.json.occ_count, 1);
  assert.equal(r.json.occ_top[0].page_id, 952101);
});

test('GET /plot: beatAnchor.ranAt nach einer Verankerung gesetzt', async () => {
  const r = await srv.api('GET', `/plot?book_id=${BOOK}`);
  assert.match(String(r.json.beatAnchor.ranAt), /^\d{4}-\d{2}-\d{2}T/);
});

test('PATCH /acts: archiviert nur als Flag', async () => {
  const act = (await srv.api('POST', '/plot/acts', { book_id: BOOK, name: 'Akt A' })).json;
  assert.equal((await srv.api('PATCH', `/plot/acts/${act.id}`, { archiviert: 'true' })).json.error_code, 'INVALID_FLAG');
  const ok = await srv.api('PATCH', `/plot/acts/${act.id}`, { archiviert: true });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.archiviert, 1);
});

test('POST /acts mit thread_id nur für geforkte Stränge; Reorder-Fehler als 400', async () => {
  const B = BOOK;
  const shared = (await srv.api('POST', '/plot/acts', { book_id: B, name: 'Geteilt F' })).json;
  const thread = (await srv.api('POST', '/plot/threads', { book_id: B, name: 'Strang F' })).json;
  const r1 = await srv.api('POST', '/plot/acts', { book_id: B, name: 'Eigen', thread_id: thread.id });
  assert.equal(r1.status, 400);
  assert.equal(r1.json.error_code, 'THREAD_NOT_FORKED');
  const beat = (await srv.api('POST', '/plot/beats', { book_id: B, act_id: shared.id, thread_id: thread.id, titel: 'F' })).json;
  assert.equal((await srv.api('POST', `/plot/threads/${thread.id}/fork-acts`)).status, 200);
  const own = (await srv.api('POST', '/plot/acts', { book_id: B, name: 'Eigen 2', thread_id: thread.id }));
  assert.equal(own.status, 200);
  assert.equal(own.json.thread_id, thread.id);

  // Strang-Beat auf geteilten Akt zurückziehen: Strang ist geforkt → verboten.
  const before = plotDb.getBeat(beat.id);
  const m = await srv.api('PUT', '/plot/beats/order', { book_id: B, order: [{ actId: shared.id, threadId: thread.id, beatIds: [beat.id] }] });
  assert.equal(m.status, 400);
  assert.equal(m.json.error_code, 'ACT_THREAD_MISMATCH');
  assert.equal(plotDb.getBeat(beat.id).act_id, before.act_id);

  const foreignAct = (await srv.api('POST', '/plot/acts', { book_id: B, name: 'Fremd' }, { as: OTHER })).json;
  const f = await srv.api('PUT', '/plot/beats/order', { book_id: B, order: [{ actId: foreignAct.id, beatIds: [beat.id] }] });
  assert.equal(f.json.error_code, 'ACT_MISMATCH');
  const g = await srv.api('PUT', '/plot/beats/order', { book_id: B, order: ['quatsch'] });
  assert.equal(g.json.error_code, 'ORDER_INVALID');

  const mixed = await srv.api('PUT', '/plot/acts/order', { book_id: B, order: [shared.id, own.json.id] });
  assert.equal(mixed.status, 400);
  assert.equal(mixed.json.error_code, 'ACT_SCOPE_MIXED');
});

test('Strang-Figurenbindung exklusiv', async () => {
  db.prepare(`INSERT INTO figures (book_id, user_email, fig_id, name, kurzname, updated_at) VALUES (?, ?, 'fig_ex', 'Ex', 'Ex', ?)`).run(BOOK, OWNER, NOW);
  const draft = require('../../db/draft-figures').createDraftFigure(BOOK, OWNER, { name: 'Werk', mindmap: {} });
  const both = await srv.api('POST', '/plot/threads', { book_id: BOOK, name: 'Beide', figure_id: 'fig_ex', draft_figure_id: draft.id });
  assert.equal(both.status, 400);
  assert.equal(both.json.error_code, 'THREAD_FIGURE_CONFLICT');
  const t = (await srv.api('POST', '/plot/threads', { book_id: BOOK, name: 'Werkstatt', draft_figure_id: draft.id })).json;
  assert.equal(t.draft_figure_id, draft.id);
  const p = (await srv.api('PATCH', `/plot/threads/${t.id}`, { figure_id: 'fig_ex' })).json;
  assert.equal(p.fig_id, 'fig_ex');
  assert.equal(p.draft_figure_id, null);
  const back = (await srv.api('PATCH', `/plot/threads/${t.id}`, { draft_figure_id: draft.id })).json;
  assert.equal(back.draft_figure_id, draft.id);
  assert.equal(back.figure_id, null);
});

test('GET /time-check: Chronologie pro Lane + geerbte Strang-Hauptfigur', async () => {
  const B = 9522;
  seedBook({ id: B, name: 'Zeitbuch', user: OWNER, now: NOW });
  require('../../db/book-settings').saveBookSettings(B, { language: 'de', region: 'CH', buchtyp: null, buch_kontext: null, erzaehlperspektive: null, erzaehlzeit: null, is_finished: 0, allow_lektor_book_chat: 0, daily_goal_chars: null, orte_real: 0, schauplatz_land: null, goal_target_chars: null, goal_deadline: null, stilprofil: null, zeitlinie_real: 1 });
  db.prepare(`INSERT INTO figures (book_id, user_email, fig_id, name, kurzname, geburtstag, updated_at) VALUES (?, ?, 'fig_mara', 'Mara', 'Mara', '1979', ?)`).run(B, OWNER, NOW);
  const act = (await srv.api('POST', '/plot/acts', { book_id: B, name: 'Akt Z' })).json;
  const tA = (await srv.api('POST', '/plot/threads', { book_id: B, name: 'A', figure_id: 'fig_mara' })).json;
  const tB = (await srv.api('POST', '/plot/threads', { book_id: B, name: 'B' })).json;
  // Lane A spielt 1987, Lane B 1950 → kein Bruch (parallel). Lane A: Mara erbt.
  await srv.api('POST', '/plot/beats', { book_id: B, act_id: act.id, thread_id: tA.id, titel: 'A1', zeit: '1987' });
  await srv.api('POST', '/plot/beats', { book_id: B, act_id: act.id, thread_id: tB.id, titel: 'B1', zeit: '1950' });
  await srv.api('POST', '/plot/beats', { book_id: B, act_id: act.id, thread_id: tA.id, titel: 'A2', zeit: '1975' });
  const r = await srv.api('GET', `/plot/time-check?book_id=${B}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.scanned, true);
  const codes = r.json.befunde.map(f => `${f.code}:${f.beat}`).sort();
  // A2 (1975) liegt vor A1 (1987) in derselben Lane → Bruch; B1 (1950) nicht.
  // A2 spielt vor Maras Geburt (1979) — Mara ist nur über den Strang beteiligt.
  assert.ok(codes.includes('chronologieBruch:A2'), codes.join(','));
  assert.ok(!codes.some(c => c.endsWith(':B1') && c.startsWith('chronologieBruch')), codes.join(','));
  assert.ok(codes.includes('beatVorGeburt:A2'), codes.join(','));
  // Ein Kind im Beat ist kein Befund mehr (Alter steht an der Karte).
  assert.ok(!codes.some(c => c.startsWith('figurKindImBeat')), codes.join(','));
});

test('Zeitfenster im Payload + figurAnZweiOrten über die Route (Orts-Hierarchie buchweit)', async () => {
  const B = 9523;
  seedBook({ id: B, name: 'Ortsbuch', user: OWNER, now: NOW });
  db.prepare(`INSERT INTO figures (book_id, user_email, fig_id, name, kurzname, updated_at) VALUES (?, ?, 'fig_jo', 'Jo', 'Jo', ?)`).run(B, OWNER, NOW);
  const zh = db.prepare(`INSERT INTO locations (book_id, loc_id, name, user_email, updated_at) VALUES (?, 'zh', 'Zürich', ?, ?)`).run(B, OWNER, NOW).lastInsertRowid;
  db.prepare(`INSERT INTO locations (book_id, loc_id, name, user_email, updated_at, parent_id) VALUES (?, 'alt', 'Altstadt', ?, ?, ?)`).run(B, OWNER, NOW, zh);
  db.prepare(`INSERT INTO locations (book_id, loc_id, name, user_email, updated_at) VALUES (?, 'be', 'Berlin', ?, ?)`).run(B, OWNER, NOW);
  const act = (await srv.api('POST', '/plot/acts', { book_id: B, name: 'Akt O' })).json;
  const mk = (titel, zeit, loc) => srv.api('POST', '/plot/beats', {
    book_id: B, act_id: act.id, titel, zeit, figure_ids: ['fig_jo'], location_ids: [loc],
  });
  const first = (await mk('Zürich', '12.03.1987', 'zh')).json;
  assert.equal(first.zeit_key.precision, 'day');
  assert.equal(first.zeit_key.mode, 'abs');
  await mk('Altstadt', '12. März 1987', 'alt');   // liegt in Zürich → verträglich
  let r = await srv.api('GET', `/plot/time-check?book_id=${B}`);
  assert.deepEqual(r.json.befunde.filter(f => f.code === 'figurAnZweiOrten'), []);
  await mk('Berlin', '12.03.1987', 'be');
  r = await srv.api('GET', `/plot/time-check?book_id=${B}`);
  const orte = r.json.befunde.filter(f => f.code === 'figurAnZweiOrten').map(f => f.beat);
  assert.deepEqual(orte, ['Berlin', 'Berlin'], 'Berlin kollidiert mit Zürich und mit der Altstadt');
  const board = (await srv.api('GET', `/plot/?book_id=${B}`)).json;
  assert.ok(board.beats.every(b => b.zeit_key && b.zeit_key.precision === 'day'));
});

test('GET /beats/:id/candidates: ohne semantische Suche available=false, fremder Beat 404', async () => {
  const B = 9571;
  seedBook({ id: B, name: 'Kandidatenbuch', user: OWNER, now: NOW });
  const act = (await srv.api('POST', '/plot/acts', { book_id: B, name: 'A' })).json;
  const beat = (await srv.api('POST', '/plot/beats', { book_id: B, act_id: act.id, titel: 'Der Brief', status: 'im_buch' })).json;
  const r = await srv.api('GET', `/plot/beats/${beat.id}/candidates`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { candidates: [], available: false });
  const f = await srv.api('GET', '/plot/beats/99999999/candidates');
  assert.equal(f.status, 404);
  assert.equal(f.json.error_code, 'BEAT_NOT_FOUND');
});

test('GET /zeit-vorschlaege: aus dem Text der besten Fundstelle, nur Beats im Buch; Akt-Spanne im Board', async () => {
  const B = 9524;
  seedBook({ id: B, name: 'Vorschlagsbuch', user: OWNER, now: NOW });
  db.prepare(`INSERT INTO figures (book_id, user_email, fig_id, name, kurzname, geburtstag, updated_at) VALUES (?, ?, 'fig_st', 'Stefan Meier', 'Stefan', '12. März 1968', ?)`).run(B, OWNER, NOW);
  db.prepare("INSERT INTO pages (page_id, book_id, page_name, updated_at) VALUES (952401, ?, 'Das nächste Drama', ?)").run(B, NOW);
  db.prepare("INSERT INTO pages (page_id, book_id, page_name, updated_at) VALUES (952402, ?, 'Der erste Kuss', ?)").run(B, NOW);
  const ev = (page, year, ereignis, extra = {}) => {
    const id = db.prepare(`INSERT INTO zeitstrahl_events (book_id, user_email, datum, datum_year, ereignis, typ, subtyp, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(B, OWNER, String(year), year, ereignis, extra.typ || 'persoenlich', extra.subtyp || 'sonstiges', extra.so || 0).lastInsertRowid;
    db.prepare('INSERT INTO zeitstrahl_event_pages (event_id, page_id, sort_order) VALUES (?, ?, 0)').run(id, page);
  };
  ev(952401, 1999, 'Renate ist schwanger', { so: 1 });
  ev(952401, 1968, 'Geburt von Stefan', { subtyp: 'geburt' });
  ev(952402, 1983, 'Der erste Kuss');
  const krise = (await srv.api('POST', '/plot/acts', { book_id: B, name: 'Erwachsen (24-28)' })).json;
  const tSt = (await srv.api('POST', '/plot/threads', { book_id: B, name: 'Stefan', figure_id: 'fig_st' })).json;
  const mk = (titel, extra = {}) => srv.api('POST', '/plot/beats', { book_id: B, act_id: krise.id, thread_id: tSt.id, titel, status: 'im_buch', ...extra }).then(r => r.json);
  const ziel = await mk('Schwangerschaft');
  const geplant = await mk('Geplant', { status: 'geplant' });
  await mk('Mit Zeit', { zeit: '2001' });
  // Beste Fundstelle zählt, nicht die schwächere (der Anker-Lauf schreibt beste zuerst).
  plotDb.replaceBeatOccurrences(ziel.id, B, [
    { kind: 'page', pageId: 952401, score: 0.9, snippet: 'd', source: 'semantic' },
    { kind: 'page', pageId: 952402, score: 0.5, snippet: 'k', source: 'semantic' },
  ]);
  plotDb.replaceBeatOccurrences(geplant.id, B, [{ kind: 'page', pageId: 952401, score: 0.9, snippet: 'd', source: 'semantic' }]);

  const r = await srv.api('GET', `/plot/zeit-vorschlaege?book_id=${B}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.vorschlaege, [{
    // 1999 liegt ausserhalb des Akt-Fensters (Stefan *1968, «Erwachsen (24-28)» → 1992–1997):
    // nicht eindeutig, das Fenster steht in `akt`.
    beat_id: ziel.id, zeit: '1999', page_id: 952401, page_name: 'Das nächste Drama', n: 1, spread: 0, eindeutig: false,
    belege: [{ datum: '1999', ereignis: 'Renate ist schwanger' }],
    konkurrenz: [], akt: { name: 'Erwachsen (24-28)', from: 1992, to: 1997 },
  }]);
  const board = (await srv.api('GET', `/plot/?book_id=${B}`)).json;
  assert.deepEqual(board.geburtsjahre, { fig_st: 1968 });
  assert.deepEqual(board.acts.find(a => a.id === krise.id).alter, { von: 24, bis: 28 });

  // Übernommen meldet die Zeit-Messung den Widerspruch zum Akt: 1999 ist Stefan 31.
  await srv.api('PATCH', `/plot/beats/${ziel.id}`, { zeit: '1999' });
  const tc = await srv.api('GET', `/plot/time-check?book_id=${B}`);
  assert.deepEqual(tc.json.befunde.filter(f => f.code === 'alterAusserhalbAkt' && f.beat_id === ziel.id).map(f => f.params.alter), ['31']);

  const fremd = await srv.api('GET', `/plot/zeit-vorschlaege?book_id=${B}`, null, { as: OTHER });
  assert.equal(fremd.status, 403);
});

test('Geburtsjahr: Steckbrief, sonst Alters-Analyse — aber nie aus dem Zeitstrahl, unsicherem oder widersprochenem Beleg', async () => {
  const B = 9525;
  seedBook({ id: B, name: 'Altersbuch', user: OWNER, now: NOW });
  const fig = (fid, name, geb) => db.prepare(`INSERT INTO figures (book_id, user_email, fig_id, name, kurzname, geburtstag, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(B, OWNER, fid, name, name, geb, NOW).lastInsertRowid;
  // Die Alters-Konfidenz spielt keine Rolle (sie gehört zum Alter): Manuel hat 0,
  // weil die Zeile kein Alter trägt, sein Geburtsjahr ist trotzdem belegt.
  const age = (id, geb, quelle, { konf = 0, unsicher = null, widerspruch = null } = {}) => {
    db.prepare(`INSERT INTO figure_ages (figure_id, book_id, geburtsjahr, geburtsjahr_quelle, konfidenz, widerspruch_json) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(id, B, geb, quelle, konf, widerspruch ? JSON.stringify(widerspruch) : null);
    if (unsicher != null) {
      db.prepare(`INSERT INTO figure_age_belege (figure_id, book_id, art, wert, zitat, unsicher, sort_order) VALUES (?, ?, 'geburtsjahr', ?, ?, ?, 0)`)
        .run(id, B, geb, `geboren ${geb}`, unsicher ? 1 : 0);
    }
  };
  age(fig('fig_st', 'Stefan', '1968'), 1960, 'text', { unsicher: false }); // Steckbrief gewinnt
  age(fig('fig_re', 'Renate', null), 1970, 'kuratiert');                    // Steckbrief leer → Analyse
  age(fig('fig_ma', 'Manuel', null), 1988, 'text', { unsicher: false });
  age(fig('fig_gi', 'Gisela', null), 1988, 'zeitstrahl', { konf: 0.75 });  // Zeitstrahl zählt nicht
  age(fig('fig_si', 'Silvia', null), 1975, 'text', { unsicher: true });    // nur unsicher belegt
  age(fig('fig_ka', 'Karin', null), 1950, 'text', {                        // Text nennt zwei Jahre
    unsicher: false, widerspruch: [{ typ: 'geburtsjahrText', a: 1950, b: 1955 }],
  });

  const board = (await srv.api('GET', `/plot/?book_id=${B}`)).json;
  assert.deepEqual(board.geburtsjahre, { fig_st: 1968, fig_re: 1970, fig_ma: 1988 });
  assert.deepEqual([...board.geburtsjahrAusText].sort(), ['fig_ma', 'fig_re']);

  // Die Zeit-Messung rechnet mit demselben Jahr: Renate 1999 ist 29, kein Befund.
  const tRe = (await srv.api('POST', '/plot/threads', { book_id: B, name: 'Renate', figure_id: 'fig_re' })).json;
  const akt = (await srv.api('POST', '/plot/acts', { book_id: B, name: 'Akt' })).json;
  await srv.api('POST', '/plot/beats', { book_id: B, act_id: akt.id, thread_id: tRe.id, titel: 'Vor Geburt', zeit: '1965' });
  const tc = await srv.api('GET', `/plot/time-check?book_id=${B}`);
  assert.deepEqual(tc.json.befunde.filter(f => f.code === 'beatVorGeburt').map(f => f.params.geburtsjahr), [1970]);
});

test('Geburtsjahr: Steckbrief mit zweistelligem Jahr liest wie Katalog und Alters-Analyse (1.1.50 → 1950)', async () => {
  const B = 9531;
  seedBook({ id: B, name: 'Jahrgangsbuch', user: OWNER, now: NOW });
  db.prepare(`INSERT INTO figures (book_id, user_email, fig_id, name, kurzname, geburtstag, updated_at) VALUES (?, ?, 'fig_jg', 'Jakob', 'Jakob', '1.1.50', ?)`).run(B, OWNER, NOW);

  const board = (await srv.api('GET', `/plot/?book_id=${B}`)).json;
  assert.deepEqual(board.geburtsjahre, { fig_jg: 1950 });
  assert.deepEqual(board.geburtsjahrAusText, []);
});

test('GET /links: Gegenrichtung je Achse, unbekannte Achse 400, Reader 403', async () => {
  const locId = db.prepare(`INSERT INTO locations (book_id, loc_id, name, user_email, updated_at) VALUES (?, 'loc_links', 'Bahnhof', ?, ?)`)
    .run(BOOK, OWNER, NOW).lastInsertRowid;
  const act = plotDb.createAct(BOOK, OWNER, { name: 'Links-Akt' });
  plotDb.createBeat(BOOK, act.id, OWNER, { titel: 'Am Gleis', locationIds: [locId] });

  const r = await srv.api('GET', `/plot/links?book_id=${BOOK}&kind=location`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.links.loc_links.map(b => b.titel), ['Am Gleis']);
  // Pro (Buch, User): ein anderer Editor sieht die Beats des Autors nicht.
  const fremd = await srv.api('GET', `/plot/links?book_id=${BOOK}&kind=location`, null, { as: OTHER });
  assert.deepEqual(fremd.json.links, {});

  assert.equal((await srv.api('GET', `/plot/links?book_id=${BOOK}&kind=kapitel`)).json.error_code, 'KIND_INVALID');

  const READER = 'leser@test.dev'; // viewer: nur lesen — das Board ist Editor+
  require('../../db/app-users').createUser({ email: READER, displayName: 'Leser' });
  require('../../db/book-access').grantAccess(BOOK, READER, 'viewer', OWNER);
  assert.equal((await srv.api('GET', `/plot/links?book_id=${BOOK}&kind=figure`, null, { as: READER })).status, 403);
});

test('Fremder User: PATCH/DELETE auf Beat/Akt/Strang/Kante/Lauf des Autors → 404, nichts geändert', async () => {
  const act = (await srv.api('POST', '/plot/acts', { book_id: BOOK, name: 'Owner-Akt' })).json;
  const thread = (await srv.api('POST', '/plot/threads', { book_id: BOOK, name: 'Owner-Strang' })).json;
  const b1 = (await srv.api('POST', '/plot/beats', { book_id: BOOK, act_id: act.id, titel: 'O1' })).json;
  const b2 = (await srv.api('POST', '/plot/beats', { book_id: BOOK, act_id: act.id, titel: 'O2' })).json;
  const rel = (await srv.api('POST', '/plot/beat-relations', { book_id: BOOK, from_beat_id: b1.id, to_beat_id: b2.id, typ: 'kausal' })).json;
  const cRun = plotDb.insertPlotConsistencyRun({ bookId: BOOK, userEmail: OWNER, result: { konflikte: [], fazit: '' } });
  const bRun = plotDb.insertPlotBrainstormRun({ bookId: BOOK, userEmail: OWNER, actId: act.id, result: { vorschlaege: [] } });
  const as = { as: OTHER };
  for (const [method, path, body, code] of [
    ['PATCH', `/plot/beats/${b1.id}`, { titel: 'X' }, 'BEAT_NOT_FOUND'],
    ['DELETE', `/plot/beats/${b1.id}`, null, 'BEAT_NOT_FOUND'],
    ['PATCH', `/plot/acts/${act.id}`, { name: 'X' }, 'ACT_NOT_FOUND'],
    ['DELETE', `/plot/acts/${act.id}`, null, 'ACT_NOT_FOUND'],
    ['PATCH', `/plot/threads/${thread.id}`, { name: 'X' }, 'THREAD_NOT_FOUND'],
    ['DELETE', `/plot/threads/${thread.id}`, null, 'THREAD_NOT_FOUND'],
    ['POST', `/plot/threads/${thread.id}/fork-acts`, null, 'THREAD_NOT_FOUND'],
    ['DELETE', `/plot/beat-relations/${rel.id}`, null, 'REL_NOT_FOUND'],
    ['PATCH', `/plot/beat-relations/${rel.id}`, { typ: 'x' }, 'REL_NOT_FOUND'],
    ['GET', `/plot/consistency-runs/${cRun}`, null, 'RUN_NOT_FOUND'],
    ['DELETE', `/plot/consistency-runs/${cRun}`, null, 'RUN_NOT_FOUND'],
    ['GET', `/plot/brainstorm-runs/${bRun}`, null, 'RUN_NOT_FOUND'],
    ['DELETE', `/plot/brainstorm-runs/${bRun}`, null, 'RUN_NOT_FOUND'],
  ]) {
    const r = await srv.api(method, path, body, as);
    assert.equal(r.status, 404, `${method} ${path}`);
    assert.equal(r.json.error_code, code, `${method} ${path}`);
  }
  assert.equal(plotDb.getBeat(b1.id).titel, 'O1');
  assert.equal(plotDb.getAct(act.id).name, 'Owner-Akt');
  assert.equal(plotDb.getThread(thread.id).name, 'Owner-Strang');
  assert.ok(plotDb.getBeatRelation(rel.id));
  assert.ok(plotDb.getPlotConsistencyRun(cRun));
  assert.ok(plotDb.getPlotBrainstormRun(bRun));
});

test('POST /beats mit fremdem Akt, Strang oder fremden Figuren', async () => {
  const myAct = (await srv.api('POST', '/plot/acts', { book_id: BOOK, name: 'Mein Akt' })).json;
  const foreignAct = (await srv.api('POST', '/plot/acts', { book_id: BOOK, name: 'Fremder Akt' }, { as: OTHER })).json;
  const foreignThread = (await srv.api('POST', '/plot/threads', { book_id: BOOK, name: 'Fremder Strang' }, { as: OTHER })).json;
  db.prepare(`INSERT INTO figures (book_id, user_email, fig_id, name, kurzname, updated_at) VALUES (?, ?, 'fig_fremd', 'Fremd', 'Fremd', ?)`).run(BOOK, OTHER, NOW);

  const a = await srv.api('POST', '/plot/beats', { book_id: BOOK, act_id: foreignAct.id, titel: 'X' });
  assert.equal(a.status, 400);
  assert.equal(a.json.error_code, 'ACT_MISMATCH');
  const t = await srv.api('POST', '/plot/beats', { book_id: BOOK, act_id: myAct.id, thread_id: foreignThread.id, titel: 'X' });
  assert.equal(t.status, 400);
  assert.equal(t.json.error_code, 'THREAD_NOT_FOUND');
  const unknown = await srv.api('POST', '/plot/beats', { book_id: BOOK, act_id: myAct.id, thread_id: 99999999, titel: 'X' });
  assert.equal(unknown.json.error_code, 'THREAD_NOT_FOUND');
  // Fremde Figuren fallen still raus (M:N-Filter), der Beat entsteht.
  const f = await srv.api('POST', '/plot/beats', { book_id: BOOK, act_id: myAct.id, titel: 'Mit Fremdfigur', figure_ids: ['fig_fremd'] });
  assert.equal(f.status, 200);
  assert.deepEqual(f.json.fig_ids, []);
  // thread_id null/'' = ohne Strang.
  for (const v of [null, '']) {
    const ok = await srv.api('POST', '/plot/beats', { book_id: BOOK, act_id: myAct.id, thread_id: v, titel: 'Ohne' });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.thread_id, null);
  }
});

test('PATCH /beats thread_id: unbekannt/fremd → 400, null leert', async () => {
  const act = (await srv.api('POST', '/plot/acts', { book_id: BOOK, name: 'Akt T' })).json;
  const own = (await srv.api('POST', '/plot/threads', { book_id: BOOK, name: 'Eigener T' })).json;
  const foreign = (await srv.api('POST', '/plot/threads', { book_id: BOOK, name: 'Fremd T' }, { as: OTHER })).json;
  const beat = (await srv.api('POST', '/plot/beats', { book_id: BOOK, act_id: act.id, thread_id: own.id, titel: 'T' })).json;
  const r = await srv.api('PATCH', `/plot/beats/${beat.id}`, { thread_id: foreign.id });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'THREAD_NOT_FOUND');
  assert.equal(plotDb.getBeat(beat.id).thread_id, own.id, 'nicht still geleert');
  const clear = await srv.api('PATCH', `/plot/beats/${beat.id}`, { thread_id: null });
  assert.equal(clear.status, 200);
  assert.equal(clear.json.thread_id, null);
});

test('POST /acts mit unbekanntem Strang → THREAD_NOT_FOUND', async () => {
  const foreign = (await srv.api('POST', '/plot/threads', { book_id: BOOK, name: 'Fremd A' }, { as: OTHER })).json;
  const r = await srv.api('POST', '/plot/acts', { book_id: BOOK, name: 'Akt', thread_id: foreign.id });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'THREAD_NOT_FOUND');
  const ok = await srv.api('POST', '/plot/acts', { book_id: BOOK, name: 'Geteilt', thread_id: null });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.thread_id, null);
});

test('Strang-Bindungen: unbekannte Figur/Kapitel → 400 statt stillem Leeren, null löst', async () => {
  const B = 9526;
  seedBook({ id: B, name: 'Bindungsbuch', user: OWNER, now: NOW });
  db.prepare(`INSERT INTO figures (book_id, user_email, fig_id, name, kurzname, updated_at) VALUES (?, ?, 'fig_bind', 'Bind', 'Bind', ?)`).run(B, OWNER, NOW);
  const kap = db.prepare('INSERT INTO chapters (book_id, chapter_name) VALUES (?, ?)').run(B, 'K').lastInsertRowid;
  const fremdKap = db.prepare('INSERT INTO chapters (book_id, chapter_name) VALUES (?, ?)').run(BOOK, 'Anderes Buch').lastInsertRowid;
  const t = (await srv.api('POST', '/plot/threads', { book_id: B, name: 'S', figure_id: 'fig_bind', chapter_id: kap })).json;
  assert.equal(t.fig_id, 'fig_bind');
  for (const [body, code] of [
    [{ figure_id: 'fig_gibtsnicht' }, 'FIGURE_NOT_FOUND'],
    [{ draft_figure_id: 99999999 }, 'FIGURE_NOT_FOUND'],
    [{ chapter_id: fremdKap }, 'CHAPTER_NOT_FOUND'],
  ]) {
    const r = await srv.api('PATCH', `/plot/threads/${t.id}`, body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.json.error_code, code);
  }
  const still = plotDb.getThread(t.id);
  assert.equal(still.fig_id, 'fig_bind');
  assert.equal(still.chapter_id, kap);
  const post = await srv.api('POST', '/plot/threads', { book_id: B, name: 'S2', chapter_id: fremdKap });
  assert.equal(post.json.error_code, 'CHAPTER_NOT_FOUND');
  const cleared = (await srv.api('PATCH', `/plot/threads/${t.id}`, { figure_id: null, chapter_id: '' })).json;
  assert.equal(cleared.figure_id, null);
  assert.equal(cleared.chapter_id, null);
});

test('PUT /threads/order: Validierung wie /acts/order, lückenlos', async () => {
  const B = 9527;
  seedBook({ id: B, name: 'Strangbuch', user: OWNER, now: NOW });
  require('../../db/book-access').grantAccess(B, OTHER, 'editor', OWNER);
  const [t1, t2] = await Promise.all(['a', 'b'].map(async n => (await srv.api('POST', '/plot/threads', { book_id: B, name: n })).json));
  const fremd = (await srv.api('POST', '/plot/threads', { book_id: B, name: 'f' }, { as: OTHER })).json;
  for (const order of [[t1.id, t1.id], [t1.id, fremd.id], ['x']]) {
    const r = await srv.api('PUT', '/plot/threads/order', { book_id: B, order });
    assert.equal(r.status, 400, JSON.stringify(order));
    assert.equal(r.json.error_code, 'ORDER_INVALID');
  }
  assert.equal((await srv.api('PUT', '/plot/threads/order', { book_id: B, order: [t2.id, t1.id] })).status, 200);
  assert.deepEqual(plotDb.listThreads(B, OWNER).map(t => [t.id, t.position]), [[t2.id, 0], [t1.id, 1]]);
});

test('POST /beat-relations: nur Validierungs-Codes werden 400, alles andere 500', async () => {
  const act = (await srv.api('POST', '/plot/acts', { book_id: BOOK, name: 'Rel-Akt' })).json;
  const b = (await srv.api('POST', '/plot/beats', { book_id: BOOK, act_id: act.id, titel: 'R' })).json;
  const self = await srv.api('POST', '/plot/beat-relations', { book_id: BOOK, from_beat_id: b.id, to_beat_id: b.id, typ: 'x' });
  assert.equal(self.json.error_code, 'SELF_RELATION');
  const orig = plotDb.createBeatRelation;
  plotDb.createBeatRelation = () => { throw new Error('SQLITE_BUSY'); };
  try {
    const r = await srv.api('POST', '/plot/beat-relations', { book_id: BOOK, from_beat_id: b.id, to_beat_id: b.id, typ: 'x' });
    assert.equal(r.status, 500);
  } finally {
    plotDb.createBeatRelation = orig;
  }
});

test('Body-Routen: Guard vor Feld-Validierung, einheitliche book_id-Codes', async () => {
  const FOREIGN = 9528;
  seedBook({ id: FOREIGN, name: 'Fremdbuch', user: OTHER, now: NOW });
  // Ohne Rechte am Buch: 403, auch wenn die Felder ungültig sind.
  for (const [method, path, body] of [
    ['POST', '/plot/acts', { book_id: FOREIGN }],
    ['POST', '/plot/threads', { book_id: FOREIGN }],
    ['POST', '/plot/beats', { book_id: FOREIGN }],
    ['POST', '/plot/beat-relations', { book_id: FOREIGN }],
    ['PUT', '/plot/acts/order', { book_id: FOREIGN }],
    ['PUT', '/plot/threads/order', { book_id: FOREIGN }],
    ['PUT', '/plot/beats/order', { book_id: FOREIGN }],
  ]) {
    assert.equal((await srv.api(method, path, body)).status, 403, `${method} ${path}`);
    const missing = await srv.api(method, path, {});
    assert.equal(missing.status, 400, `${method} ${path} ohne book_id`);
    assert.equal(missing.json.error_code, 'BOOKID_REQ');
  }
  const q = await srv.api('GET', '/plot/');
  assert.equal(q.status, 400);
  assert.equal(q.json.error_code, 'BOOKID_REQ');
});

test('Feld-Typen: titel/name nur Strings, beschreibung kein Objekt, farbe "" leert', async () => {
  const act = (await srv.api('POST', '/plot/acts', { book_id: BOOK, name: 'Typ-Akt', farbe: '#abc' })).json;
  assert.equal(act.farbe, '#abc');
  for (const [path, body] of [
    ['/plot/acts', { book_id: BOOK, name: { a: 1 } }],
    ['/plot/acts', { book_id: BOOK, name: 'ok', farbe: 7 }],
    ['/plot/threads', { book_id: BOOK, name: ['x'] }],
    ['/plot/beats', { book_id: BOOK, act_id: act.id, titel: { toString: 'x' } }],
    ['/plot/beats', { book_id: BOOK, act_id: act.id, titel: 'ok', beschreibung: { x: 1 } }],
  ]) {
    const r = await srv.api('POST', path, body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.json.error_code, 'INVALID_FIELD');
  }
  const beat = (await srv.api('POST', '/plot/beats', { book_id: BOOK, act_id: act.id, titel: 'Typ', beschreibung: 'b' })).json;
  assert.equal((await srv.api('PATCH', `/plot/beats/${beat.id}`, { beschreibung: 42 })).json.error_code, 'INVALID_FIELD');
  assert.equal((await srv.api('PATCH', `/plot/beats/${beat.id}`, { titel: 5 })).json.error_code, 'INVALID_FIELD');
  assert.equal((await srv.api('PATCH', `/plot/beats/${beat.id}`, { titel: 'x'.repeat(201) })).json.error_code, 'TITEL_TOO_LONG');
  assert.equal((await srv.api('PATCH', `/plot/acts/${act.id}`, { name: 'x'.repeat(121) })).json.error_code, 'NAME_TOO_LONG');
  assert.equal(plotDb.getBeat(beat.id).beschreibung, 'b');
  const cleared = (await srv.api('PATCH', `/plot/acts/${act.id}`, { farbe: '' })).json;
  assert.equal(cleared.farbe, null);
  const thread = (await srv.api('POST', '/plot/threads', { book_id: BOOK, name: 'Typ-Strang', farbe: '#123' })).json;
  assert.equal((await srv.api('PATCH', `/plot/threads/${thread.id}`, { farbe: '' })).json.farbe, null);
});

test('Board und Zähler: vom Strang geerbtes Kapitel zählt im Indikator', async () => {
  const B = 9529;
  seedBook({ id: B, name: 'Zählbuch', user: OWNER, now: NOW });
  const kap = db.prepare('INSERT INTO chapters (book_id, chapter_name) VALUES (?, ?)').run(B, 'K').lastInsertRowid;
  db.prepare('INSERT INTO pages (page_id, book_id, page_name, chapter_id, updated_at) VALUES (952901, ?, ?, ?, ?)').run(B, 'S', kap, NOW);
  const act = (await srv.api('POST', '/plot/acts', { book_id: B, name: 'A' })).json;
  const t = (await srv.api('POST', '/plot/threads', { book_id: B, name: 'S', chapter_id: kap })).json;
  await srv.api('POST', '/plot/beats', { book_id: B, act_id: act.id, thread_id: t.id, titel: 'geerbt' });
  assert.deepEqual((await srv.api('GET', `/plot/chapter-beat-counts?book_id=${B}`)).json, { [kap]: 1 });
  assert.deepEqual((await srv.api('GET', `/plot/page-beat-counts?book_id=${B}`)).json, { 952901: 1 });
});

test('PATCH /beat-relations: Typ und Richtung ändern, Doppelkante und ungültige Ziele abweisen', async () => {
  const act = (await srv.api('POST', '/plot/acts', { book_id: BOOK, name: 'Verknüpfungs-Akt' })).json;
  const mk = async (titel) => (await srv.api('POST', '/plot/beats', { book_id: BOOK, act_id: act.id, titel })).json;
  const a = await mk('A'), b = await mk('B');
  const post = async (typ) => (await srv.api('POST', '/plot/beat-relations', { book_id: BOOK, from_beat_id: a.id, to_beat_id: b.id, typ })).json;
  const r1 = await post('fuehrt-zu');
  const r2 = await post('motiviert');
  const url = `/plot/beat-relations/${r1.id}`;

  const typ = await srv.api('PATCH', url, { typ: 'spiegelt' });
  assert.equal(typ.status, 200);
  assert.equal(typ.json.id, r1.id);
  assert.equal(typ.json.typ, 'spiegelt');
  assert.equal(typ.json.from_beat_id, a.id);

  const rev = await srv.api('PATCH', url, { from_beat_id: b.id, to_beat_id: a.id });
  assert.equal(rev.status, 200);
  assert.deepEqual([rev.json.from_beat_id, rev.json.to_beat_id, rev.json.typ], [b.id, a.id, 'spiegelt']);

  const dup = await srv.api('PATCH', url, { from_beat_id: a.id, to_beat_id: b.id, typ: 'motiviert' });
  assert.equal(dup.status, 409);
  assert.equal(dup.json.error_code, 'RELATION_EXISTS');

  const self = await srv.api('PATCH', url, { to_beat_id: b.id });
  assert.equal(self.status, 400);
  const gone = await srv.api('PATCH', url, { to_beat_id: 999999 });
  assert.equal(gone.status, 400);

  // Nichts davon hat eine der beiden Kanten verändert.
  const still = await srv.api('PATCH', `/plot/beat-relations/${r2.id}`, {});
  assert.equal(still.json.typ, 'motiviert');
  assert.equal((await srv.api('PATCH', url, {})).json.typ, 'spiegelt');
});

test('PATCH /plot/beats/:id/abgleich: «so gewollt» am Board sichtbar, ohne Prüfung 404', async () => {
  const act = (await srv.api('POST', '/plot/acts', { book_id: BOOK, name: 'Abgleich' })).json;
  const beat = (await srv.api('POST', '/plot/beats', { book_id: BOOK, act_id: act.id, titel: 'Geprüft', status: 'im_buch' })).json;
  const url = `/plot/beats/${beat.id}/abgleich`;
  const none = await srv.api('PATCH', url, { gewollt: true });
  assert.equal(none.status, 404);
  assert.equal(none.json.error_code, 'ABGLEICH_NOT_FOUND');

  plotDb.saveAbgleich({ beatId: beat.id, ergebnis: 'nicht_gefunden', beatSig: plotDb.beatSig(beat), geprueftAt: '2099-01-01T00:00:00.000Z' });
  const get = async () => (await srv.api('GET', `/plot?book_id=${BOOK}`)).json.beats.find(b => b.id === beat.id);
  assert.equal((await get()).occ_geprueft, 'nicht_gefunden');
  assert.equal((await srv.api('PATCH', url, { gewollt: 'ja' })).status, 400);
  assert.equal((await srv.api('PATCH', url, { gewollt: true })).status, 200);
  const b = await get();
  assert.equal(b.abgleich.gewollt, true);
  assert.equal(b.occ_geprueft, 'passt');

  // Plan geändert: die Prüfung gilt nicht mehr, hängt aber als veraltet am Beat.
  const upd = await srv.api('PATCH', `/plot/beats/${beat.id}`, { titel: 'Anders' });
  assert.equal(upd.json.occ_geprueft, null);
  assert.equal(upd.json.abgleich.veraltet, true);
});
