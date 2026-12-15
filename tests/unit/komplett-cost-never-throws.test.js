'use strict';
// docs/komplett.md, Pflicht-Invariante «Kosten-Buchhaltung darf nie werfen»:
// `_recordCallCost` (routes/jobs/shared/ai.js) läuft in `aiCall` VOR dem
// truncated-Guard und ist gekapselt. Würfe die Aufschlüsselung, verschluckte sie
// die echte Job-Exception (z.B. job.error.aiTruncated) bzw. kippte einen
// erfolgreichen Call — der User sähe einen unverständlichen Fehler statt des
// eigentlichen. Hier wirft der Preisrechner (lib/pricing#costUsd) absichtlich.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('komplett-cost-never-throws');

require('../../db/connection');
require('../../db/migrations');

const ROOT = path.resolve(__dirname, '..', '..');
const realAi = require('../../lib/ai');
const realPricing = require('../../lib/pricing');

let nextResponse = null;
const _stub = (file, exports) => {
  const p = require.resolve(path.join(ROOT, file));
  require.cache[p] = { id: p, filename: p, loaded: true, exports, children: [], paths: [] };
};
_stub('lib/ai.js', {
  ...realAi,
  callAI: async () => nextResponse,
});
_stub('lib/pricing.js', {
  ...realPricing,
  costUsd: () => { throw new Error('PRICING_EXPLODED'); },
});
// Frisch laden, damit routes/jobs/shared/ai.js die Stubs destrukturiert.
for (const k of Object.keys(require.cache)) {
  if (k.includes(`${path.sep}routes${path.sep}jobs${path.sep}shared${path.sep}`)) delete require.cache[k];
}
const { aiCall, recordCallCost } = require('../../routes/jobs/shared/ai');

const newTok = () => ({ in: 0, out: 0, ms: 0 });
const TIER = { label: 'extract' };

test('recordCallCost wirft nicht, auch wenn der Preisrechner wirft', () => {
  const tok = newTok();
  assert.doesNotThrow(() => recordCallCost(tok, TIER, 'claude', { tokensIn: 10, tokensOut: 5 }));
});

test('aiCall: truncated bleibt job.error.aiTruncated, der Buchhaltungs-Fehler verdrängt ihn nicht', async () => {
  nextResponse = { text: '{"fehler":[', truncated: true, tokensIn: 100, tokensOut: 50, genDurationMs: 1 };
  const tok = newTok();
  await assert.rejects(
    aiCall('job-cost-1', tok, 'prompt', 'system', null, null, 1000, 0.2, 500, 'claude', null, TIER),
    (err) => {
      assert.equal(err.message, 'job.error.aiTruncated');
      return true;
    },
  );
  // Die Tokens des abgebrochenen Calls sind trotzdem gezählt (Buchhaltung lief davor).
  assert.equal(tok.in, 100);
  assert.equal(tok.out, 50);
});

test('aiCall: erfolgreicher Call liefert sein Ergebnis, obwohl die Buchhaltung scheitert', async () => {
  nextResponse = { text: '{"figuren":[{"name":"Anna"}]}', truncated: false, tokensIn: 100, tokensOut: 20, genDurationMs: 1 };
  const tok = newTok();
  const out = await aiCall('job-cost-2', tok, 'prompt', 'system', null, null, 1000, 0.2, 500, 'claude', null, TIER);
  assert.deepEqual(out, { figuren: [{ name: 'Anna' }] });
});
