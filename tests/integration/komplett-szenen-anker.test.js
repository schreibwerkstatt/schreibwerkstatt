'use strict';
// Integration: der Lauf über das ganze Buch kennt die erfassten Szenen
// (routes/jobs/komplett/katalog-anker.js#loadSzenenAnker). Eine Szene behält ihre Zeile —
// und damit ihre Verknüpfungen (Motive, Recherche) —, auch wenn die Extraktion sie anders
// benennt. Ohne Anker entscheidet nur der Titel.
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap, waitForJob } = require('./_helpers/setup');

let ctx;
const USER = 'tester@test.dev';
test.before(() => { ctx = bootstrap(); });
test.after(() => { ctx.cleanup(); });
test.beforeEach(() => {
  ctx.mockAi.reset();
  ctx.dbSeed.reset();
  const s = require('../../lib/app-settings');
  s.set('ai.komplett.completeness_passes', 0);
  s.set('ai.komplett.coverage_audit_chapters', 0);
  s.set('ai.komplett.attribute_check', false);
  s.set('ai.komplett.narrative_profile', false);
  s.set('ai.komplett.entity_match_judge', false);
});

const FIGUR = (kapitel) => ({
  id: 'fig_1', name: 'Anna', kurzname: 'Anna', typ: 'protagonist', beschreibung: 'Hauptfigur',
  sozialschicht: 'mitte', praesenz: 'zentral', kapitel: [{ name: kapitel, haeufigkeit: 1 }],
  beziehungen: [], eigenschaften: [], schluesselzitate: [],
});
const szene = (kapitel, seite, titel, katalog_id = '') => ({
  seite, kapitel, titel, katalog_id, wertung: 'mittel', kommentar: 'Trägt. Hält.', figuren_namen: ['Anna'], orte_refs: [],
});
const nurSchluessel = (e, k) => e.schemaKeys.length === 1 && e.schemaKeys.includes(k);
const db = () => ctx.dbSchema.db;
const szenenRows = (bookId) => db().prepare('SELECT id, titel, stale FROM figure_scenes WHERE book_id = ? ORDER BY id').all(bookId);

async function lauf(bookId) {
  ctx.dbSchema.deleteChapterExtractCache(bookId, USER);
  ctx.dbSchema.deleteCheckpoint('komplett-consolidation', bookId, USER);
  const from = ctx.mockAi.log.length;
  const jobId = ctx.shared.createJob('komplett-analyse', bookId, USER, 'job.label.komplett');
  ctx.shared.enqueueJob(jobId, () => ctx.komplett.runKomplettAnalyseJob(
    jobId, bookId, 'Buch', USER, 'claude', { scope: { kontinuitaet: false, erzaehlprofil: false } }));
  const job = await waitForJob(ctx.shared, jobId, { timeoutMs: 10000 });
  assert.equal(job.status, 'done', String(job.error || ''));
  return ctx.mockAi.log.slice(from).filter(e => e.jobType === 'komplett-analyse');
}

test('Single-Pass: anders benannte Szene behält ihre Zeile, erfundene Kennung legt neu an, Fehlendes scheidet aus', async () => {
  const BOOK = 131;
  ctx.dbSeed.setBook({
    chapters: [{ id: 4100, book_id: BOOK, name: 'Kapitel Eins' }],
    pages: [
      { id: 4200, book_id: BOOK, chapter_id: 4100, name: 'Seite Eins', updated_at: '2026-01-01' },
      { id: 4201, book_id: BOOK, chapter_id: 4100, name: 'Seite Zwei', updated_at: '2026-01-01' },
    ],
    pageBodies: Object.fromEntries([4200, 4201].map(id => [id, '<p>' + 'Anna ging in den Wald. Es war kalt. '.repeat(40) + '</p>'])),
  });
  let szenen = [
    szene('Kapitel Eins', 'Seite Eins', 'Anna im Wald'),
    szene('Kapitel Eins', 'Seite Zwei', 'Der Streit'),
    szene('Kapitel Eins', 'Seite Zwei', 'Nachtmarsch'),
  ];
  const istB = (e) => e.schemaKeys.includes('orte') && e.schemaKeys.includes('szenen') && !e.schemaKeys.includes('figuren');
  ctx.mockAi.on((e) => nurSchluessel(e, 'figuren'), () => ({ figuren: [FIGUR('Kapitel Eins')] }));
  ctx.mockAi.on(istB, () => ({ orte: [], songs: [], szenen: structuredClone(szenen) }));
  ctx.mockAi.on((e) => nurSchluessel(e, 'fakten'), { fakten: [] });
  ctx.mockAi.on((e) => nurSchluessel(e, 'assignments'), { assignments: [] });

  const erster = (await lauf(BOOK)).find(istB);
  assert.ok(!/szenen_bestand/.test(erster.prompt), 'erster Lauf ohne Bestand');
  const vorher = szenenRows(BOOK);
  assert.equal(vorher.length, 3);
  const [wald, streit, nacht] = vorher;

  szenen = [
    szene('Kapitel Eins', 'Seite Eins', 'Anna im Wald', `S${wald.id}`),
    szene('Kapitel Eins', 'Seite Zwei', 'Zerwürfnis unter Tannen', `S${streit.id}`),
    szene('Kapitel Eins', 'Seite Zwei', 'Aufbruch', 'S999999'),
  ];
  const zweiter = (await lauf(BOOK)).find(istB);
  assert.match(zweiter.prompt, new RegExp(`<szenen_bestand>\\nS${wald.id}: Kapitel Eins › Seite Eins: Anna im Wald\\nS${streit.id}: Kapitel Eins › Seite Zwei: Der Streit\\nS${nacht.id}: `));
  const rows = szenenRows(BOOK);
  const by = (id) => rows.find(r => r.id === id);
  assert.deepEqual([by(streit.id).titel, by(streit.id).stale], ['Zerwürfnis unter Tannen', 0], 'dieselbe Zeile, neuer Titel');
  assert.equal(by(wald.id).stale, 0);
  assert.equal(by(nacht.id).stale, 1, 'nicht mehr gefunden');
  assert.equal(rows.filter(r => !r.stale).length, 3);
  assert.ok(rows.some(r => r.titel === 'Aufbruch' && ![wald.id, streit.id, nacht.id].includes(r.id)), 'erfundene Kennung = neue Szene');
});

test('Multi-Pass: jedes Kapitel sieht nur seine eigenen Szenen, die Kennung übersteht Zusammenführen und Speichern', async () => {
  const BOOK = 132;
  const body = '<p>' + 'Anna ging weiter durch das Land. '.repeat(1215) + '</p>';
  const nrs = [1, 2, 3];
  ctx.dbSeed.setBook({
    chapters: nrs.map(i => ({ id: 4300 + i, book_id: BOOK, name: `Kapitel ${i}` })),
    pages: nrs.map(i => ({ id: 4400 + i, book_id: BOOK, chapter_id: 4300 + i, name: `Seite ${i}`, updated_at: '2026-01-01' })),
    pageBodies: Object.fromEntries(nrs.map(i => [4400 + i, body])),
  });
  const istP1 = (e) => ['figuren', 'orte', 'assignments'].every(k => e.schemaKeys.includes(k));
  const kapitel = (e) => /Kapitel «(Kapitel \d)»/.exec(e.prompt)[1];
  let titelUndAnker = (n) => [`Szene ${['Morgen', 'Mittag', 'Abend'][n - 1]}`, ''];
  ctx.mockAi.on(istP1, (e) => {
    const k = kapitel(e), n = +k.slice(-1);
    return { figuren: [FIGUR(k)], orte: [], songs: [], fakten: [], assignments: [], szenen: [szene(k, `Seite ${n}`, ...titelUndAnker(n))] };
  });
  ctx.mockAi.on((e) => nurSchluessel(e, 'figuren'), { figuren: [FIGUR('Kapitel 1')] });

  await lauf(BOOK);
  const vorher = szenenRows(BOOK);
  assert.equal(vorher.length, 3);
  const idOf = (n) => vorher.find(r => r.titel === titelUndAnker(n)[0]).id;
  const ids = nrs.map(idOf);
  titelUndAnker = (n) => [`${['Fischmarkt', 'Zollhaus', 'Leuchtturm'][n - 1]}`, `S${ids[n - 1]}`];
  const calls = (await lauf(BOOK)).filter(istP1);
  assert.equal(calls.length, 3);
  for (const c of calls) {
    const n = +kapitel(c).slice(-1);
    const block = /<szenen_bestand>\n([\s\S]*?)\n<\/szenen_bestand>/.exec(c.prompt);
    assert.equal(block?.[1], `S${ids[n - 1]}: Kapitel ${n} › Seite ${n}: Szene ${['Morgen', 'Mittag', 'Abend'][n - 1]}`);
  }
  const rows = szenenRows(BOOK);
  assert.deepEqual(rows.map(r => r.id), vorher.map(r => r.id), 'keine neue Zeile');
  assert.ok(rows.every(r => !r.stale));
  assert.equal(rows.find(r => r.id === ids[1]).titel, 'Zollhaus');
});

test('Szenen-Backfill: der Nachzieh-Pass kennt die Szenen seiner Kapitel, eine anders benannte behält ihre Zeile', async () => {
  const BOOK = 133;
  const satz = 'Anna ging in den Wald. Es war kalt. ';
  ctx.dbSeed.setBook({
    chapters: [{ id: 4500, book_id: BOOK, name: 'Kapitel Eins' }, { id: 4501, book_id: BOOK, name: 'Kapitel Zwei' }],
    pages: [
      { id: 4600, book_id: BOOK, chapter_id: 4500, name: 'Seite Eins', updated_at: '2026-01-01' },
      { id: 4601, book_id: BOOK, chapter_id: 4501, name: 'Seite Zwei', updated_at: '2026-01-01' },
    ],
    pageBodies: { 4600: `<p>${satz.repeat(100)}</p>`, 4601: `<p>${satz.repeat(100)}</p>` },
  });
  let haupt = [
    szene('Kapitel Eins', 'Seite Eins', 'Anna im Wald'),
    szene('Kapitel Zwei', 'Seite Zwei', 'Lyrischer Nachklang'),
  ];
  let nachzug = [];
  const istBackfill = (e) => /<kapitel_ohne_szenen>/.test(e.prompt);
  const istB = (e) => e.schemaKeys.includes('orte') && e.schemaKeys.includes('szenen') && !e.schemaKeys.includes('figuren') && !istBackfill(e);
  ctx.mockAi.on((e) => nurSchluessel(e, 'figuren'), () => ({ figuren: [FIGUR('Kapitel Eins')] }));
  ctx.mockAi.on(istBackfill, () => ({ orte: [], songs: [], szenen: structuredClone(nachzug) }));
  ctx.mockAi.on(istB, () => ({ orte: [], songs: [], szenen: structuredClone(haupt) }));
  ctx.mockAi.on((e) => nurSchluessel(e, 'fakten'), { fakten: [] });
  ctx.mockAi.on((e) => nurSchluessel(e, 'assignments'), { assignments: [] });

  assert.ok(!(await lauf(BOOK)).some(istBackfill), 'erster Lauf: beide Kapitel haben Szenen');
  const [wald, nachklang] = szenenRows(BOOK);

  // Kapitel Zwei bleibt im Hauptaufruf leer.
  haupt = [szene('Kapitel Eins', 'Seite Eins', 'Anna im Wald', `S${wald.id}`)];
  nachzug = [szene('Kapitel Zwei', 'Seite Zwei', 'Rückkehr nach Olten', `S${nachklang.id}`)];
  const backfill = (await lauf(BOOK)).find(istBackfill);
  assert.ok(backfill, 'Nachzieh-Pass lief');
  assert.equal(/<szenen_bestand>\n([\s\S]*?)\n<\/szenen_bestand>/.exec(backfill.prompt)?.[1],
    `S${nachklang.id}: Kapitel Zwei › Seite Zwei: Lyrischer Nachklang`, 'nur die Szenen seines Kapitels');
  const rows = szenenRows(BOOK);
  assert.deepEqual(rows.map(r => [r.id, r.titel, r.stale]),
    [[wald.id, 'Anna im Wald', 0], [nachklang.id, 'Rückkehr nach Olten', 0]], 'dieselben Zeilen, keine neue');
});

const bestandIn = (e) => /<szenen_bestand>\n([\s\S]*?)\n<\/szenen_bestand>/.exec(e.prompt)?.[1];

test('Szenen-Nachsuche (Single-Pass): kennt die noch nicht vergebenen Szenen, eine nachgefundene behält ihre Zeile', async () => {
  const BOOK = 134;
  ctx.dbSeed.setBook({
    chapters: [{ id: 4700, book_id: BOOK, name: 'Kapitel Eins' }],
    pages: [
      { id: 4800, book_id: BOOK, chapter_id: 4700, name: 'Seite Eins', updated_at: '2026-01-01' },
      { id: 4801, book_id: BOOK, chapter_id: 4700, name: 'Seite Zwei', updated_at: '2026-01-01' },
    ],
    pageBodies: Object.fromEntries([4800, 4801].map(id => [id, '<p>' + 'Anna ging in den Wald. Es war kalt. '.repeat(40) + '</p>'])),
  });
  let haupt = [szene('Kapitel Eins', 'Seite Eins', 'Anna im Wald'), szene('Kapitel Eins', 'Seite Zwei', 'Nachtmarsch')];
  let nachgefunden = [];
  const istGap = (e) => /<bereits_erfasste_szenen>/.test(e.prompt);
  const istB = (e) => e.schemaKeys.includes('orte') && e.schemaKeys.includes('szenen') && !e.schemaKeys.includes('figuren')
    && !/ERNEUT/.test(e.prompt);
  const leer = { orte: [], songs: [], szenen: [] };
  ctx.mockAi.on((e) => nurSchluessel(e, 'figuren') && /ERNEUT/.test(e.prompt), { figuren: [] });
  ctx.mockAi.on((e) => nurSchluessel(e, 'figuren'), () => ({ figuren: [FIGUR('Kapitel Eins')] }));
  ctx.mockAi.on(istGap, () => ({ ...leer, szenen: nachgefunden.splice(0, 1) }));
  ctx.mockAi.on(istB, () => ({ ...leer, szenen: structuredClone(haupt) }));
  ctx.mockAi.on((e) => e.schemaKeys.includes('orte') && !e.schemaKeys.includes('figuren'), leer);
  ctx.mockAi.on((e) => nurSchluessel(e, 'fakten'), { fakten: [] });
  ctx.mockAi.on((e) => nurSchluessel(e, 'assignments'), { assignments: [] });

  await lauf(BOOK);
  const [wald, nacht] = szenenRows(BOOK);
  require('../../lib/app-settings').set('ai.komplett.completeness_passes', 2);
  haupt = [szene('Kapitel Eins', 'Seite Eins', 'Anna im Wald', `S${wald.id}`)];
  nachgefunden = [szene('Kapitel Eins', 'Seite Zwei', 'Aufbruch im Dunkeln', `S${nacht.id}`)];
  const gaps = (await lauf(BOOK)).filter(istGap);
  assert.equal(gaps.length, 2);
  assert.equal(bestandIn(gaps[0]), `S${nacht.id}: Kapitel Eins › Seite Zwei: Nachtmarsch`, 'nur die noch nicht vergebene');
  assert.equal(bestandIn(gaps[1]), undefined, 'zweite Runde: alle vergeben');
  // Der Kommentar nennt, was eine Szene schon umfasst — sonst kommt eine Episode daraus als eigene Szene zurück.
  assert.match(gaps[0].prompt, /1\. Anna im Wald \(Kapitel Eins › Seite Eins\) – Trägt\. Hält\.\n/);
  assert.match(gaps[1].prompt, /2\. Aufbruch im Dunkeln \(Kapitel Eins › Seite Zwei\) – Trägt\. Hält\.\n/, 'auch die eben nachgefundene');
  assert.deepEqual(szenenRows(BOOK).map(r => [r.id, r.titel, r.stale]),
    [[wald.id, 'Anna im Wald', 0], [nacht.id, 'Aufbruch im Dunkeln', 0]], 'dieselben Zeilen, keine neue');
});

test('Szenen-Nachsuche (Multi-Pass): je Kapitel die eigenen noch nicht vergebenen Szenen, eine nachgefundene behält ihre Zeile', async () => {
  const BOOK = 135;
  const body = '<p>' + 'Anna ging weiter durch das Land. '.repeat(1215) + '</p>';
  const nrs = [1, 2, 3];
  ctx.dbSeed.setBook({
    chapters: nrs.map(i => ({ id: 4900 + i, book_id: BOOK, name: `Kapitel ${i}` })),
    pages: nrs.map(i => ({ id: 5000 + i, book_id: BOOK, chapter_id: 4900 + i, name: `Seite ${i}`, updated_at: '2026-01-01' })),
    pageBodies: Object.fromEntries(nrs.map(i => [5000 + i, body])),
  });
  const istGap = (e) => /<bereits_erfasste_szenen>/.test(e.prompt);
  const istP1 = (e) => ['figuren', 'orte', 'assignments'].every(k => e.schemaKeys.includes(k)) && !istGap(e);
  const nr = (e) => +/Kapitel «Kapitel (\d)»/.exec(e.prompt)[1];
  const titel = ['Fischmarkt', 'Zollhaus', 'Leuchtturm'];
  const leer = { figuren: [], orte: [], songs: [], fakten: [], assignments: [], szenen: [] };
  let haupt = (n) => [szene(`Kapitel ${n}`, `Seite ${n}`, titel[n - 1]), ...(n === 2 ? [szene('Kapitel 2', 'Seite 2', 'Nachtmarsch')] : [])];
  let gap = () => [];
  ctx.mockAi.on(istGap, (e) => ({ ...leer, szenen: gap(nr(e)) }));
  ctx.mockAi.on(istP1, (e) => ({ ...leer, figuren: [FIGUR(`Kapitel ${nr(e)}`)], szenen: haupt(nr(e)) }));
  ctx.mockAi.on((e) => nurSchluessel(e, 'figuren'), { figuren: [FIGUR('Kapitel 1')] });

  await lauf(BOOK);
  const vorher = szenenRows(BOOK);
  assert.equal(vorher.length, 4);
  const id = (t) => vorher.find(r => r.titel === t).id;
  require('../../lib/app-settings').set('ai.komplett.completeness_passes', 1);
  haupt = (n) => [szene(`Kapitel ${n}`, `Seite ${n}`, titel[n - 1], `S${id(titel[n - 1])}`)];
  gap = (n) => (n === 2 ? [szene('Kapitel 2', 'Seite 2', 'Aufbruch im Dunkeln', `S${id('Nachtmarsch')}`)] : []);
  const gaps = (await lauf(BOOK)).filter(istGap);
  assert.equal(gaps.length, 3);
  for (const g of gaps) {
    assert.equal(bestandIn(g), nr(g) === 2 ? `S${id('Nachtmarsch')}: Kapitel 2 › Seite 2: Nachtmarsch` : undefined, `Kapitel ${nr(g)}`);
    for (const n of nrs) {
      const zeile = new RegExp(`\\d\\. ${titel[n - 1]} \\(Kapitel ${n} › Seite ${n}\\)( – Trägt\\. Hält\\.)?\\n`).exec(g.prompt);
      assert.equal(!!zeile[1], n === nr(g), `Kommentar nur bei Szenen des eigenen Kapitels (${n} in ${nr(g)})`);
    }
  }
  const rows = szenenRows(BOOK);
  assert.deepEqual(rows.map(r => [r.id, r.stale]), vorher.map(r => [r.id, 0]), 'dieselben Zeilen, keine neue');
  assert.equal(rows.find(r => r.id === id('Nachtmarsch')).titel, 'Aufbruch im Dunkeln');
});
