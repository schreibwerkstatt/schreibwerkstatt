// Kleinstmöglicher Eingriff (public/js/prompts/blocks-eingriff.js): die Korrektur
// ändert nur die beanstandete Stelle und erfindet nichts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const cfg = JSON.parse(readFileSync(new URL('../../prompt-config.json', import.meta.url), 'utf8'));
async function promptsFor(provider) {
  const mod = await import(`../../public/js/prompts.js?t=${Date.now()}_${Math.random()}`);
  mod.configurePrompts(cfg, provider);
  return mod;
}
const TEXT = 'Er war müde.';

test('Regel steht im Stil- und Kombi-Pass, auch lokal', async () => {
  const c = await promptsFor('claude');
  for (const p of [c.buildStilLektoratPrompt(TEXT, {}), c.buildLektoratPrompt(TEXT, {})]) {
    assert.match(p, /KLEINSTER EINGRIFF/);
    assert.match(p, /nicht in mehrere Sätze teilen/);
    assert.match(p, /nichts erfinden/i);
  }
  assert.match((await promptsFor('ollama')).buildLektoratPrompt(TEXT, {}), /KLEINSTER EINGRIFF/);
});

test('kein Regelblock verlangt neue Details in der Korrektur', async () => {
  const c = await promptsFor('claude');
  for (const buchtyp of ['roman', 'tagebuch']) {
    const p = c.buildStilLektoratPrompt(TEXT, { buchtyp });
    assert.doesNotMatch(p, /umformuliert mit konkreten Sinneseindrücken/);
    assert.doesNotMatch(p, /Umformulierung mit sinnlicher Verankerung/);
  }
});

test('neu eingesetztes Wort darf im Umfeld nicht schon stehen', async () => {
  const c = await promptsFor('claude');
  for (const p of [c.buildStilLektoratPrompt(TEXT, {}), c.buildLektoratPrompt(TEXT, {})]) {
    assert.match(p, /KEINE NEUE WIEDERHOLUNG/);
    assert.match(p, /Ausgenommen[^\n]*Eigennamen[^\n]*Fachbegriffe/);
  }
  assert.match((await promptsFor('ollama')).buildLektoratPrompt(TEXT, {}), /KEINE NEUE WIEDERHOLUNG/);
});
