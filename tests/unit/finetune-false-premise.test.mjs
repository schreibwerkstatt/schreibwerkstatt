// Unit: Falschannahmen (samples/reader/refusals.js#wrongPremises) nur mit
// Rollen, die die echte ausschliessen — «Anna ist nicht Peters Freundin,
// sondern seine Schwester» wäre eine falsche Richtigstellung.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { wrongPremises, WRONG_TYPES } = require('../../routes/jobs/finetune-export/samples/reader/refusals.js');

const anna = { name: 'Anna', geschlecht: 'weiblich' };
const peter = { name: 'Peter', geschlecht: 'männlich' };
// Paare, die gleichzeitig wahr sein können.
const COMPATIBLE = [['geschwister', 'kollege'], ['geschwister', 'freund'], ['ehepartner', 'kollege'], ['freund', 'kollege'],
  ['kollege', 'freund'], ['elternteil', 'mentor'], ['elternteil', 'vorgesetzter'], ['kind', 'schuetzling'], ['kind', 'untergebener'],
  ['mentor', 'elternteil'], ['schuetzling', 'kind'], ['rivale', 'freund'], ['liebesbeziehung', 'kollege']];

test('Falschannahme: keine verträglichen Rollen', () => {
  for (const [typ, wrong] of COMPATIBLE) assert.ok(!(WRONG_TYPES[typ] || []).includes(wrong), `${typ} → ${wrong}`);
  for (const w of wrongPremises(peter, anna, 'geschwister', [null, null], false)) {
    assert.doesNotMatch(w.vars.wrong, /Freundin|Kollegin/, w.vars.wrong);
  }
});

test('Falschannahme: Eltern bekommen die vertauschte Richtung', () => {
  const w = wrongPremises(anna, peter, 'elternteil', [1968, 1940], false);
  assert.equal(w.length, 1);
  assert.equal(w[0].wrongTyp, 'kind');
  assert.match(w[0].vars.wrong, /Sohn/);
  assert.match(w[0].vars.right, /Vater/);
});
