'use strict';
// «Plan gegen Text» (routes/jobs/plot-abgleich.js) gegen eine echte Wegwerf-DB mit
// gemocktem callAI: Orten → Abgleich → Persistenz, Zitat-Prüfung, Delta-Lauf,
// «so gewollt» und die Einmischung in die Fundstellen (db/plot/abgleich.js).

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('plot-abgleich-job');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';

require('../../db/migrations');
const { db } = require('../../db/connection');
const appUsers = require('../../db/app-users');
const plot = require('../../db/plot');
const appSettings = require('../../lib/app-settings');
const contentStore = require('../../lib/content-store');
const ai = require('../../lib/ai');

const calls = [];
let orten = () => ({ orte: [] });
let abgleich = () => ({ beats: [] });
let buendeln = () => ({ beats: [] });
ai.callAI = async (prompt) => {
  const p = String(prompt);
  const art = p.includes('ABSCHNITTE DES BUCHES') ? 'orten' : p.includes('BEATS MIT IHREN STELLEN') ? 'buendeln' : 'abgleich';
  calls.push({ art, prompt: p });
  const res = { orten, abgleich, buendeln }[art](p);
  return { text: JSON.stringify(res), tokensIn: 100, tokensOut: 50, truncated: false, model: 'mock' };
};

const { upsertSummary } = require('../../db/page-summaries');
const { createJob, jobs } = require('../../routes/jobs/shared');
const { runPlotAbgleichJob, splitText, parseAbgleich, chooseErgebnis, buendelErgebnis, ortenAbschnitte, buendelStellen, weitereStellen } = require('../../routes/jobs/plot-abgleich');

const USER = 'abgleich@example.com';
const BOOK = 81377;
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 hour')";
const TEXT = {
  1: 'Mara stand am Bahnhof. Sie stieg in den Zug nach Genua und sah nicht zurück.',
  2: 'Der Vater las den Brief zweimal. Dann verbrannte er ihn im Ofen.',
  3: 'Im Garten blühte der Flieder, und niemand sprach vom Winter.',
};
let act; let b1; let b2; let b3; let b4;

function seite(id) {
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, body_html, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ${NOW}, ${NOW})`)
    .run(id, BOOK, `Abschnitt ${id}`, `<p>${TEXT[id - 1000]}</p>`, id);
}
test.before(() => {
  appUsers.createUser({ email: USER });
  db.prepare(`INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, 'Buch', ${NOW}, ${NOW})`).run(BOOK);
  appSettings.set('ai.provider', 'claude');
  [1001, 1002, 1003].forEach(seite);
  act = plot.createAct(BOOK, USER, { name: 'Akt 1' });
  b1 = plot.createBeat(BOOK, act.id, USER, { titel: 'Maras Abreise', beschreibung: 'Mara fährt nach Genua.', status: 'im_buch' });
  b2 = plot.createBeat(BOOK, act.id, USER, { titel: 'Der Brief', beschreibung: 'Der Vater gibt Mara den Brief.', status: 'im_buch' });
  b3 = plot.createBeat(BOOK, act.id, USER, { titel: 'Das Begräbnis', status: 'im_buch' });
  b4 = plot.createBeat(BOOK, act.id, USER, { titel: 'Nur Idee' });
});

async function lauf() {
  calls.length = 0;
  const id = createJob('plot-abgleich', BOOK, USER, 'x');
  await runPlotAbgleichJob(id, BOOK, USER);
  return jobs.get(id);
}
const rows = () => plot.abgleichRows(BOOK, USER);

test('ohne Inhaltsangaben und ohne Verankerung: klarer Fehler, kein KI-Call', async () => {
  const j = await lauf();
  assert.equal(j.status, 'error');
  assert.match(JSON.stringify(j), /abgleichNoBasis/);
  assert.equal(calls.length, 0);
});

test('erster Lauf: passt, abweichung mit Beleg, nicht gefunden', async () => {
  for (const id of [1001, 1002, 1003]) upsertSummary({ pageId: id, bookId: BOOK, contentSig: 'x', inhalt: `Inhalt ${id}`, model: 'mock' });
  orten = () => ({ orte: [{ beat: b1.id, abschnitte: [1] }, { beat: b2.id, abschnitte: [2, 1] }, { beat: b3.id, abschnitte: [] }] });
  abgleich = (p) => ({ beats: [
    p.includes(`Beat ${b1.id}:`) ? { beat: b1.id, deckung: 'erzaehlt', zitat: 'Sie stieg in den Zug nach Genua', abweichung: '' } : null,
    p.includes('las den Brief')
      ? { beat: b2.id, deckung: 'erzaehlt', zitat: 'Dann verbrannte er ihn im Ofen.', abweichung: 'Geplant war die Übergabe, erzählt wird das Verbrennen.' }
      : { beat: b2.id, deckung: 'nein', zitat: '', abweichung: '' },
  ].filter(Boolean) });
  const j = await lauf();
  assert.equal(j.status, 'done', j.error);
  assert.equal(calls.filter(c => c.art === 'orten').length, 1);
  assert.equal(calls.filter(c => c.art === 'abgleich').length, 2, 'Abschnitt 3 ist kein Kandidat');
  assert.ok(!calls[0].prompt.includes('Nur Idee'), 'geplante Beats werden nicht verglichen');
  const r = rows();
  assert.equal(r.get(b1.id).ergebnis, 'passt');
  assert.equal(r.get(b2.id).ergebnis, 'abweichung');
  assert.equal(r.get(b2.id).page_id, 1002);
  assert.match(r.get(b2.id).satz, /Verbrennen/);
  assert.equal(r.get(b3.id).ergebnis, 'nicht_gefunden');
  assert.deepEqual(j.result.zaehler, { passt: 1, abweichung: 1, angedeutet: 0, nicht_gefunden: 1 });
});

test('geprüfter Abschnitt steht in den Fundstellen zuoberst', () => {
  const e = plot.beatOccurrenceMap(BOOK, USER).get(b2.id);
  assert.equal(e.geprueft, 'abweichung');
  assert.equal(e.top[0].page_id, 1002);
  assert.equal(e.top[0].geprueft, true);
  assert.equal(plot.beatOccurrenceMap(BOOK, USER).get(b3.id).count, 0);
});

test('zweiter Lauf ohne Änderung kostet nichts', async () => {
  const j = await lauf();
  assert.equal(j.status, 'done');
  assert.equal(calls.length, 0);
  assert.equal(j.result.unveraendert, 3);
});

test('Abschnitt geändert: nur seine Beats und die nicht gefundenen; «so gewollt» bleibt', async () => {
  assert.ok(plot.setAbgleichGewollt(b2.id, true));
  assert.equal(plot.beatOccurrenceMap(BOOK, USER).get(b2.id).geprueft, 'passt', 'gewollt ist kein Befund mehr');
  await new Promise(r => setTimeout(r, 5));
  await contentStore.savePage(1002, { html: `<p>${TEXT[2]} Draussen schneite es.</p>` }, { session: { user: { email: USER } } });
  assert.equal(plot.beatOccurrenceMap(BOOK, USER).get(b2.id).abgleich.veraltet, true);
  assert.equal(plot.beatOccurrenceMap(BOOK, USER).get(b2.id).geprueft, undefined, 'veraltet zählt nicht als Beleg');
  const j = await lauf();
  assert.equal(j.status, 'done', j.error);
  assert.equal(j.result.unveraendert, 1);
  assert.equal(rows().get(b2.id).gewollt, true);
  assert.equal(rows().get(b2.id).text_neu, false);
});

test('erfundenes Zitat zählt nicht als Beleg: Beat bleibt offen, alte Prüfung bleibt stehen', async () => {
  plot.updateBeat(b1.id, { beschreibung: 'Mara fährt nach Rom.' });
  assert.equal(rows().get(b1.id).beat_neu, true);
  abgleich = () => ({ beats: [{ beat: b1.id, deckung: 'erzaehlt', zitat: 'Sie nahm das Schiff nach Rom', abweichung: '' }] });
  const j = await lauf();
  assert.equal(j.status, 'done', j.error);
  assert.equal(j.result.offen, 1);
  assert.equal(rows().get(b1.id).beat_neu, true);
});

test('Beat in mehreren Abschnitten: ein Satz für alle Stellen, bei Ausfall offen', async () => {
  orten = () => ({ orte: [{ beat: b1.id, abschnitte: [3, 1] }] });
  abgleich = (p) => ({ beats: [p.includes('stieg in den Zug')
    ? { beat: b1.id, deckung: 'erzaehlt', zitat: 'Sie stieg in den Zug nach Genua', abweichung: 'Nur Satz A.' }
    : { beat: b1.id, deckung: 'erzaehlt', zitat: 'niemand sprach vom Winter', abweichung: 'Nur Satz B.' }] });
  buendeln = () => ({ falsch: true });
  let j = await lauf();
  assert.equal(j.status, 'done', j.error);
  assert.equal(j.result.offen, 1, 'kein einseitiger Satz als Ersatz');
  assert.equal(rows().get(b1.id).beat_neu, true);

  buendeln = () => ({ beats: [{ beat: b1.id, abweichung: 'Gilt für beide.', stelle: 2 }] });
  j = await lauf();
  const p = calls.find(c => c.art === 'buendeln').prompt;
  assert.ok(p.includes('Nur Satz A.') && p.includes('Nur Satz B.') && p.includes('Abschnitt 1003'));
  assert.ok(p.indexOf('Nur Satz A.') < p.indexOf('Nur Satz B.'), 'Stellen in Lesereihenfolge');
  assert.equal(rows().get(b1.id).satz, 'Gilt für beide.');
  assert.equal(rows().get(b1.id).page_id, 1003);
});

test('ohne Beschreibung nie ein Abweichungssatz', async () => {
  plot.updateBeat(b3.id, { titel: 'Der Flieder' });
  orten = () => ({ orte: [{ beat: b3.id, abschnitte: [3] }] });
  abgleich = () => ({ beats: [{ beat: b3.id, deckung: 'erzaehlt', zitat: 'Im Garten blühte der Flieder', abweichung: 'Geplant war mehr.' }] });
  await lauf();
  assert.ok(calls[0].prompt.includes('nur Titel, keine Beschreibung'));
  assert.equal(rows().get(b3.id).ergebnis, 'passt');
  assert.equal(rows().get(b3.id).satz, null);
  plot.updateBeat(b1.id, { beschreibung: 'Mara fährt nach Wien.' });
});

test('buendelErgebnis: leerer Satz passt, falsche Stelle fällt auf eine erzählte zurück', () => {
  const st = [{ deckung: 'angedeutet', pageId: 1, zitat: 'a' }, { deckung: 'erzaehlt', pageId: 2, zitat: 'b' }];
  assert.deepEqual([buendelErgebnis({ abweichung: ' ', stelle: 1 }, st)].map(e => [e.ergebnis, e.pageId, e.satz])[0], ['passt', 2, null]);
  assert.equal(buendelErgebnis({ abweichung: 'X', stelle: 99 }, st).pageId, 2);
  assert.equal(buendelErgebnis(undefined, st), null);
});

test('mehrteiliger Plan: bis zu vier Abschnitte, Vermerk im Prompt', async () => {
  plot.updateBeat(b1.id, { beschreibung: '- Abreise\n- Brief\n- Winter' });
  orten = () => ({ orte: [{ beat: b1.id, abschnitte: [1], punkte: [{ punkt: 'Brief', abschnitte: [2] }, { punkt: 'Winter', abschnitte: [3, 1] }] }] });
  abgleich = () => ({ beats: [{ beat: b1.id, deckung: 'nein', zitat: '', abweichung: '' }] });
  await lauf();
  assert.match(calls[0].prompt, new RegExp(`Beat ${b1.id}:.*bis zu 4 Abschnitte`));
  assert.equal(calls.filter(c => c.art === 'abgleich').length, 3);
  plot.updateBeat(b1.id, { beschreibung: 'Mara fährt nach Wien.' });
});

test('ortenAbschnitte / buendelStellen: Deckel, Reihenfolge, mehrteilig zählt jede Abweichung', () => {
  const items = [11, 12, 13].map(page_id => ({ page_id }));
  assert.deepEqual(ortenAbschnitte({ abschnitte: [3, 9], punkte: [{ abschnitte: [1, 3, 2] }] }, items, 2), [13, 11]);
  assert.deepEqual(ortenAbschnitte({}, items, 2), []);
  const st = [{ deckung: 'erzaehlt', abweichung: '' }, { deckung: 'erzaehlt', abweichung: 'anders' }, { deckung: 'nein' }];
  assert.equal(buendelStellen(st, false), null);
  assert.equal(buendelStellen(st, true).length, 2);
  assert.equal(buendelStellen([st[1]], true), null);
  assert.equal(buendelStellen([{ deckung: 'angedeutet', abweichung: 'x' }, { deckung: 'angedeutet', abweichung: 'y' }], true), null);
});

test('scheitert jeder Abschnitt, scheitert der Lauf', async () => {
  orten = () => ({ orte: [{ beat: b1.id, abschnitte: [1] }] });
  abgleich = () => ({ falsch: true });
  const j = await lauf();
  assert.equal(j.status, 'error');
});

test('splitText: nichts geht verloren, Teile überlappen', () => {
  const t = Array.from({ length: 60 }, (_, i) => `Absatz ${i} mit etwas Text.`).join('\n');
  const parts = splitText(t, { max: 400, overlap: 60 });
  assert.ok(parts.length > 3 && parts.every(p => p.length <= 400));
  for (let i = 0; i < 60; i++) assert.ok(parts.some(p => p.includes(`Absatz ${i} mit etwas Text.`)), `Absatz ${i}`);
  assert.deepEqual(splitText('kurz'), ['kurz']);
});

test('parseAbgleich / chooseErgebnis: Rangfolge und fehlende Aussagen', () => {
  const m = parseAbgleich({ beats: [{ beat: 9, deckung: 'nein' }, { beat: 1, deckung: 'quatsch' }] }, [1], 'x');
  assert.equal(m.size, 0);
  const f = (deckung, pageId, abweichung = '') => ({ deckung, pageId, abweichung, zitat: 'z', pageSig: 's' });
  assert.equal(chooseErgebnis([f('angedeutet', 1), f('erzaehlt', 2, 'anders'), f('erzaehlt', 3)]).pageId, 3);
  assert.equal(chooseErgebnis([f('nein', 1), f('angedeutet', 2)]).ergebnis, 'angedeutet');
  assert.equal(chooseErgebnis([f('nein', 1), { deckung: 'offen' }]), null, 'Ausfall ist kein «nicht gefunden»');
  assert.equal(chooseErgebnis([f('nein', 1), f('nein', 2)]).ergebnis, 'nicht_gefunden');
});

// ── Lücken in den Inhaltsangaben, «so gewollt», geplante Beats ─────────────────
const speichern = async (id, html) => {
  await new Promise(r => setTimeout(r, 5));
  await contentStore.savePage(id, { html }, { session: { user: { email: USER } } });
};
const allesNein = (p) => ({ beats: [b1, b2, b3, b4].filter(b => p.includes(`Beat ${b.id}:`)).map(b => ({ beat: b.id, deckung: 'nein', zitat: '', abweichung: '' })) });

test('Abschnitt ohne aktuelle Inhaltsangabe geht mit seinem Text in die Ortung', async () => {
  await speichern(1003, `<p>${TEXT[3]} Ganz neue Szene.</p>`);
  db.prepare('DELETE FROM page_summaries WHERE page_id = 1001').run();
  orten = () => ({ orte: [b1, b2, b3].map(b => ({ beat: b.id, abschnitte: [] })) });
  abgleich = allesNein;
  await lauf();
  const p = calls.find(c => c.art === 'orten').prompt;
  assert.ok(p.includes('Ganz neue Szene.'), 'veraltete Angabe: Text statt Angabe');
  assert.ok(!p.includes('Inhalt 1003'));
  assert.ok(p.includes('sah nicht zurück'), 'fehlende Angabe: Text');
  assert.equal(rows().get(b1.id).ergebnis, 'nicht_gefunden', 'alles gelesen: die Aussage gilt');
});

test('passt der Text nicht in die Ortung, bleibt der Beat offen statt «nicht gefunden»', async () => {
  plot.updateBeat(b1.id, { beschreibung: 'Mara fährt nach Bern.' });
  await speichern(1003, `<p>${'Langer Text ohne Angabe. '.repeat(9000)}</p>`);
  const j = await lauf();
  assert.equal(j.status, 'done', j.error);
  assert.ok(j.result.offen >= 1);
  assert.equal(rows().get(b1.id).beat_neu, true, 'nichts Neues gespeichert');
  assert.equal(j.result.zaehler.nicht_gefunden, 0);
  await speichern(1003, `<p>${TEXT[3]}</p>`);
  for (const id of [1001, 1002, 1003]) upsertSummary({ pageId: id, bookId: BOOK, contentSig: 'y', inhalt: `Inhalt ${id}`, model: 'mock' });
});

test('«so gewollt» fällt, wenn der geänderte Abschnitt eine andere Abweichung ergibt', async () => {
  orten = () => ({ orte: [b1, b2, b3].map(b => ({ beat: b.id, abschnitte: b === b2 ? [2] : [] })) });
  const mit = (satz) => (p) => ({ beats: allesNein(p).beats.map(r => (r.beat === b2.id
    ? { beat: b2.id, deckung: 'erzaehlt', zitat: 'Dann verbrannte er ihn im Ofen.', abweichung: satz } : r)) });
  abgleich = mit('Satz eins.');
  plot.updateBeat(b2.id, { beschreibung: 'Der Vater übergibt den Brief.' });
  await lauf();
  plot.setAbgleichGewollt(b2.id, true);
  await speichern(1002, `<p>${TEXT[2]} Erste Ergänzung.</p>`);
  await lauf();
  assert.equal(rows().get(b2.id).gewollt, true, 'gleicher Befund: Haken bleibt');
  abgleich = mit('Etwas ganz anderes.');
  await speichern(1002, `<p>${TEXT[2]} Zweite Ergänzung.</p>`);
  await lauf();
  assert.equal(rows().get(b2.id).satz, 'Etwas ganz anderes.');
  assert.equal(rows().get(b2.id).gewollt, false);
});

test('geplante Beats: eigener Lauf, Fund heisst «steht schon im Text», kein Fund ist kein Befund', async () => {
  const b5 = plot.createBeat(BOOK, act.id, USER, { titel: 'Noch zu schreiben', beschreibung: 'Der Prozess.' });
  orten = () => ({ orte: [{ beat: b4.id, abschnitte: [3] }, { beat: b5.id, abschnitte: [] }] });
  abgleich = () => ({ beats: [{ beat: b4.id, deckung: 'erzaehlt', zitat: 'Im Garten blühte der Flieder', abweichung: '' }] });
  calls.length = 0;
  const id = createJob('plot-abgleich', BOOK, USER, 'x');
  await runPlotAbgleichJob(id, BOOK, USER, { geplant: true });
  const j = jobs.get(id);
  assert.equal(j.status, 'done', j.error);
  const p = calls.find(c => c.art === 'orten').prompt;
  assert.ok(p.includes('Nur Idee') && !p.includes('Der Brief'), 'nur die geplanten');
  const map = plot.beatOccurrenceMap(BOOK, USER);
  assert.equal(map.get(b4.id).geprueft, 'passt');
  assert.equal(map.get(b4.id).top[0].page_id, 1003);
  assert.equal(map.get(b5.id).geprueft, 'nicht_gefunden');
  assert.equal(map.get(b5.id).count, 0);
  const { plotChatContext } = require('../../routes/jobs/plot-chat');
  const chat = (await plotChatContext({ id: 0, book_id: BOOK }, USER)).board.text;
  assert.match(chat, /«Nur Idee»; geplant.*schon im Text.*\[page#1003\]/);
  assert.match(chat, /«Der Brief»; im Buch.*anders als geplant.*Etwas ganz anderes\./);
});

test('Beat in zwei Abschnitten: eine Änderung am zweiten macht die Prüfung veraltet', async () => {
  const b = plot.createBeat(BOOK, act.id, USER, { titel: 'Zwei Orte', beschreibung: 'Der Vater gibt ihr den Brief am Bahnhof.', status: 'im_buch' });
  orten = () => ({ orte: [b1, b2, b3, b].map(x => ({ beat: x.id, abschnitte: x === b ? [1, 2] : [] })) });
  const mit = (satz) => {
    abgleich = (p) => ({ beats: [...allesNein(p).beats, ...(p.includes('Zwei Orte')
      ? [{ beat: b.id, deckung: 'erzaehlt', zitat: p.includes('las den Brief') ? 'Dann verbrannte er ihn im Ofen.' : 'Mara stand am Bahnhof.', abweichung: satz }] : [])] });
    buendeln = () => ({ beats: [{ beat: b.id, stelle: 1, abweichung: satz }] });
  };
  const gilt = () => plot.beatOccurrenceMap(BOOK, USER).get(b.id).abgleich;
  mit('Er verbrennt ihn.');
  await lauf();
  assert.equal(rows().get(b.id).page_id, 1001);
  assert.equal(gilt().veraltet, false);
  assert.ok(plot.setAbgleichGewollt(b.id, true));

  // Gespeichert ohne Textänderung: nur der Stand rückt nach.
  const text2 = (await contentStore.loadPage(1002)).html;
  await speichern(1002, text2);
  await lauf();
  assert.ok(!calls.some(c => c.art !== 'orten' && c.prompt.includes('Zwei Orte')), 'gleicher Text: kein Vergleich');
  assert.equal(gilt().veraltet, false);

  await speichern(1002, `<p>${TEXT[2]} Vorher gab er ihn Mara.</p>`);
  assert.equal(gilt().veraltet, true, 'zweite Stelle geändert');
  mit('Er gibt ihn ihr zu Hause.');
  await lauf();
  assert.equal(gilt().satz, 'Er gibt ihn ihr zu Hause.');
  assert.equal(gilt().veraltet, false);
  assert.equal(gilt().gewollt, false, 'andere Abweichung an der zweiten Stelle: Haken fällt');
});

test('weitereStellen: jeder verglichene Abschnitt, ausser ein einteiliger Plan steht ganz im gezeigten', () => {
  const funde = [{ pageId: 1, pageSig: 'a' }, { pageId: 1, pageSig: 'a' }, { pageId: 2, pageSig: 'b' }];
  const zwei = [{ pageId: 2, pageSig: 'b' }];
  assert.deepEqual(weitereStellen({ ergebnis: 'abweichung', pageId: 1 }, funde, false), zwei);
  assert.deepEqual(weitereStellen({ ergebnis: 'passt', pageId: 1 }, funde, true), zwei);
  assert.deepEqual(weitereStellen({ ergebnis: 'passt', pageId: 1 }, funde, false), []);
  assert.deepEqual(weitereStellen({ ergebnis: 'nicht_gefunden' }, funde, false), []);
});

test('Kandidat nicht ladbar: Beat bleibt offen statt «nicht gefunden»', async () => {
  const b = plot.createBeat(BOOK, act.id, USER, { titel: 'Der Garten', beschreibung: 'Der Flieder blüht.', status: 'im_buch' });
  orten = () => ({ orte: [{ beat: b.id, abschnitte: [3, 1] }] });
  abgleich = () => ({ beats: [{ beat: b.id, deckung: 'nein', zitat: '', abweichung: '' }] });
  const orig = contentStore.loadPagesBatch;
  contentStore.loadPagesBatch = (pages, ctx, opts) => orig(pages.filter((p) => {
    if (p.id !== 1003) return true;
    opts?.onError?.(p, new Error('nicht lesbar'));
    return false;
  }), ctx, opts);
  try {
    const j = await lauf();
    assert.equal(j.status, 'done', j.error);
    assert.equal(rows().has(b.id), false, 'ungelesener Abschnitt lässt keine Aussage zu');
    assert.ok(j.result.offen >= 1);
  } finally { contentStore.loadPagesBatch = orig; }
});
