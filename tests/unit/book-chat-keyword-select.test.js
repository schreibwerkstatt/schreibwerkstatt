'use strict';
// Klassischer Buch-Chat, Stichwort-Pfad (routes/jobs/chat/book-chat.js):
//   - Suchwörter trennen an deutschen Anführungszeichen/Apostroph/Strichen.
//   - Ohne Treffer: Querschnitt durchs Buch, auch wenn das Budget nicht für alle
//     Abschnitte reicht (nie ein leerer Prompt); kurze Abschnitte ganz.
//   - Mit Treffer: ein zu grosser Abschnitt kommt als Ausschnitt um die Fundstelle.
//   - Token-Budget-Setting senkt nur, hebt nie über das Fenster.
const test = require('node:test');
const assert = require('node:assert/strict');
const { _makeKeywordScorer, _selectKeywordPages } = require('../../routes/jobs/chat/book-chat');

const page = (id, text) => ({ name: `S${id}`, id, slug: `s${id}`, book_slug: 'b', text });

test('Suchwörter: „Anna“, ‚Ben‘ und Annas’ werden gefunden', () => {
  const score = _makeKeywordScorer('Wann trifft „Anna“ ‚Ben‘ – Lenas’ Haus?', new Set());
  assert.ok(score('Anna sah Ben.') >= 2);
  assert.ok(score('Lenas Haus') >= 2);
  assert.equal(score('nichts davon'), 0);
});

test('Querschnitt: Budget kleiner als Abschnitte × 100 → trotzdem Buchtext, über das Buch verteilt', () => {
  const pages = Array.from({ length: 300 }, (_, i) => page(i + 1, 'x'.repeat(2000)));
  const { selectedPages, usedChars } = _selectKeywordPages(pages, { query: 'q', budget: 20000, score: () => 0 });
  assert.ok(selectedPages.length > 0, 'nie ein leerer Prompt');
  assert.ok(usedChars <= 20000 && usedChars > 19000, `Budget genutzt (${usedChars})`);
  assert.ok(selectedPages.every(p => p.text.length >= 500), 'jeder Ausschnitt trägt eine Aussage');
  assert.equal(selectedPages[0].id, 1);
  assert.ok(selectedPages.at(-1).id > 250, 'reicht bis ans Buchende');
});

test('Querschnitt: kurze Abschnitte gehen ganz rein und geben ihren Rest ab', () => {
  const pages = [page(1, 'kurz.'), page(2, 'y'.repeat(5000)), page(3, 'z'.repeat(5000))];
  const { selectedPages } = _selectKeywordPages(pages, { query: 'q', budget: 3000, score: () => 0 });
  assert.equal(selectedPages.find(p => p.id === 1).text, 'kurz.');
  assert.equal(selectedPages.reduce((n, p) => n + p.text.length, 0), 3000);
});

test('Treffer in grossem Abschnitt: Ausschnitt um die Fundstelle statt Anfang', () => {
  const big = `${'Füllsatz ohne Belang. '.repeat(5000)}Der Leuchtturm brannte in jener Nacht. ${'Noch mehr Füllsatz. '.repeat(500)}`;
  const pages = [page(1, big), page(2, 'anderes')];
  const score = _makeKeywordScorer('Wann brannte der Leuchtturm?', new Set(['der', 'wann']));
  const { selectedPages, usedChars } = _selectKeywordPages(pages, { query: 'Wann brannte der Leuchtturm?', budget: 4000, score });
  assert.equal(selectedPages[0].id, 1);
  assert.match(selectedPages[0].text, /Leuchtturm brannte/);
  assert.ok(usedChars <= 4000);
});

test('Token-Budget: Setting senkt, hebt nie über das Fenster', () => {
  const appSettings = require('../../lib/app-settings');
  const { _bookChatTokenBudget } = require('../../routes/jobs/chat/book-chat-agent');
  const orig = appSettings.get;
  try {
    appSettings.get = (k) => (k === 'jobs.book_chat.token_budget' ? '900000' : orig.call(appSettings, k));
    assert.equal(_bookChatTokenBudget({ inputBudgetTokens: 200000 }), 200000);
    appSettings.get = (k) => (k === 'jobs.book_chat.token_budget' ? '50000' : orig.call(appSettings, k));
    assert.equal(_bookChatTokenBudget({ inputBudgetTokens: 200000 }), 50000);
    appSettings.get = (k) => (k === 'jobs.book_chat.token_budget' ? '' : orig.call(appSettings, k));
    assert.equal(_bookChatTokenBudget({ inputBudgetTokens: 200000 }), 200000);
  } finally { appSettings.get = orig; }
});

test('Suchwort zählt nur am Wortanfang: «art» trifft «Wartezimmer» nicht, «Anna» trifft «Annas»', () => {
  const score = _makeKeywordScorer('Welche Art von Haus?', new Set(['welche', 'von']));
  assert.equal(score('Sie sass im Wartezimmer.'), 0);
  assert.ok(score('Eine Art Haus.') >= 2);
  assert.ok(_makeKeywordScorer('Anna', new Set())('Annas Mantel') >= 1);
  assert.ok(_makeKeywordScorer('Ölmühle', new Set())('Zur Ölmühle hinab') >= 1, 'Umlaut am Anfang');
  assert.equal(_makeKeywordScorer('mühle', new Set())('Zur Ölmühle hinab'), 0, 'kein Treffer mitten im Wort');
});

test('Leere Stoppwort-Liste der Buch-Locale → Stoppwörter der Default-Locale greifen', () => {
  const score = _makeKeywordScorer('und der die', new Set());
  assert.equal(score('und der die und der die'), 0);
});

test('Mit Treffern: Abschnitte ohne Treffer füllen kein Restbudget auf', () => {
  const pages = [page(1, 'Leuchtturm am Meer.'), page(2, 'anderes Thema'), page(3, 'noch was')];
  const score = _makeKeywordScorer('Leuchtturm', new Set());
  const { selectedPages } = _selectKeywordPages(pages, { query: 'Leuchtturm', budget: 10000, score });
  assert.deepEqual(selectedPages.map(p => p.id), [1]);
});
