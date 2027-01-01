// Zitat im Abschnittstext wiederfinden (public/js/shared/text-search/quotes.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { quoteIndex, locateQuote, quotedPart } from '../../public/js/shared/text-search/quotes.js';

const TEXT = 'Am Morgen nahm sie die Zahnradbahn.\n„Komm“, sagte Tom – und lach­te. Der Berg war weiss.';
const find = (q, text = TEXT) => {
  const hit = locateQuote(quoteIndex(text), q);
  return hit && text.slice(hit.start, hit.end);
};

test('findet das Zitat trotz anderer Zeichen, Umbrüche und weicher Trennung', () => {
  assert.equal(find('nahm sie die Zahnradbahn'), 'nahm sie die Zahnradbahn');
  assert.equal(find('«Komm», sagte Tom und lachte.'), 'Komm“, sagte Tom – und lach­te');
  assert.equal(find('DIE ZAHNRADBAHN. Komm'), 'die Zahnradbahn.\n„Komm');
});

test('Auslassung: Teile einzeln und in dieser Reihenfolge', () => {
  assert.equal(find('Am Morgen … die Zahnradbahn'), 'Am Morgen nahm sie die Zahnradbahn');
  assert.equal(find('Am Morgen [...] sagte Tom'), 'Am Morgen nahm sie die Zahnradbahn.\n„Komm“, sagte Tom');
  assert.equal(find('sagte Tom … Am Morgen'), null);
});

test('ein geändertes Wort heisst nicht gefunden, auch wenn der Rest stimmt', () => {
  assert.equal(find('nahm sie die Seilbahn'), null);
  assert.equal(find('Zahnrad'), null, 'nur ganze Wörter');
  assert.equal(find('sie'), null, 'zu kurz');
  assert.equal(find(''), null);
  assert.equal(locateQuote(quoteIndex(''), 'Am Morgen'), null);
});

test('quotedPart: das längste Zitat, innere Anführung bleibt drin', () => {
  assert.equal(quotedPart('Kapitel 3: «Sie ging.»'), 'Sie ging.');
  assert.equal(quotedPart('Kap. «Nacht», «Sie ging „fort“ und kam nie.»'), 'Sie ging „fort“ und kam nie.');
  assert.equal(quotedPart('Kapitel 3: „Er blieb.“'), 'Er blieb.');
  assert.equal(quotedPart('Juli 2000'), '');
});
