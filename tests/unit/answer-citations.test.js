'use strict';
// Zitate aus einem Antworttext (Prosa-Abschluss ohne `zitate`): welche Textstücke
// stehen in Anführungszeichen? Verschachtelte Guillemets dürfen die Paarung der
// übrigen nicht verschieben — sonst sucht der Server den Text ZWISCHEN den Zitaten.
const test = require('node:test');
const assert = require('node:assert/strict');
const { quotedTexts } = require('../../routes/jobs/chat-tools/answer-citations');

test('flache Zitate in allen Formen', () => {
  assert.deepEqual(quotedTexts('Hier «eins zwei», dort „drei vier“, “five six” und "sieben acht".'),
    ['eins zwei', 'drei vier', 'five six', 'sieben acht']);
  assert.deepEqual(quotedTexts('Er sagt »eins zwei« und »drei vier«.'), ['eins zwei', 'drei vier']);
});

test('verschachtelte Guillemets: äusseres Zitat ganz, die folgenden bleiben richtig gepaart', () => {
  assert.deepEqual(
    quotedTexts('Dort steht «Ob etwas «nicht genug» ist?» Später «Keine Hüte. Keine Schals.» und «Anna fragt nach».'),
    ['Ob etwas «nicht genug» ist?', 'Keine Hüte. Keine Schals.', 'Anna fragt nach'],
  );
  assert.deepEqual(quotedTexts('Dort »Ob »nicht genug« ist?« und »Keine Hüte«.'), ['Ob »nicht genug« ist?', 'Keine Hüte']);
});

test('fehlendes Schlusszeichen kostet höchstens den eigenen Absatz', () => {
  assert.deepEqual(quotedTexts('Offen «ohne Ende hier.\n\nDann «Keine Hüte. Keine Schals.» steht da.'), ['Keine Hüte. Keine Schals.']);
  assert.deepEqual(quotedTexts('Offen «ohne Ende, dann «Keine Hüte» da.'), ['Keine Hüte']);
});

test('andere Zeichen im Guillemet-Zitat zählen nicht einzeln, Markdown fällt weg', () => {
  assert.deepEqual(quotedTexts('«Er rief "komm her" laut» und «**fett** hier»'), ['Er rief "komm her" laut', 'fett hier']);
  assert.deepEqual(quotedTexts('„Sie sagte «ja klar» leise“'), ['Sie sagte «ja klar» leise']);
});
