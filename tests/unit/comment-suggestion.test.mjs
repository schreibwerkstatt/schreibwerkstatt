// Änderungsvorschlag eines Reviewers übernehmen (public/js/editor/comment-suggestion.js):
//   - nur im verankerten Block, ein gleichlautender Satz anderswo bleibt
//   - genau ein Treffer im Block, sonst Abbruch (keine Wahl)
//   - Ersatz ist Klartext; eine Stelle mit Quellen-Chip blockt
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

// DOM für das Modul (template/querySelector) aus linkedom; der Entity-Decoder
// von html-find.js (textarea.innerHTML → value) bekommt einen Minimal-Stub wie
// in html-find-tolerant.test.mjs, linkedom dekodiert dort nicht.
const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': '\u00a0' };
const { document } = parseHTML('<!doctype html><html><body></body></html>');
const createElement = document.createElement.bind(document);
document.createElement = (tag) => {
  if (tag !== 'textarea') return createElement(tag);
  let v = '';
  return { set innerHTML(x) { v = ENT[x] ?? x; }, get value() { return v; } };
};
// linkedom kennt document.implementation nicht; der Browser liefert damit ein
// inertes Dokument, hier tut es ein frisch geparstes.
document.implementation ??= {
  createHTMLDocument: () => parseHTML('<!doctype html><html><body></body></html>').document,
};
globalThis.document = document;
globalThis.CSS ??= { escape: (s) => String(s).replace(/["\\]/g, '\\$&') };

const { applySuggestionToHtml, suggestionReasonKey, sortSuggestionsForApply } = await import('../../public/js/editor/comment-suggestion.js');

const PAGE = '<p data-bid="aa11">Der Hund bellt laut.</p><p data-bid="bb22">Der Hund bellt laut. Und <em>wieder</em>.</p>';

test('ersetzt nur im verankerten Block, der gleiche Satz im Nachbarblock bleibt', () => {
  const r = applySuggestionToHtml(PAGE, { bid: 'aa11', quote: 'bellt laut', replacement: 'kläfft leise' });
  assert.ok(r.html, JSON.stringify(r));
  assert.match(r.html, /<p data-bid="aa11">Der Hund kläfft leise\.<\/p>/);
  assert.match(r.html, /<p data-bid="bb22">Der Hund bellt laut\. Und <em>wieder<\/em>\.<\/p>/);
});

test('Block weg, Text geändert, mehrfach im Block → Abbruch mit Grund', () => {
  assert.deepEqual(applySuggestionToHtml(PAGE, { bid: 'zz99', quote: 'Hund', replacement: 'Katze' }), { reason: 'blockGone' });
  assert.deepEqual(applySuggestionToHtml(PAGE, { bid: 'aa11', quote: 'miaut', replacement: 'x' }), { reason: 'quoteGone' });
  const twice = '<p data-bid="cc33">ja und ja</p>';
  assert.deepEqual(applySuggestionToHtml(twice, { bid: 'cc33', quote: 'ja', replacement: 'nein' }), { reason: 'ambiguous' });
});

test('Ersatz ist Klartext, nie Markup', () => {
  const r = applySuggestionToHtml(PAGE, { bid: 'aa11', quote: 'laut', replacement: '<b>leise</b>' });
  assert.ok(r.html);
  assert.doesNotMatch(r.html, /<b>/);
  assert.match(r.html, /&lt;b&gt;leise&lt;\/b&gt;/);
});

test('Stelle über einen Quellen-Chip hinweg → blockiert', () => {
  const html = '<p data-bid="dd44">Wie <span class="cite" data-src="7">(Müller, 2020)</span> zeigt, gilt das.</p>';
  const r = applySuggestionToHtml(html, { bid: 'dd44', quote: 'Wie (Müller, 2020) zeigt', replacement: 'Laut Müller' });
  assert.ok(r.reason, 'kein Ersatz über den Chip');
});

test('suggestionReasonKey: i18n-Key je Grund', () => {
  assert.equal(suggestionReasonKey('ambiguous'), 'share.comments.suggestion.ambiguous');
  assert.equal(suggestionReasonKey(''), 'share.comments.suggestion.failed');
});

// Steht der Ersatztext schon genau einmal im Block (von Hand übernommen, oder
// der Status-PATCH nach dem Speichern scheiterte), ist das kein «Text geändert»:
// die Leiste setzt dann nur den Status.
test('schon übernommen: alte Stelle fehlt, neuer Text genau einmal im Block', () => {
  const html = '<p data-bid="aa11">Der Hund kläfft leise.</p>';
  const r = applySuggestionToHtml(html, { bid: 'aa11', quote: 'bellt laut', replacement: 'kläfft leise' });
  assert.equal(r.reason, 'alreadyApplied');
});

test('nicht übernommen und neuer Text fehlt: bleibt quoteGone', () => {
  const html = '<p data-bid="aa11">Der Hund schläft.</p>';
  const r = applySuggestionToHtml(html, { bid: 'aa11', quote: 'bellt laut', replacement: 'kläfft leise' });
  assert.equal(r.reason, 'quoteGone');
});

test('Streichung bei vollständig umgeschriebenem Block gilt nicht als schon übernommen', () => {
  const html = '<p data-bid="aa11">Die Katze schnurrt.</p>';
  const r = applySuggestionToHtml(html, { bid: 'aa11', quote: 'Hund', start: 4, end: 8, replacement: '' });
  assert.deepEqual(r, { reason: 'quoteGone' });
});

test('Ersatz enthält die Stelle: zweites Übernehmen setzt nicht doppelt ein', () => {
  const s = { bid: 'aa11', quote: 'Hund', replacement: 'alte Hund' };
  const first = applySuggestionToHtml(PAGE, s);
  assert.ok(first.html, JSON.stringify(first));
  assert.match(first.html, /<p data-bid="aa11">Der alte Hund bellt laut\.<\/p>/);
  // Speichern klappte, Status nicht — erneutes «Übernehmen» auf dem neuen Stand.
  assert.deepEqual(applySuggestionToHtml(first.html, s), { reason: 'alreadyApplied' });
});

test('Ersatz enthält die Stelle, steht aber noch nicht da → ersetzt', () => {
  const r = applySuggestionToHtml('<p data-bid="aa11">Der Hund bellt.</p>', { bid: 'aa11', quote: 'Hund', replacement: 'alte Hund' });
  assert.match(r.html, /Der alte Hund bellt\./);
});

// Word-Rücklauf (docs/word-review.md): Absatz einfügen / löschen.
test('insert_after: neue Absätze als Klartext hinter dem Ankerblock', () => {
  const r = applySuggestionToHtml(PAGE, { bid: 'aa11', quote: 'laut.', replacement: 'Neu <b>eins</b>.\n\nNeu zwei.', kind: 'insert_after' });
  assert.ok(r.html, r.reason);
  const { document: d } = parseHTML(`<!doctype html><html><body>${r.html}</body></html>`);
  const ps = [...d.body.querySelectorAll('p')].map(p => p.textContent);
  assert.deepEqual(ps, ['Der Hund bellt laut.', 'Neu <b>eins</b>.', 'Neu zwei.', 'Der Hund bellt laut. Und wieder.']);
  assert.equal(d.body.querySelector('b'), null, 'Markup aus dem Vorschlag wird Text');
});

test('insert_after: schon eingefügt → alreadyApplied', () => {
  const html = '<p data-bid="aa11">Vorher.</p><p>Neu.</p>';
  assert.deepEqual(applySuggestionToHtml(html, { bid: 'aa11', quote: 'Vorher.', replacement: 'Neu.', kind: 'insert_after' }), { reason: 'alreadyApplied' });
});

test('insert_after: zwei Vorschläge am selben Block landen nacheinander in Anlage-Reihenfolge', () => {
  // So wendet «Alle übernehmen» an (comment-suggestion-bulk.js): nacheinander auf
  // demselben, noch nicht gespeicherten HTML. Eingefügte Absätze haben noch
  // keine Block-ID; der zweite Vorschlag setzt sich dahinter, nicht davor.
  const list = sortSuggestionsForApply([
    { id: 12, anchor_bid: 'aa11', suggestion_text: 'Zwei.', suggestion_kind: 'insert_after' },
    { id: 11, anchor_bid: 'aa11', suggestion_text: 'Eins a.\n\nEins b.', suggestion_kind: 'insert_after' },
  ]);
  assert.deepEqual(list.map(s => s.id), [11, 12]);
  let html = PAGE;
  for (const s of list) {
    const r = applySuggestionToHtml(html, { bid: s.anchor_bid, quote: 'laut.', replacement: s.suggestion_text, kind: s.suggestion_kind });
    assert.ok(r.html, r.reason);
    html = r.html;
  }
  const { document: d } = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  assert.deepEqual([...d.body.querySelectorAll('p')].map(p => p.textContent),
    ['Der Hund bellt laut.', 'Eins a.', 'Eins b.', 'Zwei.', 'Der Hund bellt laut. Und wieder.']);
});

test('insert_before: neue Absätze als Klartext vor dem Ankerblock', () => {
  const r = applySuggestionToHtml(PAGE, { bid: 'aa11', quote: 'Der Hund', replacement: 'Neu <b>eins</b>.\n\nNeu zwei.', kind: 'insert_before' });
  assert.ok(r.html, r.reason);
  const { document: d } = parseHTML(`<!doctype html><html><body>${r.html}</body></html>`);
  assert.deepEqual([...d.body.querySelectorAll('p')].map(p => p.textContent),
    ['Neu <b>eins</b>.', 'Neu zwei.', 'Der Hund bellt laut.', 'Der Hund bellt laut. Und wieder.']);
  assert.equal(d.body.querySelector('b'), null, 'Markup aus dem Vorschlag wird Text');
});

test('insert_before: schon eingefügt → alreadyApplied; Block weg → blockGone', () => {
  const html = '<p data-bid="x0">Davor.</p><p>Neu.</p><p data-bid="aa11">Danach.</p>';
  assert.deepEqual(applySuggestionToHtml(html, { bid: 'aa11', quote: 'Danach.', replacement: 'Neu.', kind: 'insert_before' }), { reason: 'alreadyApplied' });
  assert.deepEqual(applySuggestionToHtml(html, { bid: 'zz99', quote: 'x', replacement: 'Neu.', kind: 'insert_before' }), { reason: 'blockGone' });
});

test('insert_before: zwei Vorschläge am selben Block landen in Anlage-Reihenfolge', () => {
  const list = sortSuggestionsForApply([
    { id: 22, anchor_bid: 'bb22', suggestion_text: 'Zwei.', suggestion_kind: 'insert_before' },
    { id: 21, anchor_bid: 'bb22', suggestion_text: 'Eins a.\n\nEins b.', suggestion_kind: 'insert_before' },
  ]);
  let html = PAGE;
  for (const s of list) {
    const r = applySuggestionToHtml(html, { bid: s.anchor_bid, quote: 'Der Hund', replacement: s.suggestion_text, kind: s.suggestion_kind });
    assert.ok(r.html, r.reason);
    html = r.html;
  }
  const { document: d } = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  assert.deepEqual([...d.body.querySelectorAll('p')].map(p => p.textContent),
    ['Der Hund bellt laut.', 'Eins a.', 'Eins b.', 'Zwei.', 'Der Hund bellt laut. Und wieder.']);
});

test('delete_block: entfernt den Block, nur mit unverändertem Text', () => {
  const r = applySuggestionToHtml(PAGE, { bid: 'aa11', quote: 'Der Hund  bellt laut.', replacement: '', kind: 'delete_block' });
  assert.ok(r.html && !r.html.includes('aa11'));
  assert.deepEqual(applySuggestionToHtml(PAGE, { bid: 'aa11', quote: 'Anderer Text.', replacement: '', kind: 'delete_block' }), { reason: 'quoteGone' });
  assert.deepEqual(applySuggestionToHtml(PAGE, { bid: 'zz99', quote: 'x', replacement: '', kind: 'delete_block' }), { reason: 'alreadyApplied' });
});

// ── Anker-Offsets: dieselbe Stelle, die die Leiste markiert ─────────────────

test('mehrdeutiges Zitat: die Offsets des Ankers entscheiden', () => {
  const html = '<p data-bid="aa11">ja und ja und nein</p>';
  const r = applySuggestionToHtml(html, { bid: 'aa11', quote: 'ja', start: 7, end: 9, replacement: 'doch' });
  assert.match(r.html || '', />ja und doch und nein</);
  // Offsets passen nicht mehr zum Text → keine Wahl.
  assert.equal(applySuggestionToHtml(html, { bid: 'aa11', quote: 'ja', start: 3, end: 5, replacement: 'doch' }).reason, 'ambiguous');
});

test('Stelle über einen Zeilenumbruch: nur das geänderte Wort, der Umbruch bleibt', () => {
  const html = '<p data-bid="aa11">Erste Zeile<br>zweite Zeile</p>';
  const r = applySuggestionToHtml(html, { bid: 'aa11', quote: 'Erste Zeilezweite Zeile', start: 0, end: 23, replacement: 'Erste Zeilezweite Reihe' });
  assert.match(r.html || '', /Erste Zeile<br\s*\/?>zweite Reihe</);
});

test('Formatgrenze mitten im Wort lässt sich übernehmen', () => {
  const html = '<p data-bid="aa11">Der Haus<br><em>meister</em> kam.</p>';
  const r = applySuggestionToHtml(html, { bid: 'aa11', quote: 'Hausmeister', start: 4, end: 15, replacement: 'Hausmeisters' });
  assert.match(r.html || '', /<em>meisters<\/em> kam/);
});

test('Offsets: eine Änderung im Quellen-Chip blockt, eine daneben nicht', () => {
  const html = '<p data-bid="dd44">Wie <span class="cite" data-src="7">(Müller, 2020)</span> zeigt.</p>';
  const quote = 'Wie (Müller, 2020) zeigt';
  const at = { bid: 'dd44', quote, start: 0, end: quote.length };
  assert.equal(applySuggestionToHtml(html, { ...at, replacement: 'Laut Müller' }).reason, 'blocked');
  assert.match(applySuggestionToHtml(html, { ...at, replacement: 'Wie (Müller, 2020) belegt' }).html || '', /2020\)<\/span> belegt\./);
});

// ── «Schon übernommen» nur als ganzes Wort in der Nähe ───────────────────────

test('Ersatz steckt zufällig in einem Wort: nicht «schon übernommen»', () => {
  const html = '<p data-bid="aa11">Der Mann schläft.</p>';
  assert.equal(applySuggestionToHtml(html, { bid: 'aa11', quote: 'auf', start: 4, end: 7, replacement: 'an' }).reason, 'quoteGone');
});

test('kurzer Ersatz weit weg vom Anker: nicht «schon übernommen»', () => {
  const html = `<p data-bid="aa11">Er ging fort. ${'Und es regnete weiter. '.repeat(6)}Sie rief ihn an.</p>`;
  assert.equal(applySuggestionToHtml(html, { bid: 'aa11', quote: 'auf', start: 3, end: 6, replacement: 'an' }).reason, 'quoteGone');
});

// ── Streichung (leerer Ersatz) ───────────────────────────────────────────────

test('Streichung: Stelle fällt weg, kein doppelter Leerraum; ohne Nachweis kein Blind-Retry', () => {
  const html = '<p data-bid="aa11">Der alte Hund bellt.</p>';
  const s = { bid: 'aa11', quote: 'alte', start: 4, end: 8, replacement: '' };
  const r = applySuggestionToHtml(html, s);
  assert.match(r.html || '', />Der Hund bellt\.</);
  // Nur der unrecorded-Nachweis des Ablaufs schliesst einen unvermerkten Save ab.
  assert.equal(applySuggestionToHtml(r.html, s).reason, 'quoteGone');
});

test('Streichung vor einem Satzzeichen nimmt den Leerraum davor mit', () => {
  const r = applySuggestionToHtml('<p data-bid="aa11">Er kam sofort, sagte sie.</p>', { bid: 'aa11', quote: 'sofort', start: 7, end: 13, replacement: '' });
  assert.match(r.html || '', />Er kam, sagte sie\.</);
});

test('Streichung eines ganzen Absatzes lässt keinen leeren stehen', () => {
  const html = '<p data-bid="aa11">Weg damit.</p><p data-bid="bb22">Bleibt.</p>';
  const r = applySuggestionToHtml(html, { bid: 'aa11', quote: 'Weg damit.', start: 0, end: 10, replacement: '' });
  assert.equal(r.html, '<p data-bid="bb22">Bleibt.</p>');
});

test('Streichung: Stelle nur leicht geändert ist nicht «schon gestrichen»', () => {
  const html = '<p data-bid="aa11">Der sehr alte Hunde bellt laut in der Nacht.</p>';
  const quote = 'Der sehr alte Hund bellt laut';
  assert.equal(applySuggestionToHtml(html, { bid: 'aa11', quote, start: 0, end: quote.length, replacement: '' }).reason, 'quoteGone');
});

test('insert_after: geschützte Leerzeichen bleiben im neuen Absatz stehen', () => {
  const sugg = { bid: 'aa11', quote: '', replacement: 'Siehe S.\u00a012  dort.', kind: 'insert_after' };
  const r = applySuggestionToHtml(PAGE, sugg);
  assert.match(r.html, /<p>Siehe S\.(\u00a0|&nbsp;|&#160;)12 dort\.<\/p>/);
  assert.deepEqual(applySuggestionToHtml(r.html, sugg), { reason: 'alreadyApplied' });
});

// ── Zweiter Lauf, Formatgrenzen, Ränder ──────────────────────────────────────
const one = (inner, quote, start, replacement) => applySuggestionToHtml(`<p data-bid="aa11">${inner}</p>`,
  { bid: 'aa11', quote, start, end: start + quote.length, replacement });
const inner = (r) => (r.html || '').replace(/^<p data-bid="aa11">|<\/p>$/g, '');

test('zweites Übernehmen lässt das andere Vorkommen derselben Stelle in Ruhe', () => {
  const first = one('ja und ja', 'ja', 0, 'nein');
  assert.equal(inner(first), 'nein und ja');
  assert.deepEqual(one(inner(first), 'ja', 0, 'nein'), { reason: 'alreadyApplied' });
});

test('Kürzen auf den Anfang der Stelle gilt nicht als schon übernommen', () => {
  assert.equal(inner(one('Haus, Hof und Garten.', 'Haus, Hof', 0, 'Haus')), 'Haus und Garten.');
  assert.equal(inner(one('Der Mann geht.', 'Mann', 4, 'Man')), 'Der Man geht.');
});

test('kurze Streichung weicht nicht auf ein anderes Vorkommen aus', () => {
  assert.deepEqual(one('Er kam spät. Sie blieb aber.', 'aber', 7, ''), { reason: 'quoteGone' });
});

test('Stelle über eine Formatgrenze: ersetzt wird sie, nicht das gleiche Wort weiter hinten', () => {
  const r = one('<strong>D</strong>er Mann kam. Und dann ging Der Mann.', 'Der Mann', 0, 'Die Frau');
  const text = inner(r).replace(/<[^>]+>/g, '');
  assert.equal(text, 'Die Frau kam. Und dann ging Der Mann.');
});

test('Leerzeichen am Rand der Markierung verklebt keine Wörter', () => {
  assert.equal(inner(one('Der Mann geht. Der Mann bleibt.', 'Mann ', 4, 'Frau')), 'Der Frau geht. Der Mann bleibt.');
  assert.equal(inner(one('Der Mann geht heim.', ' Mann ', 3, '')), 'Der geht heim.');
});

test('Zellinhalt streichen: die Zelle bleibt', () => {
  const r = applySuggestionToHtml('<table data-bid="aa11"><tbody><tr><td>Anna</td><td><em>12</em></td><td>Bern</td></tr></tbody></table>',
    { bid: 'aa11', quote: '12', start: 4, end: 6, replacement: '' });
  assert.match(r.html, /<td>Anna<\/td><td><\/td><td>Bern<\/td>/);
});

test('reine Leerraum-Korrektur wird eingesetzt, nicht als «schon übernommen» abgetan', () => {
  const page = (t) => `<p data-bid="aa11">${t}</p>`;
  const apply = (t, quote, start, replacement) => applySuggestionToHtml(page(t), { bid: 'aa11', quote, start, end: start + quote.length, replacement });
  // So schneidet der Word-Rücklauf eine gelöschte zweite Leerstelle zu.
  assert.equal(apply('Der  Hund bellt.', ' Hund', 4, 'Hund').html, page('Der Hund bellt.'));
  assert.equal(apply('Der  Hund bellt.', 'Der ', 0, 'Der').html, page('Der Hund bellt.'));
  assert.equal(apply('Der  Hund bellt.', 'Der  Hund', 0, 'Der Hund').html, page('Der Hund bellt.'));
  assert.equal(apply('Haus , Hof', 'Haus ,', 0, 'Haus,').html, page('Haus, Hof'));
  assert.equal(apply('DerHund bellt.', 'DerHund', 0, 'Der Hund').html, page('Der Hund bellt.'));
  // Ein zweites Übernehmen ändert nichts mehr.
  assert.equal(apply('Der Hund bellt.', ' Hund', 4, 'Hund').reason, 'alreadyApplied');
  // Verklebt wird nie.
  assert.equal(apply('Der Hund bellt.', 'Hund ', 4, 'Hund').reason, 'alreadyApplied');
});

test('kurze Stelle weit weg vom Anker ist ein anderes Wort: nicht ersetzen', () => {
  const html = '<p data-bid="aa11">Eine Frau und ein Kind gingen am Abend durch den Wald, der Hund lief voraus.</p>';
  assert.deepEqual(applySuggestionToHtml(html, { bid: 'aa11', quote: 'der', start: 0, end: 3, replacement: 'jener' }), { reason: 'quoteGone' });
  // Um ein paar Zeichen verschoben bleibt es dieselbe Stelle.
  assert.match(applySuggestionToHtml(html, { bid: 'aa11', quote: 'der', start: 50, end: 53, replacement: 'jener' }).html, /Wald, jener Hund/);
});

test('Leerraum-Korrektur: ein geänderter Kern verklebt den Rand nicht, ein verschobener Anker findet die Stelle', () => {
  const page = (t) => `<p data-bid="aa11">${t}</p>`;
  const apply = (t, quote, start, replacement) => applySuggestionToHtml(page(t), { bid: 'aa11', quote, start, end: start + quote.length, replacement });
  assert.equal(apply('Er ging, so dass die Tür fiel.', 'so dass ', 9, 'sodass').html, page('Er ging, sodass die Tür fiel.'));
  assert.equal(apply('Er ging, so dass die Tür fiel.', ' so dass ', 8, 'sodass').html, page('Er ging, sodass die Tür fiel.'));
  // Davor ist seither ein Wort dazugekommen: die Offsets stimmen nicht mehr.
  assert.equal(apply('Ja, Der  Hund bellt.', 'Der  Hund', 0, 'Der Hund').html, page('Ja, Der Hund bellt.'));
  assert.equal(apply('Ja, Der  Hund bellt.', 'Der ', 0, 'Der').html, page('Ja, Der Hund bellt.'));
  // Schon korrigiert und verschoben: nichts zu tun.
  assert.equal(apply('Ja, Der Hund bellt.', 'Der  Hund', 0, 'Der Hund').reason, 'alreadyApplied');
  // Zweimal da und verschoben: nicht raten.
  assert.equal(apply('Ja, Der  Hund und Der  Hund.', 'Der  Hund', 0, 'Der Hund').reason, 'ambiguous');
});

test('Absatz löschen: ist sein Block weg, der Text aber noch da (verschmolzen), gilt er nicht als gelöscht', () => {
  const s = { bid: 'aa11', quote: 'Der alte Satz.', replacement: '', kind: 'delete_block' };
  assert.equal(applySuggestionToHtml('<p data-bid="bb22">Davor. Der alte  Satz.</p>', s).reason, 'blockGone');
  assert.equal(applySuggestionToHtml('<p data-bid="bb22">Davor.</p>', s).reason, 'alreadyApplied');
});
