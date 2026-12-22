// Kennungs-Pruefung der Quellen (lib/source-ids.js): ISBN mit Pruefziffer,
// DOI-Form, Link nur http(s), Werktitel nicht als blosse Webadresse.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ids = require('../../lib/source-ids.js');

test('ISBN: Form und Pruefziffer', () => {
  assert.equal(ids.isValidIsbn('3-518-28145-3'), true);
  assert.equal(ids.isValidIsbn('978-3-518-28145-1'), true);
  assert.equal(ids.isValidIsbn('080442957x'), true);
  assert.equal(ids.isValidIsbn('1020304050'), false);   // Platzhalter, Form ok
  assert.equal(ids.isValidIsbn('2345678910'), false);
  assert.equal(ids.isValidIsbn('12345'), false);
});

test('DOI, URL, Werktitel', () => {
  assert.equal(ids.isValidDoi('10.1147/sj.423.0462'), true);
  assert.equal(ids.isValidDoi('https://doi.org/10.1000/xyz'), true);
  assert.equal(ids.isValidDoi('11.1000/xyz'), false);
  assert.equal(ids.isHttpUrl('https://a.example/x'), true);
  assert.equal(ids.isHttpUrl('javascript:alert(1)'), false);
  assert.equal(ids.isBareUrlTitle('https://agile-und-pm.ch/#website'), true);
  assert.equal(ids.isBareUrlTitle('http://-Kunde heute'), false);
  assert.equal(ids.isBareUrlTitle('Projektmagazin'), false);
});

test('badIdentifierFields: leer ist keine Angabe, kein Fehler', () => {
  assert.deepEqual(ids.badIdentifierFields({ isbn: '', doi: null, url: '  ' }), []);
  assert.deepEqual(
    ids.badIdentifierFields({ isbn: '1020304050', doi: 'x', url: 'ftp://a', container_title: 'https://a.b' }),
    ['isbn', 'doi', 'url', 'container_title'],
  );
  assert.deepEqual(ids.identifierError({ doi: 'x' }), { error_code: 'INVALID_DOI', params: { field: 'doi' } });
});
