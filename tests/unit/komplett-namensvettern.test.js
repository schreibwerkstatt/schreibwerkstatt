'use strict';
// Namensvettern der Komplettanalyse und mitgeschleppte Geburtsjahre.
//
// Prod-Fall «Der Amoklauf» (2026-11): der Schulfreund Thomas (ohne Jahrgang im Text) und
// Tobias' Vater Thomas (Jahrgang 1964) wurden allein wegen des gleichen Rufnamens eine Figur.
// Der Freund erbte 1964, und das Jahr blieb stehen, nachdem der Vater im Text umbenannt war.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('komplett-namensvettern');
require('../../db/migrations');
const { db } = require('../../db/connection');
const { saveFigurenToDb } = require('../../db/schema');
const { listFigurenWithDetails } = require('../../db/figures/queries');
const { protectFields } = require('../../db/figures/fields');
const { trenneNamensvettern, namensvetterPaare } = require('../../routes/jobs/komplett/namensvettern');
const { preMergeChapterFiguren, mergeDuplicateFiguren, annotateBeziehungenNames } = require('../../routes/jobs/komplett/figuren-merge');
const { restoreOmittedFiguren } = require('../../routes/jobs/komplett/phases/figuren-konsol');

const vater = (o = {}) => ({
  id: 'fig_1', name: 'Thomas', kurzname: 'Thomas', geburtstag: '1964', geschlecht: 'männlich', typ: 'randfigur',
  beschreibung: 'Vater von Tobias, stammt aus Oltingen.', kapitel: [{ name: 'Der Nihilist' }],
  beziehungen: [{ figur_id: 'fig_2', typ: 'kind' }], ...o,
});
const freund = (o = {}) => ({
  id: 'fig_1', name: 'Thomas', geburtstag: '', geschlecht: 'männlich', typ: 'nebenfigur',
  beschreibung: 'Schulfreund von Fabio.', kapitel: [{ name: 'Der Erfolgreiche', haeufigkeit: 5 }],
  beziehungen: [{ figur_id: 'fig_2', typ: 'freund' }], ...o,
});
const p1 = (a = vater(), b = freund()) => ({
  chapterFiguren: [
    { kapitel: 'Der Nihilist', figuren: [a, { id: 'fig_2', name: 'Tobias', kapitel: [{ name: 'Der Nihilist' }], beziehungen: [{ figur_id: 'fig_1', typ: 'elternteil' }] }] },
    { kapitel: 'Der Erfolgreiche', figuren: [b, { id: 'fig_2', name: 'Fabio', kapitel: [{ name: 'Der Erfolgreiche' }] }] },
  ],
  chapterSzenen: [
    { kapitel: 'Der Nihilist', szenen: [{ titel: 'Suche', figuren_namen: ['Tobias', 'Thomas'] }] },
    { kapitel: 'Der Erfolgreiche', szenen: [{ titel: 'Schulweg', figuren_namen: ['Fabio', 'Thomas'] }] },
  ],
  chapterAssignments: [
    { kapitel: 'Der Nihilist', assignments: [{ figur_name: 'Thomas', lebensereignisse: [] }] },
    { kapitel: 'Der Erfolgreiche', assignments: [{ figur_name: 'Thomas', lebensereignisse: [] }] },
  ],
  chapterOrte: [{ kapitel: 'Der Nihilist', orte: [{ name: 'Pub', figuren_namen: ['Thomas'] }] }, { kapitel: 'Der Erfolgreiche', orte: [] }],
  chapterSongs: [{ kapitel: 'Der Nihilist', songs: [] }, { kapitel: 'Der Erfolgreiche', songs: [] }],
});

function makeCtx(answer, provider = 'claude') {
  const calls = [], logs = [];
  return {
    calls, logs, jobId: 't', bookName: 'Buch', tok: {}, effectiveProvider: provider, warnings: [],
    log: { info: m => logs.push(m), warn: m => logs.push(m) },
    sys: { SYSTEM_ORTE_BLOCKS: [] },
    prompts: { SCHEMA_ENTITY_MATCH: {}, buildNamesakeJudgePrompt: (b, paare) => { calls.push(paare); return 'P'; } },
    call: async () => { if (answer instanceof Error) throw answer; return answer; },
  };
}
const urteil = (gleich) => ({ paare: [{ nr: 1, begruendung: 'x', gleich }] });

test('verschiedene Personen: der Freund erbt den Jahrgang des Vaters nicht', async () => {
  const ctx = makeCtx(urteil(false));
  const data = p1();
  await trenneNamensvettern(ctx, data);
  assert.equal(ctx.calls.length, 1);
  assert.match(ctx.calls[0][0].b.beziehungen + ctx.calls[0][0].a.beziehungen, /Tobias/);
  const { chapterFiguren } = preMergeChapterFiguren(data.chapterFiguren);
  const { figuren } = mergeDuplicateFiguren(chapterFiguren.flatMap(c => c.figuren).map((f, i) => ({ ...f, id: `fig_${i + 1}`, beziehungen: [] })));
  const jahr = Object.fromEntries(figuren.map(f => [f.name, f.geburtstag]));
  assert.equal(jahr.Thomas, '');
  assert.equal(jahr['Thomas (Der Nihilist)'], '1964');
});

test('Szenen, Ereignisse, Orte und Beziehungen folgen der abgetrennten Figur, nur in ihrem Kapitel', async () => {
  const data = p1();
  await trenneNamensvettern(makeCtx(urteil(false)), data);
  const neu = 'Thomas (Der Nihilist)';
  assert.deepEqual(data.chapterSzenen.map(c => c.szenen[0].figuren_namen), [['Tobias', neu], ['Fabio', 'Thomas']]);
  assert.deepEqual(data.chapterAssignments.map(c => c.assignments[0].figur_name), [neu, 'Thomas']);
  assert.deepEqual(data.chapterOrte[0].orte[0].figuren_namen, [neu]);
  assert.equal(data.chapterFiguren[0].figuren[1].beziehungen[0].name, neu);
});

test('gleiche Person, ausgefallener Call, fehlendes Urteil, lokales Modell: es bleibt beim Zusammenführen', async () => {
  const faelle = [makeCtx(urteil(true)), makeCtx(new Error('500')), makeCtx({ paare: [] }), makeCtx(urteil(false), 'ollama')];
  for (const ctx of faelle) {
    const data = p1();
    await trenneNamensvettern(ctx, data);
    const flat = preMergeChapterFiguren(data.chapterFiguren).chapterFiguren.flatMap(c => c.figuren);
    assert.equal(flat.filter(f => f.name.startsWith('Thomas')).length, 1);
  }
  assert.equal(faelle[3].calls.length, 0, 'lokal kein Call');
});

test('ein Abbruch schlägt durch', async () => {
  const e = new Error('abort'); e.name = 'AbortError';
  await assert.rejects(trenneNamensvettern(makeCtx(e), p1()), { name: 'AbortError' });
});

test('keine Frage, wo die Regel es weiss', () => {
  const n = (a, b) => {
    const { chapterFiguren } = p1(a, b);
    annotateBeziehungenNames(chapterFiguren);
    return namensvetterPaare(chapterFiguren).length;
  };
  assert.equal(n(), 1);
  assert.equal(n(vater({ beruf: 'Koch' }), freund({ beruf: 'Koch' })), 0, 'gleicher Beruf');
  assert.equal(n(vater({ katalog_id: 'K1' }), freund({ katalog_id: 'K1' })), 0, 'gleicher Anker');
  assert.equal(n(vater({ katalog_id: 'K1' }), freund({ katalog_id: 'K2' })), 0, 'verschiedene Anker trennt der Merge selbst');
  assert.equal(n(vater(), freund({ geburtstag: '1986' })), 0, 'Widerspruch trennt der Merge selbst');
  assert.equal(n(vater(), freund({ kapitel: [{ name: 'Der Nihilist' }] })), 0, 'gemeinsames Kapitel');
  assert.equal(n(vater({ name: 'Thomas Meier' }), freund({ name: 'Thomas Meier' })), 0, 'Vor- und Nachname');
  assert.equal(n(vater({ beziehungen: [{ name: 'Fabio', typ: 'freund' }] })), 0, 'gemeinsame Beziehung');
});

test('nach der KI-Konsolidierung: Zusatz gestrichen oder ersetzt, die Figur bleibt getrennt und auffindbar', async () => {
  const data = p1();
  await trenneNamensvettern(makeCtx(urteil(false)), data);
  const { chapterFiguren: ein } = preMergeChapterFiguren(data.chapterFiguren);
  const aus = (name) => [
    { id: 'fig_1', name: 'Thomas', geburtstag: '', kapitel: [{ name: 'Der Erfolgreiche' }] },
    { id: 'fig_2', name, geburtstag: '1964', kapitel: [{ name: 'Der Nihilist' }] },
    { id: 'fig_3', name: 'Tobias' }, { id: 'fig_4', name: 'Fabio' },
  ];
  const gestrichen = aus('Thomas');
  assert.deepEqual(restoreOmittedFiguren(ein, gestrichen), []);
  assert.equal(gestrichen[1].name, 'Thomas (Der Nihilist)');
  const ersetzt = aus('Thomas (Vater von Tobias)');
  assert.deepEqual(restoreOmittedFiguren(ein, ersetzt), []);
  assert.equal(ersetzt[1].name, 'Thomas (Vater von Tobias)');
  assert.deepEqual(ersetzt[1].__aliasNamen, ['Thomas (Der Nihilist)']);
});

test('Prompts: Paar mit Beziehungen, Hinweis an die Konsolidierung nur bei Namensvettern', async () => {
  const { buildNamesakeJudgePrompt, buildFiguresBasisConsolidationPrompt } = await import('../../public/js/prompts.js');
  const p = buildNamesakeJudgePrompt('Buch', [{ nr: 1, a: { name: 'Thomas', beziehungen: 'Fabio (freund)' }, b: { name: 'Thomas' } }]);
  assert.match(p, /Beziehungen: Fabio \(freund\)/);
  const data = p1();
  assert.doesNotMatch(buildFiguresBasisConsolidationPrompt('Buch', data.chapterFiguren), /Namensvettern:/);
  await trenneNamensvettern(makeCtx(urteil(false)), data);
  assert.match(buildFiguresBasisConsolidationPrompt('Buch', data.chapterFiguren), /Namensvettern: .*«Thomas \(Der Nihilist\)»/);
});

// ── Mitgeschlepptes Geburtsjahr ──────────────────────────────────────────────
const USER = 'autor@x.ch';
const NOW = new Date().toISOString();
db.prepare('INSERT OR IGNORE INTO app_users (email, display_name) VALUES (?, ?)').run(USER, 'A');
db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)').run(9901, 'B', NOW, NOW, USER);
const lauf = (geburtstag) => saveFigurenToDb(9901, [{ id: 'fig_1', name: 'Thomas', geburtstag }], USER, undefined, { onMissing: 'stale' });
const thomas = () => listFigurenWithDetails(9901, USER).figuren[0];

test('Geburtsjahr, das der letzte Lauf nicht fand, bleibt stehen und ist als unbestätigt gekennzeichnet', () => {
  lauf('1964');
  assert.equal(thomas().geburtstag_unbestaetigt, false);
  lauf('');
  assert.equal(thomas().geburtstag, '1964');
  assert.equal(thomas().geburtstag_unbestaetigt, true);
  const { row_id } = thomas();
  lauf('1986');
  assert.equal(listFigurenWithDetails(9901, USER).figuren.length, 1, 'keine Dublette wegen des alten Jahrs');
  assert.equal(thomas().row_id, row_id);
  assert.equal(thomas().geburtstag_unbestaetigt, false);
});

test('eine Autorenänderung an einem anderen Feld bestätigt das Geburtsjahr nicht, eine am Geburtsjahr schon', () => {
  const zeile = { ki_name: 'Thomas', name: 'Thomas', geburtstag: '1964', ki_geburtstag: null, beruf: 'Lehrling' };
  assert.equal(protectFields(zeile, ['beruf']).ki_geburtstag, null);
  assert.equal(protectFields(zeile, ['geburtstag']).ki_geburtstag, '1964');
});

// ── Drei gleiche Rufnamen ────────────────────────────────────────────────────
const drei = () => {
  const c = (kapitel, o) => ({ kapitel, figuren: [{ id: 'fig_1', name: 'Thomas', kurzname: 'Thomas', geburtstag: '', typ: 'randfigur', beziehungen: [], kapitel: [{ name: kapitel, haeufigkeit: 1 }], ...o }] });
  const leer = (feld) => ['Eins', 'Drei', 'Fünf'].map(kapitel => ({ kapitel, [feld]: [] }));
  return {
    chapterFiguren: [
      c('Eins', { geburtstag: '1964', beschreibung: 'Vater, arbeitet als Schreiner in Oltingen.', kapitel: [{ name: 'Eins', haeufigkeit: 9 }] }),
      c('Drei', { beschreibung: 'Schulfreund aus Oltingen.' }), c('Fünf', { beschreibung: 'Lehrling im Spital.' }),
    ],
    chapterSzenen: leer('szenen'), chapterOrte: leer('orte'), chapterSongs: leer('songs'), chapterAssignments: leer('assignments'),
  };
};
const nein = { paare: [1, 2].map(nr => ({ nr, begruendung: 'x', gleich: false })) };
const flach = (data) => preMergeChapterFiguren(data.chapterFiguren).chapterFiguren;

test('zwei abgetrennte Namensvettern: die Hauptfigur geht in keinem auf', async () => {
  const data = drei();
  assert.equal(await trenneNamensvettern(makeCtx(nein), data), 2);
  const ein = flach(data);
  const liste = ein.flatMap(c => c.figuren).map((f, i) => ({ ...f, id: `fig_${i + 1}` }));
  const jahr = (figuren) => Object.fromEntries(figuren.map(f => [f.name, f.geburtstag || '']));
  assert.deepEqual(jahr(mergeDuplicateFiguren(liste).figuren), { Thomas: '1964', 'Thomas (Drei)': '', 'Thomas (Fünf)': '' });
  // Dasselbe nach der KI-Konsolidierung, deren Antwort das Kennzeichen nicht trägt.
  const ki = liste.map(({ __namensvetter, ...f }) => ({ ...f }));
  restoreOmittedFiguren(ein, ki);
  assert.equal(mergeDuplicateFiguren(ki).figuren.length, 3);
});

test('voller Name für die Hauptfigur: der Namensvetter bleibt über quellnamen auffindbar', async () => {
  const data = p1();
  await trenneNamensvettern(makeCtx(urteil(false)), data);
  const ein = flach(data);
  for (const name of ['Thomas', 'Thomas (Vater von Tobias)']) {
    const aus = [
      { id: 'fig_1', name: 'Thomas Meier', quellnamen: ['Thomas'], kapitel: [{ name: 'Der Erfolgreiche' }] },
      { id: 'fig_2', name, quellnamen: ['Thomas (Der Nihilist)'], kapitel: [{ name: 'Der Nihilist' }] },
      { id: 'fig_3', name: 'Tobias' }, { id: 'fig_4', name: 'Fabio' },
    ];
    assert.deepEqual(restoreOmittedFiguren(ein, aus), []);
    const { buildFigNameLookup } = require('../../routes/jobs/komplett/namen');
    assert.equal(buildFigNameLookup(aus, {}, { info() {} }).finde('Thomas (Der Nihilist)'), 'fig_2', name);
  }
});

test('abgetrennte Figur bekommt ihren Rufnamen vor dem Speichern zurück', async () => {
  const { computeFigureMentions } = require('../../lib/figure-mentions');
  const { rufnamenZurueck } = require('../../routes/jobs/komplett/namensvettern');
  const data = drei();
  await trenneNamensvettern(makeCtx(nein), data);
  const figuren = data.chapterFiguren.flatMap(c => c.figuren);
  rufnamenZurueck(figuren);
  const zeilen = figuren.map((f, i) => ({ id: i + 1, name: f.name, kurzname: f.kurzname, kapitel: JSON.stringify([i + 1]) }));
  const n = computeFigureMentions('Thomas kam. Dann ging Thomas.', zeilen, { chapterIds: [2] });
  assert.deepEqual(n.map(m => [m.figure_id, m.count]), [[2, 2]]);
});

test('Kapitelname mit Klammern ergibt einen lesbaren Zusatz', async () => {
  const data = p1(vater({ kapitel: [{ name: 'Rückblick (1994)' }] }));
  await trenneNamensvettern(makeCtx(urteil(false)), data);
  assert.equal(data.chapterFiguren[0].figuren[0].name, 'Thomas (Rückblick 1994)');
});
