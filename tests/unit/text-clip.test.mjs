// Kürzen von Fliesstext (public/js/utils/text-clip.js) und Request-Body der
// KI-Provider (lib/ai/shared.js#requestJson): nie ein halbes Emoji. Ein einsames
// Surrogat macht den Request für die Anthropic-API ungültig (HTTP 400).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { clipText } from '../../public/js/utils/text-clip.js';

const { requestJson } = createRequire(import.meta.url)('../../lib/ai/shared.js');

test('clipText: Schnitt mitten im Emoji lässt es ganz weg', () => {
  assert.equal(clipText('ab😀cdef', 4), 'ab…');
  assert.equal(clipText('ab😀cdef', 5), 'ab😀…');
  assert.equal(clipText('ab 😀cdef', 5, { trimEnd: true }), 'ab…');
});

test('clipText: kurzer Text unverändert, Leerraum zusammengezogen', () => {
  assert.equal(clipText('  a \n b ', 10), 'a b');
  assert.equal(clipText(null, 10), '');
});

test('requestJson: einsames Surrogat wird ersetzt, alles andere bleibt byte-gleich', () => {
  const ok = { messages: [{ role: 'user', content: [{ type: 'text', text: 'Grüße 😀 \\ud83d "x"' }] }], n: 1, b: true, z: null };
  assert.equal(requestJson(ok), JSON.stringify(ok));
  const bad = { messages: [{ role: 'user', content: 'Zitat 😀'.slice(0, 7) + '…' }] };
  assert.equal(JSON.parse(requestJson(bad)).messages[0].content, 'Zitat \ufffd…');
});
