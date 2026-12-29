// Claude-Tool-Pfad (lib/ai/claude.js#_callClaudeWithTools + lib/ai/claude-tool-blocks.js)
// gegen einen gemockten SSE-Stream:
//   • Request: display 'summarized', eager_input_streaming nur auf final_answer, Web-Suche
//     je Modell.
//   • Antwort: unbekannte Blöcke verbatim, Echo-Regeln nach einem Modellwechsel mitten in
//     der Antwort, Zwischenstand aus der Thinking-Zusammenfassung.
// Refusal-Fallback und Ablehnung (gemeinsam mit dem Text-Pfad): claude-refusal.test.mjs.
// Prompt-Cache-Breakpoints im Werkzeug-Pfad: claude-cache-breakpoints.test.mjs.
//
// Lauf: `node --test tests/unit/claude-tool-path.test.mjs`
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';
import { start, stop, blockStart, delta, blockStop, endTurn, runClaudeSse } from './_helpers/claude-sse.js';

const require = createRequire(import.meta.url);
useTmpDb('claude-tools');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test';
require('../../db/migrations');
const { _callClaudeWithTools } = require('../../lib/ai/claude');
const { progressNote } = require('../../lib/ai/claude-tool-blocks');

const PROMPT = [{ role: 'user', content: 'Frage' }];
const TOOLS = [
  { name: 'lookup', description: 'x', input_schema: { type: 'object', properties: {} } },
  { name: 'final_answer', description: 'y', input_schema: { type: 'object', properties: {} } },
];
const WEB = { type: 'web_search_20250305', name: 'web_search', max_uses: 3 };

const run = (events, { model, onProgress = null, tools = TOOLS } = {}) =>
  runClaudeSse(events, () => _callClaudeWithTools(PROMPT, 'sys', tools, onProgress, null, null), model ? { model } : undefined);

const END = endTurn('ok');

test('Request: display summarized, eager_input_streaming nur auf final_answer', async () => {
  const { req } = await run(END);
  assert.deepEqual(req.body.thinking, { type: 'adaptive', display: 'summarized' });
  const byName = Object.fromEntries(req.body.tools.map(t => [t.name, t]));
  assert.equal(byName.final_answer.eager_input_streaming, true);
  assert.equal('eager_input_streaming' in byName.lookup, false);
});

test('Request: Modelle ohne adaptives Denken bekommen kein thinking-Feld', async () => {
  const { req: classic } = await run(END, { model: 'claude-sonnet-4-6' });
  assert.equal('thinking' in classic.body, false);
});

test('Antwort: unbekannter Blocktyp geht verbatim in die nächste Runde', async () => {
  const unknown = { type: 'web_fetch_tool_result', tool_use_id: 's1', content: { type: 'web_fetch_result', url: 'https://x' } };
  const { result } = await run([
    start(),
    blockStart(0, { type: 'server_tool_use', id: 's1', name: 'web_fetch' }),
    delta(0, { type: 'input_json_delta', partial_json: '{"url":"https://x"}' }),
    blockStop(0),
    blockStart(1, unknown), blockStop(1),
    blockStart(2, { type: 'tool_use', id: 't1', name: 'lookup' }),
    delta(2, { type: 'input_json_delta', partial_json: '{}' }),
    blockStop(2),
    stop('tool_use'),
  ]);
  assert.deepEqual(result.rawContentBlocks.map(b => b.type), ['server_tool_use', 'web_fetch_tool_result', 'tool_use']);
  assert.deepEqual(result.rawContentBlocks[1], unknown);
  assert.deepEqual(result.toolUses.map(t => t.id), ['t1']);
});

test('Antwort: Modellwechsel mitten in der Antwort — Blöcke des abgelehnten Versuchs fallen weg', async () => {
  const { result } = await run([
    start('claude-opus-5-5'),
    blockStart(0, { type: 'thinking', thinking: '' }), delta(0, { type: 'signature_delta', signature: 'sig' }), blockStop(0),
    blockStart(1, { type: 'text', text: '' }), delta(1, { type: 'text_delta', text: 'Ich prüfe ' }), blockStop(1),
    blockStart(2, { type: 'tool_use', id: 'old', name: 'lookup' }), delta(2, { type: 'input_json_delta', partial_json: '{"q":' }), blockStop(2),
    blockStart(3, { type: 'fallback', from: { model: 'claude-opus-5-5' }, to: { model: 'claude-opus-5' } }), blockStop(3),
    blockStart(4, { type: 'tool_use', id: 'new', name: 'lookup' }), delta(4, { type: 'input_json_delta', partial_json: '{}' }), blockStop(4),
    stop('tool_use'),
  ]);
  assert.deepEqual(result.rawContentBlocks.map(b => b.type), ['text', 'fallback', 'tool_use']);
  assert.deepEqual(result.toolUses.map(t => t.id), ['new'], 'der abgelehnte tool_use wird nie ausgeführt');
});

test('Antwort: abgeschlossene Thinking-Zusammenfassung → onProgress({ note })', async () => {
  const notes = [];
  await run([
    start(),
    blockStart(0, { type: 'thinking', thinking: '' }),
    delta(0, { type: 'thinking_delta', thinking: '**Alter prüfen**\n\nIch prüfe jetzt Manuels Geburtsjahr.' }),
    delta(0, { type: 'signature_delta', signature: 's' }),
    blockStop(0),
    ...END.slice(1),
  ], { onProgress: (p) => { if (p.note) notes.push(p.note); } });
  assert.deepEqual(notes, ['Ich prüfe jetzt Manuels Geburtsjahr.']);
});

test('Web-Suche: dynamische Filterung auf Opus 5.5, alte Variante auf älteren Modellen', async () => {
  const { req } = await run(END, { tools: [...TOOLS, WEB] });
  assert.equal(req.body.tools.find(t => t.name === 'web_search').type, 'web_search_20260209');
  assert.equal(req.body.tools.find(t => t.name === 'web_search').max_uses, 3);
  const { req: old } = await run(END, { model: 'claude-sonnet-4-5', tools: [...TOOLS, WEB] });
  assert.equal(old.body.tools.find(t => t.name === 'web_search').type, 'web_search_20250305');
});

test('Web-Suche mit allowed_callers direct: keine dynamische Filterung, Feld geht nicht raus', async () => {
  const { req } = await run(END, { tools: [...TOOLS, { ...WEB, allowed_callers: ['direct'], allowed_domains: ['a.ch'] }] });
  assert.deepEqual(req.body.tools.find(t => t.name === 'web_search'),
    { type: 'web_search_20250305', name: 'web_search', max_uses: 3, allowed_domains: ['a.ch'] });
});

// Dynamische Filterung: die Suchen laufen IN der Code-Ausführung. Ihre Blöcke tragen
// `caller` (Verweis auf die Code-Ausführung), und die Suchanfrage kommt komplett im
// content_block_start statt per input_json_delta. Beides muss in der nächsten Runde
// byte-gleich zurück — ohne `caller` antwortet die API mit 400 «code_execution tool use
// … without a corresponding code_execution_tool_result», ohne Suchanfrage
// mit invalid_tool_input. Eine Code-Ausführung darf am Rundenende offen sein: die API
// setzt sie in der Folgeantwort fort (Blockfolge aufgezeichnet gegen die echte API).
test('Web-Suche: verschachtelte Suche behält caller und Suchanfrage, offene Code-Ausführung bleibt', async () => {
  const caller = { type: 'code_execution_20260120', tool_id: 'srv_code' };
  const search = { type: 'server_tool_use', id: 'srv_ws', name: 'web_search', input: { query: 'Eherecht 1988' }, caller };
  const hits = { type: 'web_search_tool_result', tool_use_id: 'srv_ws', content: [{ type: 'web_search_result', url: 'https://x' }], caller };
  const codeResult = { type: 'code_execution_tool_result', tool_use_id: 'srv_code', content: { type: 'encrypted_code_execution_result', encrypted_stdout: 'e' } };
  const { result } = await run([
    start(),
    blockStart(0, { type: 'server_tool_use', id: 'srv_code', name: 'code_execution', input: {} }),
    delta(0, { type: 'input_json_delta', partial_json: '{"code":"x"}' }),
    blockStop(0),
    blockStart(1, search), blockStop(1),
    blockStart(2, hits), blockStop(2),
    blockStart(3, codeResult), blockStop(3),
    blockStart(4, { type: 'server_tool_use', id: 'srv_open', name: 'code_execution', input: {} }), blockStop(4),
    blockStart(5, { type: 'tool_use', id: 't1', name: 'lookup' }),
    delta(5, { type: 'input_json_delta', partial_json: '{}' }),
    blockStop(5),
    stop('tool_use'),
  ]);
  const raw = result.rawContentBlocks;
  assert.deepEqual(raw[0], { type: 'server_tool_use', id: 'srv_code', name: 'code_execution', input: { code: 'x' } });
  assert.deepEqual(raw[1], search, 'caller und Suchanfrage aus dem content_block_start bleiben');
  assert.deepEqual(raw[2], hits, 'caller am Suchergebnis bleibt');
  assert.deepEqual(raw[3], codeResult);
  assert.deepEqual(raw[4], { type: 'server_tool_use', id: 'srv_open', name: 'code_execution', input: {} },
    'offene Code-Ausführung geht mit zurück, die API setzt sie fort');
  assert.deepEqual(result.toolUses.map(t => t.id), ['t1']);
});

test('progressNote: letzte Zeile, Markdown-Präfixe weg, gedeckelt', () => {
  assert.equal(progressNote('- erster Punkt\n## Nächster Schritt'), 'Nächster Schritt');
  assert.equal(progressNote(''), '');
  assert.equal(progressNote('x'.repeat(300)).length, 160);
});

// Suchen und Antwort in EINER Provider-Antwort: Text vor jeder Suche ist Zwischenstand,
// die Belege hängen als citations_delta am Text (Prod 2026-12-29, Recherche-Chat).
const TEXT_AND_SEARCH = [
  start(),
  blockStart(0, { type: 'text', text: '' }), delta(0, { type: 'text_delta', text: 'Ich suche das Baujahr.' }), blockStop(0),
  blockStart(1, { type: 'server_tool_use', id: 's1', name: 'web_search' }),
  delta(1, { type: 'input_json_delta', partial_json: '{"query":"SEGA Olten"}' }), blockStop(1),
  blockStart(2, { type: 'web_search_tool_result', tool_use_id: 's1', content: [{ type: 'web_search_result', url: 'https://a.ch/x', title: 'A' }] }), blockStop(2),
  blockStart(3, { type: 'text', text: '' }), delta(3, { type: 'text_delta', text: 'Das Haus ist ' }), blockStop(3),
  blockStart(4, { type: 'text', text: '' }),
  delta(4, { type: 'citations_delta', citation: { type: 'web_search_result_location', url: 'https://a.ch/x', title: 'A', cited_text: 'z', encrypted_index: 'e' } }),
  delta(4, { type: 'text_delta', text: '1993 fertig geworden.' }), blockStop(4),
  stop('end_turn'),
];

test('Antwort mit Server-Suche: textParts trennt Zwischenstand und Antwort und trägt die Beleg-URLs', async () => {
  const { result } = await run(TEXT_AND_SEARCH, { tools: [WEB, ...TOOLS] });
  assert.deepEqual(result.textParts, [
    [{ text: 'Ich suche das Baujahr.', urls: [] }],
    [{ text: 'Das Haus ist ', urls: [] }, { text: '1993 fertig geworden.', urls: ['https://a.ch/x'] }],
  ]);
  // In die nächste Runde geht der Text ohne Zusatzfelder.
  assert.deepEqual(result.rawContentBlocks.at(-1), { type: 'text', text: '1993 fertig geworden.' });
});

test('Antwort ohne Server-Werkzeug und ohne Belege: keine textParts', async () => {
  const { result } = await run(END);
  assert.equal('textParts' in result, false);
});
