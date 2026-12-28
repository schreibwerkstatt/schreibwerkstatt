// Bucheinstellungen im Prompt (public/js/prompts/core.js):
//  - Recherche-/Plot-/Ideen-Chat und Exposé (getResearchPromptContext) bekommen das
//    Hauptland OHNE die Feld-Anweisung der Extraktion — sie haben kein «land»-Feld.
//  - Die Erzählweise (Perspektive, Erzählzeit) steht im System-Prompt von
//    Abschnitts- und Buch-Chat, nicht im Lektorat (das baut sie selbst ein).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const cfg = JSON.parse(readFileSync(new URL('../../prompt-config.json', import.meta.url), 'utf8'));
const m = await import(new URL('../../public/js/prompts.js', import.meta.url).href);
m.configurePrompts(cfg, 'claude');

test('Recherche-Kontext: Hauptland ohne «land»-Feld-Anweisung', () => {
  const ctx = m.getResearchPromptContext('de-CH', { hauptland: 'it' });
  assert.match(ctx, /HAUPT-SCHAUPLATZLAND: Italien/);
  assert.doesNotMatch(ctx, /«land»-Feld/);
});

test('Erzählweise im Abschnitts- und Buch-Chat, nicht im Lektorat', () => {
  const line = 'Erzählweise: Perspektive Ich-Erzähler, Erzählzeit Präsens.';
  const out = m.getLocalePromptsForBook('de-CH', 'roman', null, false, null, null, false, { erzaehlweise: line });
  assert.ok(out.SYSTEM_CHAT.includes(line), 'SYSTEM_CHAT');
  assert.ok(out.SYSTEM_BOOK_CHAT.includes(line), 'SYSTEM_BOOK_CHAT');
  assert.ok(!String(out.SYSTEM_LEKTORAT).includes(line), 'SYSTEM_LEKTORAT');
  const ohne = m.getLocalePromptsForBook('de-CH', 'roman', null, false);
  assert.doesNotMatch(ohne.SYSTEM_CHAT, /Erzählweise:/);
});

test('Chats: Schreib-Konventionen im Abschnitts-/Buch-Chat, Recherche-Kontext nur Fakten', () => {
  const opts = { handlungsjahr: 1912, orteReal: true, zielgruppe: 'Erwachsene', genderSchreibweise: 'paarform', ansprache: 'du', mundartDialoge: true };
  const p = m.getLocalePromptsForBook('de-CH', 'roman', null, false, null, null, false, opts);
  for (const k of ['SYSTEM_CHAT', 'SYSTEM_BOOK_CHAT']) {
    assert.match(p[k], /GENDER-SCHREIBWEISE: .*Paarform/, k);
    assert.match(p[k], /HANDLUNGSJAHR: .*1912/, k);
  }
  assert.match(p.SYSTEM_KAPITELREVIEW, /ZIELGRUPPE.*Erwachsene/);
  const r = m.getResearchPromptContext('de-CH', { handlungsjahr: 1912, orteReal: true });
  assert.match(r, /HANDLUNGSJAHR: .*1912/);
  assert.match(r, /REALE SCHAUPLÄTZE:/);
  assert.doesNotMatch(r, /REALE ZEITLINIE:/);
  const z = m.getResearchPromptContext('de-CH', { zeitlinieReal: true });
  assert.match(z, /REALE ZEITLINIE:/);
  assert.doesNotMatch(z, /datum_year|story_tag/, 'Lese-Variante ohne Extraktionsfelder');
});
