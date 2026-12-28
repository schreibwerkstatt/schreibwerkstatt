// Beziehungen in der Motiv-Konstellation bearbeiten (book/motiv/graph-edit.js):
// Kanten-IDs, Wahl des Ziels, Tooltip-Escape und Undo der Richtung.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { relEdgeId, parseRelEdge } from '../../public/js/book/motiv/graph.js';
import { graphEditMethods } from '../../public/js/book/motiv/graph-edit.js';
import { remapMotivRecord } from '../../public/js/book/motiv/history.js';

globalThis.window ||= {};
window.__app = { t: (k, p) => (p ? `${p.from} ${p.typ} ${p.to}` : k) };

function card(over = {}) {
  const calls = [];
  const motifs = [{ id: 1, name: 'Regen' }, { id: 2, name: '<b>Spiegel</b>' }];
  return {
    ...graphEditMethods, calls, motifs, motifLinkFromId: null,
    relations: [{ id: 7, from_motif_id: 1, to_motif_id: 2, typ: 'spiegelt' }],
    checks: [], actionMenuKey: null, actionMenuTarget: null,
    motifById: (id) => motifs.find(m => m.id === id),
    motifRelLabel: (t) => t,
    checkText: (f) => f.text,
    selectMotif: (id) => calls.push(['select', id]),
    setMotivView: (v) => calls.push(['view', v]),
    openActionMenu: (ev, key, target) => calls.push(['menu', key, target]),
    ...over,
  };
}

test('Kanten-ID: Round-Trip, fremde (vis-)IDs sind keine Beziehung', () => {
  assert.equal(parseRelEdge(relEdgeId(42)), 42);
  for (const bad of [undefined, null, '', '3f2c-uuid', 'r', 'm7']) assert.equal(parseRelEdge(bad), null);
});

test('pickMotif: ohne Verbinden Auswahl, mit Verbinden Art-Menü, Quelle bricht ab', () => {
  const c = card();
  c.pickMotif({}, 2);
  assert.deepEqual(c.calls, [['select', 2]]);

  c.calls.length = 0;
  c.startMotifLink(c.motifs[0]);
  c.pickMotif({}, 2);
  assert.deepEqual(c.calls, [['view', 'graph'], ['menu', 'motivnew:1:2', { from: 1, to: 2 }]]);
  assert.equal(c.motifLinkFromId, null);

  c.calls.length = 0;
  c.startMotifLink(c.motifs[0]);
  c.pickMotif({}, 1);
  assert.deepEqual(c.calls, [['view', 'graph']]);
  assert.equal(c.motifLinkFromId, null);
});

test('pickMotif: gelöschte Quelle zählt nicht mehr als Verbinden', () => {
  const c = card({ motifLinkFromId: 99 });
  c.pickMotif({}, 2);
  assert.deepEqual(c.calls, [['select', 2]]);
});

test('Tooltip der Linie: Satz + Befunde, Namen escaped', () => {
  const c = card({ checks: [{ relation_id: 7, text: 'nie <i>zusammen</i>' }, { relation_id: 8, text: 'fremd' }] });
  const html = c.relationTipHtml(c.relations[0]);
  assert.match(html, /Regen spiegelt &lt;b&gt;Spiegel/);
  assert.match(html, /nie &lt;i&gt;zusammen/);
  assert.doesNotMatch(html, /fremd|<b>|<i>/);
});

test('Undo der Richtung folgt neu vergebenen IDs', () => {
  const rec = { kind: 'relation-richtung', id: 7, before: { from: 1, to: 2 }, after: { from: 2, to: 1 } };
  remapMotivRecord(rec, 'motif', 1, 10);
  remapMotivRecord(rec, 'relation', 7, 70);
  assert.deepEqual(rec, { kind: 'relation-richtung', id: 70, before: { from: 10, to: 2 }, after: { from: 2, to: 10 } });
});
