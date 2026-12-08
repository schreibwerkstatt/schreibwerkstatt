'use strict';
// Songs der Komplettanalyse: Platzhalter ohne konkreten Titel und ohne Interpret fallen
// vor der Konsolidierung weg (routes/jobs/komplett/phases/orte/songs-merge.js#dropPlaceholderSongs).
// Gemessen am Eval «Ohne Geld» (Qwen3.8-27B lokal): 28 von 30 «Songs» waren Einträge wie
// «(Absinth)», «(Ritalin / Zyprexa)», «(Reggae-Musik)» — die Prompt-Regel «nur mit konkretem
// Titel oder Interpret» hält das Modell nicht ein.
const test = require('node:test');
const assert = require('node:assert/strict');
const { dropPlaceholderSongs } = require('../../routes/jobs/komplett/phases/orte/songs-merge');

test('dropPlaceholderSongs: Klammer-Platzhalter ohne Interpret fallen, echte Titel und Interpreten bleiben', () => {
  const songs = [
    { titel: 'Interstellar Overdrive', interpret: 'Syd Barrett / Pink Floyd' },
    { titel: 'Dark Side of the Moon', interpret: 'Pink Floyd' },
    { titel: '(Absinth)', interpret: '' },
    { titel: '(Reggae-Musik)' },
    { titel: '  (Filmmusik) ', interpret: null },
    { titel: '(Syd Barrett)', interpret: 'Syd Barrett' },
    { titel: 'Heroes' },
    { titel: '', interpret: '' },
  ];
  const out = dropPlaceholderSongs(songs);
  assert.deepEqual(out.kept.map(s => s.titel), ['Interstellar Overdrive', 'Dark Side of the Moon', '(Syd Barrett)', 'Heroes']);
  assert.equal(out.dropped, 4);
});
