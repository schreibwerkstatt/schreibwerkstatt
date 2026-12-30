// Word-Rücklauf (docs/word-review.md): OOXML, wie Word und LibreOffice es
// wirklich speichern — verschachtelte Änderungen, Kommentare ohne Bereich,
// Antwortketten, Teile unter anderem Namen, Änderungen ausserhalb des
// Fliesstexts — und was derive.js daraus macht. Das XML entsteht zur Laufzeit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const JSZip = require('jszip');
const { buildDocxProfile } = require('../../lib/export-builders/docx');
const { readReviewDocx, parseDocumentXml, parseComments } = require('../../lib/docx-review/parse');
const { deriveReview } = require('../../lib/docx-review/derive');
const { blocksFromPages } = require('../../lib/docx-review/blocks');

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" '
  + 'xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml" xmlns:w16du="http://schemas.microsoft.com/office/word/2023/wordml/word16du" '
  + 'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';
const L = 'w:id="9" w:author="L" w:date="2026-12-20T09:30:00Z"';
const M = 'w:id="8" w:author="M" w:date="2026-12-20T09:30:00Z"';
const bm = (b) => `<w:bookmarkStart w:id="1" w:name="_sw_${b}"/><w:bookmarkEnd w:id="1"/>`;
const r = (t) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`;
const d = (t, a = L) => `<w:del ${a}><w:r><w:delText xml:space="preserve">${t}</w:delText></w:r></w:del>`;
const i = (t, a = L) => `<w:ins ${a}>${r(t)}</w:ins>`;
const p = (inner, mark = '', pPr = '') => `<w:p>${mark || pPr ? `<w:pPr>${pPr}${mark ? `<w:rPr>${mark}</w:rPr>` : ''}</w:pPr>` : ''}${inner}</w:p>`;
const INS = `<w:ins ${L}/>`;
const DEL = `<w:del ${L}/>`;
const NUM = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr>';
const wrap = (body) => `<w:document ${NS}><w:body>${body}</w:body></w:document>`;
const doc = (body, comments = []) => ({ paragraphs: parseDocumentXml(wrap(body)), comments });
const cs = (id, t) => `<w:commentRangeStart w:id="${id}"/>${r(t)}<w:commentRangeEnd w:id="${id}"/>`;
const com = (id, text, extra = {}) => ({ id: String(id), author: 'L', date: null, text, parentId: null, ...extra });
const blk = (bid, text, extra = {}) => ({ bid, pageId: 1, text, leaf: true, ...extra });
const list = (x) => x.suggestions.map(s => [s.kind, s.bid, s.text]);
const kinds = (x) => x.report.map(e => e.kind);

const b1 = 'aaaaaaaa', b2 = 'bbbbbbbb', b3 = 'cccccccc';
const T1 = 'Der Hund bellt laut im Hof hinter dem Haus.';
const T2 = 'Die Katze schläft am warmen Ofen in der Küche.';
const T3 = 'Das Pferd steht ruhig auf der Weide am Bach.';
const B = [blk(b1, T1), blk(b2, T2), blk(b3, T3)];

// ── Absatz gelöscht und neu geschrieben ─────────────────────────────────────
test('Neuer Absatz hinter einem gelöschten hängt am letzten bleibenden Block davor', () => {
  const x = deriveReview(doc(p(bm(b1) + r(T1)) + p(bm(b2) + d(T2), DEL) + p(i('Neu geschrieben.'), INS) + p(bm(b3) + r(T3))), B);
  assert.deepEqual(list(x), [['delete_block', b2, ''], ['insert_after', b1, 'Neu geschrieben.']]);
  assert.deepEqual(x.report, []);
});

test('Erster Absatz des Kapitels neu geschrieben → insert_before am nächsten bleibenden Block', () => {
  const x = deriveReview(doc(p(r('Kapitel eins')) + p(bm(b1) + d(T1), DEL) + p(i('Neuer Anfang.'), INS) + p(bm(b2) + d(T2), DEL) + p(bm(b3) + r(T3))), B);
  assert.deepEqual(list(x), [['delete_block', b1, ''], ['delete_block', b2, ''], ['insert_before', b3, 'Neuer Anfang.']]);
});

test('Einziger Absatz des Kapitels neu geschrieben: Einfügung am gelöschten Block, vor dessen Löschung', () => {
  const x = deriveReview(doc(p(r('Kapitel eins')) + p(bm(b1) + d(T1), DEL) + p(i('Alles neu.'), INS) + p(r('Kapitel zwei')) + p(bm(b2) + r(T2))), B);
  assert.deepEqual(list(x), [['insert_after', b1, 'Alles neu.'], ['delete_block', b1, '']]);
  assert.deepEqual(x.report, []);
});

test('Gelöschter erster Absatz eines Abschnitts ohne Titel davor: Einfügung bleibt in dessen Abschnitt', () => {
  const blocks = [blk(b1, T1), blk(b2, T2, { pageId: 2 }), blk(b3, T3, { pageId: 2 })];
  const x = deriveReview(doc(p(bm(b1) + r(T1)) + p(bm(b2) + d(T2), DEL) + p(i('Neu.'), INS) + p(bm(b3) + r(T3))), blocks);
  assert.deepEqual(list(x), [['delete_block', b2, ''], ['insert_before', b3, 'Neu.']]);
});

test('Gleicher neuer Absatz vor und hinter einem gelöschten: beide bleiben', () => {
  const x = deriveReview(doc(p(bm(b1) + r(T1)) + p(i('* * *'), INS) + p(bm(b2) + d(T2), DEL) + p(i('* * *'), INS) + p(bm(b3) + r(T3))), B);
  assert.equal(x.suggestions.filter(s => s.kind === 'insert_after').length, 2);
});

// ── Lesen: Änderungen in Änderungen ─────────────────────────────────────────
test('Löschung in einer Einfügung war nie Text: weder im Original noch im Ersatz', () => {
  const nested = `<w:ins ${L}><w:r><w:t>Wolf</w:t></w:r><w:del ${M}><w:r><w:delText xml:space="preserve"> graue</w:delText></w:r></w:del></w:ins>`;
  let x = deriveReview(doc(p(bm(b1) + r('Der ') + d('Hund') + nested + r(' bellt laut im Hof hinter dem Haus.'))), B);
  assert.deepEqual(x.suggestions.map(s => [s.quote, s.text]), [['Hund', 'Wolf']]);
  assert.deepEqual(x.report, []);
  // Ganzer eingefügter Absatz, wieder gelöscht: nichts bleibt.
  x = deriveReview(doc(p(bm(b1) + r(T1)) + p(`<w:ins ${L}>${d('Neuer Absatz, wieder verworfen.', M)}</w:ins>`, INS + DEL) + p(bm(b2) + r(T2))), B);
  assert.deepEqual([x.suggestions, x.report], [[], []]);
  // Verschoben und am neuen Ort gelöscht.
  x = deriveReview(doc(p(bm(b1) + r('Der Hund ') + `<w:moveTo ${L}>${d('oft ', M)}</w:moveTo>` + r('bellt laut im Hof hinter dem Haus.'))), B);
  assert.deepEqual([x.suggestions, x.report], [[], []]);
});

test('Absatzmarke eingefügt und wieder gelöscht: beide Teile sind ein Absatz', () => {
  const x = deriveReview(doc(p(bm(b1) + r('Der Hund bellt laut '), INS + DEL) + p(r('im ') + d('Hof') + i('Garten') + r(' hinter dem Haus.'))), B);
  assert.deepEqual(x.suggestions.map(s => [s.bid, s.quote, s.text]), [[b1, 'Hof', 'Garten']]);
  assert.deepEqual(x.report, []);
});

test('Verschobener Absatz: Marken als moveFrom/moveTo gelten wie gelöscht/eingefügt', () => {
  const [a, b] = parseDocumentXml(wrap(p('', `<w:moveFrom ${L}/>`) + p('', `<w:moveTo ${L}/>`)));
  assert.equal(a.markDel?.author, 'L');
  assert.equal(b.markIns?.author, 'L');
});

test('Geschütztes und weiches Trennzeichen kommen als U+2011/U+00AD an', () => {
  const text = 'Donau­dampf‑Schiff kam an.';
  const x = deriveReview(doc(p(bm(b1) + '<w:r><w:t>Donau</w:t><w:softHyphen/><w:t>dampf</w:t><w:noBreakHyphen/></w:r>' + d('Schiff') + i('Boot') + r(' kam an.'))), [blk(b1, text)]);
  assert.deepEqual(x.suggestions.map(s => [s.quote, s.text]), [['Donau­dampf‑Schiff', 'Donau­dampf‑Boot']]);
});

test('dateUtc geht der Ortszeit in w:date vor', () => {
  const [q] = parseDocumentXml(wrap(p(`<w:ins ${L} w16du:dateUtc="2026-12-20T08:30:00Z">${r('x')}</w:ins>`)));
  assert.equal(q.segs[0].date, '2026-12-20T08:30:00Z');
});

// ── Lesen: Kommentare ───────────────────────────────────────────────────────
test('Kommentar ohne Bereich verankert an seinem Verweis', () => {
  const x = deriveReview(doc(p(bm(b1) + r('Der Hund') + '<w:r><w:commentReference w:id="1"/></w:r>' + r(' bellt laut im Hof hinter dem Haus.')), [com(1, 'Punkt')]), B);
  assert.deepEqual(x.comments.map(c => [c.bid, c.quote]), [[b1, 'Hund']]);
  assert.deepEqual(x.report, []);
});

test('Kommentar-Bereich zwischen den Absätzen', () => {
  const x = deriveReview(doc(`<w:commentRangeStart w:id="1"/>${p(bm(b1) + r(T1))}<w:commentRangeEnd w:id="1"/>`, [com(1, 'Ganzer Absatz')]), B);
  assert.deepEqual(x.comments.map(c => [c.bid, c.quote]), [[b1, T1]]);
});

test('Antwort auf eine Antwort hängt an der Wurzel; Umbruch im Kommentar bleibt', () => {
  const c = (id, body) => `<w:comment w:id="${id}" w:author="L"><w:p w14:paraId="0000000${id}">${body}</w:p></w:comment>`;
  const e = (id, par) => `<w15:commentEx w15:paraId="0000000${id}"${par ? ` w15:paraIdParent="0000000${par}"` : ''} w15:done="0"/>`;
  const list2 = parseComments(`<w:comments ${NS}>${c(1, '<w:r><w:t>a</w:t><w:br/><w:t>b</w:t></w:r>')}${c(2, r('zwei'))}${c(3, r('drei'))}</w:comments>`,
    `<w15:commentsEx ${NS}>${e(1)}${e(2, 1)}${e(3, 2)}</w15:commentsEx>`);
  assert.deepEqual(list2.map(x => x.parentId), [null, '1', '1']);
  assert.equal(list2[0].text, 'a\nb');
});

async function zipDoc(parts) {
  const z = new JSZip();
  for (const [n, x] of Object.entries(parts)) z.file(n, x);
  return z.generateAsync({ type: 'nodebuffer' });
}
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rels = (items) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([t, target], k) => `<Relationship Id="r${k}" Type="${t.includes(':') ? t : `${REL}/${t}`}" Target="${target}"/>`).join('')}</Relationships>`;

test('Teile werden über die Relationships gefunden, nicht über feste Namen', async () => {
  const buf = await zipDoc({
    '_rels/.rels': rels([['officeDocument', '/word/document2.xml']]),
    'word/document2.xml': wrap(p(bm(b1) + cs(1, 'Der') + r(' Hund'))),
    'word/_rels/document2.xml.rels': rels([['comments', 'comments7.xml'],
      ['http://schemas.microsoft.com/office/2011/relationships/commentsExtended', '/word/ext/ce.xml'],
      ['http://schemas.microsoft.com/office/2016/09/relationships/commentsIds', 'ids.xml'],
      ['http://schemas.microsoft.com/office/2018/08/relationships/commentsExtensible', 'cex.xml']]),
    'word/comments7.xml': `<w:comments ${NS}><w:comment w:id="1" w:author="L" w:date="2026-12-20T09:30:00Z"><w:p w14:paraId="0000000A">${r('Hm?')}</w:p></w:comment></w:comments>`,
    'word/ext/ce.xml': `<w15:commentsEx ${NS}><w15:commentEx w15:paraId="0000000A" w15:done="1"/></w15:commentsEx>`,
    'word/ids.xml': '<w16cid:commentsIds xmlns:w16cid="x"><w16cid:commentId w16cid:paraId="0000000A" w16cid:durableId="77"/></w16cid:commentsIds>',
    'word/cex.xml': '<w16cex:commentsExtensible xmlns:w16cex="x"><w16cex:commentExtensible w16cex:durableId="77" w16cex:dateUtc="2026-12-20T08:30:00Z"/></w16cex:commentsExtensible>',
  });
  const x = await readReviewDocx(buf);
  assert.equal(x.paragraphs.length, 1);
  assert.deepEqual(x.comments.map(c => [c.text, c.done, c.date]), [['Hm?', true, '2026-12-20T08:30:00Z']]);
});

test('Änderungen in Fussnoten, Textfeldern und Kopfzeilen stehen im Bericht', async () => {
  const box = (c) => `<w:txbxContent>${p(c)}</w:txbxContent>`;
  const buf = await zipDoc({
    'word/document.xml': wrap(p(bm(b1) + r(T1) + `<w:r><mc:AlternateContent><mc:Choice>${box(d('alt') + i('neu'))}</mc:Choice><mc:Fallback>${box(d('alt') + i('neu'))}</mc:Fallback></mc:AlternateContent></w:r>`)),
    'word/_rels/document.xml.rels': rels([['footnotes', 'footnotes.xml'], ['endnotes', 'endnotes.xml'], ['header', 'header1.xml']]),
    'word/footnotes.xml': `<w:footnotes ${NS}><w:footnote>${p(r('S. ') + d('12') + i('13') + r(' und ') + i('14'))}</w:footnote></w:footnotes>`,
    'word/endnotes.xml': `<w:endnotes ${NS}><w:endnote>${p(d('weg'))}</w:endnote></w:endnotes>`,
    'word/header1.xml': `<w:hdr ${NS}>${p(i('Kopf'))}</w:hdr>`,
  });
  const x = deriveReview(await readReviewDocx(buf), B);
  assert.deepEqual(x.suggestions, []);
  assert.deepEqual(x.report, [{ kind: 'notes', count: 3 }, { kind: 'textbox', count: 1 }, { kind: 'headerFooter', count: 1 }]);
  assert.equal(x.unmatched, 5);
});

// ── Ableiten ────────────────────────────────────────────────────────────────
test('Absätze verschmolzen ohne Textänderung → Bericht structure', () => {
  const x = deriveReview(doc(p(bm(b1) + r(T1), DEL) + p(bm(b2) + r(T2))), B);
  assert.deepEqual(kinds(x), ['structure']);
});

test('Marke davor samt folgendem Absatz gelöscht: nur die Löschung, kein structure', () => {
  const x = deriveReview(doc(p(bm(b1) + r(T1), DEL) + p(bm(b2) + d(T2)) + p(bm(b3) + r(T3))), B);
  assert.deepEqual(list(x), [['delete_block', b2, '']]);
  assert.deepEqual(x.report, []);
});

test('Gleichlautende Kommentare an verschiedenen Stellen bleiben, auch mit Antwort', () => {
  const body = p(bm(b1) + r('Der ') + cs(1, 'Hund') + r(' bellt laut im ') + cs(2, 'Hof') + r(' hinter dem Haus.'));
  const comments = [com(1, 'Wiederholung'), com(2, 'Wiederholung'), com(3, 'Warum?', { parentId: '2' })];
  const x = deriveReview(doc(body, comments), B);
  assert.deepEqual(x.comments.map(c => [c.quote, c.replies.length]), [['Hund', 0], ['Hof', 1]]);
  assert.deepEqual(x.report, []);
  // Bestand mit einem der beiden: genau der zählt als vorhanden, die Antwort gehört zum anderen.
  const y = deriveReview(doc(body, comments), B, { existing: { suggestions: [], comments: [{ id: 5, bid: b1, quote: 'Hof', body: 'Wiederholung', replies: [] }] } });
  assert.deepEqual(y.comments.map(c => c.quote), ['Hund']);
  assert.deepEqual(y.replies.map(c => [c.parentId, c.body]), [[5, 'Warum?']]);
});

test('Kommentar, der beim ersten Mal ohne Anker blieb, kommt nicht doppelt', () => {
  const x = deriveReview(doc(p(bm(b1) + cs(1, 'Anderer') + r(' Text.')), [com(1, 'Hm')]), B, { existing: { suggestions: [], comments: [{ id: 4, bid: null, body: 'Hm', replies: [] }] } });
  assert.deepEqual(x.comments, []);
});

test('Lesezeichen am neuen Absatz (Enter am Anfang): neuer Absatz, das Original folgt', () => {
  const short = [blk(b1, 'Ja.'), blk(b2, 'Ja.')];
  const x = deriveReview(doc(p(r('Titel')) + p(bm(b1) + i('Ganz neu davor.'), INS) + p(r('Ja') + d('.') + i('!')) + p(bm(b2) + r('Ja.'))), short);
  assert.deepEqual(list(x), [['insert_before', b1, 'Ganz neu davor.'], ['replace', b1, 'Ja!']]);
  assert.deepEqual(x.report, []);
});

test('Neuer Listenpunkt steht im Bericht', () => {
  const blocks = [blk(b1, 'Erster Punkt der langen ListeZweiter Punkt der langen Liste', { list: true })];
  let x = deriveReview(doc(p(r('Erster Punkt der langen Liste'), '', NUM) + p(i('Neuer Punkt'), INS, NUM) + p(r('Zweiter Punkt der langen Liste'), '', NUM)), blocks);
  assert.deepEqual(x.suggestions, []);
  assert.deepEqual(x.report, [{ kind: 'listItem', text: 'Neuer Punkt', author: 'L' }]);
  x = deriveReview(doc(p(r('Erster Punkt der langen Liste')) + p(i('Ohne Nummerierung'), INS) + p(r('Zweiter Punkt der langen Liste'))), blocks);
  assert.deepEqual(kinds(x), ['listItem']);
  // Absatz hinter der Liste ist keiner.
  x = deriveReview(doc(p(r('Zweiter Punkt der langen Liste'), '', NUM) + p(i('Danach.'), INS)), blocks);
  assert.deepEqual(list(x), [['insert_after', b1, 'Danach.']]);
});

test('Neue Liste mitten in Prosa wird ein Vorschlag, wie ein einzelner Punkt', () => {
  const x = deriveReview(doc(p(bm(b1) + r(T1)) + p(i('Punkt 1'), INS, NUM) + p(i('Punkt 2'), INS, NUM) + p(bm(b2) + r(T2))), B);
  assert.deepEqual(list(x), [['insert_after', b1, 'Punkt 1\n\nPunkt 2']]);
  assert.deepEqual(x.report, []);
});

test('Mehrere neue Listenpunkte: jeder steht mit seinem Text im Bericht', () => {
  const blocks = [blk(b1, 'Erster Punkt der langen ListeZweiter Punkt der langen Liste', { list: true })];
  const long = 'Wort '.repeat(60).trim();
  const x = deriveReview(doc(p(r('Erster Punkt der langen Liste'), '', NUM) + p(i(long), INS, NUM) + p(i('Zwei'), INS, NUM) + p(r('Zweiter Punkt der langen Liste'), '', NUM)), blocks);
  assert.deepEqual(x.report.map(e => [e.kind, e.text]), [['listItem', long], ['listItem', 'Zwei']]);
});

test('Prosa nach einer Liste, deren Punkte eigene Blöcke sind: vor den nächsten Absatz, nicht in den Punkt', () => {
  const blocks = blocksFromPages([{ id: 1, html: `<ul data-bid="dddddddd"><li><p data-bid="${b1}">${T1}</p></li><li><p data-bid="${b2}">${T2}</p></li></ul><p data-bid="${b3}">${T3}</p>` }]);
  const x = deriveReview(doc(p(bm(b1) + r(T1), '', NUM) + p(bm(b2) + r(T2), '', NUM) + p(i('Neuer Absatz.'), INS) + p(bm(b3) + r(T3))), blocks);
  assert.deepEqual(list(x), [['insert_before', b3, 'Neuer Absatz.']]);
});

test('Geschütztes Leerzeichen im neuen Absatz bleibt', () => {
  const x = deriveReview(doc(p(bm(b1) + r(T1)) + p(i('Noch  12 km weit. '), INS)), B);
  assert.equal(x.suggestions[0].text, 'Noch 12 km weit.');
});

const bundle = (html) => ({ scope: 'book', book: { id: 1, name: 'B' }, groups: [{ chapterId: 1, chapter: { id: 1, name: 'K', parent_chapter_id: null }, pages: [{ p: { id: 1, name: 'S' }, pd: { html } }] }] });
const deleteAll = (doc2, bid) => {
  for (const q of doc2.paragraphs) if (q.bookmarks.includes(bid)) { q.segs = q.segs.map(s => ({ ...s, kind: 'del', author: 'L' })); q.markDel = { author: 'L', date: null }; }
  return doc2;
};

test('Gelöschter Absatz mit Querverweis (Beschriftung beim Export frisch gesetzt) oder <br> im Titel', async () => {
  const html = `<h2 data-bid="${b1}">Titel<br>zweite</h2><p data-bid="${b2}">Siehe <span class="xref" data-xref="chapter" data-xref-id="1">Kapitel 9</span> im Buch dort.</p><p data-bid="${b3}">${T3}</p>`;
  const blocks = blocksFromPages([{ id: 1, html }]);
  const src = await buildDocxProfile(bundle(html), { lang: 'de' });
  for (const [bid, quote] of [[b1, 'Titelzweite'], [b2, 'Siehe Kapitel 9 im Buch dort.']]) {
    const x = deriveReview(deleteAll(await readReviewDocx(src), bid), blocks);
    assert.deepEqual(x.suggestions.map(s => [s.kind, s.bid, s.quote]), [['delete_block', bid, quote]]);
    assert.deepEqual(x.report, []);
  }
  // Text neben dem Verweis inzwischen geändert: keine Löschung.
  const changed = blocksFromPages([{ id: 1, html: html.replace('im Buch dort', 'im Band dort') }]);
  assert.deepEqual(deriveReview(deleteAll(await readReviewDocx(src), b2), changed).suggestions, []);
});

// ── Export: Kommentare und Antworten ────────────────────────────────────────
const th = (id, bid, quote, text, x = {}) => ({ id, anchor_bid: bid, anchor_quote: quote, anchor_start: 0, suggestion_text: text, suggestion_state: 'open',
  suggestion_kind: 'replace', reader_name: 'Lea', created_at: '2026-12-01T10:00:00.000Z', body: '', replies: [], ...x });
const rep = (id, body) => ({ id, body, reader_name: 'A', created_at: '2026-12-02T10:00:00.000Z' });
const HTML = `<p data-bid="${b1}">${T1}</p><p data-bid="${b2}">${T2}</p>`;
// Form von routes/jobs/word-review.js#existingOf.
const existingFrom = (threads) => ({
  suggestions: threads.filter(t => t.suggestion_text != null).map(t => ({ bid: t.anchor_bid, quote: t.anchor_quote, text: t.suggestion_text, kind: t.suggestion_kind })),
  comments: threads.map(t => ({ id: t.id, bid: t.anchor_bid, quote: t.anchor_quote, body: t.body, replies: t.replies.map(x => x.body) })),
});

test('Export: jede Antwort trägt eigenen Bereich und Verweis', async () => {
  const threads = [th(1, b1, 'Hund', null, { suggestion_kind: null, body: 'Welcher?', replies: [rep(2, 'Der eine.'), rep(3, 'Gut.')] })];
  const xml = await (await JSZip.loadAsync(await buildDocxProfile(bundle(HTML), { lang: 'de', reviewThreads: threads }))).file('word/document.xml').async('string');
  for (const tag of ['commentRangeStart', 'commentRangeEnd', 'commentReference']) {
    assert.deepEqual([...xml.matchAll(new RegExp(`<w:${tag} w:id="(\\d+)"`, 'g'))].map(m => m[1]), ['0', '1', '2'], tag);
  }
});

test('Export: Antworten an Vorschlägen ohne Begründung gehen mit, auch an Einfügungen; der Rückweg bringt nichts doppelt', async () => {
  const threads = [
    th(1, b1, 'Hund', 'Wolf', { replies: [rep(11, 'Nein, Hund bleibt.')] }),
    th(2, b1, 'Haus', 'Stall', { replies: [rep(12, 'Ja, Stall.')] }),
    th(3, b1, 'Haus.', 'Neu eingefügt.', { suggestion_kind: 'insert_after', body: 'Fehlt hier.', replies: [rep(13, 'Stimmt.')] }),
    th(4, b2, 'Die', 'Davor.', { suggestion_kind: 'insert_before', replies: [rep(14, 'Wozu?')] }),
  ];
  const opts = { lang: 'de', reviewThreads: threads };
  const x = await readReviewDocx(await buildDocxProfile(bundle(HTML), opts));
  assert.deepEqual(opts.reviewStats, { suggestions: 4, comments: 4, skipped: 0 });
  assert.deepEqual(x.comments.filter(c => c.parentId).map(c => c.text), ['Nein, Hund bleibt.', 'Ja, Stall.', 'Stimmt.', 'Wozu?']);
  const blocks = blocksFromPages([{ id: 1, html: HTML }]);
  const y = deriveReview(x, blocks, { existing: existingFrom(threads) });
  assert.deepEqual([y.suggestions, y.comments, y.replies], [[], [], []]);
  assert.deepEqual(kinds(y), ['duplicate']);
  // Eine in Word neue Antwort findet genau ihren Vorschlag.
  const ja = x.comments.find(c => c.text === 'Ja, Stall.');
  x.comments.push(com(99, 'Neu dazu.', { parentId: ja.parentId }));
  assert.deepEqual(deriveReview(x, blocks, { existing: existingFrom(threads) }).replies.map(q => [q.parentId, q.body]), [[2, 'Neu dazu.']]);
});

test('Neuer Kommentar an einem neuen Absatz zeigt auf die Einfügestelle', () => {
  const x = deriveReview(doc(p(bm(b1) + r(T1)) + p(`<w:commentRangeStart w:id="1"/>${i('Neuer Absatz.')}<w:commentRangeEnd w:id="1"/>`, INS), [com(1, 'Passt das?')]), B);
  assert.deepEqual(x.comments.map(c => [c.bid, c.quote]), [[b1, x.suggestions[0].quote]]);
  assert.deepEqual(x.report, []);
});

test('Rundweg: vorhandene Löschung und Einfügung am selben Block sind beide Dubletten', async () => {
  const threads = [th(1, b1, T1, '', { suggestion_kind: 'delete_block' }), th(2, b1, 'Haus.', 'Ersatzabsatz.', { suggestion_kind: 'insert_after', body: 'Besser so.' })];
  const html = `<p data-bid="${b3}">${T3}</p>${HTML}`;
  const x = await readReviewDocx(await buildDocxProfile(bundle(html), { lang: 'de', reviewThreads: threads }));
  const y = deriveReview(x, blocksFromPages([{ id: 1, html }]), { existing: existingFrom(threads) });
  assert.deepEqual([y.suggestions, y.comments], [[], []]);
});

test('Prosa nach einer Liste: vor einem gelöschten Absatz hängt sie an der Liste, mitten in der Liste am Punkt davor', () => {
  const L = 'dddddddddddddd04';
  const blocks = blocksFromPages([{ id: 1, html: `<ul data-bid="${L}"><li><p data-bid="${b1}">${T1}</p></li><li><p data-bid="${b2}">${T2}</p></li></ul><p data-bid="${b3}">${T3}</p>` }]);
  let x = deriveReview(doc(p(bm(b1) + r(T1), '', NUM) + p(bm(b2) + r(T2), '', NUM) + p(i('Neuer Absatz.'), INS) + p(bm(b3) + d(T3), DEL)), blocks);
  assert.deepEqual(list(x), [['insert_after', L, 'Neuer Absatz.'], ['delete_block', b3, '']]);
  // Danach folgt ein neuer Punkt derselben Liste: hinter der ganzen Liste stünde der Absatz falsch.
  x = deriveReview(doc(p(bm(b1) + r(T1), '', NUM) + p(i('Zwischentext.'), INS) + p(i('Neuer Punkt.'), INS, NUM) + p(bm(b2) + r(T2), '', NUM)), blocks);
  assert.deepEqual(list(x), [['insert_after', b1, 'Zwischentext.']]);
  assert.deepEqual(kinds(x), ['listItem']);
});
