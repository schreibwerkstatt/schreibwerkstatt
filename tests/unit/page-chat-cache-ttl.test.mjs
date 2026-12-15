// Abschnitts-Chat: alle Cache-Breakpoints mit 5 min (Schreiben 1,25× statt 2× bei 1h).
// Auch Block 1 (Buch-/Kapitelstoff): auf Prod wurde er über Gespräche hinweg so gut
// wie nie gelesen, Folgefragen im Gespräch kommen meist nach wenigen Minuten — die
// trifft auch die 5-min-TTL, jeder Treffer verlängert sie. Die TTLs dürfen von vorne
// nach hinten nicht steigen (die API lehnt 1h hinter 5 min ab).
// TTL der Message-Breakpoints selbst: claude-cache-breakpoints.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const cfg = JSON.parse(readFileSync(new URL('../../prompt-config.json', import.meta.url), 'utf8'));
const facade = await import('../../public/js/prompts.js');
facade.configurePrompts(cfg, 'claude');
const { buildChatSystemPrompt } = await import('../../public/js/prompts/chat.js');

test('System des Abschnitts-Chats: Block 1 und Block 2 mit 5 min', () => {
  const blocks = buildChatSystemPrompt('Seite', 'Text.', [], null);
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks.map(b => b.ttl), [undefined, undefined]);
});
