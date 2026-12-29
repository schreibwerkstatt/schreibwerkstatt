'use strict';
// Vergleichslauf der Komplettanalyse: ganze Läufe mit festen KI-Antworten, danach der
// vollständige Katalog aus der DB gegen die gespeicherte Fassung
// (tests/fixtures/komplett-vergleich.json). Ein Umbau ohne Verhaltensänderung lässt sie
// unverändert; eine gewollte Änderung zeigt sich als lesbarer Unterschied:
//   KOMPLETT_VERGLEICH_SCHREIBEN=1 node --test tests/integration/komplett-vergleich.test.js
// KOMPLETT_VERGLEICH_SPUR=<datei> schreibt zusätzlich Prompts und Log-Zeilen (Umbau-Hilfe).
//
// Die Antworten sind absichtlich unsauber: doppelte ids, Namensvarianten, erfundene
// Figuren, weggelassene Einträge, unbekannte Ort- und Figurennamen, ein ausgefallenes Kapitel.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { bootstrap, waitForJob } = require('./_helpers/setup');

const SOLL = path.join(__dirname, '..', 'fixtures', 'komplett-vergleich.json');
const EMAIL = 'tester@test.dev';
const KAPITEL = ['Ankunft', 'Im Tal', 'Abschied'];
// Katalog-Tabellen: alles, was ein Lauf schreibt und die Karten lesen.
const TABELLEN = /^(figure_|figures$|locations$|location_|scene_|songs$|song_|world_fact|zeitstrahl_|page_(location|song|figure)_|komplett_page_state$)/;
const FLUECHTIG = /(_at$|^hash$|_hash$|_sig$)/;

let ctx;
const spur = [];
test.before(() => {
  ctx = bootstrap();
  const logger = require('../../logger');
  for (const level of ['info', 'warn', 'error']) {
    const orig = logger[level].bind(logger);
    logger[level] = (msg, ...rest) => { spur.push(`${level}: ${msg}`); return orig(msg, ...rest); };
  }
});
test.after(() => {
  if (process.env.KOMPLETT_VERGLEICH_SPUR) fs.writeFileSync(process.env.KOMPLETT_VERGLEICH_SPUR, spur.join('\n'));
  ctx.cleanup();
});

// ── Buch ─────────────────────────────────────────────────────────────────────
const SAETZE = 'Anna Berg ging mit Bert Koch durch das Dorf Oberau. Die alte Lina sang im Gasthof Krone. '
  + 'Herr Tobler wartete am Bahnhof. «Ich habe nie gelogen», sagte Anna Berg. Doktor Frey kam spät. ';
function seedBuch(bookId, wiederholungen) {
  const chapters = [], pages = [], pageBodies = {};
  KAPITEL.forEach((name, i) => {
    const cid = bookId * 100 + i;
    chapters.push({ id: cid, book_id: bookId, name, position: i });
    // «Morgen» gibt es in jedem Kapitel: die Seite wird nur im Kapitel gefunden.
    ['Morgen', `Abend ${i + 1}`].forEach((pn, j) => {
      const pid = bookId * 1000 + i * 10 + j;
      pages.push({ id: pid, book_id: bookId, chapter_id: cid, name: pn, position: i * 2 + j, updated_at: '2026-01-01' });
      pageBodies[pid] = `<p>${SAETZE.repeat(wiederholungen)}</p>`;
    });
  });
  ctx.dbSeed.setBook({ chapters, pages, pageBodies });
}

// ── Antworten der Extraktion ─────────────────────────────────────────────────
const fig = (id, name, extra = {}) => ({
  id, name, kurzname: '', typ: 'nebenfigur', beschreibung: `${name} im Dorf`, sozialschicht: 'mittelschicht',
  praesenz: 'regelmaessig', eigenschaften: ['still'], schluesselzitate: [], beziehungen: [], kapitel: [], ...extra,
});
const ort = (id, name, extra = {}) => ({ id, name, typ: 'gebaeude', beschreibung: `Ort ${name}`, kapitel: [], figuren_namen: [], ...extra });
const kap = (name, haeufigkeit = 1) => [{ name, haeufigkeit }];

function figurenVon(k) {
  const anna = fig('fig_1', 'Anna Berg', {
    kurzname: 'Anna', typ: 'protagonist', praesenz: 'zentral', ist_erzaehler: true, kapitel: kap(k, 3),
    schluesselzitate: ['Ich habe nie gelogen', 'Dieser Satz steht nicht im Buch'],
    beziehungen: [
      { figur_id: 'fig_2', typ: 'freund|partner', machtverhaltnis: 1, beschreibung: 'reist mit Bert Koch', belege: [] },
      { figur_id: 'fig_3', typ: 'andere', beschreibung: 'hört Lina zu', belege: [] },
    ],
  });
  if (k === 'Ankunft') return [anna,
    fig('fig_2', 'Bert Koch', { kapitel: kap(k) }), fig('fig_3', 'Lina', { kapitel: kap(k), sozialschicht: 'prekariat' }),
    fig('fig_4', 'Volk (allgemein)', { kapitel: kap(k) })];
  if (k === 'Im Tal') return [{ ...anna, id: 'fig_9' },
    fig('fig_2', 'Bert Koch', { kapitel: kap(k), beruf: 'Schreiner' }), fig('fig_3', 'Die alte Lina', { kapitel: kap(k) }),
    fig('fig_3', 'Herr Tobler', { kapitel: kap(k), typ: 'antagonist' })];
  return [anna, fig('fig_2', 'Doktor Frey', { kapitel: kap(k) }), fig('', 'Tobler', { kapitel: kap(k) })];
}
const orteVon = (k) => [
  ort('ort_1', 'Oberau', { typ: 'stadt', kapitel: kap(k, 2), figuren_namen: ['Anna', 'Bert Koch', 'Niemand'] }),
  ort('ort_2', k === 'Im Tal' ? 'Krone' : 'Gasthof Krone', { kapitel: kap(k), figuren_namen: ['Lina'], teil_von: 'ort_1' }),
  ...(k === 'Abschied' ? [ort('ort_2', 'Bahnhof', { kapitel: kap(k), figuren_namen: ['tobler'] })] : []),
];
const songsVon = (k) => (k === 'Abschied' ? [] : [
  { id: 'song_1', titel: 'Abendlied', interpret: k === 'Ankunft' ? 'Lina' : '', kontext_typ: 'spielt', kapitel: kap(k), figuren_namen: [{ name: 'Lina', rolle: 'spielt' }, 'Anna'] },
  { id: 'song_1', titel: '(Volksmusik)', kapitel: kap(k), figuren_namen: [] },
]);
const szenenVon = (k) => [
  { seite: 'Morgen', kapitel: k, titel: `Weg durch das Dorf ${k}`, wertung: 'mittel', kommentar: 'ruhig', figuren_namen: ['Anna Berg', 'bert koch', 'Wirtin'], orte_refs: ['ort_1'] },
  { seite: 'Gibt es nicht', kapitel: k, titel: `Lied im Gasthof ${k}`, wertung: 'stark', kommentar: 'dicht', figuren_namen: ['Lina', 'Der Doktor', 'Wirtin'], orte_namen: ['Beiz', 'Oberau'], orte_refs: ['ort_2'] },
];
const faktenVon = (k) => [
  { kategorie: 'wetter', subjekt: 'Oberau', fakt: `In ${k} liegt Nebel`, seite: 'Morgen', kapitel: k },
  { kategorie: 'regel', subjekt: 'Krone', fakt: 'Der Gasthof schliesst um zehn', seite: '', kapitel: k },
];
const ereignisseVon = (k) => [
  { figur_name: 'Anna', lebensereignisse: [0, 1].map(n => ({ datum: `${1990 + n + KAPITEL.indexOf(k) * 3}`, datum_year: 1990 + n + KAPITEL.indexOf(k) * 3,
    subtyp: 'wendepunkt', ereignis: `Ereignis ${n + 1} ${k}`, typ: 'persoenlich', bedeutung: 'gross', kapitel: k, seite: 'Morgen' })) },
  { figur_name: 'Der Doktor', lebensereignisse: [{ datum: '1950', datum_year: 1950, subtyp: 'geburt', ereignis: 'Geburt', typ: 'persoenlich', bedeutung: '', kapitel: k, seite: '' }] },
];

// ── KI-Attrappe: eine Antwort je Schema ──────────────────────────────────────
const passt = (e, ...keys) => keys.length === e.schemaKeys.length && keys.every(k => e.schemaKeys.includes(k));
function antworten({ einzeln = false, ausfall = null, orteKonsolFehler = false, faktenFehler = false } = {}) {
  const on = ctx.mockAi.on;
  const kapitelVon = (e) => {
    const text = `${e.prompt.slice(0, 400)}`;
    const treffer = KAPITEL.map(k => [k, text.indexOf(`«${k}»`) + 1 || text.indexOf(`"${k}"`) + 1 || text.indexOf(k) + 1]).filter(([, i]) => i > 0);
    return treffer.sort((a, b) => a[1] - b[1])[0]?.[0] || KAPITEL[0];
  };
  const gap = (e) => e.prompt.includes('bereits_erfasste_');
  const nachzug = {
    figuren: [fig('fig_1', 'Postbote Senn', { kapitel: kap('Im Tal') })],
    orte: [ort('ort_1', 'Mühle', { kapitel: kap('Im Tal'), teil_von: 'Oberau' })],
    fakten: [{ kategorie: 'technik', subjekt: 'Mühle', fakt: 'Das Rad steht still', seite: 'Morgen', kapitel: 'Im Tal' }],
    szenen: [{ seite: 'Morgen', kapitel: 'Im Tal', titel: 'Post am Mittag', wertung: 'schwach', kommentar: '', figuren_namen: ['Postbote Senn'], orte_refs: ['bek_1'] }],
    songs: [], assignments: [],
  };
  // Phase 1: jede Antwort trägt genau die Felder ihres Schemas, je Kapitel oder fürs ganze Buch.
  const EXTRAKTION = { figuren: figurenVon, orte: orteVon, songs: songsVon, fakten: faktenVon, szenen: szenenVon, assignments: ereignisseVon };
  const istExtraktion = (e) => !e.schemaKeys.includes('beziehungen') && (e.schemaKeys.length > 1 || einzeln || gap(e))
    && e.schemaKeys.every(k => k in EXTRAKTION);
  on((e) => istExtraktion(e) && gap(e), (e) => Object.fromEntries(e.schemaKeys.map(k =>
    [k, einzeln || kapitelVon(e) === 'Im Tal' ? (nachzug[k] || []) : []])));
  on((e) => istExtraktion(e) && faktenFehler && passt(e, 'fakten'), { nichts: true });
  on((e) => istExtraktion(e) && !einzeln && kapitelVon(e) === ausfall, { __raw: { text: '{"figuren": [', truncated: true } });
  on(istExtraktion, (e) => Object.fromEntries(e.schemaKeys.map(k =>
    [k, einzeln ? KAPITEL.flatMap(EXTRAKTION[k]) : EXTRAKTION[k](kapitelVon(e))])));
  // Konsolidierung
  on((e) => e.schemaKeys.includes('cluster'), { cluster: [{ kanonisch: 'Lina', aliase: ['Die alte Lina'] }] });
  on((e) => passt(e, 'figuren', 'beziehungen'), {
    figuren: [{ id: 'fig_1', sozialschicht: 'gehobenes_buergertum' }, { id: 'fig_99', sozialschicht: 'x' }],
    beziehungen: [{ from_fig_id: 'fig_1', to_fig_id: 'fig_2', machtverhaltnis: 2 }],
  });
  on((e) => passt(e, 'figuren'), {
    // «Doktor Frey» fehlt (kommt zurück), Bert und Tobler teilen eine id.
    figuren: [
      { ...figurenVon('Ankunft')[0], kapitel: KAPITEL.map(n => ({ name: n, haeufigkeit: 2 })) },
      fig('fig_2', 'Bert Koch', { kapitel: kap('Ankunft') }), fig('fig_3', 'Lina', { kapitel: kap('Ankunft') }),
      fig('fig_2', 'Herr Tobler', { kapitel: kap('Im Tal') }), fig('fig_5', 'Metapher (implizit)'),
    ],
  });
  on((e) => passt(e, 'orte'), orteKonsolFehler ? { __raw: { text: '{"orte": [', truncated: true } } : { orte: [
    ort('ort_1', 'Oberau', { typ: 'stadt', kapitel: kap('Ankunft', 5), figuren_namen: ['Anna', 'bert koch'] }),
    ort('ort_1', 'Gasthof zur Krone', { kapitel: kap('Ankunft', 2), figuren_namen: ['Lina'], quellnamen: ['Gasthof Krone', 'Krone'], teil_von: 'ort_1' }),
  ] });
  on((e) => passt(e, 'songs'), { songs: [{ id: 'song_7', titel: 'Abendlied', interpret: 'Lina', kapitel: kap('Ankunft', 2), figuren_namen: ['Lina', 'Unbekannt'] }] });
  on((e) => passt(e, 'beziehungen'), { beziehungen: [
    { von: 'fig_1', zu: 'fig_4', typ: 'feind', machtverhaltnis: -1, beschreibung: 'misstraut ihm', belege: [] },
    { von: 'fig_1', zu: 'fig_77', typ: 'feind', beschreibung: 'gibt es nicht', belege: [] },
  ] });
  on((e) => e.schemaKeys.includes('zuordnungen'), { zuordnungen: [
    { name: 'Der Doktor', treffer: 'Doktor Frey' }, { name: 'Beiz', treffer: 'Gasthof Krone' },
    { name: 'Beiz', treffer: 'Gasthof zur Krone' }, { name: 'Wirtin', treffer: '' },
  ] });
  on((e) => e.schemaKeys.includes('gruppen'), { gruppen: [{ nummern: [1, 2], ereignis: 'Zusammengelegt', bedeutung: 'x' }] });
}

// ── Lauf und Abzug ───────────────────────────────────────────────────────────
async function lauf(bookId, scope = {}, provider = 'claude') {
  const vorher = ctx.mockAi.log.length;
  const jobId = ctx.shared.createJob('komplett-analyse', bookId, EMAIL, 'job.label.komplett');
  ctx.shared.enqueueJob(jobId, () => ctx.komplett.runKomplettAnalyseJob(jobId, bookId, 'Buch', EMAIL, provider,
    { scope: { kontinuitaet: false, erzaehlprofil: false, coverage: false, figurAlter: false, schulweg: false, stationen: false, ...scope } }));
  const job = await waitForJob(ctx.shared, jobId, { timeoutMs: 20000 });
  assert.equal(job.status, 'done', job.error || '');
  const calls = ctx.mockAi.log.slice(vorher).filter(e => e.jobType === 'komplett-analyse');
  for (const c of calls) spur.push(`PROMPT ${c.schemaKeys}: ${c.prompt}`);
  const { figCount, orteCount, songsCount, szenenCount, warnings } = job.result;
  return { ergebnis: { figCount, orteCount, songsCount, szenenCount, warnings }, calls: calls.map(c => c.schemaKeys.join('+')).sort() };
}

function abzug() {
  const { db } = ctx.dbSchema;
  const out = {};
  const namen = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map(r => r.name);
  for (const t of namen.filter(n => TABELLEN.test(n))) {
    const zeilen = db.prepare(`SELECT * FROM "${t}"`).all().map(z => Object.entries(z)
      .filter(([k, v]) => v !== null && !FLUECHTIG.test(k)).map(([k, v]) => `${k}=${v}`).join(' | '));
    if (zeilen.length) out[t] = zeilen.sort((a, b) => a.localeCompare(b, 'de', { numeric: true }));
  }
  return out;
}

async function szenario(fn) {
  ctx.mockAi.reset();
  ctx.dbSeed.reset();
  const { db } = ctx.dbSchema;
  // Autoincrement zurück: die DB-ids im Abzug hängen sonst an der Reihenfolge der Szenarien.
  db.prepare('DELETE FROM sqlite_sequence').run();
  const s = require('../../lib/app-settings');
  s.set('ai.komplett.completeness_passes', 1);
  s.set('ai.komplett.entity_match_judge', false);
  return fn(s);
}

const SZENARIEN = {
  'Multi-Pass, zweiter Lauf mit ausgefallenem Kapitel': async () => {
    seedBuch(9, 116);
    antworten();
    const erster = await lauf(9);
    const katalog1 = abzug();
    ctx.dbSchema.db.prepare("UPDATE pages SET body_html = body_html || '<p>Neu ist der Schnee.</p>', updated_at = '2026-02-01' WHERE page_id IN (9010, 9020)").run();
    ctx.mockAi.reset();
    antworten({ ausfall: 'Im Tal', orteKonsolFehler: true });
    const zweiter = await lauf(9);
    return { erster, katalog1, zweiter, katalog2: abzug() };
  },
  'Single-Pass, zweiter Lauf ohne Fakten': async () => {
    seedBuch(8, 12);
    antworten({ einzeln: true });
    const erster = await lauf(8);
    const katalog1 = abzug();
    ctx.dbSchema.db.prepare("UPDATE pages SET body_html = body_html || '<p>Neu ist der Schnee.</p>', updated_at = '2026-02-01' WHERE page_id = 8000").run();
    ctx.mockAi.reset();
    antworten({ einzeln: true, faktenFehler: true });
    const zweiter = await lauf(8);
    return { erster, katalog1, zweiter, katalog2: abzug() };
  },
  'Teil-Lauf ohne Orte und Songs': async () => {
    seedBuch(7, 12);
    antworten({ einzeln: true });
    await lauf(7);
    ctx.dbSchema.db.prepare("UPDATE pages SET body_html = body_html || '<p>Neu ist der Schnee.</p>', updated_at = '2026-02-01' WHERE page_id = 7000").run();
    const zweiter = await lauf(7, { orte: false, songs: false });
    return { zweiter, katalog2: abzug() };
  },
  'Lokales Modell, Multi-Pass': async (s) => {
    s.set('ai.openai-compat.context_window', 40000);
    s.set('ai.openai-compat.max_tokens_out', 4000);
    s.set('ai.openai-compat.komplett.extract_max_tokens', 4000);
    seedBuch(6, 116);
    antworten();
    const erster = await lauf(6, {}, 'openai-compat');
    return { erster, katalog1: abzug() };
  },
};

for (const [name, fn] of Object.entries(SZENARIEN)) {
  test(`Vergleichslauf: ${name}`, async () => {
    spur.push(`##### ${name}`);
    const ist = JSON.parse(JSON.stringify(await szenario(fn)));
    const soll = fs.existsSync(SOLL) ? JSON.parse(fs.readFileSync(SOLL, 'utf8')) : {};
    if (process.env.KOMPLETT_VERGLEICH_SCHREIBEN) {
      fs.writeFileSync(SOLL, JSON.stringify({ ...soll, [name]: ist }, null, 1) + '\n');
      return;
    }
    assert.deepEqual(ist, soll[name]);
  });
}
