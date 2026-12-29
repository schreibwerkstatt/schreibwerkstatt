// P6 (Zeitstrahl): das Modell nennt nur, welche Ereignisse derselbe Vorfall sind. Datum,
// Figuren, Kapitel und Abschnitte führt der Code zusammen (zeitstrahl-refs.js#mergeGroups).
// Kern-Invariante: keine Antwort des Modells lässt ein Ereignis verschwinden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { eventGroupKey, compareEvents } from '../../public/js/cards/ereignisse/model.js';
import { buildZeitstrahlConsolidationPrompt, SCHEMA_ZEITSTRAHL } from '../../public/js/prompts/komplett.js';

const { groupFigureEvents, mergeGroups } = createRequire(import.meta.url)('../../routes/jobs/komplett/zeitstrahl-refs.js');

const row = (n, figur, o) => ({
  fig_id: `f${figur}`, fig_name: figur, datum: '', datum_label: '', datum_unsicher: 0, subtyp: 'sonstiges', evt_typ: 'persoenlich', bedeutung: '',
  ereignis: `Ereignis ${n}`, kapitel: 'Einleitung', chapter_id: 101, seite: 'Szene 1', page_id: 1000 + n, ...o,
});
const seed = (rows) => {
  const g = groupFigureEvents(rows, eventGroupKey);
  return { events: [...g.events].sort(compareEvents), refs: g.refs };
};
// 1 Anna 1985 · 2 Ben «Mai 1985» (abgeleitet) · 3 Cara 12. Mai 1985 · 4 Ben 1999
const VIER = seed([
  row(1, 'Anna', { datum_label: '1985', datum_year: 1985, ereignis: 'Anna heiratet' }),
  row(2, 'Ben', { datum_label: 'Mai 1985', datum_year: 1985, datum_month: 5, datum_unsicher: 1, ereignis: 'Ben heiratet Anna', subtyp: 'hochzeit', chapter_id: 202, bedeutung: 'Neuanfang' }),
  row(3, 'Cara', { datum_label: '12. Mai 1985', datum_year: 1985, datum_month: 5, datum_day: 12, ereignis: 'Cara ist Trauzeugin', kapitel: 'Fest', chapter_id: 303 }),
  row(4, 'Ben', { datum_label: '1999', datum_year: 1999, ereignis: 'Ben geht', chapter_id: 202 }),
]);
const nr = (text) => VIER.events.findIndex(e => e.ereignis === text) + 1;
const HOCHZEIT = ['Anna heiratet', 'Ben heiratet Anna', 'Cara ist Trauzeugin'].map(nr);
const texte = (list) => list.map(e => e.ereignis);

test('eine Gruppe: Figuren, Kapitel und Abschnitte vereinigt, belegtes und genauestes Datum, Rest unverändert', () => {
  const out = mergeGroups(VIER.events, VIER.refs, [{ nummern: HOCHZEIT, ereignis: ' Hochzeit von Anna und Ben ', bedeutung: '' }]);
  assert.deepEqual(texte(out), ['Hochzeit von Anna und Ben', 'Ben geht']);
  const [h, rest] = out;
  assert.deepEqual(h.figuren.map(f => f.id).sort(), ['fAnna', 'fBen', 'fCara']);
  // Zwei Kapitel heissen «Einleitung»: der Bezug kommt aus den Zeilen, nicht über den Namen.
  assert.deepEqual([...h.chapter_ids].sort(), [101, 202, 303]);
  assert.deepEqual([...h.page_ids].sort(), [1001, 1002, 1003]);
  assert.deepEqual([h.datum_label, h.datum_day, h.datum_unsicher], ['12. Mai 1985', 12, false]);
  assert.equal(h.subtyp, 'hochzeit');
  assert.equal(h.bedeutung, 'Neuanfang', 'nennt das Modell keine, gilt die vorhandene');
  assert.deepEqual(rest.chapter_ids, [202]);
});

test('belegtes Jahr schlägt ein genaueres abgeleitetes Datum', () => {
  const out = mergeGroups(VIER.events, VIER.refs, [{ nummern: HOCHZEIT.slice(0, 2), ereignis: 'Hochzeit', bedeutung: '' }]);
  const h = out.find(e => e.ereignis === 'Hochzeit');
  assert.deepEqual([h.datum_label, h.datum_unsicher], ['1985', false]);
});

test('unbrauchbare Gruppen: kein Ereignis verschwindet, keines steht doppelt', () => {
  const alle = texte(VIER.events);
  for (const gruppen of [[], null, [{}], [{ nummern: [1], ereignis: 'allein' }], [{ nummern: [2, 2], ereignis: 'doppelt' }],
    [{ nummern: [3, 99, 0, -1, 'x', null], ereignis: 'daneben' }], [{ nummern: 'alles', ereignis: 'kein Array' }]]) {
    assert.deepEqual(texte(mergeGroups(VIER.events, VIER.refs, gruppen)), alle, JSON.stringify(gruppen));
  }
  // Dieselbe Nummer in zwei Gruppen: die erste behält sie, die zweite hat nur noch eine.
  const out = mergeGroups(VIER.events, VIER.refs, [{ nummern: [1, 2], ereignis: 'X' }, { nummern: [2, 4], ereignis: 'Y' }]);
  assert.deepEqual(texte(out), ['X', alle[2], alle[3]]);
});

test('ohne Formulierung vom Modell gilt jene des Ereignisses mit dem besten Datum', () => {
  const out = mergeGroups(VIER.events, VIER.refs, [{ nummern: HOCHZEIT }]);
  assert.ok(texte(out).includes('Cara ist Trauzeugin'));
});

test('Prompt: eine Zeile je Ereignis mit der Nummer, nach der die Antwort fragt', () => {
  const p = buildZeitstrahlConsolidationPrompt([{ ...VIER.events[0], ereignis: 'Zwei\nZeilen | Strich' }, ...VIER.events.slice(1)]);
  const zeilen = p.split('\n').filter(l => /^\d+ \| /.test(l));
  assert.deepEqual(zeilen.map(l => parseInt(l)), [1, 2, 3, 4]);
  for (const l of zeilen) assert.equal(l.split(' | ').length, 6, l);
  assert.match(zeilen[nr('Ben heiratet Anna') - 1], /Mai 1985 \(\?\) \| Ben \| Ben heiratet Anna \| Neuanfang \| Einleitung, Szene 1/);
  assert.deepEqual(Object.keys(SCHEMA_ZEITSTRAHL.properties), ['gruppen']);
});
