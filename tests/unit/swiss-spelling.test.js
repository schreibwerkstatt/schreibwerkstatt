'use strict';
// Schweizer Rechtschreibung (lib/swiss-spelling.js): ein Ort für «ß → ss» und die
// Regionen, die es verlangen (CH, LI). Konsumenten: Diktat (routes/stt.js), Finetune-
// Export, PDF-Zahlwörter und die Komplettanalyse (routes/jobs/komplett/call.js) — dort
// schreiben die Modelle trotz Schweizer Sprachnorm im Prompt ß in Beschreibungen
// (gemessen: Qwen3.8-27B und Opus auf zwei Schweizer Büchern).
const test = require('node:test');
const assert = require('node:assert/strict');
const { swissSpelling, isSwissRegion, swissSpellingDeep, useSwissSpelling } = require('../../lib/swiss-spelling');

test('swissSpelling: ß → ss, ẞ → SS', () => {
  assert.equal(swissSpelling('Straße, GROẞ, weiß'), 'Strasse, GROSS, weiss');
});

test('isSwissRegion: CH und LI, Gross-/Kleinschreibung egal', () => {
  assert.ok(isSwissRegion('CH') && isSwissRegion('li'));
  assert.ok(!isSwissRegion('DE') && !isSwissRegion('') && !isSwissRegion(null));
});

test('swissSpellingDeep: alle Strings in Objekten/Arrays, in place; Zahlen/Keys bleiben', () => {
  const o = { name: 'Weiß', n: 3, list: ['groß', { b: 'Fuß' }], nil: null };
  const r = swissSpellingDeep(o);
  assert.equal(r, o);
  assert.deepEqual(o, { name: 'Weiss', n: 3, list: ['gross', { b: 'Fuss' }], nil: null });
  assert.equal(swissSpellingDeep('Maß'), 'Mass');
});

test('useSwissSpelling: nur Deutsch + Schweizer Region + Buchtext ohne ß', () => {
  assert.equal(useSwissSpelling({ language: 'de', region: 'CH', text: 'Die Strasse war nass.' }), true);
  // Autorin schreibt selbst ß → wörtliche Zitate und Namen nicht verfälschen.
  assert.equal(useSwissSpelling({ language: 'de', region: 'CH', text: 'Die Straße war nass.' }), false);
  assert.equal(useSwissSpelling({ language: 'de', region: 'DE', text: 'Die Strasse' }), false);
  assert.equal(useSwissSpelling({ language: 'en', region: 'CH', text: 'street' }), false);
});

test('makeKomplettCall: Schweizer Buch → Antwort ohne ß, sonst unverändert', async () => {
  const shared = require('../../routes/jobs/shared');
  const orig = shared.aiCall;
  shared.aiCall = async () => ({ figuren: [{ beschreibung: 'Ein großer Mann' }] });
  try {
    delete require.cache[require.resolve('../../routes/jobs/komplett/call')];
    const { makeKomplettCall } = require('../../routes/jobs/komplett/call');
    const spelling = { swiss: false };
    const call = makeKomplettCall('claude', { spelling });
    assert.equal((await call()).figuren[0].beschreibung, 'Ein großer Mann');
    spelling.swiss = true;
    assert.equal((await call()).figuren[0].beschreibung, 'Ein grosser Mann');
  } finally { shared.aiCall = orig; }
});
