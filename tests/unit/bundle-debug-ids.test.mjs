// Debug-IDs des Prod-Bündels (scripts/bundle-debug-ids.js) für den
// Source-Map-Upload ans Fehler-Tracking.
// JS und Map tragen dieselbe ID, keine Zeile verschiebt sich (sonst
// zeigt jede Map daneben), Neu-Injektion ist ausgeschlossen.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { injectDebugId, debugIdFor } = require('../../scripts/bundle-debug-ids.js');

test('injectDebugId: gleiche ID in JS und Map, Zeilen vor dem Snippet unverändert, Map-Kommentar bleibt letzte Zeile', () => {
  const js = 'export const a=1;\nfunction b(){throw new Error("x")}\n//# sourceMappingURL=app-X.js.map\n';
  const map = JSON.stringify({ version: 3, sources: ['a.js'], mappings: 'AAAA;AACA' });
  const res = injectDebugId(js, map);
  assert.match(res.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const lines = res.js.split('\n');
  assert.equal(lines[0], 'export const a=1;');
  assert.equal(lines[1], 'function b(){throw new Error("x")}');
  assert.ok(res.js.includes(`_sentryDebugIds[n]="${res.id}"`));
  assert.ok(res.js.includes(`\n//# debugId=${res.id}\n//# sourceMappingURL=app-X.js.map\n`));
  assert.equal(JSON.parse(res.map).debug_id, res.id);
  assert.equal(JSON.parse(res.map).mappings, 'AAAA;AACA');
  assert.equal(injectDebugId(res.js, res.map), null, 'zweite Injektion');
  assert.equal(debugIdFor(js), res.id, 'deterministisch je Inhalt');
});

test('injectDebugId: das Snippet registriert die ID ohne Fehler (auch ohne window)', () => {
  const res = injectDebugId('var x=1;\n//# sourceMappingURL=a.js.map\n', '{"version":3,"sources":[],"mappings":""}');
  delete globalThis._sentryDebugIds;
  new Function(res.js)();
  assert.ok(Object.values(globalThis._sentryDebugIds).includes(res.id));
  delete globalThis._sentryDebugIds;
  delete globalThis._sentryDebugIdIdentifier;
});
