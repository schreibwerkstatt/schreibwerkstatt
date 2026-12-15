// Prompt-Cache-Breakpoints im Claude-Request (lib/ai/claude.js):
//   • _withMessageCacheBreakpoints: Breakpoint auf den letzten Block der letzten
//     Nachricht und auf jede mit `cacheBreakpoint: true` markierte (Buch-Chat: Ende des
//     Verlaufs vor der Frage), solange das Budget reicht. Die Markierung ist kein API-Feld
//     und fällt immer weg; das Original-Array bleibt unangetastet (der Loop verwendet es
//     weiter). Ohne TTL 5 min (Werkzeug-Loop der agentischen Chats), mit '1h' die 1h-TTL.
//   • Werkzeug-Pfad (_callClaudeWithTools) end-to-end: der Werkzeug-Breakpoint bei
//     1h-System zählt gegen die vier erlaubten.
// Welche TTL der Abschnitts-Chat für seine System-Blöcke wählt: page-chat-cache-ttl.test.mjs.
//
// Lauf: `node --test tests/unit/claude-cache-breakpoints.test.mjs`
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';
import { endTurn, runClaudeSse } from './_helpers/claude-sse.js';

const require = createRequire(import.meta.url);
useTmpDb('claude-cache-breakpoints');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test';
require('../../db/migrations');
const { _withMessageCacheBreakpoints, _callClaudeWithTools } = require('../../lib/ai/claude');

const ccOf = (m) => (Array.isArray(m.content) ? m.content.at(-1).cache_control : undefined);

// ── _withMessageCacheBreakpoints ──────────────────────────────────────────────
// budget 3 bei zwei Zielen: überzähliges Budget markiert nichts zusätzlich.
for (const { ttl, budget, cc } of [
  { ttl: undefined, budget: 3, cc: { type: 'ephemeral' } },
  { ttl: '1h', budget: 2, cc: { type: 'ephemeral', ttl: '1h' } },
]) {
  test(`Breakpoints (TTL ${ttl ?? '5 min'}): letzte Nachricht + markiertes Verlaufsende, Markierung nie im Request`, () => {
    const msgs = [
      { role: 'user', content: 'a' },
      { role: 'assistant', content: 'b', cacheBreakpoint: true },
      { role: 'user', content: [{ type: 'text', text: 'ctx' }, { type: 'text', text: 'frage' }] },
    ];
    const out = _withMessageCacheBreakpoints(msgs, budget, ttl);
    assert.ok(out.every(m => !('cacheBreakpoint' in m)));
    assert.equal(ccOf(out[0]), undefined);
    assert.deepEqual(ccOf(out[1]), cc);
    assert.deepEqual(out[2].content[1].cache_control, cc, 'letzter Block der letzten Nachricht');
    assert.equal(out[2].content[0].cache_control, undefined);
    // Original unangetastet.
    assert.equal(msgs[1].cacheBreakpoint, true);
    assert.equal(typeof msgs[1].content, 'string');
  });
}

test('Breakpoints: Budget erschöpft → nur die letzte Nachricht, Markierung trotzdem entfernt', () => {
  const msgs = [
    { role: 'user', content: 'a' },
    { role: 'assistant', content: 'b', cacheBreakpoint: true },
    { role: 'user', content: 'c' },
  ];
  const out = _withMessageCacheBreakpoints(msgs, 1);
  assert.equal(ccOf(out[1]), undefined);
  assert.equal('cacheBreakpoint' in out[1], false);
  assert.deepEqual(ccOf(out[2]), { type: 'ephemeral' });
});

// ── Werkzeug-Pfad end-to-end ──────────────────────────────────────────────────
const PROMPT = [{ role: 'user', content: 'Frage' }];
const TOOLS = [
  { name: 'lookup', description: 'x', input_schema: { type: 'object', properties: {} } },
  { name: 'final_answer', description: 'y', input_schema: { type: 'object', properties: {} } },
];
const SYS_1H = [{ text: 'stabil', ttl: '1h' }];
const WEB = { type: 'web_search_20250305', name: 'web_search', max_uses: 3 };
const END = endTurn('ok');
const run = (events, { messages = PROMPT, system = 'sys', tools = TOOLS } = {}) =>
  runClaudeSse(events, () => _callClaudeWithTools(messages, system, tools, null, null, null));
const marks = (req) => [
  ...req.body.tools.filter(t => t.cache_control).map(t => `tool:${t.name}:${t.cache_control.ttl || '5m'}`),
  ...(req.body.system || []).filter(b => b.cache_control).map(b => `system:${b.cache_control.ttl || '5m'}`),
  ...req.body.messages.flatMap((m, i) => (Array.isArray(m.content) ? m.content : [])
    .filter(b => b.cache_control).map(() => `msg${i}:${m.role}`)),
];

test('Werkzeug-Pfad: 1h-System → 1h-Breakpoint aufs letzte eigene Werkzeug, nie aufs Server-Werkzeug', async () => {
  const { req } = await run(END, { system: SYS_1H, tools: [...TOOLS, WEB] });
  assert.deepEqual(marks(req), ['tool:final_answer:1h', 'system:1h', 'msg0:user']);
});

test('Werkzeug-Pfad: 5-min-System → kein Werkzeug-Breakpoint', async () => {
  const { req } = await run(END);
  assert.deepEqual(marks(req), ['system:5m', 'msg0:user']);
});

test('Werkzeug-Pfad: Werkzeug-Breakpoint zählt gegen die vier — Verlaufsmarke und letzte Nachricht bleiben', async () => {
  const messages = [
    { role: 'user', content: 'alt' }, { role: 'assistant', content: 'a', cacheBreakpoint: true },
    { role: 'user', content: 'neu' },
  ];
  const { req } = await run(END, { system: SYS_1H, messages });
  assert.deepEqual(marks(req), ['tool:final_answer:1h', 'system:1h', 'msg1:assistant', 'msg2:user']);
  assert.ok(marks(req).length <= 4);
});

test('Werkzeug-Pfad: system-Nachricht (tool_removal) trägt keinen Breakpoint und bringt ihre Beta mit', async () => {
  const removal = { role: 'system', content: [{ type: 'tool_removal', tool: { type: 'tool_reference', name: 'web_search' } }] };
  const { req } = await run(END, { system: SYS_1H, tools: [...TOOLS, WEB], messages: [...PROMPT, removal] });
  assert.deepEqual(marks(req), ['tool:final_answer:1h', 'system:1h', 'msg0:user']);
  assert.deepEqual(req.body.messages.at(-1), removal);
  assert.match(req.beta, /mid-conversation-tool-changes-2026-07-01/);
  const { req: plain } = await run(END);
  assert.doesNotMatch(plain.beta, /mid-conversation-tool-changes/);
  assert.doesNotMatch(plain.beta, /prompt-caching-2024/);
});
