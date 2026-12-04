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

test('Anrede-Regel steht in jedem Chat-Prompt (Cloud)', () => {
  assert.equal(state._isLocal, false);
  assertAllHaveRule();
});

test('Anrede-Regel steht in jedem Chat-Prompt (lokal)', () => {
  state._setIsLocal(true);
  try { assertAllHaveRule(); } finally { state._setIsLocal(false); }
});
