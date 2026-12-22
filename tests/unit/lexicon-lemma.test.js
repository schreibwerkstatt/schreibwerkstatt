'use strict';
// Wortschatz-Analyse: Grundformen über das LanguageTool-Formenlexikon
// (assets/lexicon/german.dict, docs/wortschatz.md#grundformen).

const test = require('node:test');
const assert = require('node:assert/strict');

const { loadDictionary } = require('../../lib/lexicon/morfologik');
const { createLemmatizer, lemmatizeSequence, DICT_FILE, _ssVariants } = require('../../lib/lexicon/lemma');
const { analyzeBook } = require('../../lib/lexicon/analyze');

const page = (id, ch, html) => ({ page_id: id, chapter_id: ch, html });
const lookup = loadDictionary(DICT_FILE);
const lemmas = (r) => r.lemmas.map(l => l.display ?? l.key);

// ── Leser ────────────────────────────────────────────────────────────────────

test('morfologik: Lesarten mit Grundform und Wortart, schreibweisen-genau', () => {
  assert.deepEqual([...new Set(lookup('ging').map(r => r.lemma))], ['gehen']);
  assert.ok(lookup('Häusern').some(r => r.lemma === 'Haus' && r.tag.startsWith('SUB:DAT:PLU')));
  assert.deepEqual([...new Set(lookup('Sucht').map(r => r.lemma))], ['Sucht']);
  assert.deepEqual([...new Set(lookup('sucht').map(r => r.lemma))], ['suchen']);
  assert.deepEqual(lookup('grüezi'), []);
  assert.deepEqual(lookup(''), []);
});

test('morfologik: Kürzung endet mitten in einem Umlaut (Bytes, nicht Zeichen)', () => {
  // „Überwallen" (gross) → „überwallen": gekürzt wird ein Byte des Ü.
  assert.ok(lookup('Überwallen').some(r => r.lemma === 'überwallen'));
  assert.ok(lookup('vorlögest').some(r => r.lemma === 'vorlügen'));
});

// ── Lemmatisierer ────────────────────────────────────────────────────────────

const L = createLemmatizer(lookup);

test('candidates: Verb, Partizip, Nomen', () => {
  assert.deepEqual(lemmas(L.candidates('ging', 'lower')), ['gehen']);
  assert.ok(lemmas(L.candidates('gegangenen', 'lower')).includes('gehen'), 'Partizip → Infinitiv');
  assert.deepEqual(lemmas(L.candidates('häusern', 'cap')), ['Haus']);
});

test('candidates: Nomen und Verb sind verschiedene Grundformen (Schreibweise des Lexikons)', () => {
  assert.deepEqual(L.candidates('leben', 'cap').lemmas.map(l => l.key), ['Leben']);
  assert.deepEqual(L.candidates('lebt', 'lower').lemmas.map(l => l.key), ['leben']);
});

test('candidates: klein geschriebenes Nomen ohne kleine Lesart → Nomen', () => {
  assert.deepEqual(L.candidates('frau', 'lower').lemmas.map(l => l.key), ['Frau']);
});

test('candidates: Gross/Klein entscheidet die Lesart', () => {
  assert.deepEqual(lemmas(L.candidates('sucht', 'cap')), ['Sucht']);
  assert.deepEqual(lemmas(L.candidates('sucht', 'lower')), ['suchen']);
});

test('candidates: ss im Text findet die ß-Schreibung, Grundform bleibt ss', () => {
  assert.deepEqual(_ssVariants('strasse'), ['strasse', 'straße']);
  assert.deepEqual(lemmas(L.candidates('strassen', 'cap')), ['Strasse']);
});

test('candidates: Bindestrich-Kompositum über das letzte Glied', () => {
  const r = L.candidates('scrum-teams', 'cap');
  assert.equal(r.how, 'hyphen');
  assert.deepEqual(r.lemmas.map(l => [l.key, l.display]), [['Scrum-Team', 'Scrum-Team']]);
});

test('candidates: Zusammensetzung über das längste bekannte Schlussglied', () => {
  const r = L.candidates('himmelblauen', 'lower');
  assert.equal(r.how, 'compound');
  assert.deepEqual(lemmas(r), ['himmelblau']);
});

test('candidates: unbekannt bleibt die Form', () => {
  const r = L.candidates('grüezi', null);
  assert.equal(r.how, 'unknown');
  assert.deepEqual(r.lemmas, [{ key: 'grüezi', display: null }]);
});

test('createLemmatizer: ohne Lexikon null (Analyse rechnet ohne Grundformen)', () => {
  assert.equal(createLemmatizer(null), null);
});

// ── Folge ────────────────────────────────────────────────────────────────────

test('lemmatizeSequence: Mehrdeutiges entscheidet die Häufigkeit im Buch', async () => {
  // „dachte" = denken | dachen. „denkt", „denken" belegen „denken".
  const tokens = ['dachte', 'denkt', 'denken', 'dachte'];
  const r = await lemmatizeSequence(L, tokens, [1, 1, 1, 1], { hintFor: () => null, keep: () => false });
  assert.deepEqual(r.seq, ['denken', 'denken', 'denken', 'denken']);
  assert.equal(r.counts.ambiguous, 2);
  assert.deepEqual([...r.forms.get('denken')], [['dachte', 2], ['denkt', 1], ['denken', 1]]);
});

test('lemmatizeSequence: Funktionswörter und Namen bleiben Formen', async () => {
  const keep = (t) => t === 'sie' || t === 'anna';
  const r = await lemmatizeSequence(L, ['sie', 'anna', 'ging'], [1, 2, 1], { hintFor: () => null, keep });
  assert.deepEqual(r.seq, ['sie', 'anna', 'gehen']);
});

test('lemmatizeSequence: Satzanfang nimmt die Schreibweise des Buchs', async () => {
  // Am Satzanfang (Code 0) sagt „Sucht" nichts; im Buch steht es mitten im Satz klein.
  const r = await lemmatizeSequence(L, ['sucht'], [0], { hintFor: () => 'lower', keep: () => false });
  assert.deepEqual(r.seq, ['suchen']);
});

test('lemmatizeSequence: das Wort selbst gewinnt nur bei Gleichstand („weiss" = wissen)', async () => {
  const tokens = ['weiss', 'wusste', 'weisst', 'weiss'];
  const r = await lemmatizeSequence(L, tokens, [1, 1, 1, 1], { hintFor: () => null, keep: () => false });
  assert.deepEqual(r.seq, ['wissen', 'wissen', 'wissen', 'wissen']);
  // Ohne Beleg für eine der Lesarten: das Wort selbst („mal" vor „malen").
  const m = await lemmatizeSequence(L, ['mal'], [1], { hintFor: () => null, keep: () => false });
  assert.deepEqual(m.seq, ['mal']);
});

test('lemmatizeSequence: Grossbuchstaben im Wortinneren bleiben in der Anzeige', async () => {
  const r = await lemmatizeSequence(L, ['safe'], [2], { hintFor: () => null, keep: () => false, surfaceOf: () => 'SAFe' });
  assert.equal(r.display.get('Safe'), 'SAFe');
});

test('candidates: Vorderglieder eines Bindestrich-Kompositums behalten die Textschreibweise', () => {
  const r = L.candidates('ende-zu-ende-verschlüsselt', 'lower', 'Ende-zu-Ende-verschlüsselt');
  assert.equal(r.how, 'hyphen');
  assert.ok(r.lemmas.some(l => l.display.startsWith('Ende-zu-Ende-')), JSON.stringify(r.lemmas));
});

test('lemmatizeSequence: gibt bei langen Folgen an den Event-Loop zurück', async () => {
  let yields = 0;
  const tokens = Array(120000).fill('ging');
  await lemmatizeSequence(L, tokens, Array(120000).fill(1), {
    hintFor: () => null, keep: () => false, onYield: async () => { yields++; },
  });
  assert.ok(yields >= 4, `yields ${yields}`);
});

// ── Analyse ──────────────────────────────────────────────────────────────────

test('analyzeBook: Wortliste nach Grundformen, mit Formen und Sprungziel-Form', async () => {
  const pages = [
    page(1, 1, '<p>Er ging nach Hause. Sie geht auch.</p>'),
    page(2, 2, '<p>Wir sind gegangen und gehen wieder.</p>'),
  ];
  const r = await analyzeBook(pages);
  const gehen = r.terms.find(t => t.term === 'gehen');
  assert.ok(gehen, 'ging/geht/gegangen/gehen zählen als «gehen»');
  assert.equal(gehen.count, 4);
  assert.equal(gehen.chapter_spread, 2);
  assert.equal(gehen.first_page_id, 1);
  assert.equal(gehen.first_form, 'ging', 'Sprungziel sucht die Form im Text');
  assert.equal(gehen.forms.length, 4);
  assert.equal(r.terms.some(t => t.term === 'ging'), false);
  // Kennzahlen: Wortformen bleiben, Grundformen kommen dazu.
  assert.ok(r.stats.lemma_types < r.stats.types);
  assert.ok(typeof r.stats.lemma_mattr === 'number');
  // Referenz der anderen Bücher zählt in der Einheit der Liste.
  assert.equal(r.termFreq.get('gehen'), 4);
  assert.equal(r.freq.get('gehen'), 1, 'freq bleibt die Wortform-Tabelle');
});

test('analyzeBook: Formen unter einem Verb stehen klein, auch wenn das Nomen gross dominiert', async () => {
  const p = '<p>Die Liebe ist gross, die Liebe bleibt, die Liebe kommt. Ich liebe dich, du liebst mich, wir lieben uns.</p>';
  const r = await analyzeBook([page(1, 1, p)]);
  const lieben = r.terms.find(t => t.term === 'lieben');
  assert.ok(lieben, JSON.stringify(r.terms.map(t => t.term)));
  assert.ok(lieben.forms.every(([f]) => f === f.toLowerCase()), JSON.stringify(lieben.forms));
  assert.equal(r.terms.find(t => t.term === 'Liebe').count, 3);
});

test('analyzeBook: Einmalwort heisst einmalige Grundform', async () => {
  const r = await analyzeBook([page(1, 1, '<p>Das Haus war alt. Zwischen den Häusern lag Schnee.</p>')]);
  const hapax = r.terms.filter(t => t.kind === 'hapax').map(t => t.term);
  assert.equal(hapax.includes('Häusern'), false);
  assert.equal(hapax.includes('Haus'), false, 'zwei Vorkommen der Grundform');
  assert.ok(hapax.includes('Schnee'));
});

test('analyzeBook: Englisch und abgeschaltete Grundformen zählen Wortformen', async () => {
  const en = await analyzeBook([page(1, 1, '<p>She walked home. He walks too.</p>')], { language: 'en' });
  assert.equal(en.stats.lemma_types, null);
  assert.equal(en.termFreq, en.freq);
  const off = await analyzeBook([page(1, 1, '<p>Er ging. Sie geht.</p>')], { lemmatizer: null });
  assert.equal(off.stats.lemma_types, null);
  assert.ok(off.terms.every(t => t.forms === null));
});
