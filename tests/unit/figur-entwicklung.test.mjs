// Entwicklung einer Figur im Steckbrief (partials/figuren-detail-charakter.html):
// die Analyse liefert entweder einen strukturierten Bogen (`arc`, `entwicklung` ist
// dann dessen flache Form, db/figures/save.js) oder nur `entwicklung`. Bearbeitet
// der Autor «Entwicklung», ändert der PATCH nur `entwicklung` — der alte Bogen
// bleibt stehen. Angezeigt werden muss dann der gepflegte Text, sonst ist die
// Änderung unsichtbar.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { figurEntwicklungEigen, arcAlsText } = await import('../../public/js/book/figuren.js');

const ARC = { typ: 'wandel', anfang: 'scheu', wendepunkte: ['verliert die Stelle'], ende: 'selbstbewusst' };

test('arcAlsText entspricht der flachen Form des Servers', () => {
  assert.equal(arcAlsText(ARC), 'scheu → verliert die Stelle → selbstbewusst');
  assert.equal(arcAlsText({ typ: 'flach', anfang: '', wendepunkte: [], ende: '' }), 'flach');
  assert.equal(arcAlsText(null), null);
});

test('flache Form des Bogens ist keine eigene Entwicklung', () => {
  assert.equal(figurEntwicklungEigen({ arc: ARC, entwicklung: arcAlsText(ARC) }), null);
  assert.equal(figurEntwicklungEigen({ arc: ARC, entwicklung: ' scheu →  verliert die Stelle → selbstbewusst ' }), null);
});

test('vom Autor gepflegte Entwicklung neben altem Bogen wird angezeigt', () => {
  assert.equal(figurEntwicklungEigen({ arc: ARC, entwicklung: 'Wird erst mutig, dann vorsichtig.' }), 'Wird erst mutig, dann vorsichtig.');
});

test('ohne Bogen zählt die Entwicklung (lokale Modelle liefern nur sie)', () => {
  assert.equal(figurEntwicklungEigen({ arc: null, entwicklung: 'reift' }), 'reift');
  assert.equal(figurEntwicklungEigen({ arc: null, entwicklung: null }), null);
  assert.equal(figurEntwicklungEigen(null), null);
});
