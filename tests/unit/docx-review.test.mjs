// Word-Rücklauf (docs/word-review.md): DOCX-Export mit Lesezeichen,
// Änderungen und Kommentaren — und der Rückweg über parse + derive.
// Testdaten: das Demo-Buch, überarbeitet von tests/fixtures/docx-review-fixture.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const JSZip = require('jszip');
const { makeReviewedDocx, demoBundle, LEKTORAT } = require('../fixtures/docx-review-fixture.js');
const { buildDocxProfile } = require('../../lib/export-builders/docx');
const { readReviewDocx, parseDocumentXml } = require('../../lib/docx-review/parse');
const { deriveReview } = require('../../lib/docx-review/derive');
const { blocksFromPages } = require('../../lib/docx-review/blocks');

const bundlePages = (b) => b.groups.flatMap(g => g.pages.map(x => ({ id: x.p.id, html: x.pd.html })));
const blocksOf = (b) => blocksFromPages(bundlePages(b));

async function partOf(buf, name) {
  const zip = await JSZip.loadAsync(buf);
  return zip.file(name)?.async('string') ?? null;
}

test('Export: verstecktes Lesezeichen je Block und Herkunft in den Dokument-Eigenschaften', async () => {
  const b = demoBundle({ bookId: 42 });
  const buf = await buildDocxProfile(b, { lang: 'de' });
  const xml = await partOf(buf, 'word/document.xml');
  for (const { bid } of blocksOf(b)) assert.match(xml, new RegExp(`w:name="_sw_${bid}"`), bid);
  const props = await partOf(buf, 'docProps/custom.xml');
  assert.match(props, /schreibwerkstatt\.bookId/);
  assert.match(props, />42</);
});

test('Export mit offenen Vorschlägen: w:del/w:ins mit Urheber, Kommentar mit Antwort', async () => {
  const b = demoBundle();
  const [first] = blocksOf(b);
  const threads = [
    { id: 1, anchor_bid: first.bid, anchor_quote: 'unruhigen Träumen', anchor_start: first.text.indexOf('unruhigen'),
      suggestion_text: 'wirren Träumen', suggestion_state: 'open', reader_name: 'Leserin Lea', created_at: '2026-12-01T10:00:00.000Z', replies: [] },
    { id: 2, anchor_bid: first.bid, anchor_quote: 'Gregor Samsa', suggestion_text: null, reader_name: 'Leserin Lea',
      body: 'Name kursiv?', created_at: '2026-12-01T10:05:00.000Z',
      replies: [{ id: 3, author_display_name: 'Autorin', body: 'Nein.', created_at: '2026-12-02T08:00:00.000Z' }] },
  ];
  const buf = await buildDocxProfile(b, { lang: 'de', reviewThreads: threads });
  const xml = await partOf(buf, 'word/document.xml');
  assert.match(xml, /<w:del [^>]*w:author="Leserin Lea"[^>]*>[\s\S]*?unruhigen/);
  assert.match(xml, /<w:ins [^>]*w:author="Leserin Lea"[^>]*>[\s\S]*?wirren/);
  assert.match(xml, /w:commentRangeStart/);
  const comments = await partOf(buf, 'word/comments.xml');
  assert.match(comments, /Name kursiv\?/);
  assert.match(comments, /Nein\./);
});

test('Rücklauf: Ersetzungen, neuer Absatz und Kommentar mit Antwort am richtigen Block', async () => {
  const b = demoBundle();
  const blocks = blocksOf(b);
  const doc = await readReviewDocx(await makeReviewedDocx({ bundle: b }));
  assert.equal(doc.origin.bookId, 1);
  const r = deriveReview(doc, blocks);
  assert.deepEqual(r.report, []);
  assert.equal(r.unmatched, 0);
  const byText = Object.fromEntries(r.suggestions.map(s => [s.text, s]));
  const first = blocks[0];
  // Regionen werden auf Wortgrenzen erweitert und wachsen, bis sie im Block eindeutig sind.
  assert.equal(byText['wirren Träumen'].bid, first.bid);
  assert.equal(byText['wirren Träumen'].quote, 'unruhigen Träumen');
  assert.equal(byText['wirren Träumen'].author, LEKTORAT);
  assert.equal(byText['ungeheuren'].quote, 'ungeheueren');
  const mia = r.suggestions.find(s => s.author === 'Mitautorin Mia');
  assert.ok(mia, 'Änderung der Mitautorin');
  assert.match(mia.text, /eben siebzehn geworden/);
  const ins = r.suggestions.find(s => s.kind === 'insert_after');
  assert.match(ins.text, /^Lange lag er so/);
  assert.equal(ins.bid, blocks.find(x => x.text.includes('Er erkannte den Gang des Vaters')).bid);
  for (const s of r.suggestions.filter(x => x.kind === 'replace')) {
    const blk = blocks.find(x => x.bid === s.bid);
    assert.equal(blk.text.split(s.quote).length, 2, `Stelle «${s.quote}» genau einmal im Block`);
  }
  assert.equal(r.comments.length, 1);
  assert.equal(r.comments[0].quote, 'Musterkollektion');
  assert.deepEqual(r.comments[0].replies.map(x => x.body), ['Steht so im Original.']);
});

test('Rücklauf ohne Lesezeichen: Zuordnung über den Text ergibt dasselbe', async () => {
  const b = demoBundle();
  const blocks = blocksOf(b);
  const pick = (r) => r.suggestions.map(s => [s.kind, s.bid, s.quote, s.text]).sort();
  const withMarks = deriveReview(await readReviewDocx(await makeReviewedDocx({ bundle: b })), blocks);
  const without = deriveReview(await readReviewDocx(await makeReviewedDocx({ bundle: b, stripBookmarks: true })), blocks);
  assert.deepEqual(pick(without), pick(withMarks));
  assert.equal(without.comments.length, 1);
});

test('Gelöschter Absatz wird delete_block mit dem ganzen Blocktext', async () => {
  const b = demoBundle();
  const blocks = blocksOf(b);
  const target = blocks.find(x => x.text.startsWith('Die drei Zimmerherren'));
  const doc = await readReviewDocx(await makeReviewedDocx({
    bundle: b, edits: { deleteParagraph: [{ containing: 'Die drei Zimmerherren', author: LEKTORAT }] },
  }));
  const r = deriveReview(doc, blocks);
  assert.equal(r.suggestions.length, 1);
  assert.equal(r.suggestions[0].kind, 'delete_block');
  assert.equal(r.suggestions[0].bid, target.bid);
  assert.equal(r.suggestions[0].quote, target.text);
});

test('Stelle im Buch seit dem Export geändert → Bericht statt Vorschlag', async () => {
  const b = demoBundle();
  const doc = await readReviewDocx(await makeReviewedDocx({ bundle: b }));
  const blocks = blocksOf(b).map((x, i) => i === 0 ? { ...x, text: x.text.replace('unruhigen Träumen', 'schweren Träumen') } : x);
  const r = deriveReview(doc, blocks);
  assert.ok(!r.suggestions.some(s => /wirren/.test(s.text)));
  assert.ok(r.report.some(x => x.kind === 'changed'), JSON.stringify(r.report));
});

test('Erneuter Import: schon vorhandene Vorschläge und Kommentare werden übersprungen', async () => {
  const b = demoBundle();
  const blocks = blocksOf(b);
  const doc = await readReviewDocx(await makeReviewedDocx({ bundle: b }));
  const first = deriveReview(doc, blocks);
  const again = deriveReview(doc, blocks, {
    existing: {
      suggestions: first.suggestions.map(s => ({ bid: s.bid, quote: s.quote, text: s.text })),
      comments: first.comments.map(c => ({ bid: c.bid, body: c.body })),
    },
  });
  assert.equal(again.suggestions.length, 0);
  assert.equal(again.comments.length, 0);
  assert.ok(again.report.some(x => x.kind === 'duplicate'));
});

// ── Zuschnitt direkt am Absatzmodell ────────────────────────────────────────
const para = (segs, extra = {}) => ({
  bookmarks: ['b1'], segs: segs.map(([kind, t]) => ({ kind, t, ...(kind === 'same' ? {} : { author: 'L', date: null }) })),
  markIns: null, markDel: null, commentStarts: {}, commentEnds: {}, formatChanges: 0, ...extra,
});
const blk = (text, bid = 'b1') => ({ bid, pageId: 1, text, leaf: true });
const pairs = (r) => r.suggestions.map(s => [s.quote, s.text]);

test('Zwei Änderungen in einem Wort: Ersatz ohne verschobene Offsets', () => {
  let r = deriveReview({ paragraphs: [para([['same', 'a'], ['del', 'b'], ['same', 'c'], ['del', 'd'], ['same', 'ef ghi']])] }, [blk('abcdef ghi')]);
  assert.deepEqual(pairs(r), [['abcdef', 'acef']]);
  r = deriveReview({ paragraphs: [para([['same', 'a'], ['ins', 'XYZ'], ['same', 'bc'], ['del', 'd'], ['same', 'ef ghi']])] }, [blk('abcdef ghi')]);
  assert.deepEqual(pairs(r), [['abcdef', 'aXYZbcef']]);
});

test('Eindeutig-Machen über eine benachbarte Änderung: ein Vorschlag mit beiden Ersetzungen', () => {
  const r = deriveReview({ paragraphs: [para([['del', 'a'], ['ins', 'X'], ['same', ' '], ['del', 'b'], ['ins', 'YY'], ['same', ' a c']])] }, [blk('a b a c')]);
  assert.deepEqual(pairs(r), [['a b', 'X YY']]);
});

test('Dublette: exportierter Vorschlag ohne Wortgrenze kommt erweitert zurück', () => {
  const r = deriveReview({ paragraphs: [para([['same', 'Der '], ['del', 'Hund'], ['ins', 'Katze'], ['same', ', der bellt.']])] },
    [blk('Der Hund, der bellt.')], { existing: { suggestions: [{ bid: 'b1', quote: 'Hund', text: 'Katze' }], comments: [] } });
  assert.deepEqual(r.suggestions, []);
  assert.ok(r.report.some(x => x.kind === 'duplicate'));
});

test('Dubletten-Kommentar: neue Word-Antworten hängen an den bestehenden Faden', () => {
  const p = para([['same', 'Der Hund bellt.']], { commentStarts: { 7: 4 }, commentEnds: { 7: 8 } });
  const doc = { paragraphs: [p], comments: [
    { id: '7', author: 'Lea', text: 'Welcher Hund?', parentId: null },
    { id: '8', author: 'Autorin', text: 'Der vom Nachbarn.', parentId: '7' },
    { id: '9', author: 'Lektorat', text: 'Dann so schreiben.', date: '2026-12-20T09:30:00Z', parentId: '7' },
  ] };
  const r = deriveReview(doc, [blk('Der Hund bellt.')], { existing: { suggestions: [],
    comments: [{ id: 55, bid: 'b1', body: 'Welcher Hund?', replies: ['Der vom Nachbarn.'] }] } });
  assert.equal(r.comments.length, 0);
  assert.deepEqual(r.replies, [{ parentId: 55, author: 'Lektorat', date: '2026-12-20T09:30:00Z', body: 'Dann so schreiben.' }]);
});

test('Fremdes Buch: Zuordnung nur über den Text, nicht über Lesezeichen', () => {
  // Lesezeichen b1 gehört im fremden Buch zu einem anderen Text: nicht zuordnen.
  const doc = { paragraphs: [para([['same', 'Kurz '], ['del', 'x'], ['ins', 'y']])] };
  assert.equal(deriveReview(doc, [blk('Anderes x')]).suggestions.length, 1, 'eigenes Buch: über das Lesezeichen');
  const r = deriveReview(doc, [blk('Anderes x')], { foreignBook: true });
  assert.deepEqual(r.suggestions, []);
  assert.equal(r.unmatched, 1);
});

test('Absatz geteilt (eingefügte Absatzmarke, Text unverändert) → Bericht structure', () => {
  const doc = { paragraphs: [
    para([['same', 'Erster Teil des Absatzes.']], { markIns: { author: 'L', date: null } }),
    para([['same', ' Zweiter Teil des Absatzes, lang genug.']], { bookmarks: [] }),
  ] };
  const r = deriveReview(doc, [blk('Erster Teil des Absatzes. Zweiter Teil des Absatzes, lang genug.')]);
  assert.ok(r.report.some(x => x.kind === 'structure'), JSON.stringify(r.report));
});

// ── Zeilenumbruch (<br>) auf beiden Seiten gleich ───────────────────────────
const brBundle = () => ({ scope: 'book', book: { id: 1, name: 'B' }, groups: [{ chapterId: 1, chapter: { id: 1, name: 'K', parent_chapter_id: null },
  pages: [{ p: { id: 1, name: 'S' }, pd: { html: '<p data-bid="aaaaaaaaaaaaaaa1">Zeile eins<br>Zeile zwei</p><p data-bid="aaaaaaaaaaaaaaa2">Danach.</p>' } }] }] });

test('Zeilenumbruch: ganz gelöschter Block mit <br> wird delete_block', async () => {
  const b = brBundle();
  const doc = await readReviewDocx(await makeReviewedDocx({ bundle: b, edits: { deleteParagraph: [{ containing: 'Zeile eins', author: LEKTORAT }] } }));
  const r = deriveReview(doc, blocksOf(b));
  assert.deepEqual(r.suggestions.map(s => s.kind), ['delete_block']);
  assert.deepEqual(r.report, []);
});

test('Zeilenumbruch: Stelle über <br> hinweg wird exportiert und kommt als Ersatz zurück', async () => {
  const b = brBundle();
  const threads = [{ id: 1, anchor_bid: 'aaaaaaaaaaaaaaa1', anchor_quote: 'einsZeile', anchor_start: 6, suggestion_text: 'eins Zeile',
    suggestion_state: 'open', reader_name: 'Lea', created_at: '2026-12-01T10:00:00.000Z', replies: [] }];
  const buf = await buildDocxProfile(b, { lang: 'de', reviewThreads: threads });
  const xml = await partOf(buf, 'word/document.xml');
  assert.match(xml, /<w:del [^>]*w:author="Lea"/);
  assert.match(xml, /<w:del [^>]*><w:r><w:br\/><\/w:r><\/w:del>/, 'Umbruch in der Stelle als gelöschter Umbruch');
  const r = deriveReview(await readReviewDocx(buf), blocksOf(b));
  assert.deepEqual(pairs(r), [['einsZeile', 'eins Zeile']]);
  assert.deepEqual(r.report, [], 'Umbruch in einer Stelle gehört zum Vorschlag, kein eigener Bericht');
});

// Ein in Word gelöschter Umbruch allein (ohne Textänderung daneben) lässt sich
// nicht als Vorschlag ausdrücken: im Blocktext hat <br> kein Zeichen, Zitat und
// Ersatz wären gleich. Er wird im Bericht gemeldet (`linebreak`).
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const brDoc = (inner) => ({ paragraphs: parseDocumentXml(`<w:document ${W}><w:body>${inner}</w:body></w:document>`), comments: [] });
const delBr = `<w:del w:id="9" w:author="${LEKTORAT}" w:date="2026-12-20T09:30:00Z"><w:r><w:br/></w:r></w:del>`;

test('Zeilenumbruch: allein gelöschter Umbruch wird im Bericht gemeldet', () => {
  const b = brBundle();
  const doc = brDoc(`<w:p><w:bookmarkStart w:id="1" w:name="_sw_aaaaaaaaaaaaaaa1"/><w:r><w:t>Zeile eins</w:t></w:r>${delBr}<w:r><w:t>Zeile zwei</w:t></w:r></w:p>`);
  const r = deriveReview(doc, blocksOf(b));
  assert.deepEqual(r.suggestions, []);
  assert.deepEqual(r.report, [{ kind: 'linebreak', text: 'eins ↵ Zeile', author: LEKTORAT }]);
  assert.equal(r.unmatched, 1);
});

test('Zeilenumbruch: gelöschter Umbruch neben einer anderen Änderung im Absatz wird ebenfalls gemeldet', () => {
  const b = brBundle();
  const doc = brDoc(`<w:p><w:bookmarkStart w:id="1" w:name="_sw_aaaaaaaaaaaaaaa1"/><w:r><w:t>Zeile eins</w:t></w:r>${delBr}<w:r><w:t xml:space="preserve">Zeile </w:t></w:r>`
    + `<w:del w:id="10" w:author="${LEKTORAT}"><w:r><w:delText>zwei</w:delText></w:r></w:del><w:ins w:id="11" w:author="${LEKTORAT}"><w:r><w:t>drei</w:t></w:r></w:ins></w:p>`);
  const r = deriveReview(doc, blocksOf(b));
  assert.deepEqual(pairs(r), [['zwei', 'drei']]);
  assert.deepEqual(r.report.map(x => x.kind), ['linebreak']);
});

// ── Review-Fixes: Verankerung, Eindeutigkeit, Dubletten ─────────────────────
const chapterBlocks = [blk('Letzter Absatz von Kapitel eins.', 'aaaa0001'), blk('Erster Absatz von Kapitel zwei.', 'bbbb0002')];
test('Neuer Absatz nach einem Kapiteltitel wird insert_before am nächsten zugeordneten Block', () => {
  const doc = { paragraphs: [
    para([['same', 'Letzter Absatz von Kapitel eins.']], { bookmarks: ['aaaa0001'] }),
    para([['same', 'Kapitel 2']], { bookmarks: [] }),
    para([['ins', 'Neuer Absatz am Kapitelanfang.']], { bookmarks: [] }),
    para([['ins', 'Noch einer.']], { bookmarks: [] }),
    para([['same', 'Erster Absatz von Kapitel zwei.']], { bookmarks: ['bbbb0002'] }),
  ] };
  const r = deriveReview(doc, chapterBlocks);
  assert.deepEqual(r.report, []);
  assert.equal(r.unmatched, 0);
  assert.equal(r.suggestions.length, 1);
  const s = r.suggestions[0];
  assert.deepEqual([s.kind, s.bid, s.text, s.start], ['insert_before', 'bbbb0002', 'Neuer Absatz am Kapitelanfang.\n\nNoch einer.', 0]);
  // Anker: die ersten Wörter des Folgeblocks, eindeutig im Block.
  assert.ok('Erster Absatz von Kapitel zwei.'.startsWith(s.quote) && s.quote.length > 0, s.quote);
  assert.equal(s.end, s.quote.length);
});

test('insert_before: folgt kein zugeordneter Block oder steht ein weiterer Titel dazwischen → unmatched', () => {
  const tail = { paragraphs: [
    para([['same', 'Letzter Absatz von Kapitel eins.']], { bookmarks: ['aaaa0001'] }),
    para([['same', 'Nachwort']], { bookmarks: [] }),
    para([['ins', 'Ganz am Ende.']], { bookmarks: [] }),
  ] };
  let r = deriveReview(tail, chapterBlocks);
  assert.deepEqual(r.suggestions, []);
  assert.deepEqual(r.report, [{ kind: 'unmatched', text: 'Ganz am Ende.', author: 'L' }]);
  // Kapiteltitel, neuer Absatz, Abschnittstitel, Block: der Block gehört zu
  // einem anderen Abschnitt als die Einfügung.
  const twoTitles = { paragraphs: [
    para([['same', 'Kapitel 2']], { bookmarks: [] }),
    para([['ins', 'Zwischen den Titeln.']], { bookmarks: [] }),
    para([['same', 'Abschnitt A']], { bookmarks: [] }),
    para([['same', 'Erster Absatz von Kapitel zwei.']], { bookmarks: ['bbbb0002'] }),
  ] };
  r = deriveReview(twoTitles, chapterBlocks);
  assert.deepEqual(r.suggestions, []);
  assert.deepEqual(r.report, [{ kind: 'unmatched', text: 'Zwischen den Titeln.', author: 'L' }]);
});

test('insert_before: leerer Absatz zwischen zwei neuen Absätzen hält sie in einem Vorschlag', () => {
  const doc = { paragraphs: [
    para([['same', 'Kapitel 2']], { bookmarks: [] }),
    para([['ins', 'Eins.']], { bookmarks: [] }),
    para([], { bookmarks: [] }),
    para([['ins', 'Zwei.']], { bookmarks: [] }),
    para([['same', 'Erster Absatz von Kapitel zwei.']], { bookmarks: ['bbbb0002'] }),
  ] };
  const r = deriveReview(doc, chapterBlocks);
  assert.deepEqual(r.suggestions.map(s => [s.kind, s.bid, s.text]), [['insert_before', 'bbbb0002', 'Eins.\n\nZwei.']]);
});

test('insert_before: erneuter Import desselben Absatzes ist eine Dublette', () => {
  const doc = { paragraphs: [
    para([['same', 'Kapitel 2']], { bookmarks: [] }),
    para([['ins', 'Neuer Absatz am Kapitelanfang.']], { bookmarks: [] }),
    para([['same', 'Erster Absatz von Kapitel zwei.']], { bookmarks: ['bbbb0002'] }),
  ] };
  const first = deriveReview(doc, chapterBlocks);
  assert.equal(first.suggestions[0]?.kind, 'insert_before');
  const r = deriveReview(doc, chapterBlocks, { existing: { suggestions: first.suggestions, comments: [] } });
  assert.deepEqual(r.suggestions, []);
  assert.deepEqual(r.report, [{ kind: 'duplicate', count: 1 }]);
});

test('Leerer Absatz dazwischen hält die Verankerung am Block davor', () => {
  const doc = { paragraphs: [
    para([['same', 'Letzter Absatz von Kapitel eins.']], { bookmarks: ['aaaa0001'] }),
    para([], { bookmarks: [] }),
    para([['ins', 'Neuer Absatz.']], { bookmarks: [] }),
  ] };
  const r = deriveReview(doc, [blk('Letzter Absatz von Kapitel eins.', 'aaaa0001')]);
  assert.deepEqual(r.suggestions.map(s => [s.kind, s.bid]), [['insert_after', 'aaaa0001']]);
});

test('Zitat mehrdeutig im Word-Original, im Block nur noch einmal → changed statt falscher Stelle', () => {
  const doc = { paragraphs: [para([['same', 'Der Hund bellt. Der '], ['del', 'Hund'], ['ins', 'Kater'], ['same', ' schläft.']])] };
  const r = deriveReview(doc, [blk('Der Hund bellt.')]);
  assert.deepEqual(r.suggestions, []);
  assert.deepEqual(r.report.map(x => x.kind), ['changed']);
});

test('Kommentar-Anker mehrdeutig im Word-Original → kein Anker am falschen Wort', () => {
  const p = para([['same', 'Der Hund bellt. Der Hund schläft.']], { commentStarts: { 5: 20 }, commentEnds: { 5: 24 } });
  const r = deriveReview({ paragraphs: [p], comments: [{ id: '5', author: 'Lea', text: 'Welcher?', parentId: null }] }, [blk('Der Hund bellt.')]);
  assert.equal(r.comments.length, 1);
  assert.equal(r.comments[0].quote, null);
});

test('Zwei eingefügte Absätze, die zwei vorhandenen Einzelvorschlägen entsprechen, sind Dubletten', () => {
  const existing = { suggestions: [
    { bid: 'b1', quote: 'Absatz.', text: 'Erster neuer Absatz.', kind: 'insert_after' },
    { bid: 'b1', quote: 'Absatz.', text: 'Zweiter neuer Absatz.', kind: 'insert_after' },
  ], comments: [] };
  const ins = (t) => para([['ins', t]], { bookmarks: [] });
  let r = deriveReview({ paragraphs: [para([['same', 'Ein Absatz.']]), ins('Erster neuer Absatz.'), ins('Zweiter neuer Absatz.')] }, [blk('Ein Absatz.')], { existing });
  assert.deepEqual(r.suggestions, []);
  assert.deepEqual(r.report, [{ kind: 'duplicate', count: 2 }]);
  // Ein neuer Absatz dazwischen wird ein eigener Vorschlag.
  r = deriveReview({ paragraphs: [para([['same', 'Ein Absatz.']]), ins('Erster neuer Absatz.'), ins('Ganz neu.'), ins('Zweiter neuer Absatz.')] }, [blk('Ein Absatz.')], { existing });
  assert.deepEqual(r.suggestions.map(s => [s.kind, s.text]), [['insert_after', 'Ganz neu.']]);
});

test('Faden, den der Importeur nicht sieht: Dublette ja, Antwort nein, Bericht hiddenThread', () => {
  const p = para([['same', 'Der Hund bellt.']], { commentStarts: { 7: 4 }, commentEnds: { 7: 8 } });
  const doc = { paragraphs: [p], comments: [
    { id: '7', author: 'Lea', text: 'Welcher Hund?', parentId: null },
    { id: '9', author: 'Lektorat', text: 'Dann so schreiben.', parentId: '7' },
  ] };
  const r = deriveReview(doc, [blk('Der Hund bellt.')], { existing: { suggestions: [],
    comments: [{ id: 55, bid: 'b1', body: 'Welcher Hund?', replies: [], visible: false }] } });
  assert.equal(r.comments.length, 0);
  assert.deepEqual(r.replies, []);
  assert.deepEqual(r.report.filter(x => x.kind === 'hiddenThread'), [{ kind: 'hiddenThread', text: 'Welcher Hund?', count: 1 }]);
});

test('Begründung eines Vorschlags (Kommentar am selben Block) kommt nicht als neuer Kommentar zurück', async () => {
  const b = demoBundle();
  const blocks = blocksOf(b);
  const first = blocks[0];
  const threads = [{ id: 1, anchor_bid: first.bid, anchor_quote: 'unruhigen Träumen', anchor_start: first.text.indexOf('unruhigen'),
    suggestion_text: 'wirren Träumen', suggestion_state: 'open', suggestion_kind: 'replace', reader_name: 'Lea', body: 'Klingt besser.',
    created_at: '2026-12-01T10:00:00.000Z', replies: [] }];
  const doc = await readReviewDocx(await buildDocxProfile(b, { lang: 'de', reviewThreads: threads }));
  // So liefert routes/jobs/word-review.js#existingOf den Vorschlag: auch als Faden (bid + body).
  const r = deriveReview(doc, blocks, { existing: {
    suggestions: [{ bid: first.bid, quote: 'unruhigen Träumen', text: 'wirren Träumen', kind: 'replace' }],
    comments: [{ id: 1, bid: first.bid, body: 'Klingt besser.', replies: [] }],
  } });
  assert.deepEqual(r.suggestions, []);
  assert.deepEqual(r.comments, []);
});

test('In Word erledigter Kommentar kommt als erledigt an', () => {
  const p = para([['same', 'Der Hund bellt.']], { commentStarts: { 7: 4 }, commentEnds: { 7: 8 } });
  const r = deriveReview({ paragraphs: [p], comments: [{ id: '7', author: 'Lea', text: 'Erledigt.', parentId: null, done: true }] }, [blk('Der Hund bellt.')]);
  assert.equal(r.comments[0].done, true);
});

test('Zuordnung über den Text: Ergebnis wie bisher (genau ein Blatt, Mindestlänge)', () => {
  const blocks = [blk('Ein ziemlich langer Absatz mit eigenem Text.', 'x1'), blk('Kurz.', 'x2'), blk('Kurz. Und noch mehr.', 'x3')];
  const text = (t) => ({ paragraphs: [para([['same', t], ['ins', '!']], { bookmarks: [] })] });
  assert.equal(deriveReview(text('langer Absatz mit eigenem'), blocks).suggestions[0]?.bid, 'x1');
  assert.equal(deriveReview(text('Kurz.'), blocks).suggestions.length, 0, 'in zwei Blöcken');
  assert.equal(deriveReview(text('Und noch mehr.'), blocks).suggestions.length, 0, 'zu kurz für Teilstring');
});

// ── Export: Blöcke ausserhalb des Fliesstexts ──────────────────────────────
const mixedBundle = () => ({ scope: 'book', book: { id: 1, name: 'B' }, groups: [{ chapterId: 1, chapter: { id: 1, name: 'K', parent_chapter_id: null },
  pages: [{ p: { id: 1, name: 'S' }, pd: { html:
    '<blockquote data-bid="cccccccccccccc01"><p data-bid="cccccccccccccc02">Ein Zitat mit Wort im Block.</p></blockquote>'
    + '<div class="msg-thread" data-bid="cccccccccccccc03"><p class="msg-in" data-bid="cccccccccccccc04">Hallo, bist du da?</p></div>'
    + '<ul data-bid="cccccccccccccc05"><li>Erster Punkt der Liste</li><li>Zweiter Punkt</li></ul>' } }] }] });
const thread = (id, bid, quote, text) => ({ id, anchor_bid: bid, anchor_quote: quote, suggestion_text: text, suggestion_state: 'open',
  suggestion_kind: 'replace', reader_name: 'Lea', created_at: '2026-12-01T10:00:00.000Z', replies: [] });

test('Export: Zitat- und Verlaufsabsätze tragen Lesezeichen und Änderungen; Liste wird als übersprungen gezählt', async () => {
  const opts = { lang: 'de', reviewThreads: [
    thread(1, 'cccccccccccccc02', 'Wort', 'Satz'),
    thread(2, 'cccccccccccccc04', 'Hallo', 'Hi'),
    thread(3, 'cccccccccccccc05', 'Zweiter', 'Dritter'),
  ] };
  const xml = await partOf(await buildDocxProfile(mixedBundle(), opts), 'word/document.xml');
  assert.match(xml, /w:name="_sw_cccccccccccccc02"/);
  assert.match(xml, /w:name="_sw_cccccccccccccc04"/);
  assert.match(xml, /<w:del [^>]*>[\s\S]*?Wort/);
  assert.match(xml, /<w:del [^>]*>[\s\S]*?Hallo/);
  assert.deepEqual(opts.reviewStats, { suggestions: 2, comments: 0, skipped: 1 });
});

test('Export: insert_before wird ein eingefügter Absatz vor dem Block', async () => {
  const b = demoBundle();
  const blocks = blocksOf(b);
  const target = blocks[1];
  const opts = { lang: 'de', reviewThreads: [{ ...thread(9, target.bid, target.text.slice(0, 5), 'Davor eingefügt.'), suggestion_kind: 'insert_before' }] };
  const xml = await partOf(await buildDocxProfile(b, opts), 'word/document.xml');
  const ins = xml.indexOf('Davor eingefügt.');
  const mark = xml.indexOf(`w:name="_sw_${target.bid}"`);
  assert.ok(ins > 0 && mark > 0, 'beide im Dokument');
  assert.ok(ins < mark, 'Einfügung steht vor dem Block');
  assert.match(xml, /<w:ins [^>]*w:author="Lea"[^>]*>[\s\S]*?Davor eingefügt\./);
  assert.doesNotMatch(xml.slice(mark, mark + 3000), /<w:del /, 'der Block selbst bleibt unmarkiert');
  assert.deepEqual(opts.reviewStats, { suggestions: 1, comments: 0, skipped: 0 });
});

test('Neuer Absatz hinter einer Liste am Abschnittsende: hinter die Liste, nicht in den letzten Punkt', () => {
  const blocks = blocksFromPages([
    { id: 1, html: '<p data-bid="p1">Davor steht das.</p><ul data-bid="l1"><li><p data-bid="i1">Erster Punkt</p></li><li><ol data-bid="l2"><li><p data-bid="i2">Letzter Punkt</p></li></ol></li></ul>' },
    { id: 2, html: '<p data-bid="p2">Nächster Abschnitt.</p>' },
  ]);
  const doc = { paragraphs: [
    para([['same', 'Letzter Punkt']], { bookmarks: ['i2'], list: true }),
    para([['ins', 'Neue Prosa dahinter.']], { bookmarks: [], markIns: { author: 'L', date: null } }),
    para([['same', 'Nächster Abschnitt.']], { bookmarks: ['p2'] }),
  ] };
  const r = deriveReview(doc, blocks);
  assert.deepEqual(r.suggestions.map(s => [s.kind, s.bid, s.text]), [['insert_after', 'l1', 'Neue Prosa dahinter.']]);
  const last = deriveReview({ paragraphs: doc.paragraphs.slice(0, 2) }, blocks);
  assert.deepEqual(last.suggestions.map(s => [s.kind, s.bid]), [['insert_after', 'l1']]);
});

test('Absatz samt beider Absatzmarken gelöscht: das Zusammenwachsen der Nachbarn wird gemeldet', () => {
  const blocks = [blk('Erster Absatz.', 'b1'), blk('Zweiter Absatz.', 'b2'), blk('Dritter Absatz.', 'b3')];
  const M = { author: 'L', date: null };
  const run = (secondMark) => deriveReview({ paragraphs: [
    para([['same', 'Erster Absatz.']], { markDel: M }),
    para([['del', 'Zweiter Absatz.']], { bookmarks: ['b2'], markDel: secondMark }),
    para([['same', 'Dritter Absatz.']], { bookmarks: ['b3'] }),
  ] }, blocks).report.filter(x => x.kind === 'structure').length;
  assert.equal(run(M), 1);
  assert.equal(run(null), 0, 'nur der Absatz dazwischen fällt weg');
});

test('Export: Antwort des Autors ohne Anzeigenamen heisst nicht «Leser»', async () => {
  const b = demoBundle();
  const [first] = blocksOf(b);
  const threads = [{ id: 2, anchor_bid: first.bid, anchor_quote: 'Gregor Samsa', suggestion_text: null, reader_name: null, is_author: 0,
    body: 'Name kursiv?', created_at: '2026-12-01T10:05:00.000Z',
    replies: [{ id: 3, author_display_name: null, reader_name: null, is_author: 1, body: 'Nein.', created_at: '2026-12-02T08:00:00.000Z' }] }];
  const comments = await partOf(await buildDocxProfile(b, { lang: 'de', reviewThreads: threads }), 'word/comments.xml');
  assert.deepEqual([...comments.matchAll(/w:author="([^"]*)"/g)].map(m => m[1]), ['Leser', 'Autor']);
});
