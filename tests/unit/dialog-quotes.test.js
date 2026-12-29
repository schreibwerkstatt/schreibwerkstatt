'use strict';
// Rede in Anführungszeichen: eine Regel für Stil-Metriken und Finetune-Export.
const test = require('node:test');
const assert = require('node:assert/strict');
const { quoteSpans } = require('../../lib/dialog-quotes');
const { findDialogRanges } = require('../../lib/page-index');
const { extractDialogs } = require('../../routes/jobs/finetune-export/lib/text');

test('quoteSpans: alle Schreibweisen, Inhalt getrimmt', () => {
  const text = '«Ja.» »Nein.« „Gut.“ “Fine.” "Okay." ‹Bon.› ‚Na.‘ ‘Well,’ she said.';
  assert.deepEqual(quoteSpans(text).map(q => q.quote), ['Ja.', 'Nein.', 'Gut.', 'Fine.', 'Okay.', 'Bon.', 'Na.', 'Well,']);
});

test('quoteSpans: ein unpaariges Zeichen am Absatzende macht den Folgeabsatz nicht zur Rede', () => {
  const text = 'Sie rief «Warte\nEr ging. Dann «Ja.»';
  assert.deepEqual(quoteSpans(text).map(q => q.quote), ['Ja.']);
});

test('quoteSpans: frühester Treffer gewinnt — »A« öffnet kein falsches «…»', () => {
  const text = '»Komm«, sagte sie, »jetzt.«';
  assert.deepEqual(quoteSpans(text).map(q => q.quote), ['Komm', 'jetzt.']);
});

test('Stil-Metriken und Finetune-Export lesen dieselben Zitate', () => {
  const text = '‘James’ hat gesagt, er kommt.’ Dann ging sie. «Wirklich jetzt?»';
  const ranges = findDialogRanges(text).map(([a, b]) => text.slice(a, b));
  assert.deepEqual(ranges, ['‘James’ hat gesagt, er kommt.’', '«Wirklich jetzt?»']);
  assert.deepEqual(extractDialogs(text).map(d => d.quote), ['James’ hat gesagt, er kommt.', 'Wirklich jetzt?']);
});

test('quoteSpans: lange Rede ganz, der Erzähltext danach wird nicht verkehrt gepaart', () => {
  const rede = 'Ich erzähle dir das jetzt von Anfang an. '.repeat(40).trim();
  for (const [a, b] of [['«', '»'], ['»', '«'], ['„', '“'], ['“', '”'], ['"', '"']]) {
    const text = `${a}${rede}${b} Die Buben kicherten. ${a}Ruhe!${b}`;
    assert.deepEqual(quoteSpans(text).map(q => q.quote), [rede, 'Ruhe!'], a + b);
  }
});

test('Abschnitt: Absatzgrenzen gelten auch für den Dialoganteil', () => {
  const { pageTextForms, computePageStyle } = require('../../lib/page-style-index');
  const dialog = (html) => computePageStyle(pageTextForms(html), { language: 'de', extraStopwords: new Set() }).dialog_chars;
  // Vergessenes Schlusszeichen: der Folgeabsatz bleibt Erzähltext.
  assert.equal(dialog('<p>Sie rief: «Warte</p><p>Er ging nach Hause. «Ja.»</p>'), '«Ja.»'.length);
  // Gedankenstrich am Absatzanfang, auch nach <br>.
  assert.equal(dialog('<p>Sie nickte.</p><p>– Ich komme.</p><p>Er ging.<br>— Gut.</p>'), 'Ich komme.'.length + 'Gut.'.length);
});

test('Browser und Server lesen dieselbe Regel', async () => {
  const shared = await import('../../public/js/shared/dialog-ranges.js');
  assert.equal(shared.quoteSpans, quoteSpans);
  assert.equal(shared.findDialogRanges, findDialogRanges);
});
