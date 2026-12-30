// Die Komplettanalyse legt den Zeitstrahl neu an (neue IDs). Ein offenes
// Ereignis-Formular zieht samt Eingaben auf dieselbe Zeile um.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const catalog = { globalZeitstrahl: [] };
globalThis.window = globalThis;
globalThis.Alpine = { store: () => catalog };
globalThis.__app = { t: (k) => k };
const { ereignisEditMethods } = await import('../../public/js/cards/ereignisse/edit.js');

const ev = (id, ereignis, year = 1985) => ({ id, ereignis, datum: String(year), datum_label: String(year), datum_year: year, typ: 'persoenlich', subtyp: 'umzug', bedeutung: '' });
const card = () => ({ ...ereignisEditMethods, messages: [], _flashMessage(m) { this.messages.push(m); } });

beforeEach(() => { catalog.globalZeitstrahl = []; });

test('gleiches Ereignis unter neuer ID: Entwurf bleibt und gilt als ungespeichert', () => {
  const c = card();
  c.startEventEdit(ev(1, 'Anna zieht um'));
  c.eventEditDraft.bedeutung = 'getippt';
  catalog.globalZeitstrahl = [ev(40, 'Hochzeit'), ev(41, 'Anna zieht um')];
  c.dropGoneEventEdit();
  assert.equal(c.eventEditId, 41);
  assert.equal(c.eventEditDraft.bedeutung, 'getippt');
  assert.equal(c.eventEditDirty(), true);
  assert.deepEqual(c.messages, []);
});

test('nur das Datum hat gewechselt: der Text entscheidet', () => {
  const c = card();
  c.startEventEdit(ev(1, 'Anna zieht um'));
  catalog.globalZeitstrahl = [ev(41, 'Anna zieht um', 1986)];
  c.dropGoneEventEdit();
  assert.equal(c.eventEditId, 41);
  assert.equal(c.eventEditDirty(), false);
});

test('Ereignis wirklich weg: Formular schliesst mit Meldung', () => {
  const c = card();
  c.startEventEdit(ev(1, 'Anna zieht um'));
  catalog.globalZeitstrahl = [ev(41, 'Hochzeit')];
  c.dropGoneEventEdit();
  assert.equal(c.eventEditId, null);
  assert.equal(c.messages.length, 1);
});

test('zwei gleich lautende Ereignisse: das Formular hängt sich nicht an ein fremdes', () => {
  const c = card();
  c.startEventEdit(ev(1, 'Umzug', 1985));
  catalog.globalZeitstrahl = [ev(40, 'Umzug', 1990), ev(41, 'Umzug', 1995)];
  c.dropGoneEventEdit();
  assert.equal(c.eventEditId, null);
  assert.equal(c.messages.length, 1);
});

test('gleich lautendes Ereignis, das schon vorher daneben stand: kein Umzug dorthin', () => {
  const c = card();
  catalog.globalZeitstrahl = [ev(1, 'Umzug', 1985), ev(2, 'Umzug', 1990)];
  c.startEventEdit(catalog.globalZeitstrahl[0]);
  catalog.globalZeitstrahl = [ev(2, 'Umzug', 1990)];
  c.dropGoneEventEdit();
  assert.equal(c.eventEditId, null);
});
