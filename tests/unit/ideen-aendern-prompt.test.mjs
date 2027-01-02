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

// Prod (Session 265): zwei Planungsantworten ohne einen Vorschlag; die Autorin übertrug
// fünf Ideen von Hand. Ohne Schreibrecht fehlt das Werkzeug, dann auch die Regel.
test('Buch-Chat: empfohlene Planungsschritte von sich aus als Idee abgeben, nur mit propose_idee', () => {
  const prompt = (toolNames) => textOf(P.buildBookChatAgentSystemPrompt('B', [], null, null, 6, { toolNames }));
  assert.match(prompt(['propose_idee', 'list_chapters', 'final_answer']), /PLANUNG FESTHALTEN:.*ohne dass er darum bittet.*`list_chapters`/);
  assert.match(prompt(['propose_idee', 'final_answer']), /PLANUNG FESTHALTEN:(?!.*list_chapters)/);
  assert.doesNotMatch(prompt(['list_chapters', 'final_answer']), /PLANUNG FESTHALTEN/);
});

// Prod (Amoklauf, Session 274): der Chat sah eine 624-Zeichen-Idee nur angeschnitten
// und verzichtete deshalb aufs Zusammenführen; eine teilweise eingelöste Pendenz
// blieb unverändert, eine verwandte Idee am selben Abschnitt «nicht geprüft».
test('Ideen-Chat: teilweise eingelöst → Ideentext auf den Rest kürzen (beide Modi)', () => {
  for (const mode of ['agent', 'classic']) {
    const txt = textOf(P.buildIdeenChatSystemPrompt('B', { mode }));
    assert.match(txt, /teilweise eingelöst.*Ideentext auf den verbleibenden Rest zu kürzen/, mode);
  }
});

test('Ideen-Chat agentisch: verwandte offene Ideen mitprüfen, solange Iterationen übrig sind', () => {
  assert.match(textOf(P.buildIdeenChatSystemPrompt('B', { mode: 'agent' })), /zum selben Gedanken oder am selben Ort.*prüfe sie in derselben Antwort mit/);
  assert.doesNotMatch(textOf(P.buildIdeenChatSystemPrompt('B', { mode: 'classic' })), /prüfe sie in derselben Antwort mit/, 'klassisch: keine Iterationen');
});

test('Ideen-Chat: angeschnittene Idee → Volltext über list_ideen, ohne Werkzeug kein Zusammenführen', () => {
  const agent = textOf(P.buildIdeenChatSystemPrompt('B', { mode: 'agent', ideenClipped: true, toolNames: ['list_ideen', 'get_pages'] }));
  assert.match(agent, /\[gekürzt, N Zeichen\].*`list_ideen` mit `idee_ids`/);
  const classic = textOf(P.buildIdeenChatSystemPrompt('B', { mode: 'classic', ideenClipped: true }));
  assert.doesNotMatch(classic, /list_ideen/);
  assert.match(classic, /\[gekürzt, N Zeichen\].*kein Zusammenführen und keine Textänderung/);
  const none = textOf(P.buildIdeenChatSystemPrompt('B', { mode: 'agent', toolNames: ['get_pages'] }));
  assert.doesNotMatch(none, /\[gekürzt, N Zeichen\]/, 'nichts angeschnitten → kein Hinweis');
});
