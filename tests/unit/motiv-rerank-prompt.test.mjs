import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMotivConsistencyPrompt } from '../../public/js/prompts/motiv.js';

test('Motiv-Belegstellen enthalten Rerank-Skala und Wortlaut-Prüfregel', () => {
  const prompt = buildMotivConsistencyPrompt(
    [], [{ id: 7, name: 'Schuld', beschreibung: '', occurrenceCount: 1 }], [], [],
    { 7: [{ kapitel: 'K1', snippet: 'Sie wich zurück.', rerank: 0.05 }] },
  );
  assert.match(prompt, /„Sie wich zurück\." \(Rerank 0\.05\)/);
  assert.match(prompt, /niedrig heisst nur thematisch ähnlich/);
  assert.match(prompt, /Urteile über die BELEGSTELLEN/);
});
