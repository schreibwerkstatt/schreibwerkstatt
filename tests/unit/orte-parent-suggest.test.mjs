// Elternort-Vorschläge der Geo-Karte (public/js/book/orte-parent-suggest.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestParents, townOfQuery } from '../../public/js/book/orte-parent-suggest.js';

const O = (id, name, typ, extra = {}) => ({ id, name, typ, parent: null, stale: false, geo_query: null, ...extra });
const pairs = (r) => r.map(s => `${s.id}>${s.parentId}:${s.via}`);

test('townOfQuery: Teil nach dem ersten Komma, sonst alles', () => {
  assert.equal(townOfQuery('Säliwald, Olten'), 'Olten');
  assert.equal(townOfQuery('Olten'), 'Olten');
  assert.equal(townOfQuery(''), '');
  assert.equal(townOfQuery(null), '');
});

test('Name enthält anderen Ort am Wortanfang — längster gewinnt', () => {
  const orte = [
    O('olten', 'Olten', 'stadt'),
    O('badi', 'Badi Olten', 'gebaeude'),
    O('hinten', 'Hinterausgang der Badi Olten', 'raum'),
    O('bifang', 'Bifang-Schulhaus', 'gebaeude'),
    O('turn', 'Turnhalle des Bifang-Schulhauses', 'raum'),
  ];
  assert.deepEqual(pairs(suggestParents(orte)),
    ['badi>olten:name', 'hinten>badi:name', 'turn>bifang:name']);
});

test('kein Treffer mitten im Wort («Rolten» enthält nicht «Olten»)', () => {
  const orte = [O('olten', 'Olten', 'stadt'), O('r', 'Rolten-Hof', 'gebaeude')];
  assert.deepEqual(suggestParents(orte), []);
});

test('KI-Verortung nennt die Gemeinde eines anderen Orts', () => {
  const orte = [
    O('olten', 'Olten', 'stadt', { geo_query: 'Olten' }),
    O('garten', 'Marcs Garten', 'gebaeude', { geo_query: 'Olten' }),
    O('wald', 'Säliwald', 'landschaft', { geo_query: 'Säliwald, Olten' }),
    O('fikt', 'Traumschloss', 'gebaeude', { geo_query: '' }),
  ];
  assert.deepEqual(pairs(suggestParents(orte)), ['garten>olten:geo', 'wald>olten:geo']);
});

test('Eltern nie feiner als das Kind: Region nicht unter Stadt', () => {
  const orte = [O('so', 'Solothurn', 'stadt'), O('kanton', 'Kanton Solothurn', 'region')];
  assert.deepEqual(suggestParents(orte), []);
});

test('Orte mit Elternort, verwaiste Orte und verworfene Paare fallen weg', () => {
  const orte = [
    O('olten', 'Olten', 'stadt'),
    O('a', 'Bar in Olten', 'gebaeude', { parent: 'olten' }),
    O('b', 'Badi Olten', 'gebaeude'),
    O('c', 'Kirche Olten', 'gebaeude', { stale: true }),
  ];
  assert.deepEqual(pairs(suggestParents(orte)), ['b>olten:name']);
  assert.deepEqual(suggestParents(orte, new Set(['b>olten'])), []);
});

test('kein Kreis: Elternkette des Kandidaten enthält das Kind', () => {
  // «Olten» hängt (falsch) unter «Badi Olten» — dann nicht umgekehrt vorschlagen.
  const orte = [O('badi', 'Badi Olten', 'stadt'), O('olten', 'Olten', 'stadt', { parent: 'badi' })];
  assert.deepEqual(suggestParents(orte), []);
});
