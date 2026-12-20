// Inhaltsangaben-Prompt (public/js/prompts/inhaltsangabe.js): im Tagebuch eine
// geschlechtsneutrale, feste Bezeichnung der schreibenden Person. Ein Beispielpaar
// «die Schreiberin»/«der Schreiber» liess das Modell das Geschlecht raten — auf Prod
// stand «Die Schreiberin David …» neben «der Schreiber» im selben Buch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInhaltsangabePrompt } from '../../public/js/prompts/inhaltsangabe.js';

const SECTIONS = [{ nr: 1, title: '2026-12-19', text: 'Ich trinke bis Ende Januar keinen Alkohol.' }];

test('Tagebuch: feste neutrale Bezeichnung, kein geratenes Geschlecht', () => {
  const p = buildInhaltsangabePrompt(SECTIONS, { buchtyp: 'tagebuch' });
  assert.match(p, /«die schreibende Person»/);
  assert.match(p, /keine Ich-Form/);
  assert.doesNotMatch(p, /«die Schreiberin», «der Schreiber»/);
});

test('Kein Tagebuch: keine Regel zur schreibenden Person', () => {
  assert.doesNotMatch(buildInhaltsangabePrompt(SECTIONS, { buchtyp: 'roman' }), /schreibende Person/);
});
