// Unit: KI-Augment des Finetune-Exports (samples/ai-augment.js) — Reverse-
// Prompts nur so viele, wie finalize.js je Antwort behält; Fakten-Q&A nennt
// die Entität, trägt eine Einheit und meidet gesperrte Paare; die Neufassung
// im Buchton ersetzt nur, wenn Namen und Jahre stimmen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

const require = createRequire(import.meta.url);
useTmpDb('ft-ai-augment');
const schema = require('../../db/schema');
const shared = require('../../routes/jobs/shared');
const prompts = await import('../../public/js/prompts.js');
const calls = [];
let reply = () => ({});
shared.aiCall = async (_job, _tok, prompt) => { calls.push(prompt); return reply(prompt); };
shared.getPrompts = async () => prompts;
const { buildAiAugmentSamples, voiceFactsKept, figureIndex } = require('../../routes/jobs/finetune-export/samples/ai-augment.js');

const BOOK = 743;
const USER = 'ftaug@test.dev';
schema.db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(USER);
schema.upsertBookByName(BOOK, 'Augment');

const FIGS = [
  { fig_id: 'a', pk: 1, name: 'Anna Keller', typ: 'hauptfigur' },
  { fig_id: 'p', pk: 2, name: 'Peter', typ: 'nebenfigur' },
  { fig_id: 'l', pk: 3, name: 'Lea', typ: 'randfigur' },
];
const baseCtx = (ai, extra = {}) => ({
  jobId: 'j', logger: { info() {}, warn() {} }, bookIdInt: BOOK, userEmail: USER, aiModel: 'test-model', bookName: 'Augment',
  langIsEn: false, unifiedSys: 'SYS', samples: [], counts: {}, opts: { minChars: 20, maxChars: 4000, maxPerAnswer: 2, ai },
  pageContents: [{ id: 1, chapter_id: 1, text: 'Anna Keller ging 1980 zum Bahnhof und wartete lange auf Peter.' }],
  figRows: FIGS, figById: new Map(FIGS.map(f => [f.fig_id, f])), locRows: [], eventsByFigPk: new Map(), appearancesByFigPk: new Map(),
  chaptersByLocPk: new Map(), figsByLocPk: new Map(), ...extra,
});

test('Reverse-Prompts: nicht mehr Anweisungen als maxPerAnswer', async () => {
  calls.length = 0;
  reply = () => ({ instructions: ['Schreib, wie Anna wartet.', 'Erzähl vom Bahnhof.'] });
  await buildAiAugmentSamples(baseCtx({ reversePrompts: true, reversePromptsPerPage: 4 }));
  assert.equal(calls.length, 1);
  assert.match(calls[0], /Erzeuge 2 verschiedene/);
});

test('Fakten-Q&A: Frage nennt die Entität, Einheit gesetzt, gesperrtes Paar fällt weg', async () => {
  calls.length = 0;
  reply = (p) => (p.includes('"name":"Anna Keller"') ? { qa: [
    { frage: 'Welchen Beruf hat sie?', antwort: 'Sie führt einen kleinen Laden am Markt.' },
    { frage: 'Wo wohnt Anna?', antwort: 'Anna wohnt in Olten, nahe beim Bahnhof.' },
    { frage: 'Wie steht Anna zu Peter?', antwort: 'Peter ist Annas älterer Bruder, sagt sie.' },
  ] } : { qa: [] });
  const ctx = baseCtx({ factQA: true }, { relationExcluded: new Set(['a|p']) });
  await buildAiAugmentSamples(ctx);
  assert.ok(calls.some(p => /nie ein blosses Pronomen/.test(p)), 'Regel im Prompt');
  const qa = ctx.samples.filter(s => s.id.startsWith('aiQA|figur:a|'));
  assert.deepEqual(qa.map(s => s.messages[1].content), ['Wo wohnt Anna?']);
  assert.equal(qa[0].unit, 'fig:a');
});

test('Fakten-Q&A: Figur mit kurzem Namen («Bo») behält ihren Namen als Suchform', async () => {
  calls.length = 0;
  const figs = [{ fig_id: 'b', pk: 9, name: 'Bo', typ: 'nebenfigur' }];
  reply = (p) => (p.includes('"name":"Bo"') ? { qa: [
    { frage: 'Wo wohnt Bo?', antwort: 'Bo wohnt in einem Hausboot am Rhein.' },
  ] } : { qa: [] });
  const ctx = baseCtx({ factQA: true }, { figRows: figs, figById: new Map(figs.map(f => [f.fig_id, f])) });
  await buildAiAugmentSamples(ctx);
  const qa = ctx.samples.filter(s => s.id.startsWith('aiQA|figur:b|'));
  assert.deepEqual(qa.map(s => s.messages[1].content), ['Wo wohnt Bo?']);
});

test('Fakten-Q&A: Entität ohne verwertbare Namensform kostet keinen KI-Call', async () => {
  calls.length = 0;
  const figs = [{ fig_id: 'x', pk: 10, name: '(Erzähler)', typ: 'randfigur' }];
  reply = () => ({ qa: [] });
  await buildAiAugmentSamples(baseCtx({ factQA: true }, { figRows: figs, figById: new Map(figs.map(f => [f.fig_id, f])) }));
  assert.equal(calls.length, 0);
});

test('Buchton: Namen und Jahre der Analyse-Antwort müssen bleiben, keine neue Figur', () => {
  const idx = figureIndex(FIGS);
  const orig = 'Anna Keller zieht 1980 nach Olten und lernt dort Peter kennen.';
  assert.ok(voiceFactsKept(orig, 'Im Jahr 1980 kam Anna nach Olten, und dort begegnete sie Peter.', idx));
  assert.ok(!voiceFactsKept(orig, 'Im Jahr 1980 kam Anna nach Olten, wo sie einen Mann traf.', idx), 'Peter fehlt');
  assert.ok(!voiceFactsKept(orig, 'Anna kam nach Olten und begegnete dort Peter.', idx), 'Jahr fehlt');
  assert.ok(!voiceFactsKept(orig, 'Anna kam 1980 nach Olten, begegnete Peter und Lea.', idx), 'Lea dazu');
});

test('Buchton: abweichende Neufassung ersetzt die Antwort nicht', async () => {
  reply = () => ({ antwort: 'Anna kam nach Olten, wo sie einen Mann traf, der ihr Leben veränderte.' });
  const orig = 'Anna Keller zieht 1980 nach Olten und lernt dort Peter kennen.';
  const ctx = baseCtx({ voiceRewrite: true }, { voiceTargets: new Map([['v1', { name: 'Anna Keller', kind: 'figure', text: orig }]]) });
  ctx.samples.push({ id: 's', voiceKey: 'v1', messages: [{ role: 'user', content: 'Wer ist Anna?' }, { role: 'assistant', content: orig }] });
  await buildAiAugmentSamples(ctx);
  assert.equal(ctx.samples[0].messages[1].content, orig);
});
