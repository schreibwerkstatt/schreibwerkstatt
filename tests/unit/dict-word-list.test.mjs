// Unit-Test fuer public/js/user-settings-dict.js#parseWordList: Import einer
// Wortliste im Profil (Textdatei, Hunspell-.dic).

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWordList } from '../../public/js/user-settings-dict.js';

test('eine Zeile je Wort, Kommentare und Leerzeilen fallen weg', () => {
  assert.deepEqual(parseWordList('Chilbi\r\n\n  Gisler  \n# Kommentar\nSäli # Ort\n'), ['Chilbi', 'Gisler', 'Säli']);
});

test('Hunspell-.dic: Wortzahl in Zeile 1 und /FLAGS am Ende fallen weg', () => {
  assert.deepEqual(parseWordList('3\nChilbi/S\nGisler/SN\nviben\n'), ['Chilbi', 'Gisler', 'viben']);
});

test('leere Eingabe', () => {
  assert.deepEqual(parseWordList(''), []);
  assert.deepEqual(parseWordList(null), []);
});
