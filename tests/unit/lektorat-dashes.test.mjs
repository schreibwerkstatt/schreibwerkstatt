// Gedankenstriche: Regel (shared/dash-rule.js), DOM-Seite, Übernahme-Pfad,
// Fundstellen-Faltung und der Server-Filter, der reine Strich-Befunde auslässt.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { parseHTML } from 'linkedom';

const { window } = parseHTML('<!doctype html><html><body></body></html>');
globalThis.window = window;
globalThis.document = window.document;
globalThis.Node = window.Node;

const { resolveDashStyle, detectDashStyle, applyDashes } = await import('../../public/js/shared/dash-rule.js');
const { normalizeDashes } = await import('../../public/js/editor/shared/dash-normalize.js');
const { normalizeTypoInHtml } = await import('../../public/js/editor/shared/quote-normalize/api.js');
const { resolveQuoteStyle } = await import('../../public/js/editor/shared/quote-normalize.js');
const { countInText } = await import('../../public/js/utils/text-match.js');
const { countInHtml } = await import('../../public/js/utils/html-find.js');
const { dropDashFindings } = createRequire(import.meta.url)('../../lib/lektorat-dashes.js');

const DE = resolveDashStyle('de', 'CH');
const US = resolveDashStyle('en', 'US');
const GB = resolveDashStyle('en', 'GB');
const dom = (html, style, opts) => {
  const div = document.createElement('div');
  div.innerHTML = html;
  const n = normalizeDashes(div, style, opts);
  return [div.innerHTML, n];
};

test('Deutsch: Bindestrich mit Leerzeichen wird Halbgeviert', () => {
  assert.equal(applyDashes('eine Art Stalker - nicht der Vater', DE), 'eine Art Stalker – nicht der Vater');
  assert.equal(applyDashes('Er kam - wie immer - zu spät.', DE), 'Er kam – wie immer – zu spät.');
  assert.equal(applyDashes('mit einem «Was geht ab?» - darauf', DE), 'mit einem «Was geht ab?» – darauf');
  assert.equal(applyDashes('Wort -- Wort und Wort--Wort', DE), 'Wort – Wort und Wort – Wort');
});

test('schliessender Strich eines Einschubs, auch zwischen grossgeschriebenen Wörtern', () => {
  assert.equal(applyDashes('Sie hatte - je nach Perspektive - Glück.', DE), 'Sie hatte – je nach Perspektive – Glück.');
  assert.equal(applyDashes('Sie hatte – je nach Perspektive - Glück.', DE), 'Sie hatte – je nach Perspektive – Glück.');
  assert.equal(applyDashes('Es stand - wie immer 3 - 2.', DE), 'Es stand – wie immer 3 - 2.', 'Zahlen nie');
  assert.equal(applyDashes('Er kam - spät. Die Linie Olten - Aarau fuhr.', DE), 'Er kam – spät. Die Linie Olten - Aarau fuhr.');
});

test('lange Leerzeichen- und Strich-Läufe bleiben linear', () => {
  const t0 = performance.now();
  for (const t of [`a${' '.repeat(200000)}b`, 'ab - '.repeat(40000), '-'.repeat(200000), `a${' '.repeat(200000)}-b`]) applyDashes(t, DE);
  assert.ok(performance.now() - t0 < 2000);
});

test('kein Gedankenstrich: bleibt unberührt', () => {
  for (const t of [
    'Berufs- wie Privatleben', 'weder über- noch unterbewertet', '50-50 Grind', 'ein 3 - 2 im Final',
    'die Strecke Olten - Aarau', '- Listenpunkt', 'am Ende -', 'Zeile -\n- nächste', 'a - b', '--save', '---',
    'Zürich-Olten', 'schon – gesetzt',
  ]) assert.equal(applyDashes(t, DE), t, t);
});

test('Englisch: US Geviert ohne Leerzeichen, GB Halbgeviert', () => {
  assert.equal(applyDashes('She left - without a word.', US), 'She left—without a word.');
  assert.equal(applyDashes('She left--without a word.', US), 'She left—without a word.');
  assert.equal(applyDashes('She left - without a word.', GB), 'She left – without a word.');
  assert.equal(applyDashes('It was Paul - I knew it.', US), 'It was Paul—I knew it.', '«I» ist kein Name');
  assert.equal(applyDashes('the Boston - Chicago line', US), 'the Boston - Chicago line');
  assert.equal(applyDashes('a well-known man', US), 'a well-known man');
});

test('der Abschnitt entscheidet vor der Region', () => {
  assert.equal(detectDashStyle('one — two — three', US).text, ' — ');
  assert.equal(detectDashStyle('one—two, three—four', GB).text, '—');
  assert.equal(detectDashStyle('one – two', US).text, '—', 'ein einzelner Strich ist keine Entscheidung');
  assert.equal(detectDashStyle('1980–2020, 1990–2000', US).text, '—', 'Bis-Striche zählen nicht');
});

test('sameLength: ändert die Textlänge nie', () => {
  assert.equal(applyDashes('She left - without a word.', US, { sameLength: true }), 'She left - without a word.');
  assert.equal(applyDashes('Er ging -- weg - weit.', DE, { sameLength: true }), 'Er ging -- weg – weit.');
});

test('DOM: Code und Bilder trennen, statt beidseits Text zu verkleben', () => {
  assert.deepEqual(dom('<p>der <code>ls</code> - er zeigt</p>', DE), ['<p>der <code>ls</code> – er zeigt</p>', 1]);
  assert.deepEqual(dom('<p>She <code>ls</code> - gone</p>', US), ['<p>She <code>ls</code>—gone</p>', 1]);
  assert.equal(dom('<p>wort -<code>ls</code> dann</p>', DE)[1], 0, 'kein Leerzeichen nach dem Strich');
  assert.equal(dom('<ul><li>eins -<ul><li>zwei</li></ul> drei</li></ul>', DE)[1], 0, 'innerer Block ist Zeilengrenze');
});

test('DOM: über Inline-Tags, NBSP, je Block; Code und Nachrichten bleiben', () => {
  assert.deepEqual(dom('<p>ein <em>Wort</em> - und <b>noch</b> eins</p>', DE),
    ['<p>ein <em>Wort</em> – und <b>noch</b> eins</p>', 1]);
  assert.deepEqual(dom('<p>She <em>left </em>- <b>gone</b></p>', US), ['<p>She <em>left—</em><b>gone</b></p>', 1]);
  assert.equal(dom('<p>eins -</p><p>zwei</p>', DE)[1], 0, 'nie über Absatzgrenzen');
  assert.equal(dom('<p>eins<br>- zwei</p>', DE)[1], 0, '<br> ist Zeilengrenze');
  assert.equal(dom('<pre>x1 - y1</pre><p>so <code>aa - bb</code></p>', DE)[1], 0);
  assert.equal(dom('<div class="msg-thread"><p class="msg-in">ja - gut</p></div>', DE)[1], 0);
  assert.equal(dom('<blockquote><p>so - ja</p></blockquote>', DE)[1], 1, 'verschachtelt nur einmal');
});

test('Übernahme zieht Anführungszeichen und Gedankenstriche', () => {
  const typo = { quote: resolveQuoteStyle('de', 'CH'), dash: DE };
  assert.equal(normalizeTypoInHtml('<p>"Ja", sagte er - endlich.</p>', typo), '<p>«Ja», sagte er – endlich.</p>');
  assert.equal(normalizeTypoInHtml('<p>x</p>', null), '<p>x</p>');
});

test('offene Befunde finden ihre Stelle nach der Übernahme', () => {
  assert.equal(countInText('da schiessend – leider bloss', 'schiessend - leider'), 1);
  assert.equal(countInHtml('<p>da schiessend – leider bloss</p>', 'schiessend - leider'), 1);
});

test('Server: nur Befunde, die das Übernehmen selbst erledigt, entfallen', () => {
  const f = (original, korrektur) => ({ typ: 'grammatik', original, korrektur });
  const strich = f('Stalker - nicht', 'Stalker – nicht');
  const strecke = f('Vario-Bar - Olten', 'Vario-Bar – Olten');
  const mehr = f('Stalker - nich', 'Stalker – nicht');
  const text = 'Eine Art Stalker - nicht der Vater.';
  assert.deepEqual(dropDashFindings([strich, strecke, mehr], { text, language: 'de', region: 'CH' }),
    { fehler: [strecke, mehr], dropped: 1 });
  const us = f('left - without', 'left—without');
  assert.equal(dropDashFindings([us], { text: 'She left - without.', language: 'en', region: 'US' }).dropped, 0,
    'US ändert die Länge, das Übernehmen lässt es stehen');
});

test('Bis-Strich öffnet keinen Einschub: die Strecke danach bleibt stehen', () => {
  for (const t of [
    'Von 1914–1918 fuhr die Bahn Olten - Aarau nie.',
    'Die Linie Zürich–Bern und die Linie Olten - Aarau fuhren.',
    'Von 1914—1918 fuhr die Bahn Olten - Aarau nie.',
  ]) assert.equal(applyDashes(t, DE), t, t);
  assert.equal(applyDashes('Sie hatte—je nach Perspektive - Glück.', US), 'Sie hatte—je nach Perspektive—Glück.',
    'Geviert zwischen Wörtern öffnet weiterhin');
});
