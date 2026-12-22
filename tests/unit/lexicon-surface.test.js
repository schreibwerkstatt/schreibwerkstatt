'use strict';
// Wortschatz-Analyse: Tokenisierung v9 — Bindestrich-Komposita, kein Fliesstext
// (URLs, Dateinamen, Auszeichnung), Zeilenumbrüche im Absatz-HTML und die
// Anzeigeform (Schreibweise aus dem Text) der Wortlisten (docs/wortschatz.md).

const test = require('node:test');
const assert = require('node:assert/strict');

const { tokenize, tokenizeSegments, makeSurfaceCounter } = require('../../lib/lexicon/tokenize');
const { buildNameStopwords } = require('../../lib/lexicon/names');
const { analyzeBook, blockTextsFromHtml } = require('../../lib/lexicon/analyze');

const page = (id, ch, html) => ({ page_id: id, chapter_id: ch, html });

// ── Bindestrich ──────────────────────────────────────────────────────────────

test('tokenize: Bindestrich-Kompositum ist ein Token, das Vorderglied geht nicht verloren', () => {
  assert.deepEqual(tokenize('Die E-Mail vom Max-Planck-Institut'), ['die', 'e-mail', 'vom', 'max-planck-institut']);
  // Geschützter/typografischer Bindestrich ist derselbe Strich.
  assert.deepEqual(tokenize('E\u2011Mail E\u2010Mail'), ['e-mail', 'e-mail']);
});

test('tokenize: Ergänzungsstrich und Gedankenstrich trennen', () => {
  assert.deepEqual(tokenize('Ein- und Ausgang'), ['ein', 'und', 'ausgang']);
  assert.deepEqual(tokenize('Er kam – endlich'), ['er', 'kam', 'endlich']);
  assert.deepEqual(tokenize('Er kam - endlich'), ['er', 'kam', 'endlich']);
});

test('buildNameStopwords: Name mit Bindestrich trifft das Text-Token', () => {
  const set = buildNameStopwords(['Anna-Lena Meier'], ['anna', 'lena', 'meier']);
  assert.ok(set.has('anna-lena'));
  assert.ok(set.has('anna-lenas'), 'Genitiv');
});

// ── Kein Fliesstext ──────────────────────────────────────────────────────────

test('tokenize: URLs, Mail-Adressen, Dateinamen und Domains sind keine Wörter', () => {
  const text = 'Siehe https://www.example.org/blog/post.html und www.example.com/x '
    + 'oder blog.dotag.ch, schreib an jemand@example.ch, Bild IMG_2041.jpg, Datei Bericht.pdf.';
  assert.deepEqual(tokenize(text), ['siehe', 'und', 'oder', 'schreib', 'an', 'bild', 'datei']);
});

test('tokenize: Auszeichnung als Text (maskiertes HTML aus Importen) fällt weg', () => {
  // So steht es nach dem Entity-Decode im Text: „&lt;a href=…&gt;" → „<a href=…>".
  assert.deepEqual(tokenize('Hier <a href="https://x.ch">der Link</a> und <br/> weiter'),
    ['hier', 'der', 'link', 'und', 'weiter']);
});

test('tokenize: Anhangsmarke eines Chat-Exports fällt weg, ein Einschub in spitzen Klammern bleibt', () => {
  assert.deepEqual(tokenize('Schau <Anhang: 00000002-PHOTO-2022-08-13-05-46-50.jpg> hier <grins>'),
    ['schau', 'hier', 'grins']);
});

test('tokenize: fehlendes Leerzeichen nach dem Punkt verschluckt kein Wort', () => {
  assert.deepEqual(tokenize('Er ging.Dann kam sie'), ['er', 'ging', 'dann', 'kam', 'sie']);
});

test('analyzeBook: „http", „href" und „jpg" stehen nicht in den Lieblingswörtern', async () => {
  const p = '<p>Mehr unter https://blog.example.ch/2024/eintrag.html &lt;a href="https://x.ch/bild.jpg"&gt;Foto&lt;/a&gt; vom Garten.</p>';
  const { terms } = await analyzeBook([1, 2, 3, 4].map(i => page(i, 1, p)));
  const words = terms.map(t => t.term.toLowerCase());
  for (const w of ['http', 'https', 'href', 'html', 'jpg', 'blog', 'example']) assert.equal(words.includes(w), false, w);
  assert.ok(words.includes('garten'));
});

// ── Absatz-HTML ──────────────────────────────────────────────────────────────

test('blockTextsFromHtml: Zeilenumbruch im Quelltext eines Absatzes trennt ihn nicht', () => {
  assert.deepEqual(blockTextsFromHtml('<p>»Komm jetzt«,\nsagte Anna.</p>\n<p>Zweiter</p>'),
    ['»Komm jetzt«, sagte Anna.', 'Zweiter']);
});

test('analyzeBook: Wendung über einen Zeilenumbruch im Absatz-HTML wird gezählt', async () => {
  const p = '<p>Sie fuhr mit\neinem Ruck hoch.</p>';
  const { phrases } = await analyzeBook([1, 2, 3].map(i => page(i, 1, p)));
  assert.ok(phrases.some(x => x.phrase === 'mit einem Ruck'));
});

// ── Anzeigeform ──────────────────────────────────────────────────────────────

function surfaces(text, language = 'de') {
  const c = makeSurfaceCounter();
  tokenizeSegments(text, language, (t, raw, internal) => c.add(t, raw, internal));
  return c;
}

test('Anzeigeform: Schreibweise mitten im Satz zählt, der Satzanfang nicht', () => {
  const c = surfaces('Plötzlich stand er da. Er sah das Haus. Häuser waren alt.');
  assert.equal(c.display('haus'), 'Haus');
  assert.equal(c.display('plötzlich'), 'plötzlich', 'nur am Satzanfang gross → klein');
  assert.equal(c.display('häuser'), 'häuser', 'nie mitten im Satz → keine Aussage');
});

test('Anzeigeform: nach Anführungszeichen, Doppelpunkt, Gedankenstrich beginnt ein Satz', () => {
  const c = surfaces('er sagte „Morgen geht es“ und dann: Morgen. Oder – Morgen! wieder morgen');
  assert.equal(c.display('morgen'), 'morgen');
});

test('Anzeigeform: die häufigere Schreibweise gewinnt, Gleichstand bleibt klein', () => {
  assert.equal(surfaces('die Liebe und die Liebe, ich liebe').display('liebe'), 'Liebe');
  assert.equal(surfaces('die Liebe, ich liebe').display('liebe'), 'liebe');
});

test('Anzeigeform: ALLCAPS ist Betonung, keine Schreibweise', () => {
  assert.equal(surfaces('er rief NEIN und NEIN und nein').display('nein'), 'nein');
  assert.equal(surfaces('die E-Mail kam').display('e-mail'), 'E-Mail');
});

test('analyzeBook: Anzeigeform nur nach aussen, Referenz und Masse bleiben Vergleichsform', async () => {
  const p = '<p>Wir sahen das Haus. Das Haus war alt, das Haus war leer.</p>';
  const r = await analyzeBook([page(1, 1, p)]);
  assert.ok(r.terms.some(t => t.term === 'Haus'));
  assert.equal(r.freq.get('haus'), 3, 'freq ist die Referenz der anderen Bücher — klein');
  assert.equal(r.freq.has('Haus'), false);
  // Eine Schreibweise ändert keine Zahl: gross/klein ist ein Type.
  const mixed = await analyzeBook([page(1, 1, '<p>Die Liebe ist alt. Ich liebe dich.</p>')]);
  assert.equal(mixed.freq.get('liebe'), 2);
});
