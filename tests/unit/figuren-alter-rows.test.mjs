// Verbindung von Katalog und Alters-Index (public/js/book/figuren-alter.js).
//
// KERNBEHAUPTUNG des Reiters, die hier festgenagelt wird: die zwei Alters-
// Quellen bleiben ZWEI. Der Textfund (was im Buch steht) und der gerechnete
// Wert (Bezugsjahr minus Geburtsjahr) stehen nebeneinander, weil ihre Abweichung
// der Befund IST — eine Zeile, die sich fuer einen der beiden entscheidet,
// verschweigt genau das. Und: die Tabelle arbeitet OHNE Lauf, dann traegt der
// Katalog sie allein.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { computeAlterRows } = await import('../../public/js/book/figuren-alter.js');

const figur = (over = {}) => ({
  id: 'fig_1', name: 'Dennis', kurzname: null, typ: 'hauptfigur',
  geburtstag: null, geburtsjahr: null, alter_im_roman: null, jahr_im_roman: null,
  stale: false, ...over,
});
const idx = (rows) => new Map(rows.map(r => [r.fig_id, r]));

test('ohne Lauf traegt der Katalog die Zeile', () => {
  const [row] = computeAlterRows([figur({ alter_im_roman: 34, geburtsjahr: 1985 })], null);
  assert.equal(row.alter_abgeleitet, 34);
  assert.equal(row.geburtsjahr, 1985);
  assert.equal(row.geburtsjahr_quelle, 'zeitstrahl');
  assert.equal(row.quelle, 'zeitstrahl');
  assert.equal(row.hatAlter, true);
  assert.deepEqual(row.belege, []);
});

test('Textfund und gerechneter Wert stehen NEBENEINANDER, nicht statt einander', () => {
  const ages = idx([{ fig_id: 'fig_1', alter_von: 12, alter_bis: 19, gerechnet: 34,
                      quelle: 'text', konfidenz: 0.9, geburtsjahr: 1985,
                      geburtsjahr_quelle: 'text', belege: [{ page_id: 7 }] }]);
  const [row] = computeAlterRows([figur({ alter_im_roman: 34 })], ages);
  assert.equal(row.alter_von, 12);
  assert.equal(row.alter_bis, 19);
  assert.equal(row.alter_abgeleitet, 34, 'der gerechnete Wert darf nicht wegfallen');
  assert.equal(row.quelle, 'text');
});

test('Index-Geburtsjahr schlaegt den Katalog (es kennt auch nur im Text Gefundenes)', () => {
  const ages = idx([{ fig_id: 'fig_1', geburtsjahr: 1971, geburtsjahr_quelle: 'text' }]);
  const [row] = computeAlterRows([figur({ geburtsjahr: 1985 })], ages);
  assert.equal(row.geburtsjahr, 1971);
  assert.equal(row.geburtsjahr_quelle, 'text');
});

test('ein einzelner Textfund ist eine Spanne der Laenge eins, kein offenes Ende', () => {
  const ages = idx([{ fig_id: 'fig_1', alter_von: 12 }]);
  const [row] = computeAlterRows([figur()], ages);
  assert.equal(row.alter_bis, 12);
});

test('stale-Figuren stehen nicht in der Tabelle', () => {
  assert.deepEqual(computeAlterRows([figur({ stale: true })], null), []);
});

test('Filter: Suche trifft Name UND Kurzname', () => {
  const figuren = [figur(), figur({ id: 'fig_2', name: 'Marion', kurzname: 'Mausi' })];
  assert.deepEqual(computeAlterRows(figuren, null, { suche: 'mausi' }).map(r => r.id), ['fig_2']);
  assert.deepEqual(computeAlterRows(figuren, null, { suche: 'denn' }).map(r => r.id), ['fig_1']);
});

test('Filter „nur": mitAlter / ohneAlter / widerspruch / beleg', () => {
  const figuren = [
    figur({ id: 'a', name: 'MitAlter', alter_im_roman: 34 }),
    figur({ id: 'b', name: 'OhneAlter' }),
    figur({ id: 'c', name: 'Streitfall' }),
  ];
  const ages = idx([{ fig_id: 'c', alter_von: 12, belege: [{ page_id: 3 }],
                      widerspruch: [{ typ: 'zitatWeichtAb', a: 12, b: 14 }] }]);
  const nur = (n) => computeAlterRows(figuren, ages, { nur: n }).map(r => r.id);
  assert.deepEqual(nur('mitAlter'), ['a', 'c']);
  assert.deepEqual(nur('ohneAlter'), ['b']);
  assert.deepEqual(nur('widerspruch'), ['c']);
  assert.deepEqual(nur('beleg'), ['c']);
  assert.deepEqual(nur(''), ['a', 'b', 'c']);
});

test('Filter „typ" schneidet auf einen Figurentyp', () => {
  const figuren = [figur(), figur({ id: 'fig_2', name: 'Bote', typ: 'randfigur' })];
  assert.deepEqual(computeAlterRows(figuren, null, { typ: 'randfigur' }).map(r => r.id), ['fig_2']);
});

test('Filter „kapitelId" waehlt Figuren mit Auftritt im Kapitel (per ID, auch als String)', () => {
  const figuren = [
    figur({ kapitel: [{ chapter_id: 7, name: 'Einleitung' }] }),
    figur({ id: 'fig_2', name: 'Bote', kapitel: [{ chapter_id: 9, name: 'Einleitung' }] }),
    figur({ id: 'fig_3', name: 'Ohne' }),
  ];
  assert.deepEqual(computeAlterRows(figuren, null, { kapitelId: 9 }).map(r => r.id), ['fig_2']);
  assert.deepEqual(computeAlterRows(figuren, null, { kapitelId: '7' }).map(r => r.id), ['fig_1']);
  assert.equal(computeAlterRows(figuren, null, { kapitelId: '' }).length, 3);
});

test('sortiert nach Typ-Tier, dann Name (geteilte Taxonomie)', () => {
  const figuren = [
    figur({ id: '1', name: 'Zora',   typ: 'nebenfigur' }),
    figur({ id: '2', name: 'Anna',   typ: 'hauptfigur' }),
    figur({ id: '3', name: 'Bruno',  typ: 'hauptfigur' }),
    figur({ id: '4', name: 'Gegner', typ: 'antagonist' }),
  ];
  assert.deepEqual(computeAlterRows(figuren, null).map(r => r.name),
    ['Anna', 'Bruno', 'Gegner', 'Zora']);
});

test('vertraegt leere Eingaben', () => {
  assert.deepEqual(computeAlterRows(null, null), []);
  assert.deepEqual(computeAlterRows([], new Map()), []);
});

// Die Typ-Spalte der sortierbaren Tabelle sortiert ueber `typ_rank`, die
// Taxonomie-Reihenfolge — nicht ueber das Alphabet der Typ-Keys, sonst stuende
// „andere" vor „hauptfigur".
test('typ_rank folgt der Taxonomie, nicht dem Alphabet', () => {
  const rows = computeAlterRows([
    figur({ id: 'fig_1', name: 'A', typ: 'andere' }),
    figur({ id: 'fig_2', name: 'B', typ: 'hauptfigur' }),
    figur({ id: 'fig_3', name: 'C', typ: 'antagonist' }),
  ], new Map());
  const rank = Object.fromEntries(rows.map(r => [r.typ, r.typ_rank]));
  assert.ok(rank.hauptfigur < rank.antagonist);
  assert.ok(rank.antagonist < rank.andere);
});

test('Indexzeile ohne gerechneten Wert faellt NICHT auf den Katalog zurueck', () => {
  // Geburtsjahr aus dem Text, Alter aus einem anderen Geburtsjahr — in einer Zeile
  // passten die beiden Zahlen nicht zusammen.
  const ages = idx([{ fig_id: 'fig_1', geburtsjahr: 1971, geburtsjahr_quelle: 'text', gerechnet: null, quelle: null, konfidenz: 0 }]);
  const [row] = computeAlterRows([figur({ alter_im_roman: 34, geburtsjahr: 1985 })], ages);
  assert.equal(row.geburtsjahr, 1971);
  assert.equal(row.alter_abgeleitet, null);
  assert.equal(row.hatAlter, false);
});

test('Stichtag: Alter aus der Server-Geburt, exakt mit Monat, Spanne ohne, Filter «amStichtag»', async () => {
  const { stichtagAus } = await import('../../public/js/book/figuren-alter.js');
  const figuren = [
    figur({ id: 'fig_a', name: 'Anna' }),
    figur({ id: 'fig_b', name: 'Bert' }),
    figur({ id: 'fig_c', name: 'Cleo' }),
    figur({ id: 'fig_d', name: 'Dora' }),
  ];
  const geburten = {
    fig_a: { y: 1985, m: 3, d: 12, quelle: 'steckbrief' },
    fig_b: { y: 1986, m: null, d: null, quelle: 'alters_index' },
    fig_d: { y: 2005, m: 1, d: null, quelle: 'steckbrief' },
  };
  const rows = computeAlterRows(figuren, null, { stichtag: stichtagAus(2001, '6'), geburten });
  const by = Object.fromEntries(rows.map(r => [r.id, r]));
  assert.deepEqual(by.fig_a.stichtag_alter, { alter: 16, exakt: true });
  assert.deepEqual(by.fig_b.stichtag_alter, { alter_von: 14, alter_bis: 15, exakt: false });
  assert.equal(by.fig_c.stichtag_alter, null);
  assert.equal(by.fig_d.stichtag_alter.vor_geburt, true);
  assert.equal(by.fig_d.stichtag_sort, -1);
  // Ganzes Jahr: auch bei bekanntem Geburtsmonat eine Spanne.
  const [a] = computeAlterRows([figuren[0]], null, { stichtag: stichtagAus(2001, ''), geburten });
  assert.equal(a.stichtag_alter.exakt, false);
  // Filter: nur, wer am Stichtag schon geboren ist.
  const nur = computeAlterRows(figuren, null, { stichtag: stichtagAus(2001, '6'), geburten, nur: 'amStichtag' });
  assert.deepEqual(nur.map(r => r.id).sort(), ['fig_a', 'fig_b']);
  // Ohne Jahr kein Stichtag.
  assert.equal(stichtagAus(null, '6'), null);
});

test('ohne Lauf: Herkunft des Geburtsjahrs kommt vom Server, auch bei Steckbrief ohne vierstellige Zahl', () => {
  // «1950er» liest der Server (lib/datum-parse.js#steckbriefGeburtsjahr) als
  // Steckbrief-Jahr; die Verdichtung vergaebe dafuer «aus Geburtsjahr» (0.75).
  // Eine eigene Regex im Frontend saehe nur «Zeitstrahl» (0.5) — die Plakette
  // spraenge dann mit dem ersten Lauf.
  const [row] = computeAlterRows([figur({
    geburtstag: '1950er', geburtsjahr: 1950, geburtsjahr_quelle: 'kuratiert', alter_im_roman: 30,
  })], null);
  assert.equal(row.geburtsjahr_quelle, 'kuratiert');
  assert.equal(row.quelle, 'geburtsjahr');
  assert.equal(row.konfidenz, 0.75);
  // Geburtsjahr nur aus dem Zeitstrahl-Ereignis.
  const [z] = computeAlterRows([figur({ geburtsjahr: 1950, geburtsjahr_quelle: 'zeitstrahl', alter_im_roman: 30 })], null);
  assert.equal(z.geburtsjahr_quelle, 'zeitstrahl');
  assert.equal(z.quelle, 'zeitstrahl');
  assert.equal(z.konfidenz, 0.5);
});

// ── Massgebliche Geburt vom Server (`geburten`) ──────────────────────────────

test('neuer Steckbrief-Geburtstag schlägt das alte Jahr der Indexzeile, gerechnete Alter ziehen mit', () => {
  // Lauf mit 1950 (Ankerjahr 2000 → 50); der Autor korrigiert auf 1960.
  const ages = idx([{ fig_id: 'fig_1', geburtsjahr: 1950, geburtsjahr_quelle: 'kuratiert', gerechnet: 50,
                      alter_von: 50, alter_bis: 50, quelle: 'geburtsjahr', konfidenz: 0.75 }]);
  const geburten = { fig_1: { y: 1960, m: null, d: null, quelle: 'steckbrief' } };
  const [row] = computeAlterRows([figur()], ages, { geburten });
  assert.equal(row.geburtsjahr, 1960);
  assert.equal(row.geburtsjahr_quelle, 'kuratiert');
  assert.equal(row.alter_abgeleitet, 40);
  assert.equal(row.alter_von, 40);
  assert.equal(row.alter_bis, 40);
});

test('neues Geburtsjahr: die wörtliche Altersangabe bleibt, der überholte Rechnungs-Widerspruch fällt', () => {
  const ages = idx([{ fig_id: 'fig_1', geburtsjahr: 1965, geburtsjahr_quelle: 'kuratiert', gerechnet: 35,
                      alter_von: 28, alter_bis: 28, quelle: 'text', konfidenz: 0.7,
                      widerspruch: [{ typ: 'rechnung', a: 28, b: 35 }, { typ: 'reihenfolge', a: 30, b: 28 }] }]);
  const [row] = computeAlterRows([figur()], ages, { geburten: { fig_1: { y: 1972, quelle: 'steckbrief' } } });
  assert.equal(row.alter_von, 28);
  assert.equal(row.alter_abgeleitet, 28);
  assert.deepEqual(row.widerspruch.map(w => w.typ), ['reihenfolge']);
});

test('ohne Lauf und ohne Zeitlinie steht das Geburtsjahr aus dem Steckbrief in der Zeile', () => {
  const [row] = computeAlterRows([figur({ geburtstag: '1.1.50' })], null,
    { geburten: { fig_1: { y: 1950, m: 1, d: 1, quelle: 'steckbrief' } } });
  assert.equal(row.geburtsjahr, 1950);
  assert.equal(row.geburtsjahr_quelle, 'kuratiert');
  assert.equal(row.hatAlter, false);
});

// ── Sortierung ───────────────────────────────────────────────────────────────

test('Spalte «Alter» sortiert nach dem angezeigten Wert, Unbekannte stehen immer am Ende', async () => {
  const { sortRows } = await import('../../public/js/sortable-table.js');
  const rows = computeAlterRows([
    figur({ id: 'a', name: 'A', alter_im_roman: 50 }),
    figur({ id: 'b', name: 'B', alter_im_roman: 20 }),
    figur({ id: 'c', name: 'C' }),
    figur({ id: 'd', name: 'D', alter_im_roman: 35 }),
  ], null);
  const ids = (dir) => sortRows(rows, 'alter_sort', dir, 'number-last').map(r => r.id).join('');
  assert.equal(ids('asc'), 'bdac');
  assert.equal(ids('desc'), 'adbc');
});

test('Stichtag-Spalte: Ungeborene vor Kindern, Unbekannte am Ende', async () => {
  const { sortRows } = await import('../../public/js/sortable-table.js');
  const rows = computeAlterRows([
    figur({ id: 'a', name: 'A' }), figur({ id: 'b', name: 'B' }), figur({ id: 'c', name: 'C' }),
  ], null, { stichtag: { y: 2000, m: null }, geburten: { a: { y: 1950, quelle: 'steckbrief' }, b: { y: 2010, quelle: 'steckbrief' } } });
  assert.equal(sortRows(rows, 'stichtag_sort', 'asc', 'number-last').map(r => r.id).join(''), 'bac');
});

test('aufklappbar ist jede Zeile mit Beleg, Alter oder Widerspruch — auch nur beim Geburtsjahr', () => {
  const rows = computeAlterRows([
    figur({ id: 'a', name: 'A', alter_im_roman: 50 }),
    figur({ id: 'b', name: 'B' }),
    figur({ id: 'c', name: 'C' }),
  ], null, { geburten: { b: { y: 1986, quelle: 'geburts_ereignis', widerspruch: [{ quelle: 'geburts_ereignis', jahr: 1986 }, { quelle: 'alters_index', jahr: 1990 }] } } });
  assert.deepEqual(rows.map(r => r.hatDetails), [true, true, false]);
});

test('Verstorben: nach dem Todesjahr kein weiteres Altern, auch nicht im gerechneten Wert', async () => {
  const { stichtagAus, figurenAlterMethods } = await import('../../public/js/book/figuren-alter.js');
  const f = figur({ tod: { y: 1972, m: 5, d: null } });
  const geburten = { fig_1: { y: 1927, m: 3, d: null, quelle: 'steckbrief' } };
  const ages = idx([{ fig_id: 'fig_1', geburtsjahr: 1927, gerechnet: 73, alter_von: 73, alter_bis: 73, quelle: 'geburtsjahr' }]);
  const at = (y, m, over = {}) => computeAlterRows([f], ages, { geburten, stichtag: stichtagAus(y, m), ...over })[0];
  const ctx = { ...figurenAlterMethods, _t: (k, p) => `${k}:${JSON.stringify(p || {})}` };
  const row = at(2001, '6');
  assert.equal(row.alter_abgeleitet, 45);
  assert.equal(row.alter_sort, 45);
  assert.equal(row.stichtag_tot, true);
  assert.equal(row.stichtag_sort, 45);
  assert.equal(ctx.figurenAlterStichtagWert(row), 'figuren.alter.tod.mitAlter:{"jahr":1972,"alter":"45"}');
  assert.equal(at(1972, '6').stichtag_tot, true);
  assert.equal(at(1972, '').stichtag_tot, false, 'im Todesjahr ohne Monat lebte sie noch');
  assert.equal(ctx.figurenAlterStichtagWert(at(1970, '6')), '43');
  assert.equal(at(2001, '6', { nur: 'amStichtag' }), undefined);
  const ohneDatum = computeAlterRows([figur({ tod: { y: null, m: null, d: null } })], null, { geburten, stichtag: stichtagAus(1970, '6') })[0];
  assert.equal(ctx.figurenAlterStichtagWert(ohneDatum), 'figuren.alter.stichtag.fallsAmLeben:{"alter":"43"}');
});

test('unbestätigtes Steckbrief-Jahr: Zeile trägt «prüfen» und fällt unter «Nur Widersprüche»', () => {
  const f = { geburtstag: '1964', geburtsjahr: 1964, geburtsjahr_quelle: 'kuratiert', alter_im_roman: 38 };
  const [ja] = computeAlterRows([figur({ ...f, geburtstag_unbestaetigt: true })], null);
  assert.equal(ja.geburt_unbestaetigt, true);
  assert.equal(ja.konflikt, true);
  const [nein] = computeAlterRows([figur(f)], null);
  assert.equal(nein.konflikt, false);
});
