// Welt-Kontext des Recherche-Chats: im gecachten System-Prompt nur Namen (die ersten
// Figuren mit Beschreibung), die Beschreibung der genannten Einträge steht vor der Frage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildResearchWorldBlock, buildMentionedEntitiesBlock } from '../../public/js/prompts/recherche-world.js';
import { buildResearchChatAgentSystemPrompt } from '../../public/js/prompts/recherche.js';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { mentionedEntities } = require('../../routes/jobs/research-chat-world.js');

const figs = Array.from({ length: 40 }, (_, i) => ({ name: `Figur ${i}`, kontext: `Beschreibung ${i}` }));
const orte = [
  { name: 'Aarhof Olten', kontext: 'gebaeude; Reisebüro am Ufer' },
  { name: 'Bahnhof Olten', kontext: 'gebaeude; Gleis 7' },
  ...Array.from({ length: 8 }, (_, i) => ({ name: `Wohnung ${i} Olten`, kontext: `Zimmer ${i}` })),
];

test('Welt-Block: Schauplätze nur als Namen, Beschreibung nur für die vordersten Figuren', () => {
  const b = buildResearchWorldBlock(figs, orte, ['list_book_entities']);
  assert.match(b, /Beschreibung 0\b/);
  assert.match(b, /Figur 39/);
  assert.doesNotMatch(b, /Beschreibung 39/);
  assert.match(b, /Aarhof Olten/);
  assert.doesNotMatch(b, /Reisebüro am Ufer/);
  assert.equal(buildResearchWorldBlock([], [], []), '');
});

test('Genannte Einträge: voller Name, Vorname, eindeutiges Wort im Ortsnamen', () => {
  const people = [{ name: 'Sarah Müller', kontext: 'A' }, { name: 'Tobias Keller', kontext: 'B' }];
  const r = mentionedEntities('Aarhof Olten, welchen Stil hat das Gebäude, in dem Sarah arbeitet?', people, orte);
  assert.deepEqual(r.figures.map(f => f.name), ['Sarah Müller']);
  assert.deepEqual(r.locations.map(o => o.name), ['Aarhof Olten'], '«Olten» trifft zu viele Orte und zählt nicht');
  const kurz = mentionedEntities('Wie alt ist der Aarhof?', people, orte);
  assert.deepEqual(kurz.locations.map(o => o.name), ['Aarhof Olten']);
  assert.deepEqual(mentionedEntities('', people, orte), { figures: [], locations: [] });
});

test('Genannte Figuren: auch Kurzname und weitere Rufnamen', () => {
  const people = [{ name: 'Simon Meier', kurzname: 'Simi', weitere_namen: '["Moni"]', kontext: 'A' }];
  for (const q of ['Welche Schule hat Simi besucht?', 'Wo wohnte Moni 2005?']) {
    assert.deepEqual(mentionedEntities(q, people, []).figures.map(f => f.name), ['Simon Meier'], q);
  }
});

test('Block der genannten Einträge trägt die Beschreibung, leer ohne Treffer', () => {
  const b = buildMentionedEntitiesBlock({ figures: [], locations: [orte[0]] });
  assert.match(b, /Aarhof Olten — gebaeude; Reisebüro am Ufer/);
  assert.equal(buildMentionedEntitiesBlock({ figures: [], locations: [] }), '');
});

test('Abschluss-Regel nach der letzten Suche steht im Prompt, nur mit Web-Suche', () => {
  const prompt = (toolNames) => buildResearchChatAgentSystemPrompt('B', null, 6, [], [], {}, { maxWebSearches: 10, toolNames });
  assert.match(prompt(['web_search', 'propose_research_item', 'final_answer']), /NACH DER LETZTEN SUCHE/);
  assert.doesNotMatch(prompt(['propose_research_item', 'final_answer']), /NACH DER LETZTEN SUCHE/);
});
