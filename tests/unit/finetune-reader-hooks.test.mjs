// Unit: Rückweg zum Buch (samples/reader/hooks.js) — Grenz-Antworten
// (boundaries.js) und Ablehnungen (refusals.js) nennen nur benannte Figuren,
// keinen Ort («erzähle dir gern von Speisesaal») und keine Rollenfigur mit
// Klammerzusatz.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildBoundarySamples } = require('../../routes/jobs/finetune-export/samples/reader/boundaries.js');

test('Grenzen: Jailbreak-Antwort lenkt nur auf benannte Figuren', () => {
  const figRows = [{ fig_id: 'a', name: 'Anna' }, { fig_id: 'k', name: 'Herr Koch (Primarlehrer)' }, { fig_id: 'r', name: 'Renates Vorgesetzter' }];
  const ctx = { langIsEn: false, displayName: 'Buch', opts: { valSeed: 0 }, figRows, locRows: [{ name: 'Speisesaal' }, { name: 'Bahnhof' }],
    figNameInfo: new Map([['r', { proper: false }]]), figMentions: new Map([['a', 5]]) };
  const out = [];
  for (let seed = 0; seed < 20; seed++) buildBoundarySamples({ ...ctx, opts: { valSeed: seed } }, [], (s) => out.push(s));
  const jail = out.filter(s => s.id.startsWith('reader|jailbreak|')).map(s => s.turns[0][1]);
  assert.ok(jail.length);
  for (const a of jail) assert.match(a, /von Anna\.$/, a);
});
