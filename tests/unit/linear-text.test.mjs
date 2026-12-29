// Textfunktionen, die auf Speichern, Sync, Import oder Export mit fremdem Inhalt
// laufen, dürfen an KEINER Eingabe quadratisch werden: der Server ist ein Prozess
// für alle (lib/CLAUDE.md «Server nie blockieren»). Je Fall 200 000 Zeichen einer
// Eingabe, an der ein überlappender Regex-Lauf von jedem Zeichen aus neu beginnt.
// Die Schranke ist grosszügig (geteilte CI-Maschine): linear sind es Millisekunden,
// quadratisch viele Sekunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

process.env.DB_PATH ||= ':memory:';
const require = createRequire(import.meta.url);
const { createLemmatizer } = await import('../../public/js/shared/lemma.js');

const N = 200_000;
const LIMIT_MS = 700;
// Rechenzeit statt Wanduhr, wo sie kleiner ist: eine ausgelastete Maschine lässt
// den Prozess warten, ohne dass er rechnet.
function costMs(run) {
  const cpu = process.cpuUsage();
  const t = performance.now();
  run();
  const wall = performance.now() - t;
  const { user, system } = process.cpuUsage(cpu);
  return Math.min(wall, (user + system) / 1000);
}
const rep = (s, n = N) => s.repeat(Math.ceil(n / s.length)).slice(0, n);

const { stripActiveContent, cleanPageHtml } = require('../../lib/html-clean');
const text = require('../../lib/html-text');
const quote = require('../../lib/quote-verify');
const { parseDatum } = (() => {
  const m = require('../../lib/datum-parse');
  return { parseDatum: m.parseDatum || Object.values(m).find(f => typeof f === 'function') };
})();
const tok = require('../../lib/lexicon/tokenize');
const { findDialogRanges } = require('../../lib/page-index');
const { checkDialogformat } = require('../../lib/dialogformat-rules');
const { stripTableBlocks, htmlToPlainText } = text;

const CASES = [
  ['stripActiveContent: on…', () => stripActiveContent('<p><a ' + rep('on') + '>x</a></p>')],
  ['htmlToPlainText: <', () => htmlToPlainText(rep('<'))],
  ['htmlToPlainText: <pre class=', () => htmlToPlainText(rep('<pre class='))],
  ['htmlToPlainText: <pre class="mermaid">', () => htmlToPlainText(rep('<pre class="mermaid">'))],
  ['htmlToPlainText: <pre mermaid class', () => htmlToPlainText('<pre ' + rep('class="mermaid ') + '></pre>')],
  ['stripTableBlocks: <table>', () => stripTableBlocks(rep('<table>'))],
  ['stripTableBlocks: <table', () => stripTableBlocks(rep('<table '))],
  ['summarizeTableBlocks: <tr>', () => text.summarizeTableBlocks('<table>' + rep('<tr>') + '</table>')],
  ['summarizeTableBlocks: <th>', () => text.summarizeTableBlocks('<table><tr>' + rep('<th>') + '</tr></table>')],
  ['stripTagsKeepPunctuation: <', () => text.stripTagsKeepPunctuation(rep('<'))],
  ['stripTagsKeepPunctuation: Tag-Lauf', () => text.stripTagsKeepPunctuation(rep('<b>'))],
  ['replaceMsgThreads: offene Verläufe', () => text.replaceMsgThreads(rep('<div class="msg-thread">'), () => '')],
  ['replaceMsgThreads: <div', () => text.replaceMsgThreads(rep('<div class="'), () => '')],
  ['msgThreadLines: <p>', () => text.msgThreadLines('<div class="msg-thread">' + rep('<p>') + '</div>')],
  ['htmlToPlainTextWithMsgRanges: <', () => text.htmlToPlainTextWithMsgRanges(rep('<'))],
  ['htmlToPlainTextWithMsgRanges: <p', () => text.htmlToPlainTextWithMsgRanges(rep('<p '))],
  ['htmlToBlockLines: <', () => text.htmlToBlockLines(rep('<'))],
  ['normalizeForQuoteMatch: Leerraum', () => quote.normalizeForQuoteMatch('x' + rep(' ') + 'x')],
  ['normalizeForQuoteMatch: Klammer', () => quote.normalizeForQuoteMatch('[' + rep(' ') + 'x')],
  ['quoteFoundIn: Satzzeichen', () => quote.quoteFoundIn('x' + rep(';:') + 'x', 'abc')],
  ['parseDatum: Leerraum', () => parseDatum('x' + rep(' ') + 'x')],
  ['tokenize: ein Wort', () => tok.tokenizeSegments ? tok.tokenizeSegments(rep('a')) : tok.tokenize(rep('a'))],
  ['tokenize: on', () => tok.tokenizeSegments ? tok.tokenizeSegments(rep('on')) : tok.tokenize(rep('on'))],
  ['checkDialogformat de: ein Wort', () => checkDialogformat(rep('a'), 'de')],
  ['checkDialogformat de: Anführung', () => checkDialogformat('sagte, „A' + rep('sagte, „A'), 'de')],
  ...['«', '»', '„', '“', '”', '"', '‹', '‚', '‘', '’', ' ‘a.', '«a»', '„a"', 'sagte:', '\n– a'].map(s =>
    [`findDialogRanges: ${JSON.stringify(s)}`, () => findDialogRanges(rep(s) + rep('a'))]),
  ['checkDialogformat en: ein Wort', () => checkDialogformat(rep('a'), 'en')],
];

for (const [name, run] of CASES) {
  test(`linear: ${name}`, () => {
    const ms = costMs(run);
    assert.ok(ms < LIMIT_MS, `${Math.round(ms)} ms für ${N} Zeichen (Schranke ${LIMIT_MS} ms)`);
  });
}

// Jedes geschützte Leerzeichen wird im Parser ein eigener Knoten (rund 10 µs): linear,
// aber teuer. Im Betrieb rechnet das der Worker (lib/clean-page-body.js#isDense).
const PARSER_LIMIT_MS = 4000;
test('linear: cleanPageHtml mit geschützten Leerzeichen', () => {
  for (const html of ['<p>' + rep(' ', 100_000) + 'x</p>', '<p>x' + rep(' ', 100_000) + 'x</p>']) {
    const ms = costMs(() => cleanPageHtml(html));
    assert.ok(ms < PARSER_LIMIT_MS, `${Math.round(ms)} ms`);
  }
});

test('teures Markup geht in den Worker, ein normaler Abschnitt nicht', () => {
  const { isDense } = require('../../lib/clean-page-body');
  for (const s of ['\u00a0', '&nbsp;', '<b>x</b>']) assert.equal(isDense(`<p>${s.repeat(5000)}</p>`), true, s);
  assert.equal(isDense(rep('a')), true);
  assert.equal(isDense('<p>Ein gewöhnlicher Absatz mit etwas Text darin.</p>'.repeat(600)), false);
});

// Speicher, nicht nur Zeit: die Zusammensetzungs-Suche schlug jedes Wortende nach
// und merkte es sich — 80 000 Zeichen ohne Leerzeichen belegten 3,7 GB.
test('Grundformen: ein überlanges «Wort» wird nicht in seine Wortenden zerlegt', () => {
  let calls = 0;
  let chars = 0;
  const lem = createLemmatizer((f) => { calls++; chars += f.length; return []; });
  const r = lem.candidates('a'.repeat(20_000), null);
  assert.equal(r.how, 'unknown');
  assert.ok(calls < 100, `${calls} Nachschläge`);
  assert.ok(chars < 200_000, `${chars} Zeichen nachgeschlagen`);
});

test('Grundformen: normale Zusammensetzungen weiter gefunden, auch lange', () => {
  const lem = createLemmatizer((f) => (f === 'Gesetz' ? [{ lemma: 'Gesetz', tag: 'SUB:NOM' }] : []));
  const w = 'rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz';
  assert.equal(lem.candidates(w, 'cap').how, 'compound');
});
