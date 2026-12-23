// Unit: Beziehungsprüfung (lib/relation-check.js) — ein Verwandtschaftswort in
// der Beschreibung, das eine dritte Person meint («ihre Tochter», «dem strengen
// Vater»), ist kein Widerspruch zur Kante; «ist sein Vater» bleibt einer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as relTypes from '../../public/js/book/beziehung-typen.js';

const require = createRequire(import.meta.url);
const { checkRelations } = require('../../routes/jobs/finetune-export/lib/relation-check.js');

const FIGS = [
  { fig_id: 'a', pk: 1, name: 'Anna', typ: 'hauptfigur', geschlecht: 'weiblich' },
  { fig_id: 'b', pk: 2, name: 'Bruno', typ: 'hauptfigur', geschlecht: 'männlich' },
];
const ctx = (rels) => ({ figRows: FIGS, figById: new Map(FIGS.map(f => [f.fig_id, f])), figRelRows: rels, eventsByFigPk: new Map(),
  relTypes, tierByFig: new Map([['a', 'main'], ['b', 'main']]) });
const rel = (typ, beschreibung) => [{ rel_id: 1, from_fig_id: 'a', to_fig_id: 'b', typ, beschreibung }];
const rules = (r) => r.conflicts.map(c => c.rule);

test('Beziehungsprüfung: Verwandte einer dritten Person sind kein Widerspruch', () => {
  assert.deepEqual(rules(checkRelations(ctx(rel('ehepartner', 'Verheiratet seit 1980, gemeinsam ziehen sie ihre Tochter gross.')))), []);
  assert.deepEqual(rules(checkRelations(ctx(rel('geschwister', 'Beide Brüder leiden unter dem strengen Vater.')))), []);
  assert.deepEqual(rules(checkRelations(ctx(rel('ehepartner', 'Married since 1980, together they raise their daughter.')))), []);
});

test('Beziehungsprüfung: Aussage über das Paar bleibt ein Widerspruch', () => {
  assert.ok(rules(checkRelations(ctx(rel('geschwister', 'Er ist sein Vater und verschweigt es.')))).includes('textContradiction'));
  assert.ok(rules(checkRelations(ctx(rel('ehepartner', 'Der Bruder, der sie beschützt.')))).includes('textContradiction'));
});
