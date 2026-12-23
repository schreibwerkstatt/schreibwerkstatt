// Unit: Rollenbruch-Prüfung (lib/answer-lint.js#personaThirdPerson) — der
// eigene Name als Selbstvorstellung ist kein Satz in der 3. Person.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { personaThirdPerson } = require('../../routes/jobs/finetune-export/lib/answer-lint.js');

test('personaThirdPerson: «Robert ist mein Name» erlaubt, «Robert ist müde» nicht', () => {
  assert.equal(personaThirdPerson('Robert ist mein Name. Ich wohne in Olten.', 'Robert'), null);
  assert.equal(personaThirdPerson('Robert Muster ist mein Name.', 'Robert Muster'), null);
  assert.equal(personaThirdPerson('Robert is my name.', 'Robert'), null);
  assert.equal(personaThirdPerson('Robert ist müde.', 'Robert'), 'personaThirdPerson');
  assert.equal(personaThirdPerson('Robert ist meine Schwester egal.', 'Robert'), 'personaThirdPerson');
});
