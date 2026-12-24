// Belegzitat-Verifikation (lib/quote-verify.js).
//
// Zwei Fehlerrichtungen, beide teuer:
//   · zu streng → echte Zitate fallen wegen Anführungszeichen- oder
//     Whitespace-Varianten heraus, die Bewertung verliert ihre Belege;
//   · zu lax → ein halluziniertes Zitat bleibt stehen, und weil es (anders als
//     ein Lektorats-Finding) kein Sprungziel hat, fällt das nie auf.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const {
  quoteFoundIn, verifyZitate, applyQuoteVerification, belegHaystack, normalizeForQuoteMatch,
} = require(path.resolve(__dirname, '..', '..', 'lib', 'quote-verify.js'));

const norm = normalizeForQuoteMatch;
const TEXT = 'Der Nebel lag über dem Fluss.\nSie sagte: «Ich gehe jetzt» – und ging.';

test('wörtliches Zitat wird gefunden', () => {
  assert.ok(quoteFoundIn('Der Nebel lag über dem Fluss.', norm(TEXT)));
  assert.ok(quoteFoundIn('lag über dem Fluss', norm(TEXT)));
});

test('Anführungszeichen- und Strichvarianten sind kein Grund zu verwerfen', () => {
  assert.ok(quoteFoundIn('Sie sagte: "Ich gehe jetzt" - und ging.', norm(TEXT)));
  assert.ok(quoteFoundIn('Sie sagte: „Ich gehe jetzt“ — und ging.', norm(TEXT)));
});

test('Whitespace-Varianten und Zeilenumbrüche werden geglättet', () => {
  assert.ok(quoteFoundIn('Fluss.   Sie sagte', norm(TEXT)));
  assert.ok(quoteFoundIn('Der Nebel lag', norm(TEXT)));
});

test('Gross-/Kleinschreibung am Zitatanfang blockiert nicht', () => {
  assert.ok(quoteFoundIn('der Nebel lag', norm(TEXT)));
});

test('Auslassungen sind Platzhalter, aber die Reihenfolge zählt', () => {
  assert.ok(quoteFoundIn('Der Nebel … und ging.', norm(TEXT)));
  assert.ok(quoteFoundIn('Der Nebel ... und ging.', norm(TEXT)));
  // Rückwärts zusammengesetzt ist kein Zitat, sondern eine Montage.
  assert.ok(!quoteFoundIn('und ging … Der Nebel', norm(TEXT)));
});

test('erfundene Zitate fallen durch', () => {
  assert.ok(!quoteFoundIn('Der Nebel lag über dem Meer.', norm(TEXT)));
  assert.ok(!quoteFoundIn('Sie schwieg und blieb.', norm(TEXT)));
  assert.ok(!quoteFoundIn('', norm(TEXT)));
});

test('verifyZitate trennt gefundene von erfundenen', () => {
  const list = [
    { kind: 'staerke', zitat: 'Der Nebel lag über dem Fluss.', kommentar: 'a' },
    { kind: 'schwaeche', zitat: 'Nie gesagter Satz.', kommentar: 'b' },
  ];
  const { kept, dropped } = verifyZitate(list, TEXT);
  assert.equal(kept.length, 1);
  assert.equal(dropped.length, 1);
  assert.equal(kept[0].zitat, 'Der Nebel lag über dem Fluss.');
});

test('leere und fehlende Listen bleiben unangetastet', () => {
  assert.deepEqual(verifyZitate([], TEXT), { kept: [], dropped: [] });
  assert.deepEqual(verifyZitate(undefined, TEXT).kept, []);
  // Ohne Heuhaufen (leerer Text) wird NICHT alles verworfen – lieber die
  // ungeprüfte Liste als ein stiller Totalverlust wegen eines Bugs weiter oben.
  const list = [{ zitat: 'X' }];
  assert.deepEqual(verifyZitate(list, '').kept, list);
});

test('applyQuoteVerification schreibt in-place und meldet die Zahl', () => {
  const review = {
    gesamtnote: 4.5,
    beispielzitate: [
      { zitat: 'Der Nebel lag über dem Fluss.' },
      { zitat: 'Frei erfunden.' },
    ],
  };
  assert.equal(applyQuoteVerification(review, TEXT), 1);
  assert.equal(review.beispielzitate.length, 1);
  // Anderes Feld (Kapitelanalyse) ebenso.
  const ca = { zitate: [{ zitat: 'Frei erfunden.' }] };
  assert.equal(applyQuoteVerification(ca, TEXT, 'zitate'), 1);
  assert.equal(ca.zitate.length, 0);
  // Kein Zitatfeld → kein Absturz.
  assert.equal(applyQuoteVerification({}, TEXT), 0);
  assert.equal(applyQuoteVerification(null, TEXT), 0);
});

test('belegHaystack sammelt die Zitate der Teil-Analysen', () => {
  const analyses = [
    { zitate: [{ zitat: 'Erstes Zitat.' }, { zitat: 'Zweites Zitat.' }] },
    { zitate: [] },
    {},
  ];
  const hay = belegHaystack(analyses);
  assert.ok(quoteFoundIn('Erstes Zitat.', norm(hay)));
  assert.ok(quoteFoundIn('Zweites Zitat.', norm(hay)));
  // Im Multi-Pass darf die Synthese NUR aus diesen Zitaten zitieren.
  assert.ok(!quoteFoundIn('Der Nebel lag über dem Fluss.', norm(hay)));
});

// ── Option ignorePunctuation (nur Kontinuitäts-Belegprüfung) ────────────────────
test('ignorePunctuation: Komma/Strich/Auslassung-Varianten gelten als gefunden', () => {
  const raw = 'Er lag unter den Trümmern, und niemand kam.';
  const loose = normalizeForQuoteMatch(raw, { ignorePunctuation: true });
  assert.ok(quoteFoundIn('Trümmern und niemand kam', loose, { ignorePunctuation: true }));
  assert.ok(quoteFoundIn('Trümmern – und niemand kam', loose, { ignorePunctuation: true }));
  assert.ok(quoteFoundIn('«Trümmern … und niemand kam»', loose, { ignorePunctuation: true }));
  assert.ok(!quoteFoundIn('Trümmern und alle kamen', loose, { ignorePunctuation: true }));
});

test('ohne Option bleibt der Abgleich streng (Bewertung, Ideen-Chat)', () => {
  const raw = 'Er lag unter den Trümmern, und niemand kam.';
  assert.ok(!quoteFoundIn('Trümmern und niemand kam', norm(raw)));
  assert.equal(norm(raw), 'er lag unter den trümmern, und niemand kam.');
});

test('strict: kurze Fragmente und viele Auslassungen belegen nichts', () => {
  const hay = normalizeForQuoteMatch('Anna stand am Fenster. ' + 'Viel Text dazwischen. '.repeat(80) + 'Der Brief lag auf dem Tisch. ' + 'Noch mehr. '.repeat(80) + 'Sie verbrennt ihn nicht.');
  assert.equal(quoteFoundIn('Anna … Brief … verbrennt', hay), true, 'ohne strict: Treffer');
  assert.equal(quoteFoundIn('Anna … Brief … verbrennt', hay, { strict: true }), false);
  assert.equal(quoteFoundIn('und', normalizeForQuoteMatch('Er kam und ging.'), { strict: true }), false);
  assert.equal(quoteFoundIn('Der Brief lag auf dem Tisch.', hay, { strict: true }), true);
});

test('strict: Teile müssen an einer Stelle stehen — auch wenn der erste Teil früher schon vorkommt', () => {
  const hay = normalizeForQuoteMatch('Der Brief lag dort. ' + 'x '.repeat(600) + 'Der Brief lag auf dem Tisch, und Anna nahm ihn nicht an sich.');
  assert.equal(quoteFoundIn('Der Brief lag … Anna nahm ihn nicht', hay, { strict: true }), true);
  const far = normalizeForQuoteMatch('Der Brief lag dort. ' + 'x '.repeat(600) + 'Anna nahm ihn nicht an sich.');
  assert.equal(quoteFoundIn('Der Brief lag … Anna nahm ihn nicht', far, { strict: true }), false);
});

test('Leerraum vor Satzzeichen ist Extraktions-Artefakt: «nein .» = «nein.»', () => {
  const hay = normalizeForQuoteMatch('Sie sagte nein. Dann ging sie (leise) hinaus.');
  assert.equal(quoteFoundIn('Sie sagte nein . Dann ging sie ( leise ) hinaus', hay), true);
});

test('tolerantLiteralSource: Strich-Folge wird eine Klasse — kein Backtracking über Leerraum, gleiche Toleranz', async () => {
  const { tolerantLiteralSource } = await import('../../lib/quote-verify.js').then(m => m.default || m);
  const src = tolerantLiteralSource('a ' + '-'.repeat(12) + ' x');
  assert.ok(!src.includes('\\s*\\s*'), `keine nebeneinanderliegenden \\s* (${src})`);
  const t0 = Date.now();
  new RegExp(src, 'gi').test('a' + ' '.repeat(300) + 'y');
  assert.ok(Date.now() - t0 < 200, 'ein Leerraum-Lauf ohne Treffer bleibt billig');
  const re = (p) => new RegExp(tolerantLiteralSource(p), 'i');
  assert.ok(re('a --- b').test('a—b'));
  assert.ok(re('a - - b').test('a - - b'));
  assert.ok(re('Ja - nein').test('Ja – nein'));
  assert.ok(re('E-Mail').test('E – Mail'));
});

// ── Wörtliche Suche über Inline-Tag-Grenzen (search_passages, quote_passage) ──
// htmlToPlainText macht jede Tag-Grenze zum Leerzeichen: «<em>Haus</em>tür» steht
// im Suchtext als «Haus tür». Ein Treffer darf dieses Leerzeichen überspringen —
// aber NUR an einer echten Inline-Tag-Grenze, nie an einem getippten Leerzeichen.
const { literalMatches } = require(path.resolve(__dirname, '..', '..', 'lib', 'quote-verify.js'));
const { htmlToPlainText, inlineGapOffsets } = require(path.resolve(__dirname, '..', '..', 'lib', 'html-text.js'));
const _lm = (pattern, html) => [...literalMatches(pattern, htmlToPlainText(html), html)].map(m => m.text);

test('literalMatches: Wort über eine Inline-Tag-Grenze, Offsets im Plain-Text', () => {
  const html = '<p>Die <em>Haus</em>tür klemmt, die Haustür auch.</p>';
  const text = htmlToPlainText(html);
  const ms = [...literalMatches('Haustür', text, html)];
  assert.deepEqual(ms.map(m => m.text), ['Haus tür', 'Haustür']);
  assert.equal(text.slice(ms[0].index, ms[0].index + ms[0].length), 'Haus tür');
});

test('literalMatches: getipptes Leerzeichen ist keine Lücke', () => {
  assert.deepEqual(_lm('derart', '<p>Von der Art her.</p>'), []);
  assert.deepEqual(_lm('derart', '<p>Von <b>der</b> Art her.</p>'), [], 'Tag neben getipptem Leerzeichen');
  assert.deepEqual(_lm('derart', '<p>Es war derart laut.</p>'), ['derart']);
});

test('literalMatches: Absatzgrenze und hochgestellte Ziffer sind keine Lücke', () => {
  assert.deepEqual(_lm('EndeAnfang', '<p>Ende</p><p>Anfang</p>'), []);
  assert.deepEqual(_lm('Wort1', '<p>Wort<sup>1</sup> hier</p>'), []);
});

test('literalMatches: Toleranz der Zitat-Prüfung bleibt (Leerraum vor Satzzeichen, Anführung)', () => {
  assert.deepEqual(_lm('da?', '<p>Bist du <i>da</i>?</p>'), ['da ?']);
  assert.deepEqual(_lm('»Ja«', '<p>Sie sagte «Ja».</p>'), ['«Ja»']);
});

test('inlineGapOffsets: Lücken nur zwischen Wortzeichen an Inline-Tags', () => {
  const html = '<p><strong>Wo</strong>rt und <a href="#">Link</a>, <em>x</em> y</p>';
  const text = htmlToPlainText(html);
  assert.equal(text, 'Wo rt und Link , x y');
  assert.deepEqual([...inlineGapOffsets(html)], [2]);
});
