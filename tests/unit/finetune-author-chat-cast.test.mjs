// Unit: Cast-Übersicht des Buchwissens (samples/author-chat/relations.js) —
// Figurentyp als Leser-Wort im Plural («Hauptfiguren», nicht «hauptfigurn»),
// keine Katalog-Zählung («673× randfigur»), keine abgeschnittene Typ-Liste.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildRelationSamples } = require('../../routes/jobs/finetune-export/samples/author-chat/relations.js');

function run(langIsEn, figRows) {
  const out = [];
  buildRelationSamples({ langIsEn, figRows, figById: new Map(figRows.map(f => [f.fig_id, f])), figRelRows: [], displayName: 'Das Buch',
    pushQA: (id, q, a, o) => out.push({ id, q, a, o }) });
  return out;
}
const FIGS = [
  { fig_id: 'a', name: 'Anna', typ: 'hauptfigur', beschreibung: 'Lehrerin im Dorf.' },
  { fig_id: 'b', name: 'Bruno', typ: 'hauptfigur' },
  ...Array.from({ length: 25 }, (_, i) => ({ fig_id: 'r' + i, name: 'Rand' + i, typ: 'randfigur' })),
];

test('Cast: Typ im Plural, keine Gesamtzahl, keine gekappte Liste', () => {
  for (const langIsEn of [false, true]) {
    const out = run(langIsEn, FIGS);
    assert.ok(!out.some(x => x.id === 'authorChat|cast-count'), 'keine Katalog-Zählung');
    const types = out.filter(x => x.id.startsWith('authorChat|cast-type|'));
    assert.ok(types.length, 'Typ-Liste der Hauptfiguren');
    for (const x of types) {
      assert.match(x.q, langIsEn ? /main characters/ : /Hauptfiguren/);
      assert.doesNotMatch(x.q, /hauptfigur/);
      assert.match(x.a, /Anna — Lehrerin im Dorf\..*Bruno/);
      assert.ok(x.o?.unit, 'unit für den Split');
    }
    assert.ok(!types.some(x => x.id.includes('randfigur')), '25 Randfiguren passen nicht in eine Liste');
  }
});
