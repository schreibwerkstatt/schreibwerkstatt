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
