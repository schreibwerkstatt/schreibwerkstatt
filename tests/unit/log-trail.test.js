'use strict';
// Log-Spur je ALS-Kontext (lib/log-trail.js): was ein Fehler-Event als
// Breadcrumbs mitnimmt. Geprüft: Deckel, Trennung je Kontext, kein Puffer ohne
// Kontext, und dass Titel, Suchbegriffe und E-Mails maskiert sind.
const test = require('node:test');
const assert = require('node:assert/strict');
const trail = require('../../lib/log-trail');

test('Spur je Kontext getrennt, älteste zuerst, gedeckelt', () => {
  const a = {}; const b = {};
  for (let i = 0; i < trail.MAX_ENTRIES + 5; i++) trail.record(a, { level: 'info', message: `a${i}`, scope: 'http' });
  trail.record(b, { level: 'warn', message: 'b0', scope: 'lektorat' });
  const sa = trail.snapshot(a);
  assert.equal(sa.length, trail.MAX_ENTRIES);
  assert.equal(sa[0].message, 'a5');
  assert.equal(sa.at(-1).message, `a${trail.MAX_ENTRIES + 4}`);
  assert.deepEqual(trail.snapshot(b).map(e => [e.level, e.scope, e.message]), [['warn', 'lektorat', 'b0']]);
});

test('ohne Kontext: nichts gepuffert', () => {
  trail.record(undefined, { level: 'info', message: 'x' });
  assert.deepEqual(trail.snapshot(undefined), []);
});

test('snapshot ist eine Kopie', () => {
  const s = {};
  trail.record(s, { message: 'x' });
  trail.snapshot(s).push({});
  assert.equal(trail.snapshot(s).length, 1);
});

test('scrubTrailMessage: Titel, Suchbegriffe, E-Mails maskiert, Länge gedeckelt', () => {
  assert.equal(trail.scrubTrailMessage('Start (Agent): «Der Amoklauf» session=3'), 'Start (Agent): «…» session=3');
  assert.equal(trail.scrubTrailMessage('word=«sortierte» lemma=«sortieren» hits=2'), 'word=«…» lemma=«…» hits=2');
  assert.equal(trail.scrubTrailMessage('[search] Volltext "Cora \\"x\\"" via palette'), '[search] Volltext "…" via palette');
  assert.equal(trail.scrubTrailMessage('[search] Volltext gewählt "buch" via palette'), '[search] Volltext gewählt "…" via palette');
  assert.equal(trail.scrubTrailMessage('Lektorat (user=autorin@example.org)'), 'Lektorat (user=[email])');
  assert.equal(trail.scrubTrailMessage('x'.repeat(1000)).length, trail.MAX_MESSAGE_LEN + 1);
});
