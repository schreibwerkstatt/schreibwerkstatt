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
