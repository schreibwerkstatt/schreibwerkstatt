// Korrektur-Prüfung der Lektorat-Eval (eval/lektorat/korrektur-check.mjs):
// bewertet einen Vorschlag am Ergebnis der echten Übernahme — Ersetzungs-Kern
// plus Anführungszeichen auf den Buch-Stil —, nicht am Wortlaut des Vorschlags.

import test from 'node:test';
import assert from 'node:assert/strict';

const { applyFinding, korrekturOk } = await import('../../eval/lektorat/korrektur-check.mjs');

test('richtiger Vorschlag: Inquit-Komma steht danach nach dem Anführungszeichen', () => {
  const text = '«Hier,» sage ich und reiche ihr den Becher.';
  const r = korrekturOk(text, { original: 'Hier,» sage', korrektur: 'Hier», sage' }, '«Hier», sage ich', 'de-CH');
  assert.ok(r.ok, r.result);
});

test('falscher Vorschlag: Komma bleibt vor dem Anführungszeichen → nicht ok', () => {
  const text = '„Ja“ sagte er.';
  const r = korrekturOk(text, { original: '„Ja“ sagte', korrektur: '„Ja,“ sagte' }, '„Ja“, sagte er.', 'de-DE');
  assert.equal(r.ok, false);
});

test('KI schreibt gerade Anführungszeichen: die Übernahme setzt den Buch-Stil', () => {
  // Abschnitt hält »…« durch (de-DE-Region): "Gut" wird zu »Gut«, nicht zu „Gut“.
  const text = '»Komm her«, sagte sie.\n\n»Ja«, sagte er. "Gut" meinte sie.';
  const r = korrekturOk(text, { original: '"Gut" meinte', korrektur: '"Gut", meinte' }, '»Gut«, meinte sie', 'de-DE');
  assert.ok(r.ok, r.result);
});

test('Stelle nicht im Text: keine Übernahme', () => {
  assert.equal(applyFinding('Er ging.', { original: 'sie lief', korrektur: 'sie rannte' }), null);
});

test('Absätze bleiben getrennt, Rest des Texts unverändert', () => {
  const text = 'Sie wusste dass er kam.\n\nEr kam.';
  assert.equal(applyFinding(text, { original: 'wusste dass', korrektur: 'wusste, dass' }), 'Sie wusste, dass er kam.\n\nEr kam.');
});
