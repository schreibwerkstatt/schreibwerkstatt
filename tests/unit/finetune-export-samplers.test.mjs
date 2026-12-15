// Unit: Finetune-Export — Dialog-Erkennung, Typ-Balance, Holdout-Zuordnung
// der Zitat-Samples und «Wer sagt das?» (nur lange, einmalige Zitate einer
// eindeutig benannten Figur; Antwort mit Szene oder Kapitel).
//
// Jede dieser Stellen ist still kaputtgegangen, ohne dass ein Export
// fehlschlug: die Dialog-Regexes fanden kein typografisches Zitat mehr, die
// Typ-Balance hielt ihren Anteil nicht, und Zitat-Samples ohne Kapitel-
// `sourceKey` leckten Val-Text ins Training.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

const require = createRequire(import.meta.url);
useTmpDb('ft-samplers');
const schema = require('../../db/schema');
const db = schema.db;
const { extractDialogs } = require('../../routes/jobs/finetune-export/lib/text.js');
const { balanceCap } = require('../../routes/jobs/finetune-export/finalize.js');
const { buildDialogSamples } = require('../../routes/jobs/finetune-export/samples/dialog.js');
const { buildFigureMetaSamples } = require('../../routes/jobs/finetune-export/samples/author-chat/figures.js');

test('extractDialogs: alle fünf Schreibweisen, jedes Zitat genau einmal', () => {
  const cases = [
    '„Ich komme morgen wieder“, sagte Anna. „Und du bleibst hier“, rief Ben.',
    '»Ich komme morgen wieder«, sagte Anna. »Und du bleibst hier«, rief Ben.',
    '«Ich komme morgen wieder», sagte Anna. «Und du bleibst hier», rief Ben.',
    '“Ich komme morgen wieder”, sagte Anna. “Und du bleibst hier”, rief Ben.',
    '"Ich komme morgen wieder", sagte Anna. "Und du bleibst hier", rief Ben.',
  ];
  for (const text of cases) {
    const quotes = extractDialogs(text).map(d => d.quote);
    assert.deepEqual(quotes, ['Ich komme morgen wieder', 'Und du bleibst hier'], text);
  }
});

test('balanceCap: kein Typ stellt nach dem Kappen mehr als den Anteil', () => {
  for (const [counts, share] of [[[900, 100, 200], 0.4], [[900, 100, 200, 300], 0.4], [[5000, 40, 40, 900], 0.5]]) {
    const cap = balanceCap(counts, share);
    assert.ok(cap > 0, `${counts} @ ${share} erfüllbar`);
    const kept = counts.reduce((a, n) => a + Math.min(n, cap), 0);
    assert.ok(cap <= share * kept, `${counts}: Cap ${cap} > ${share} × ${kept}`);
    // Grösster solcher Cap: einer mehr verletzt die Bedingung.
    const keptPlus = counts.reduce((a, n) => a + Math.min(n, cap + 1), 0);
    assert.ok(cap + 1 > share * keptPlus || Math.max(...counts) <= cap);
  }
  assert.equal(balanceCap([500, 500], 0.4), 0, 'zwei Typen können nicht beide ≤ 40 % sein');
});

function dialogCtx() {
  const page = (id, chapterId, chapter, text) => ({ id, chapter_id: chapterId, chapter, title: 'S' + id, text });
  return {
    samples: [], counts: { dialog: 0 }, langIsEn: false, unifiedSys: 'SYS', bookName: 'Buch',
    opts: { types: { dialog: true }, valSeed: 0, biasBoost: 1 },
    figRows: [{ fig_id: 'fig_a', name: 'Anna' }],
    figNamesSorted: ['Anna'],
    dialogsByFigure: new Map(),
    pageContents: [
      page(1, 11, 'Eins', '»Ich gehe jetzt nach Hause zu meiner Mutter«, sagte Anna. »Morgen komme ich mit dem ersten Zug wieder«, sagte Anna. »Ich weiss nicht.« Anna zuckte mit den Schultern.'),
      page(2, 12, 'Zwei', '»Das Wetter ist heute schlecht in dieser Stadt«, sagte Anna. »Wir bleiben lieber drinnen am warmen Ofen«, sagte Anna. »Ich gehe jetzt nach Hause zu meiner Mutter«, sagte Anna.'),
    ],
  };
}

test('Zitat-Samples tragen den sourceKey ihres Kapitels; «Wer sagt das» nur für eindeutige Zitate', () => {
  const ctx = dialogCtx();
  buildDialogSamples(ctx);
  const rev = ctx.samples.filter(s => s.id.startsWith('dialogRev|'));
  // Kurz/generisch («Ich weiss nicht.») und doppelt im Buch («nach Hause») fallen weg;
  // ohne Szene nennt die Antwort das Kapitel, jede Antwort höchstens zweimal.
  assert.equal(rev.length, 3);
  const perAnswer = new Map();
  for (const s of rev) perAnswer.set(s.messages[2].content, (perAnswer.get(s.messages[2].content) || 0) + 1);
  assert.ok([...perAnswer.values()].every(n => n <= 2));
  for (const s of rev) assert.doesNotMatch(s.messages[1].content, /weiss nicht|nach Hause/);
  for (const s of rev) {
    const quote = s.messages[1].content;
    const expected = /Hause|Morgen/.test(quote) ? 'ch:11' : 'ch:12';
    assert.equal(s.sourceKey, expected, quote);
  }

  const voice = [];
  buildFigureMetaSamples({
    langIsEn: false, figRows: ctx.figRows, eventsByFigPk: new Map(), appearancesByFigPk: new Map(),
    dialogsByFigure: ctx.dialogsByFigure,
    pushQA: (id, q, a, o) => voice.push({ id, q, a, sourceKey: o && typeof o === 'object' ? o.sourceKey : o }),
  });
  const figVoice = voice.filter(s => s.id.startsWith('authorChat|figVoice|'));
  assert.deepEqual(figVoice.map(s => s.sourceKey).sort(), ['ch:11', 'ch:12']);
  assert.equal(new Set(figVoice.map(s => s.q)).size, figVoice.length, 'keine identische Frage mit verschiedenen Antworten');
  assert.match(figVoice[0].a, /^„.+“/);
});

test('whoSays: nur lange, einmalige Zitate einer eindeutig benannten Figur', () => {
  const text = [
    'Anna sagte: «Ich werde morgen früh ganz allein zum alten Bahnhof gehen.»',
    'Anna sagte: «Ich weiss nicht.»',
    'Anna sagte: «Das wiederholte Zitat steht hier gleich zweimal im Buch.»',
    'Ben rief: «Das wiederholte Zitat steht hier gleich zweimal im Buch.»',
    'Meier meinte: «Wir müssen das Haus noch vor dem ersten Schnee verkaufen.»',
  ].join('\n\n');
  const figRows = [
    { fig_id: 'a', name: 'Anna' }, { fig_id: 'b', name: 'Ben' },
    { fig_id: 'm1', name: 'Hans Meier', kurzname: 'Meier' }, { fig_id: 'm2', name: 'Eva Meier', kurzname: 'Meier' },
  ];
  const ctx = {
    samples: [], counts: { dialog: 0 }, langIsEn: false, unifiedSys: 'S',
    opts: { types: { dialog: true }, valSeed: 0, whoSaysMinWords: 6, biasBoost: 1 },
    pageContents: [{ id: 1, chapter: 'K1', chapter_id: 1, title: 'A1', text }],
    figRows, figNamesSorted: ['Hans Meier', 'Eva Meier', 'Anna', 'Meier', 'Ben'], dialogsByFigure: new Map(),
  };
  buildDialogSamples(ctx);
  const who = ctx.samples.filter(s => s.id.startsWith('dialogRev|')).map(s => [s.messages[1].content, s.messages[2].content]);
  assert.equal(who.length, 1, JSON.stringify(who));
  assert.match(who[0][0], /alten Bahnhof/);
  assert.match(who[0][1], /^Das sagt Anna im Kapitel «K1»\.$/);
});

test('whoSays: Antwort nennt Szene und Kapitel, jede Antwort höchstens zweimal', () => {
  const text = [
    'Anna sagte: «Ich werde morgen früh ganz allein zum alten Bahnhof gehen.»',
    'Anna sagte: «Wir müssen das Haus noch vor dem ersten Schnee verkaufen.»',
    'Anna sagte: «Am Sonntag fahren wir alle zusammen an den grossen See.»',
  ].join('\n\n');
  const ctx = {
    samples: [], counts: { dialog: 0 }, langIsEn: false, unifiedSys: 'S',
    opts: { types: { dialog: true }, valSeed: 0, whoSaysMinWords: 6, biasBoost: 1 },
    pageContents: [{ id: 7, chapter: 'Der Vater', chapter_id: 1, title: 'A1', text }],
    figRows: [{ fig_id: 'a', name: 'Anna' }], figNamesSorted: ['Anna'], dialogsByFigure: new Map(),
    sceneRows: [{ id: 11, page_id: 7, titel: 'Abschied am Bahnhof' }], figsByScene: new Map([[11, ['a']]]),
  };
  buildDialogSamples(ctx);
  const who = ctx.samples.filter(s => s.id.startsWith('dialogRev|')).map(s => s.messages[2].content);
  assert.deepEqual(who, Array(2).fill('Das sagt Anna in der Szene «Abschied am Bahnhof» (Kapitel «Der Vater»).'), 'drittes Zitat derselben Szene entfällt');
  // Ohne Szene: Kapitel, dieselbe Antwort höchstens zweimal.
  const many = Array.from({ length: 6 }, (_, i) => `Anna sagte: «Das ist der Satz Nummer ${i} in diesem langen Kapitel hier.»`).join('\n\n');
  const ctx2 = { ...ctx, samples: [], dialogsByFigure: new Map(), sceneRows: [], pageContents: [{ ...ctx.pageContents[0], text: many }] };
  buildDialogSamples(ctx2);
  const who2 = ctx2.samples.filter(s => s.id.startsWith('dialogRev|'));
  assert.equal(who2.length, 2, 'gleiche Kapitel-Antwort höchstens zweimal');
});
