// Serverseitige Websuche: message_start kennt nur den Prompt vor der ersten Suche,
// die Treffer stehen erst im kumulierten `usage` von message_delta. Gebucht werden
// die kumulierten Zahlen, gegen das Kontextfenster zählt der Prompt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

const require = createRequire(import.meta.url);
useTmpDb('claude-websearch-usage');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test';
require('../../db/migrations');
const { _callClaudeWithTools } = require('../../lib/ai/claude');
const { blockStart, textDelta, blockStop, runClaudeSse } = require('./_helpers/claude-sse');

const MSG = [{ role: 'user', content: 'Frage' }];
const START = { input_tokens: 4, cache_creation_input_tokens: 2817, cache_read_input_tokens: 1000, cache_creation: { ephemeral_5m_input_tokens: 817, ephemeral_1h_input_tokens: 2000 } };
const events = (usage) => [
  { type: 'message_start', message: { model: 'claude-opus-5-5', usage: START } },
  blockStart(0, { type: 'text', text: '' }), textDelta(0, 'x'), blockStop(0),
  { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage },
];
const run = async (usage) => (await runClaudeSse(events(usage), () => _callClaudeWithTools(MSG, 'sys', [], null, null, null))).result;

test('message_delta mit Input-Zahlen: kumulierter Verbrauch wird gebucht, 1h-Anteil bleibt', async () => {
  const r = await run({ input_tokens: 12, cache_creation_input_tokens: 34757, cache_read_input_tokens: 59932, output_tokens: 1670 });
  assert.equal(r.cacheCreationIn, 34757);
  assert.equal(r.cacheReadIn, 59932);
  assert.equal(r.tokensIn, 12 + 34757 + 59932);
  assert.equal(r.cacheCreation1hIn, 2000);
  assert.equal(r.tokensOut, 1670);
  assert.equal(r.promptTokensIn, 4 + 2817 + 1000, 'Prompt-Grösse fürs Kontextfenster, nicht die Summe der Suchschritte');
});

test('message_delta ohne Input-Zahlen: Stand aus message_start bleibt', async () => {
  const r = await run({ output_tokens: 5 });
  assert.equal(r.tokensIn, 3821);
  assert.equal(r.cacheCreationIn, 2817);
  assert.equal(r.cacheReadIn, 1000);
  assert.equal(r.promptTokensIn, 3821);
});
