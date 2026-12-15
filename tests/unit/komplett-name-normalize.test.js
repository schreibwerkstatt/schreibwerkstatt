'use strict';
// lib/name-normalize.js: Anrede-Geschlecht und Namenszusatz. Beide speisen den
// Figuren-Abgleich der Komplettanalyse — `salutationGender` das Geschlechts-Gate
// im Token-Fallback (routes/jobs/komplett/utils.js#buildFigNameLookup,
// docs/komplett.md «Token-Fallback zählt Anrede und Titel nicht als Token; trägt
// der Name eine Anrede, bindet er nur an eine Figur mit belegt passendem
// Geschlecht») und den Anrede-Widerspruch (lib/entity-match.js#figureEvidence);
// `nameQualifier`/`stripNameQualifier` die Unterscheidung von Namensvettern
// («Herr Koch (Primarlehrer)», docs/komplett.md «Qualifizierer-Blocker»).

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  salutationGender, nameQualifier, stripNameQualifier, normName, nameTokens,
} = require('../../lib/name-normalize');

test('salutationGender: männliche Anreden → m', () => {
  for (const n of ['Herr Weber', 'Herrn Weber', 'Hr. Weber', 'hr Weber', '  HERR   Weber ']) {
    assert.equal(salutationGender(n), 'm', n);
  }
});

test('salutationGender: weibliche Anreden → f', () => {
  for (const n of ['Frau Weber', 'Fr. Weber', 'Fräulein Weber', 'Frl. Weber', 'frau weber']) {
    assert.equal(salutationGender(n), 'f', n);
  }
});

test('salutationGender: akademischer Titel trägt kein Geschlecht, eine Anrede dahinter schon', () => {
  assert.equal(salutationGender('Dr. Brunner'), null);
  assert.equal(salutationGender('Prof. Dr. Brunner'), null);
  assert.equal(salutationGender('Professor Brunner'), null);
  assert.equal(salutationGender('Dr. Frau Meier'), 'f');
  assert.equal(salutationGender('Prof. Herr Meier'), 'm');
});

test('salutationGender: ohne Anrede null — auch nicht aus einem Namensteil geraten', () => {
  assert.equal(salutationGender('Anna Weber'), null);
  assert.equal(salutationGender('Frauke Weber'), null, '«Frau» als Wortanfang ist keine Anrede');
  assert.equal(salutationGender('Herrmann'), null, '«Herr» als Wortanfang ist keine Anrede');
  assert.equal(salutationGender(''), null);
  assert.equal(salutationGender(null), null);
  assert.equal(salutationGender(undefined), null);
});

test('normName schneidet die Anrede ab — darum muss das Geschlecht VORHER gelesen werden', () => {
  // «Herr Brunner» und «Frau Brunner» haben denselben Vergleichsschlüssel, aber
  // verschiedene Anrede-Geschlechter: der Schlüssel allein darf sie nie verschmelzen.
  assert.equal(normName('Herr Brunner'), normName('Frau Brunner'));
  assert.notEqual(salutationGender('Herr Brunner'), salutationGender('Frau Brunner'));
  // Anrede/Titel sind keine Namens-Token.
  assert.deepEqual(nameTokens('Frau Dr. Weber'), ['weber']);
});

test('nameQualifier: Zusatz in Klammern am Ende, sonst leer', () => {
  assert.equal(nameQualifier('Herr Koch (Primarlehrer)'), 'Primarlehrer');
  assert.equal(nameQualifier('Restaurant Kreuz ( Olten )  '), 'Olten');
  assert.equal(nameQualifier('Herr Koch'), '');
  assert.equal(nameQualifier('(Primarlehrer) Herr Koch'), '', 'nur am Ende');
  assert.equal(nameQualifier(''), '');
  assert.equal(nameQualifier(null), '');
});

test('stripNameQualifier: Name ohne den Zusatz am Ende', () => {
  assert.equal(stripNameQualifier('Herr Koch (Primarlehrer)'), 'Herr Koch');
  assert.equal(stripNameQualifier('Restaurant Kreuz (Olten)  '), 'Restaurant Kreuz');
  assert.equal(stripNameQualifier('Herr Koch'), 'Herr Koch');
  assert.equal(stripNameQualifier('(Primarlehrer) Herr Koch'), '(Primarlehrer) Herr Koch', 'nur am Ende');
  assert.equal(stripNameQualifier(null), '');
});

test('Namensvettern: gleicher Name ohne Zusatz, verschiedene Zusätze', () => {
  const a = 'Herr Koch (Primarlehrer)';
  const b = 'Herr Koch (Bäcker)';
  assert.equal(stripNameQualifier(a), stripNameQualifier(b));
  assert.notEqual(nameQualifier(a), nameQualifier(b));
});
