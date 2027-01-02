'use strict';
// Namens-Karte der Komplettanalyse: Suchregel und wer bei doppelten Namen gewinnt.
const test = require('node:test');
const assert = require('node:assert/strict');
const { NamensKarte, hoechsteNummer } = require('../../routes/jobs/komplett/namens-karte');

test('finde: genaue Schreibweise vor der ohne Gross/Klein', () => {
  const k = new NamensKarte();
  k.ergaenze('Rose', 'fig_1');
  k.ergaenze('rose', 'fig_2');
  assert.equal(k.finde('Rose'), 'fig_1');
  assert.equal(k.finde('rose'), 'fig_2');
  assert.equal(k.finde('ROSE'), 'fig_1', 'ohne Gross/Klein gilt der erste Eintrag');
});

test('finde: unbekannt, leer oder kein Text → null, auch bei Namen von Objekt-Eigenschaften', () => {
  const k = new NamensKarte();
  for (const n of ['Niemand', '', null, undefined, { name: 'x' }, 'constructor', '__proto__']) assert.equal(k.finde(n), null);
});

test('setze: der spätere Eintrag gewinnt; ergaenze: der frühere bleibt', () => {
  const k = new NamensKarte();
  k.setze('Bahnhof', 'ort_1');
  k.setze('Bahnhof', 'ort_2');
  k.ergaenze('Bahnhof', 'ort_3');
  assert.equal(k.finde('Bahnhof'), 'ort_2');
  assert.equal(k.finde('bahnhof'), 'ort_2');
});

test('ergaenzeVariante: nur ohne Gross/Klein auffindbar, meldet einen vergebenen Namen, steht nicht in eintraege', () => {
  const k = new NamensKarte();
  k.setze('Anna Weber', 'fig_1');
  assert.equal(k.ergaenzeVariante('Annchen', 'fig_1'), true);
  assert.equal(k.ergaenzeVariante('ANNA WEBER', 'fig_9'), false);
  assert.equal(k.finde('annchen'), 'fig_1');
  assert.equal(k.finde('Anna Weber'), 'fig_1');
  assert.deepEqual([...k.eintraege()], [['Anna Weber', 'fig_1']]);
});

test('hoechsteNummer: nur Lauf-IDs des Präfixes zählen', () => {
  assert.equal(hoechsteNummer([{ id: 'fig_2' }, { id: 'fig_10' }, { id: 'ort_99' }, { id: 'fig_x' }, {}, null], 'fig'), 10);
  assert.equal(hoechsteNummer(null, 'ort'), 0);
});

test('finde: Schreibvariante (ß/ss, zerlegter Umlaut) trifft, die genaue Schreibweise geht vor', () => {
  const k = new NamensKarte();
  k.setze('Strauss', 'fig_1');
  k.setze('Jörg', 'fig_2');
  assert.equal(k.finde('Strauß'), 'fig_1');
  assert.equal(k.finde('Jörg'.normalize('NFD')), 'fig_2');
  k.setze('Strauß', 'fig_3');
  assert.equal(k.finde('Strauss'), 'fig_1');
  assert.equal(k.finde('Strauß'), 'fig_3');
});
