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

// Prod (Buch 30): «Kizomba (unnamed track)», «90s music (unnamed playlist)» … — die KI
// hängt den Platzhalter-Hinweis an einen Genre-/Stil-Namen statt den ganzen Titel zu
// klammern. Ohne Interpret ist das kein Song.
test('dropPlaceholderSongs: Genre mit Platzhalter-Klammer ohne Interpret fällt, mit Interpret bleibt', () => {
  const songs = [
    { titel: 'Kizomba (unnamed track)', interpret: '' },
    { titel: '90s music (unnamed playlist)' },
    { titel: 'Classical Latin music (unnamed tracks)' },
    { titel: 'Metal band performance (unnamed)' },
    { titel: 'Sound of rain (mindfulness audio)' },
    { titel: 'Regenmusik (unbenannt)' },
    { titel: 'Magic Mike (title song / soundtrack)' },
    { titel: 'Live-Mitschnitt (unbekannt)', interpret: 'Kraftwerk' },
  ];
  const out = dropPlaceholderSongs(songs);
  assert.deepEqual(out.kept.map(s => s.titel), ['Magic Mike (title song / soundtrack)', 'Live-Mitschnitt (unbekannt)']);
  assert.equal(out.dropped, 6);
});

// Prompt-Regel: bei einer reinen Band-/Interpret-Erwähnung ist der Titel der Interpret,
// art «interpret». Liefert die KI trotzdem nur den Interpreten, darf der Eintrag nicht
// still in dedupeSongsWithinRun (songKey braucht einen Titel) verschwinden.
test('dropPlaceholderSongs: Eintrag nur mit Interpret wird zum Interpret-Eintrag und übersteht den Dedup', () => {
  const { dedupeSongsWithinRun } = require('../../routes/jobs/komplett/phases/orte/songs-merge');
  const out = dropPlaceholderSongs([{ titel: '', interpret: 'Radiohead', kapitel: [{ name: 'K1', haeufigkeit: 1 }] }]);
  assert.equal(out.dropped, 0);
  assert.deepEqual(out.kept.map(s => [s.titel, s.interpret, s.art]), [['Radiohead', 'Radiohead', 'interpret']]);
  const merged = dedupeSongsWithinRun(out.kept);
  assert.deepEqual(merged.map(s => s.titel), ['Radiohead']);
});
