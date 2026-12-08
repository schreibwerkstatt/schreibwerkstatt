// Anrede-Regel (public/js/prompts/chat-anrede.js): jeder Chat-Prompt — alle fünf
// Chats, agentischer und klassischer Pfad, Cloud und lokal — legt «du» fest.
// Ohne die Regel wechselte das Modell im selben Buch zwischen «du», «Sie» und «Ihr».

import { test } from 'node:test';
import assert from 'node:assert/strict';

const P = await import('../../public/js/prompts.js');
const state = await import('../../public/js/prompts/state.js');

const textOf = (blocks) => (Array.isArray(blocks) ? blocks.map(b => b.text ?? b).join('\n') : String(blocks));

function allPrompts() {
  return {
    abschnitt:       textOf(P.buildChatSystemPrompt('Abschnitt', '<p>Text</p>', [], null)),
    buchAgent:       textOf(P.buildBookChatAgentSystemPrompt('B', [], null, null, 6, {})),
    buchKlassisch:   textOf(P.buildBookChatSystemPrompt('B', [], [], null)),
    recherche:       textOf(P.buildResearchChatAgentSystemPrompt('B', 3, 6, [], [], {}, { webSearchMode: 'anthropic', maxWebSearches: 5 })),
    plotAgent:       textOf(P.buildPlotChatSystemPrompt('B', { mode: 'agent' })),
    plotKlassisch:   textOf(P.buildPlotChatSystemPrompt('B', { mode: 'classic' })),
    ideenAgent:      textOf(P.buildIdeenChatSystemPrompt('B', { mode: 'agent' })),
    ideenKlassisch:  textOf(P.buildIdeenChatSystemPrompt('B', { mode: 'classic' })),
  };
}

function assertAllHaveRule() {
  for (const [name, txt] of Object.entries(allPrompts())) {
    assert.ok(txt.includes('ANREDE:'), `${name}: Anrede-Regel fehlt`);
    assert.match(txt, /immer mit «du»/, `${name}: «du» nicht festgelegt`);
    assert.equal(txt.split('ANREDE:').length - 1, 1, `${name}: Regel genau einmal`);
  }
}

// Antwortsprache: Sprache der Frage, Manuskript-Text in der Buchsprache. Die Chat-Prompts
// sind deutsch; ohne Regel antwortete das Modell zu einem englischen Buch auf Deutsch,
// auch wenn englisch gefragt wurde (bzw. umgekehrt nach Prompt-Sprache statt Frage).
function assertAllHaveLanguageRule() {
  for (const [name, txt] of Object.entries(allPrompts())) {
    assert.equal(txt.split('ANTWORTSPRACHE:').length - 1, 1, `${name}: Sprach-Regel genau einmal`);
    assert.match(txt, /Sprache, in der der Autor seine letzte Nachricht geschrieben hat/, `${name}: Sprache der Frage`);
    assert.match(txt, /in der Sprache des Buchs/, `${name}: Manuskript-Text in Buchsprache`);
  }
}

test('Antwortsprache-Regel steht in jedem Chat-Prompt (Cloud + lokal)', () => {
  assertAllHaveLanguageRule();
  state._setIsLocal(true);
  try { assertAllHaveLanguageRule(); } finally { state._setIsLocal(false); }
});

test('Anrede-Regel steht in jedem Chat-Prompt (Cloud)', () => {
  assert.equal(state._isLocal, false);
  assertAllHaveRule();
});

test('Anrede-Regel steht in jedem Chat-Prompt (lokal)', () => {
  state._setIsLocal(true);
  try { assertAllHaveRule(); } finally { state._setIsLocal(false); }
});
