// citationsFromGroups läuft im Hauptprozess über das ganze Buch: andere Requests
// müssen dazwischen drankommen (lib/CLAUDE.md «Server nie blockieren»).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useTmpDb } from './_helpers/tmp-db.js';

useTmpDb('citations-pacing');
const require = createRequire(import.meta.url);
const { citationsFromGroups } = require('../../lib/bibliography.js');

test('gibt zwischen den Abschnitten den Prozess frei', async () => {
  const html = '<p>Text <span class="cite" data-src="5">(alt)</span></p>'.repeat(200);
  const pages = Array.from({ length: 40 }, (_, i) => ({ p: { id: i + 1 }, pd: { html } }));
  await citationsFromGroups([{ pages: pages.slice(0, 1) }]); // Module laden
  let ticks = 0;
  let on = true;
  const tick = () => { if (on) { ticks++; setImmediate(tick); } };
  setImmediate(tick);
  const out = await citationsFromGroups([{ pages }]);
  on = false;
  assert.equal(out.length, 40);
  assert.ok(ticks >= 2, `Event-Loop kam ${ticks}-mal dran`);
});
