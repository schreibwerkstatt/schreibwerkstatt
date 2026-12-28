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
