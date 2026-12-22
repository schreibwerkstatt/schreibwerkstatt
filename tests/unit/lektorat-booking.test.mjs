// Buchung am Lektorat-Lauf (public/js/editor/lektorat-booking.js, docs/lektorat.md
// «Buchen am Lauf»): die Listen sind Multimengen per `original` — zwei gleichlautende
// Stellen, nacheinander übernommen, sind zwei Annahmen (Zählregel
// lib/lektorat-findings.js). Gedeckelt auf die Befunde des Laufs, damit eine
// erneut gesendete Auswahl nichts doppelt bucht.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const { mergeByOriginal, withoutEntries, patchBookedLists } = await import('../../public/js/editor/lektorat-booking.js');

const F = (original, korrektur = original + '!') => ({ typ: 'stil', original, korrektur, erklaerung: '' });

let server;
beforeEach(() => {
  server = { errors: [], applied: [], selected: [], patches: [] };
  globalThis.fetch = async (url, opts = {}) => {
    if (opts.method === 'PATCH') {
      const body = JSON.parse(opts.body);
      server.patches.push(body);
      if (body.applied_errors_json) server.applied = body.applied_errors_json;
      if (body.selected_errors_json) server.selected = body.selected_errors_json;
      return { ok: true, json: async () => ({ ok: true }) };
    }
    return { ok: true, json: async () => ({ errors_json: server.errors, applied_errors_json: server.applied, selected_errors_json: server.selected }) };
  };
});

test('mergeByOriginal: zweite Übernahme desselben original wird gebucht', () => {
  const out = mergeByOriginal([F('plötzlich')], [F('plötzlich')]);
  assert.equal(out.length, 2);
});

test('patchBookedLists: zwei Buchungen nacheinander ergeben zwei Annahmen', async () => {
  server.errors = [F('plötzlich'), F('plötzlich')];
  await patchBookedLists(1, p => ({ applied: mergeByOriginal(p.applied, [F('plötzlich')]), selected: mergeByOriginal(p.selected, [F('plötzlich')]) }));
  await patchBookedLists(1, p => ({ applied: mergeByOriginal(p.applied, [F('plötzlich')]), selected: mergeByOriginal(p.selected, [F('plötzlich')]) }));
  assert.equal(server.applied.length, 2);
});

test('patchBookedLists: gedeckelt auf die Befunde des Laufs (erneut gesendete Auswahl bucht nicht doppelt)', async () => {
  server.errors = [F('A'), F('B')];
  server.selected = [F('A')];
  await patchBookedLists(1, p => ({ applied: p.applied, selected: mergeByOriginal(p.selected, [F('A'), F('B')]) }));
  assert.deepEqual(server.selected.map(e => e.original), ['A', 'B']);
});

test('withoutEntries: nimmt je zurückgenommenem Befund genau einen Eintrag heraus', () => {
  const list = [F('dass'), F('dass'), F('x')];
  assert.deepEqual(withoutEntries(list, [F('dass')]).map(e => e.original), ['dass', 'x']);
  assert.deepEqual(withoutEntries(list, [F('dass'), F('dass')]).map(e => e.original), ['x']);
});
