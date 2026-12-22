// Buch-Stil statt Region: der Anführungszeichen-Normalisierer übernimmt den
// Stil, den der Text selbst durchhält („…“, «…» oder »…«), und fällt nur ohne
// klare Mehrheit auf den Stil der Buch-Region zurück. Betrifft jede Stelle, die
// normalisiert: Lektorat-Übernahme (Leseansicht + Live-Editor), Abschnitts-Chat,
// Notebook-Slash/Bubble («Anführungszeichen vereinheitlichen»).

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

const { window } = parseHTML('<!doctype html><html><body></body></html>');
globalThis.window = window;
globalThis.document = window.document;
globalThis.Node = window.Node;
globalThis.NodeFilter = window.NodeFilter;
globalThis.HTMLElement = window.HTMLElement;

const { STYLES, detectQuoteStyle, normalizeQuotesInHtml } = await import('../../public/js/editor/shared/quote-normalize.js');

test('erkennt den Stil, den der Text durchhält', () => {
  assert.equal(detectQuoteStyle('»Komm«, sagte sie.\n»Ja«, sagte er.', STYLES['de-DE']).ldquo, '»');
  assert.equal(detectQuoteStyle('„Komm“, sagte sie.\n„Ja“, sagte er.', STYLES['de-CH']).ldquo, '„');
  assert.equal(detectQuoteStyle('«Komm», sagte sie.\n«Ja», sagte er.', STYLES['de-DE']).ldquo, '«');
});

test('ohne klare Mehrheit: Stil der Region', () => {
  assert.equal(detectQuoteStyle('Er sagte nichts.', STYLES['de-CH']), STYLES['de-CH']);
  assert.equal(detectQuoteStyle('„Komm“, sagte sie.', STYLES['de-CH']), STYLES['de-CH'], 'ein einzelnes Zitat ist keine Mehrheit');
  assert.equal(detectQuoteStyle('„A“ „B“ «C» «D»', STYLES['de-CH']), STYLES['de-CH'], 'Patt');
  assert.equal(detectQuoteStyle('"A" "B" "C"', STYLES['de-DE']), STYLES['de-DE'], 'gerade Quotes zählen nicht');
});

test('Regionsvariante bleibt erhalten, wenn die Familie passt', () => {
  assert.equal(detectQuoteStyle('«A» und «B»', STYLES['de-LI']), STYLES['de-LI']);
  assert.equal(detectQuoteStyle('„A“ und „B“', STYLES['de-AT']), STYLES['de-AT']);
});

test('Schliesser am Absatzende zählt nicht als Öffner des nächsten Absatzes', () => {
  // «…» über Absätze: «Komm.» + «Ja.» — das » am Absatzende ist kein »-Öffner.
  assert.equal(detectQuoteStyle('«Komm.»\nSie ging.\n«Ja.»\nEr blieb.', STYLES['de-DE']).ldquo, '«');
});

test('andere Sprachen: kein Umschalten', () => {
  assert.equal(detectQuoteStyle('»A« »B« »C«', STYLES['en-GB']), STYLES['en-GB']);
  assert.equal(detectQuoteStyle('„A“ „B“', STYLES.fr), STYLES.fr);
});

test('Übernahme normalisiert auf den Buch-Stil, nicht auf die Region', () => {
  // de-DE-Buch mit »…«: das gerade "Ja" der KI-Korrektur wird zu »Ja«, der Rest bleibt.
  const html = '<p>»Komm her«, sagte sie.</p><p>»Ich weiss nicht«, murmelte er, »vielleicht.«</p><p>"Ja", sagte sie.</p>';
  assert.equal(
    normalizeQuotesInHtml(html, STYLES['de-DE']),
    '<p>»Komm her«, sagte sie.</p><p>»Ich weiss nicht«, murmelte er, »vielleicht.«</p><p>»Ja«, sagte sie.</p>',
  );
  // de-CH-Buch, das durchgehend „…“ schreibt, bleibt bei „…“.
  const ch = '<p>„Komm“, sagte sie.</p><p>„Gut“, sagte er.</p>';
  assert.equal(normalizeQuotesInHtml(ch, STYLES['de-CH']), ch);
});

test('Zitat im Zitat folgt dem erkannten Stil', () => {
  const html = '<p>»Er sagte ›nein‹«, rief sie.</p><p>»Gut«, sagte er.</p>';
  assert.equal(normalizeQuotesInHtml(html, STYLES['de-CH']), html);
});
