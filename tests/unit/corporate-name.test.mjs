// Koerperschafts-Erkennung (public/js/sources/corporate-name.js, Server ueber
// lib/corporate-name.js): ein Name aus Fliesstext oder Register, der eine
// Organisation bezeichnet, wird `{literal}` — nicht in Vor-/Nachname zerlegt.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { isCorporateName } from '../../public/js/sources/corporate-name.js';

const require = createRequire(import.meta.url);
const { parseNaturalName } = require('../../lib/corporate-name.js');
const { normalizeModelWerk } = require('../../lib/source-werk.js');

test('Organisationen werden erkannt', () => {
  for (const n of [
    'Bundesamt für Statistik', 'Statistisches Bundesamt', 'Robert Koch-Institut',
    'Max-Planck-Gesellschaft', 'Bundesministerium der Finanzen', 'University of Chicago',
    'Wikimedia Foundation', 'Contributors to Wikimedia projects', 'Autoren der Wikimedia-Projekte',
    'der Wikimedia-Projekte, Autoren', 'European Commission', 'Siemens AG', 'Acme Inc.',
    'Muster GmbH', 'Förderverein Musterstadt e.V.', 'Redaktion', 'World Health Organization',
  ]) assert.equal(isCorporateName(n), true, n);
});

test('Personen bleiben Personen', () => {
  for (const n of [
    'Thomas S. Kuhn', 'Franz Kafka', 'Johann Wolfgang von Goethe', 'Ludwig van Beethoven',
    'Kuhn, Thomas S.', 'Ag Nes', 'Hannah Arendt', 'Agatha Christie',
  ]) assert.equal(isCorporateName(n), false, n);
});

test('mehr als vier Woerter ist keine Person', () => {
  assert.equal(isCorporateName('Arbeitskreis für die Geschichte des Ortes'), true);
});

test('parseNaturalName: Koerperschaft literal, Person zerlegt', () => {
  assert.deepEqual(parseNaturalName('Bundesamt für Statistik'), { literal: 'Bundesamt für Statistik' });
  assert.deepEqual(parseNaturalName('Contributors to Wikimedia projects'), { literal: 'Contributors to Wikimedia projects' });
  assert.deepEqual(parseNaturalName('Thomas S. Kuhn'), { family: 'Kuhn', given: 'Thomas S.' });
  assert.equal(parseNaturalName('  '), null);
});

test('Modell-Fund mit Koerperschaft als Autor', () => {
  const w = normalizeModelWerk({ titel: 'Statistisches Jahrbuch', autoren: ['Bundesamt für Statistik'] }, {});
  assert.deepEqual(w.authors, [{ literal: 'Bundesamt für Statistik' }]);
});
