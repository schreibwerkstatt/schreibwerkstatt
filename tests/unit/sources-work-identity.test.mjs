// Werk-Identitaet der Quellen-Erkennung (public/js/sources/work-identity.js):
// «Alle uebernehmen» legt je Werk EINE Quelle an, auch wenn das Modell dasselbe
// Werk einmal mit und einmal ohne Jahr gemeldet hat.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workIdentityKey, dedupeByWork } from '../../public/js/sources/work-identity.js';

const goethe = [{ family: 'Goethe', given: 'Johann Wolfgang von' }];

test('gleiches Werk mit und ohne Jahr → gleicher Schluessel', () => {
  assert.equal(
    workIdentityKey({ title: 'Faust', authors: goethe, year: '1808' }),
    workIdentityKey({ title: 'Faust.', authors: goethe, year: null }),
  );
});

test('DOI und ISBN gewinnen ueber den Titel', () => {
  assert.equal(workIdentityKey({ title: 'A', doi: '10.1/X' }), workIdentityKey({ title: 'B', doi: 'https://doi.org/10.1/x' }));
  assert.equal(workIdentityKey({ title: 'A', isbn: '978-3-15-000001-4' }), workIdentityKey({ title: 'B', isbn: '9783150000014' }));
});

test('anderer Autor → anderes Werk', () => {
  assert.notEqual(
    workIdentityKey({ title: 'Faust', authors: goethe }),
    workIdentityKey({ title: 'Faust', authors: [{ family: 'Lenau' }] }),
  );
});

test('dedupeByWork: erster gewinnt, Rest als Dublette markiert', () => {
  const a = { title: 'Faust', authors: goethe, year: '1808' };
  const b = { title: 'Faust', authors: goethe, year: null };
  const c = { title: 'Der Prozess', authors: [{ family: 'Kafka' }] };
  const { unique, duplicates } = dedupeByWork([a, b, c]);
  assert.deepEqual(unique, [a, c]);
  assert.deepEqual(duplicates, [b]);
});
