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

// Rollenfiguren tragen das Verwandtschaftswort im Namen («Lillis Mutter»). Dort sagt
// es nichts über das Paar, und «der Vater» allein nennt nicht die Figur «Lillis Vater».
const ROLLEN = [
  { fig_id: 'l', pk: 1, name: 'Liliane', kurzname: 'Lilli', typ: 'hauptfigur', geschlecht: 'weiblich' },
  { fig_id: 'm', pk: 2, name: 'Lillis Mutter', kurzname: 'Mama', typ: 'randfigur', geschlecht: 'weiblich' },
  { fig_id: 'v', pk: 3, name: 'Lillis Vater', typ: 'nebenfigur', geschlecht: 'männlich' },
];
const EHE = { rel_id: 1, from_fig_id: 'm', to_fig_id: 'v', typ: 'ehepartner', beschreibung: '' };
const KIND = { rel_id: 2, from_fig_id: 'l', to_fig_id: 'v', typ: 'elternteil', beschreibung: '' };
const rollen = ({ ehe = '', bio = '', events = new Map() } = {}) => {
  const figs = ROLLEN.map(f => (f.fig_id === 'm' ? { ...f, beschreibung: bio } : f));
  return rules(checkRelations({ figRows: figs, figById: new Map(figs.map(f => [f.fig_id, f])),
    figRelRows: [{ ...EHE, beschreibung: ehe }, KIND], eventsByFigPk: events, relTypes }));
};

test('Beziehungsprüfung: Verwandtschaftswort im Namen einer Rollenfigur ist keine Aussage', () => {
  assert.deepEqual(rollen({ ehe: 'Lillis Mutter bedient ihren Mann am Tisch und entschärft seine Aussagen.' }), []);
  assert.deepEqual(rollen({ ehe: 'Sie erträgt die Launen von Lillis Vater.' }), []);
});

test('Beziehungsprüfung: «der Vater» allein nennt nicht die Figur «Lillis Vater»', () => {
  assert.deepEqual(rollen({ bio: 'Nach dem Ausbruch des Vaters versucht sie, dessen Haltung zu entschuldigen.' }), []);
  const titel = 'Streit im Elternhaus und Lillis Wutausbruch gegen ihren Vater';
  assert.deepEqual(rollen({ events: new Map([
    [1, [{ id: 1, ereignis: titel, bedeutung: 'Erklärt Lotte zum Enkelkind ihrer Eltern.' }]],
    [2, [{ id: 2, ereignis: titel, bedeutung: 'Versucht vergeblich zu vermitteln.' }]],
  ]) }), []);
});

test('Beziehungsprüfung: echter Widerspruch zu einer Rollenfigur bleibt gemeldet', () => {
  assert.ok(rollen({ ehe: 'Lillis Vater ist der Bruder von Lillis Mutter: der Bruder, der sie beschützt.' }).includes('textContradiction'));
  assert.ok(rollen({ bio: 'Ihr Bruder, Lillis Vater, beschützt sie.' }).includes('textContradiction'));
  assert.ok(rollen({ events: new Map([[2, [{ id: 3, ereignis: 'Versöhnung mit dem Bruder', bedeutung: 'Lillis Vater kehrt heim.' }]]]) }).includes('textContradiction'));
});

test('Beziehungsprüfung: der Rollenname zwischen Figur und Bezugsperson ist eine Aussage über das Paar', () => {
  const pruefe = (typ, beschreibung) => rules(checkRelations({ figRows: ROLLEN, figById: new Map(ROLLEN.map(f => [f.fig_id, f])),
    figRelRows: [{ rel_id: 1, from_fig_id: 'l', to_fig_id: 'v', typ, beschreibung }], eventsByFigPk: new Map(), relTypes }));
  assert.ok(pruefe('geschwister', 'Er ist Lillis Vater und verschweigt es.').includes('textContradiction'));
  assert.deepEqual(pruefe('elternteil', 'Er ist Lillis Vater und verschweigt es.'), []);
});
