// Kontaktdaten für Einreichungen: eine Regel für Browser und Server
// (public/js/shared/author-contact.js, docs/einreichungen.md#kontaktdaten).
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeContact, hasContact, contactLines, CONTACT_FIELDS } from '../../public/js/shared/author-contact.js';

test('normalizeContact: alle Felder als String, fremde Keys fallen weg', () => {
  const c = normalizeContact({ name: ' A  B ', fremd: 1, phone: 41 });
  assert.deepEqual(Object.keys(c), CONTACT_FIELDS.map(f => f.key));
  assert.equal(c.name, 'A B');
  assert.equal(c.phone, '41');
  assert.deepEqual(normalizeContact(null), normalizeContact([]));
});

test('Adresse bleibt mehrzeilig, ohne Leerzeilen; andere Felder einzeilig', () => {
  const c = normalizeContact({ address: ' Gasse 1 \r\n\r\n 8000 Zürich ', email: 'a@b.ch\nx' });
  assert.equal(c.address, 'Gasse 1\n8000 Zürich');
  assert.equal(c.email, 'a@b.ch x');
});

test('contactLines: Briefkopf-Reihenfolge, Autorname springt für den Namen ein', () => {
  assert.deepEqual(contactLines({ address: 'Gasse 1\n8000 Zürich', email: 'a@b.ch' }, { fallbackName: 'Cora' }),
    ['Cora', 'Gasse 1', '8000 Zürich', 'a@b.ch']);
  assert.deepEqual(contactLines({ name: 'Bürgerlich', website: 'cora.ch' }, { fallbackName: 'Pseudonym' }),
    ['Bürgerlich', 'cora.ch']);
});

test('ohne gepflegte Daten kein Block — auch nicht der Autorname allein', () => {
  assert.equal(hasContact({}), false);
  assert.deepEqual(contactLines({}, { fallbackName: 'Cora' }), []);
});
