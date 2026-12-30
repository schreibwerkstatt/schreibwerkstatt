'use strict';
// Integration: Dubletten-Prüfung des Delta-Laufs (routes/jobs/komplett/delta/dubletten.js).
//
// Ein verpasstes Doppel kostet einen Handgriff, ein falsches Zusammenlegen verschmilzt zwei
// echte Einträge. Darum prüfen die Tests vor allem, wann NICHTS passiert.
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');

let ctx, M;
test.before(() => {
  ctx = bootstrap();
  M = { ...require('../../routes/jobs/komplett/delta/save'), ...require('../../routes/jobs/komplett/textstand'), ...require('../../db/komplett-delta-bestand') };
});
test.after(() => { ctx.cleanup(); });

const U = 'tester@test.dev', B = 94, T = '2026-01-01T00:00:00.000Z';
const db = () => ctx.dbSchema.db;
const log = { info() {}, warn(m) { log.warnings.push(m); }, warnings: [] };
const TEXT = 'Anna ging weiter durch das Land, und niemand sah ihr nach. ';
const URS = 'Renates Chef Urs ist verheiratet, hat zwei Kinder, wohnt an der Schöngrundstrasse in Olten und erwog eine Karriere bei der UBS.';
const URS2 = 'Urs ist Renates Vorgesetzter, verheiratet, Vater von zwei Kindern und wohnt an der Schöngrundstrasse in Olten.';

test.beforeEach(() => {
  ctx.dbSeed.reset();
  log.warnings = [];
  for (const t of ['world_facts', 'figure_scenes', 'figures', 'locations', 'songs']) db().prepare(`DELETE FROM ${t} WHERE book_id = ?`).run(B);
  ctx.dbSeed.setBook({
    chapters: [{ id: 9491, book_id: B, name: 'Teil 1' }, { id: 9492, book_id: B, name: 'Teil 2' }],
    pages: [{ id: 9401, book_id: B, chapter_id: 9491, name: 'S1', updated_at: T }, { id: 9402, book_id: B, chapter_id: 9492, name: 'S2', updated_at: T }],
    pageBodies: { 9401: `<p>${TEXT}</p>`, 9402: `<p>${TEXT}Der Barkeeper Marc schwieg.</p>` },
  });
  const fig = db().prepare('INSERT INTO figures (id, book_id, fig_id, name, ki_name, kurzname, user_email, updated_at, manually_edited, sort_order) VALUES (?,?,?,?,?,?,?,?,?,?)');
  fig.run(9401, B, 'fig_1', 'Barkeeper der Bar', 'Barkeeper der Bar', 'Barkeeper', U, T, 0, 0);
  fig.run(9402, B, 'fig_2', 'Wirt', 'Wirt', 'Wirt', U, T, 1, 1);
  const loc = db().prepare('INSERT INTO locations (id, book_id, loc_id, name, ki_name, beschreibung, parent_id, user_email, updated_at, sort_order) VALUES (?,?,?,?,?,?,?,?,?,?)');
  loc.run(9401, B, 'ort_1', 'Haus in Rickenbach', 'Haus in Rickenbach', null, null, U, T, 0);
  loc.run(9402, B, 'ort_2', 'Wohnzimmer im Haus in Rickenbach', 'Wohnzimmer im Haus in Rickenbach', 'Sofa und Fernseher.', 9401, U, T, 1);
  db().prepare('INSERT INTO world_facts (id, book_id, kategorie, subjekt, fakt, user_email, sort_order, updated_at) VALUES (?,?,?,?,?,?,0,?)')
    .run(9401, B, 'figur', 'Urs', URS, U, T);
  db().prepare('INSERT INTO world_fact_pages (fact_id, page_id) VALUES (9401, 9401)').run();
  db().prepare('INSERT INTO world_fact_chapters (fact_id, chapter_id) VALUES (9401, 9491)').run();
});

const answer = (neu = {}, geaendert = {}) => ({
  songs_im_text: [],
  neu: { figuren: [], orte: [], songs: [], szenen: [], ereignisse: [], fakten: [], beziehungen: [], ...neu },
  geaendert: { figuren: [], orte: [], szenen: [], ereignisse: [], fakten: [], beziehungen: [], ...geaendert }, weg: [],
});
const fakt = (f, s = 'Urs') => ({ abschnitt: 'A9402', kategorie: 'figur', subjekt: s, fakt: f });
const ort = (id, name, o = {}) => ({ id, name, typ: 'gebaeude', beschreibung: '', kapitel: [], figuren_namen: [], teil_von: 'O9401', ...o });
/** `urteil`: Funktion über die vorgelegten Paare; liefert die Nummern «gleich». */
async function save(raw, urteil) {
  const vorgelegt = [], warnings = [];
  const judge = urteil && (async (paare) => {
    vorgelegt.push(...paare);
    return { paare: paare.map(p => ({ nr: p.nr, begruendung: '', gleich: urteil(p) })) };
  });
  const changes = await M.detectTextChanges(B, U);
  const r = await M.saveDeltaBlock({ bookId: B, userEmail: U, raw, changes, log, judge, warnings,
    block: { pageIds: [9402], bestand: M.loadDeltaBestand(B, U, [9402]) } });
  return { ...r, vorgelegt, warnings };
}
const all = (sql, ...a) => db().prepare(sql).all(...a);
const names = (t) => all(`SELECT name FROM ${t} WHERE book_id = ? ORDER BY id`, B).map(r => r.name);

test('Fakt mit gleicher Aussage: kein zweiter Eintrag, das Kapitel kommt dazu', async () => {
  const { stats, vorgelegt } = await save(answer({ fakten: [fakt(URS2), fakt('Urs sammelt Briefmarken.')] }), () => true);
  assert.equal(vorgelegt.length, 1, 'nur das ähnliche Paar wird vorgelegt');
  assert.deepEqual(all('SELECT fakt FROM world_facts WHERE book_id = ? ORDER BY id', B).map(r => r.fakt), [URS, 'Urs sammelt Briefmarken.']);
  assert.equal(stats.fakten.neu, 1);
  assert.deepEqual(all('SELECT chapter_id FROM world_fact_chapters WHERE fact_id = 9401 ORDER BY 1').map(r => r.chapter_id), [9491, 9492]);
});

test('zwei gleiche Aussagen in einer Antwort: eine bleibt', async () => {
  await save(answer({ fakten: [fakt('Der Turm in Bern misst neun hohe Stockwerke.', 'Turm'), fakt('Neun Stockwerke misst der hohe Turm in Bern.', 'Berner Turm')] }), () => true);
  assert.equal(all("SELECT 1 FROM world_facts WHERE book_id = ? AND fakt LIKE '%Stockwerke%'", B).length, 1);
});

test('Kette: ein neuer Fakt gleicht einem anderen neuen, der einem bestehenden gleicht — es bleibt einer', async () => {
  const URS3 = 'Urs ist Renates Vorgesetzter, verheiratet, Vater von zwei Kindern und wohnt in Olten.';
  const urs = () => all('SELECT id, fakt FROM world_facts WHERE book_id = ? ORDER BY id', B).map(r => ({ ...r }));
  // Der dritte wird nur mit dem zweiten gleichgesetzt, der zweite nur mit dem bestehenden.
  const { stats } = await save(answer({ fakten: [fakt(URS2), fakt(URS3)] }), (p) => (p.a.beschreibung === URS3 ? p.b.beschreibung === URS2 : true));
  assert.deepEqual(urs(), [{ id: 9401, fakt: URS }]);
  assert.equal(stats.fakten.neu, 0);
  // Auch wortgleich in zwei Einträgen derselben Antwort.
  await save(answer({ fakten: [fakt(URS2), fakt(URS2)] }), () => true);
  assert.deepEqual(urs(), [{ id: 9401, fakt: URS }]);
});

test('Urteil «verschieden», Ausfall oder kein Judge: beide bleiben', async () => {
  for (const urteil of [() => false, () => { throw new Error('kaputt'); }, null]) {
    db().prepare('DELETE FROM world_facts WHERE book_id = ? AND id != 9401').run(B);
    await save(answer({ fakten: [fakt(URS2)] }), urteil);
    assert.equal(all('SELECT 1 FROM world_facts WHERE book_id = ?', B).length, 2);
  }
  assert.equal(log.warnings.length, 1);
});

test('Ausfall des Urteils steht im Ergebnis: gescheiterter Call wie Antwort ohne paare-Liste', async () => {
  const gemeldet = [{ key: 'job.warn.entityMatchDegraded' }];
  assert.deepEqual((await save(answer({ fakten: [fakt(URS2)] }), () => { throw new Error('kaputt'); })).warnings, gemeldet);
  const { beurteileDubletten } = require('../../routes/jobs/komplett/delta/dubletten');
  const paare = [{ nr: 1, art: 'fakt', key: 0, a: { name: 'A' }, b: { name: 'B' } }];
  const warnings = [];
  assert.deepEqual(await beurteileDubletten(paare, async () => ({ irgendwas: true }), log, warnings), []);
  await beurteileDubletten(paare, async () => null, log, warnings);
  assert.deepEqual(warnings, gemeldet, 'zwei ausgefallene Blöcke ergeben einen Hinweis');
  assert.deepEqual((await save(answer({ fakten: [fakt('Urs sammelt Briefmarken.')] }), () => true)).warnings, []);
});

test('mehr Verdachtspaare als ein Call trägt: weitere Calls, ein Ausfall verliert nur seinen Teil', async () => {
  const { beurteileDubletten, PAARE_PRO_CALL, MAX_CALLS } = require('../../routes/jobs/komplett/delta/dubletten');
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ nr: i + 1, art: 'fakt', key: i, a: { name: `A${i}` }, b: { name: `B${i}` } }));
  const calls = [];
  const alle = async (paare) => { calls.push(paare.length); return { paare: paare.map(p => ({ nr: p.nr, gleich: true })) }; };
  const n = PAARE_PRO_CALL + 10;
  assert.equal((await beurteileDubletten(mk(n), alle, log, [])).length, n);
  assert.deepEqual(calls.sort((a, b) => b - a), [PAARE_PRO_CALL, 10]);
  const warnings = [];
  const halb = async (paare) => { if (paare[0].nr === 1) throw new Error('kaputt'); return alle(paare); };
  assert.equal((await beurteileDubletten(mk(n), halb, log, warnings)).length, 10);
  assert.equal(warnings.length, 1);
  calls.length = 0;
  const infos = [];
  await beurteileDubletten(mk(PAARE_PRO_CALL * MAX_CALLS + 5), alle, { info: m => infos.push(m), warn() {} }, []);
  assert.equal(calls.length, MAX_CALLS);
  assert.ok(infos.some(m => /5 von \d+ .*nicht vorgelegt/.test(m)), infos.join('\n'));
});

test('Abbruch während des Urteils: nichts gespeichert', async () => {
  const stop = () => { throw Object.assign(new Error('x'), { name: 'AbortError' }); };
  await assert.rejects(save(answer({ fakten: [fakt(URS2)] }), stop), { name: 'AbortError' });
  assert.equal(all('SELECT 1 FROM world_facts WHERE book_id = ?', B).length, 1);
});

test('Schauplatz unter demselben Oberort: Szene hängt am bestehenden, der Oberort ist nie Kandidat', async () => {
  const { vorgelegt } = await save(answer({
    orte: [ort('ort_1', 'Stube in Stefans Haus in Rickenbach', { beschreibung: 'Stube mit Sofa.' })],
    szenen: [{ abschnitt: 'A9402', titel: 'T', wertung: 'mittel', kommentar: '', figuren: [], orte: ['ort_1'], nach: '' }],
  }), () => true);
  assert.deepEqual(vorgelegt.map(p => p.b.name), ['Wohnzimmer im Haus in Rickenbach']);
  assert.deepEqual(names('locations'), ['Haus in Rickenbach', 'Wohnzimmer im Haus in Rickenbach']);
  assert.deepEqual(all('SELECT sl.location_id l FROM scene_locations sl JOIN figure_scenes s ON s.id = sl.scene_id WHERE s.book_id = ?', B).map(r => r.l), [9402]);
});

test('zwei neue Schauplätze derselben Antwort fallen zusammen, Verweise folgen', async () => {
  await save(answer({
    orte: [ort('ort_1', 'Küche im Haus in Rickenbach'), ort('ort_2', 'Kochnische im Haus in Rickenbach')],
    szenen: [{ abschnitt: 'A9402', titel: 'T', wertung: 'mittel', kommentar: '', figuren: [], orte: ['ort_2'], nach: '' }],
  }), (p) => p.b.name.startsWith('Küche'));
  assert.deepEqual(names('locations').slice(2), ['Küche im Haus in Rickenbach']);
  assert.equal(all('SELECT l.name FROM scene_locations sl JOIN locations l ON l.id = sl.location_id WHERE l.book_id = ?', B)[0].name, 'Küche im Haus in Rickenbach');
});

const nenne = (id, wert) => answer({}, { figuren: [{ id, feld: 'name', wert, grund: 'steht im Text', abschnitt: 'A9402' }] });

test('Rollenfigur bekommt ihren Namen, die Bezeichnung bleibt als Alias', async () => {
  await save(nenne('K9401', 'Marc'), () => true);
  assert.deepEqual({ ...db().prepare('SELECT name, ki_name, kurzname FROM figures WHERE id = 9401').get() }, { name: 'Marc', ki_name: 'Marc', kurzname: 'Marc' });
  assert.ok(all('SELECT alias FROM figure_aliases WHERE figure_id = 9401').some(a => a.alias === 'Barkeeper der Bar'));
});

test('heisst schon jemand so, bleibt die Bezeichnung im Namen', async () => {
  db().prepare("INSERT INTO figures (id, book_id, fig_id, name, ki_name, user_email, updated_at) VALUES (9403, ?, 'fig_3', 'Marc', 'Marc', ?, ?)").run(B, U, T);
  await save(nenne('K9401', 'Marc'), () => true);
  assert.deepEqual({ ...db().prepare('SELECT name, kurzname FROM figures WHERE id = 9401').get() }, { name: 'Marc (Barkeeper der Bar)', kurzname: 'Barkeeper' });
});

test('kein neuer Name: ohne Urteil, nicht im Text, vom Autor gepflegt', async () => {
  await save(nenne('K9401', 'Marc'), () => false);
  await save(nenne('K9401', 'Marc'), null);
  await save(nenne('K9401', 'Kevin'), () => true);
  await save(nenne('K9402', 'Marc'), () => true);
  assert.deepEqual(names('figures'), ['Barkeeper der Bar', 'Wirt']);
});

// ── Eltern: derselbe Mensch einmal mit Namen, einmal nach Rolle ──
// Prod 29.12.2026, Buch 1000015: «Adam» (Kapitel 6) und «Lillis Vater» (Kapitel 11) teilen kein Wort.
function seedVater({ name = 'Adam', geschlecht = 'männlich' } = {}) {
  const fig = db().prepare('INSERT INTO figures (id, book_id, fig_id, name, ki_name, geschlecht, user_email, updated_at) VALUES (?,?,?,?,?,?,?,?)');
  fig.run(9403, B, 'fig_3', 'Anna', 'Anna', 'weiblich', U, T);
  fig.run(9404, B, 'fig_4', name, name, geschlecht, U, T);
  fig.run(9405, B, 'fig_5', 'Bruno', 'Bruno', 'männlich', U, T);
  db().prepare("INSERT INTO figure_relations (book_id, from_fig_id, to_fig_id, typ, user_email) VALUES (?, 9403, 9404, 'elternteil', ?)").run(B, U);
}
const elternteil = (name, geschlecht, bez, id = 'fig_1') => ({
  figuren: [{ id, name, typ: 'nebenfigur', geschlecht, beschreibung: 'Sitzt am Tisch.' }],
  beziehungen: [{ abschnitt: 'A9402', machtverhaltnis: 0, naehe: 0, beschreibung: '', ...bez }],
});
const nachKind = { von: 'K9403', zu: 'fig_1', typ: 'elternteil' };

test('Vater mit Namen und «Annas Vater»: ein Verdachtspaar, eine Figur, die Bezeichnung bleibt als Alias', async () => {
  for (const bez of [nachKind, { von: 'fig_1', zu: 'K9403', typ: 'kind' }]) {
    db().prepare('DELETE FROM figures WHERE book_id = ? AND id > 9402').run(B);
    seedVater();
    const { vorgelegt, stats } = await save(answer(elternteil('Annas Vater', 'männlich', bez)), (p) => p.b.name === 'Adam');
    const paar = vorgelegt.find(p => p.art === 'figur' && p.b.name === 'Adam');
    assert.ok(paar, 'das Paar wird vorgelegt');
    for (const s of [paar.a, paar.b]) assert.match(s.beschreibung, /^Elternteil von Anna\./);
    assert.equal(stats.figuren.neu, 0);
    assert.ok(!names('figures').includes('Annas Vater'));
    assert.deepEqual(all('SELECT alias FROM figure_aliases WHERE figure_id = 9404').map(r => r.alias), ['Annas Vater']);
    assert.equal(all('SELECT 1 FROM figure_relations WHERE book_id = ?', B).length, 1, 'keine zweite Vater-Kante');
  }
});

test('Eltern: Urteil «verschieden» lässt beide, Mutter neben Vater und Vater eines anderen sind kein Verdacht', async () => {
  seedVater();
  await save(answer(elternteil('Annas Vater', 'männlich', nachKind)), () => false);
  assert.ok(names('figures').includes('Annas Vater'));
  for (const raw of [elternteil('Berta', 'weiblich', nachKind), elternteil('Karl', 'männlich', { ...nachKind, von: 'K9405' })]) {
    const { vorgelegt } = await save(answer(raw), () => true);
    assert.deepEqual(vorgelegt.filter(p => p.art === 'figur').map(p => p.b.name), []);
  }
});

const alias = (id) => all('SELECT alias FROM figure_aliases WHERE figure_id = ? ORDER BY alias', id).map(r => r.alias);

test('Eltern: kennt der Katalog nur die Rolle, bekommt die Figur den Namen, die Rolle bleibt als Alias', async () => {
  seedVater({ name: 'Annas Vater' });
  const { stats } = await save(answer(elternteil('Adam', 'männlich', nachKind)), (p) => p.b.name === 'Annas Vater');
  assert.equal(stats.figuren.neu, 0);
  assert.equal(all('SELECT name FROM figures WHERE id = 9404')[0].name, 'Adam');
  assert.deepEqual(alias(9404), ['Annas Vater']);
});

test('Eltern: eine vom Autor gepflegte Rollenfigur behält ihren Namen, der neue wird Alias', async () => {
  seedVater({ name: 'Annas Vater' });
  db().prepare('UPDATE figures SET manually_edited = 1 WHERE id = 9404').run();
  await save(answer(elternteil('Adam', 'männlich', nachKind)), (p) => p.b.name === 'Annas Vater');
  assert.equal(all('SELECT name FROM figures WHERE id = 9404')[0].name, 'Annas Vater');
  assert.deepEqual(alias(9404), ['Adam']);
});

test('Eltern: ein Name, den schon eine andere Figur trägt, wird kein Alias', async () => {
  seedVater();
  db().prepare("UPDATE figures SET kurzname = 'Papa' WHERE id = 9405").run();
  await save(answer(elternteil('Papa', 'männlich', nachKind)), (p) => p.b.name === 'Adam');
  assert.ok(!names('figures').includes('Papa'));
  assert.deepEqual(alias(9404), []);
});

test('Eltern: ein Ort, der die zusammengelegte Figur beim Namen nennt, bleibt mit ihr verknüpft', async () => {
  seedVater();
  await save(answer({ ...elternteil('Annas Vater', 'männlich', nachKind),
    orte: [ort('ort_1', 'Werkstatt', { teil_von: '', figuren_namen: ['Annas Vater'] })] }), (p) => p.b.name === 'Adam');
  assert.deepEqual(all('SELECT figure_id FROM location_figures lf JOIN locations l ON l.id = lf.location_id WHERE l.name = ?', 'Werkstatt').map(r => r.figure_id), [9404]);
});

// ── Szenen und Ereignisse ──
const szene = (titel, o = {}) => ({ abschnitt: 'A9402', titel, wertung: 'mittel', kommentar: '', figuren: [], orte: [], nach: '', ...o });
const ereignis = (text, figuren, o = {}) => ({ abschnitt: 'A9402', ereignis: text, typ: 'persoenlich', subtyp: 'sonstiges', datum: '', datum_label: '',
  figuren: figuren.map(id => ({ id, bedeutung: '' })), ...o });
function seedSzene(id, titel, pageId = 9402) {
  db().prepare("INSERT INTO figure_scenes (id, book_id, user_email, titel, wertung, kommentar, sort_order, page_id, updated_at) VALUES (?,?,?,?,'mittel','',0,?,?)")
    .run(id, B, U, titel, pageId, T);
}
function seedEreignis(id, figId, text, o = {}) {
  db().prepare('INSERT INTO figure_events (id, figure_id, datum, datum_year, ereignis, page_id, chapter_id, sort_order) VALUES (?,?,?,?,?,?,?,0)')
    .run(id, figId, o.jahr ? String(o.jahr) : '', o.jahr ?? null, text, o.pageId ?? 9401, 9491);
}
const titel = () => all('SELECT titel FROM figure_scenes WHERE book_id = ? AND stale = 0 ORDER BY id', B).map(r => r.titel);
const ereignisse = () => all('SELECT e.figure_id f, e.ereignis t, e.page_id p FROM figure_events e JOIN figures f ON f.id = e.figure_id WHERE f.book_id = ? ORDER BY e.id', B).map(r => [r.f, r.t, r.p]);

test('Szene mit anderem Titel, aber derselben Handlung: bleibt eine, Beteiligte kommen dazu', async () => {
  seedSzene(9401, 'Heftiger Streit in der Küche wegen Geld');
  db().prepare('INSERT INTO scene_figures (scene_id, figure_id) VALUES (9401, 9401)').run();
  const { stats, vorgelegt } = await save(answer({ szenen: [szene('Streit um das Geld in der Küche', { figuren: ['K9402'], orte: ['O9402'] })] }), () => true);
  assert.deepEqual(vorgelegt.map(p => p.art), ['szene']);
  assert.deepEqual(titel(), ['Heftiger Streit in der Küche wegen Geld']);
  assert.equal(stats.szenen.neu, 0);
  assert.deepEqual(all('SELECT figure_id f FROM scene_figures WHERE scene_id = 9401 ORDER BY 1').map(r => r.f), [9401, 9402]);
  assert.deepEqual(all('SELECT location_id l FROM scene_locations WHERE scene_id = 9401').map(r => r.l), [9402]);
});

test('Szene: anderer Abschnitt ist nie Kandidat, ohne Urteil bleiben beide', async () => {
  seedSzene(9401, 'Heftiger Streit in der Küche wegen Geld', 9401);
  assert.equal((await save(answer({ szenen: [szene('Streit um das Geld in der Küche')] }), () => true)).vorgelegt.length, 0);
  assert.equal(titel().length, 2);
  await save(answer({ szenen: [szene('Küche: erneut Streit um das Geld')] }), () => false);
  assert.equal(titel().length, 3);
});

// Ältere Läufe kannten bei manchen Büchern nur das Kapitel einer Szene.
function seedSzeneOhneAbschnitt(id, titel, chapterId = 9492) {
  seedSzene(id, titel, null);
  db().prepare('UPDATE figure_scenes SET chapter_id = ? WHERE id = ?').run(chapterId, id);
}
const abschnittVon = (id) => db().prepare('SELECT page_id FROM figure_scenes WHERE id = ?').pluck().get(id);

test('Szene ohne Abschnitt im selben Kapitel ist Kandidat und bekommt ihren Abschnitt', async () => {
  seedSzeneOhneAbschnitt(9401, 'Heftiger Streit in der Küche wegen Geld');
  const { stats, vorgelegt } = await save(answer({ szenen: [szene('Streit um das Geld in der Küche')] }), () => true);
  assert.deepEqual(vorgelegt.map(p => p.art), ['szene']);
  assert.deepEqual(titel(), ['Heftiger Streit in der Küche wegen Geld']);
  assert.equal(stats.szenen.neu, 0);
  assert.equal(abschnittVon(9401), 9402);
});

test('Szene ohne Abschnitt: gleicher Titel genügt ohne Urteil, ein anderes Kapitel nie', async () => {
  seedSzeneOhneAbschnitt(9401, 'Streit in der Küche');
  await save(answer({ szenen: [szene('Streit in der Küche')] }), null);
  assert.deepEqual(titel(), ['Streit in der Küche']);
  assert.equal(abschnittVon(9401), 9402);
  db().prepare('DELETE FROM figure_scenes WHERE book_id = ?').run(B);
  seedSzeneOhneAbschnitt(9403, 'Streit in der Küche wegen Geld', 9491);
  const { vorgelegt } = await save(answer({ szenen: [szene('Streit in der Küche wegen Geld')] }), () => true);
  assert.equal(vorgelegt.length, 0);
  assert.equal(titel().length, 2);
});

test('Ereignis ohne Abschnitt im selben Kapitel: gleicher Wortlaut entsteht nicht doppelt', async () => {
  const text = 'Umzug nach Olten';
  db().prepare("INSERT INTO figure_events (id, figure_id, datum, ereignis, page_id, chapter_id, sort_order) VALUES (9401, 9401, '', ?, NULL, 9492, 0)").run(text);
  await save(answer({ ereignisse: [ereignis(text, ['K9401'])] }), null);
  assert.equal(ereignisse().length, 1);
});

test('zwei gleiche Szenen in einer Antwort: eine bleibt, mit den Beteiligten beider', async () => {
  await save(answer({ szenen: [szene('Streit um das Geld in der Küche', { figuren: ['K9401'] }), szene('Heftiger Streit in der Küche wegen Geld', { figuren: ['K9402'] })] }), () => true);
  assert.deepEqual(titel(), ['Streit um das Geld in der Küche']);
  assert.deepEqual(all('SELECT sf.figure_id f FROM scene_figures sf JOIN figure_scenes s ON s.id = sf.scene_id WHERE s.book_id = ? ORDER BY 1', B).map(r => r.f), [9401, 9402]);
});

test('Ereignis steht umformuliert schon in einem anderen Abschnitt: kein zweites, fehlende Figur kommt dazu', async () => {
  seedEreignis(9401, 9401, 'Gemeinsamer Umzug aus Basel in die neue Wohnung nach Olten');
  const { stats, vorgelegt } = await save(answer({ ereignisse: [ereignis('Umzug von Basel nach Olten in eine neue Wohnung', ['K9401', 'K9402'])] }), () => true);
  assert.deepEqual(vorgelegt.map(p => p.art), ['ereignis']);
  const text = 'Gemeinsamer Umzug aus Basel in die neue Wohnung nach Olten';
  assert.deepEqual(ereignisse(), [[9401, text, 9401], [9402, text, 9401]], 'die Zeile der zweiten Figur gehört zur selben Gruppe');
  assert.equal(stats.ereignisse.neu, 0);
});

test('Ereignis: andere Figur oder anderes Jahr ist nie Kandidat, Urteil «verschieden» lässt beide', async () => {
  seedEreignis(9401, 9401, 'Umzug aus Basel in die neue Wohnung nach Olten', { jahr: 1999 });
  const neu = (figuren, o) => answer({ ereignisse: [ereignis('Umzug von Basel nach Olten in eine neue Wohnung', figuren, o)] });
  assert.equal((await save(neu(['K9402']), () => true)).vorgelegt.length, 0);
  assert.equal((await save(neu(['K9401'], { datum: '2005', datum_label: '2005', datum_year: 2005 }), () => true)).vorgelegt.length, 0);
  assert.equal(ereignisse().length, 3);
  await save(answer({ ereignisse: [ereignis('Aus Basel erfolgt der Umzug nach Olten, neue Wohnung', ['K9401'])] }), () => false);
  assert.equal(ereignisse().length, 4);
});

test('Ereignis: Zeile während des Urteils gelöscht, dann entsteht es normal', async () => {
  seedEreignis(9401, 9401, 'Umzug aus Basel in die neue Wohnung nach Olten');
  await save(answer({ ereignisse: [ereignis('Umzug von Basel nach Olten in eine neue Wohnung', ['K9401'])] }), () => {
    db().prepare('DELETE FROM figure_events WHERE id = 9401').run();
    return true;
  });
  assert.deepEqual(ereignisse(), [[9401, 'Umzug von Basel nach Olten in eine neue Wohnung', 9402]]);
});

test('zwei gleiche Ereignisse in einer Antwort: eines bleibt, mit den Figuren beider', async () => {
  await save(answer({ ereignisse: [ereignis('Umzug von Basel nach Olten in eine neue Wohnung', ['K9401']), ereignis('Aus Basel erfolgt der Umzug nach Olten, neue Wohnung', ['K9401', 'K9402'])] }), () => true);
  const text = 'Umzug von Basel nach Olten in eine neue Wohnung';
  assert.deepEqual(ereignisse(), [[9401, text, 9402], [9402, text, 9402]]);
});

test('grosser Bestand: die Paarsuche hält den Server nicht an', async () => {
  const { dublettenPaare } = require('../../routes/jobs/komplett/delta/dubletten');
  const satz = (i) => `Person${i % 97} besitzt seit Jahr${i} ein Haus an der Strasse${i % 31} neben Laden${i % 53}, Garten und Werkstatt.`;
  const bestand = { figuren: [], orte: [], fakten: Array.from({ length: 6000 }, (_, i) => ({ id: i + 1, page_ids: [i], subjekt: `Person${i % 97}`, fakt: satz(i) })) };
  bestand.szenen = [];
  bestand.ereignisse = Array.from({ length: 6000 }, (_, i) => ({ id: i + 1, ids: [i + 1], page_id: i, ereignis: satz(i), figuren: [i % 5] }));
  const ops = { neu: { figuren: [], orte: [], szenen: [],
    fakten: Array.from({ length: 120 }, (_, i) => ({ pageId: i, subjekt: `Person${i % 97}`, fakt: satz(i + 9000) })),
    ereignisse: Array.from({ length: 120 }, (_, i) => ({ key: i, pageId: i, figuren: [i % 5], bedeutung: new Map(), ev: { ereignis: satz(i + 9000) } })) },
    geaendert: { figuren: [], fakten: [], szenen: [], ereignisse: [] }, weg: { fakten: [], szenen: [], ereignisse: [] } };
  // Zähler statt Stoppuhr: ohne Atempause käme kein einziger anderer Vorgang an die Reihe.
  let andere = 0, laeuft = true;
  const tick = () => { andere++; if (laeuft) setImmediate(tick); };
  setImmediate(tick);
  const paare = await dublettenPaare(ops, bestand);
  laeuft = false;
  assert.ok(paare.length > 0);
  assert.ok(andere >= 5, `nur ${andere} andere Vorgänge kamen dran`);
});

test('Rollenfigur bekommt ihren Namen: die Belege der Analyse fallen wie im Volllauf', () => {
  const { nameDeltaFigure } = require('../../db/komplett-delta-katalog');
  const id = db().prepare("INSERT INTO figures (book_id, fig_id, name, namenlos, updated_at, user_email) VALUES (?, 'fig_bel', 'Frau am Kiosk', 1, 'x', ?)").run(B, U).lastInsertRowid;
  db().prepare("INSERT INTO figure_page_belege (figure_id, page_id, quelle) VALUES (?, 9402, 'analyse')").run(id);
  assert.equal(nameDeltaFigure(B, U, id, 'Rosa', new Map()), true);
  assert.equal(all('SELECT 1 FROM figure_page_belege WHERE figure_id = ?', id).length, 0);
});
