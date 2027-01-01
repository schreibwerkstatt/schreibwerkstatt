// Abschnitts-Chat: gerade Anführungszeichen im Prompt-Text auf den Stil des Buchs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { countInText } from '../../public/js/utils/text-match.js';

const require = createRequire(import.meta.url);
const { quoteUnifier } = require('../../routes/jobs/chat/page-chat-quotes.js');
const CH = { language: 'de', region: 'CH' };
const unify = async (text, opts = CH) => (await quoteUnifier(text, opts))(text);

test('gerade werden zum Stil der Buch-Region, Länge bleibt', async () => {
  assert.equal(await unify('"Ja", sagte er. ("Nein")'), '«Ja», sagte er. («Nein»)');
  assert.equal(await unify('"Ja."', { language: 'de', region: 'DE' }), '„Ja.“');
});

test('der Stil, den der Abschnitt durchhält, geht vor', async () => {
  assert.equal(await unify('„Eins“, „zwei“, „drei“, „vier“. "Fünf"'), '„Eins“, „zwei“, „drei“, „vier“. „Fünf“');
});

test('Zitat im Zitat, Zollzeichen und einzelnes Zeichen bleiben', async () => {
  for (const t of ['«Er sagte "nein" und ging.»', 'Ein 17" Bildschirm.', 'Ohne Zeichen.']) assert.equal(await unify(t), t);
});

test('Absatzgrenze setzt zurück', async () => {
  assert.equal(await unify('"Offen\n"Ja."'), '«Offen\n«Ja.»');
});

test('Französisch (Abstand im Zeichen) bleibt unverändert', async () => {
  assert.equal(await unify('"Oui."', { language: 'fr', region: 'FR' }), '"Oui."');
});

test('ein original aus dem Prompt-Text findet seine Stelle im Rohtext', async () => {
  const roh = 'Er rief: "Komm her!" Dann schwieg er.';
  assert.equal(countInText(roh, (await unify(roh)).slice(4, 21)), 1);
});

test('linear auf langer Folge', async () => {
  const t0 = performance.now();
  await unify('"'.repeat(100_000));
  assert.ok(performance.now() - t0 < 300);
});
