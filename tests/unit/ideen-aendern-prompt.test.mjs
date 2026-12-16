// Bestehende Ideen ändern: der Ideen-Chat schlägt Ort, Text und Zusammenführen vor,
// der Buch-Chat kann es nicht und verweist dorthin. Auf Prod (Buch-Chat, «verschieb
// die Ideen im Kapitel») kam nur «kann ich nicht»; der Ideen-Chat wiederholte eine
// überholte Behauptung aus einem Ideentext und bot das Zusammenführen nur für später an.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const P = await import('../../public/js/prompts.js');

const textOf = (blocks) => (Array.isArray(blocks) ? blocks.map(b => b.text ?? b).join('\n') : String(blocks));

for (const mode of ['agent', 'classic']) {
  test(`Ideen-Chat (${mode}): Ideentext gegen den Text prüfen, Dubletten gleich vorschlagen, Kapitel→Abschnitt`, () => {
    const txt = textOf(P.buildIdeenChatSystemPrompt('B', { mode }));
    assert.match(txt, /Ein Ideentext zeigt den Stand beim Notieren/);
    assert.match(txt, /in derselben Antwort vor, statt es nur für später anzubieten/);
    assert.match(txt, /eine Idee am Kapitel, die eine bestimmte Stelle meint, bekommt ihren Abschnitt/);
    assert.match(txt, /als Vorschlag nur, was du tatsächlich als Vorschlag abgegeben hast/);
  });
}

test('Buch-Chat: Verweis auf den Ideen-Chat als eigene Regel, nicht in der final_answer-Beschreibung', () => {
  assert.match(P.BOOK_CHAT_IDEEN_CHAT_RULE, /^IDEEN ÄNDERN:/);
  assert.match(P.BOOK_CHAT_IDEEN_CHAT_RULE, /Ideen-Chat/);
  const [fa] = P.bookChatOutputTools();
  assert.doesNotMatch(fa.description, /Ideen-Chat/, 'Werkzeug-Budget: Regel gehört in den System-Block');
});
