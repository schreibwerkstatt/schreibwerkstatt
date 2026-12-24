// Auflösungs-Modal einer Block-Kollision (editor/shared/conflict-resolution.js):
// geteilt von Notebook-Editor (mit Focus) und Bucheditor.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  conflictResolutionState, conflictResolutionText, conflictChoice, pickConflict, pickAllConflicts,
} from '../../public/js/editor/shared/conflict-resolution.js';
import { buildResolvedHtml } from '../../public/js/editor/shared/block-merge.js';

const raw = [
  { bid: 'a', tag: 'p', local_html: '<p data-bid="a">lokal</p>', remote_html: '<p data-bid="a">fern</p>', base_html: '<p data-bid="a">alt</p>' },
  { bid: 'b', tag: 'p', local_html: '<p data-bid="b">x</p>', remote_html: null, base_html: '<p data-bid="b">y</p>' },
];

test('Startentscheidungen: jeder Block auf local, Vorschau-View je Konflikt', () => {
  const { conflicts, decisions } = conflictResolutionState(raw);
  assert.deepEqual(decisions, { a: 'local', b: 'local' });
  assert.equal(conflicts.length, 2);
  assert.ok(conflicts.every((c) => c.view), 'view gesetzt');
  assert.equal(conflicts[0].local_html, raw[0].local_html, 'rohes HTML bleibt');
});

test('Folge-Konflikt: getroffene Entscheidungen bleiben, verschwundene Blöcke fallen weg', () => {
  const { decisions } = conflictResolutionState(raw, { a: 'remote', gone: 'both' });
  assert.deepEqual(decisions, { a: 'remote', b: 'local' });
});

test('Pick / PickAll / Choice; ohne offenes Modal kein Wurf', () => {
  const cr = conflictResolutionState(raw);
  pickConflict(cr, 'b', 'both');
  assert.equal(conflictChoice(cr, 'b'), 'both');
  pickAllConflicts(cr, 'remote');
  assert.deepEqual(cr.decisions, { a: 'remote', b: 'remote' });
  assert.equal(conflictChoice(null, 'a'), 'local');
  assert.equal(conflictChoice({ decisions: {} }, 'zz'), 'local');
  pickConflict(null, 'a', 'remote');
  pickAllConflicts(null, 'remote');
});

test('Fehlender Eintrag und explizites local bauen dasselbe HTML', () => {
  const merged = [{ bid: 'a', conflict: raw[0] }];
  assert.equal(buildResolvedHtml(merged, {}), buildResolvedHtml(merged, { a: 'local' }));
});

test('Text: Zeit aus remoteUpdatedAt, ohne Host oder State leer', () => {
  const app = { t: (k, p) => `${k}|${p?.time ?? ''}|${p?.name ?? ''}`, formatDate: () => 'ZEIT' };
  const cr = { remoteUpdatedAt: 'T', author: { remoteUserName: 'Ana' } };
  const out = conflictResolutionText(app, cr, 'resolveTitle');
  assert.match(out, /^edit\.conflict\.resolve\.title\|ZEIT/);
  assert.equal(conflictResolutionText(null, cr, 'resolveTitle'), '');
  assert.equal(conflictResolutionText(app, null, 'resolveTitle'), '');
});
