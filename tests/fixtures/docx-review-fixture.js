'use strict';
// Testdaten für den Word-Rücklauf (docs/word-review.md), zur Laufzeit erzeugt
// (kein Binär-Fixture im Repo): ein Buch wird über den echten DOCX-Export
// ausgegeben, danach überarbeitet ein simuliertes Lektorat die Datei so, wie
// Word es mit eingeschalteter Änderungsverfolgung speichert — `w:del`/`w:ins`
// mit Urheber und Datum, neue und gelöschte Absätze, Kommentare mit Antwort.
//
// `stripBookmarks` simuliert eine Software, die die versteckten Lesezeichen
// beim Speichern verliert (dann muss der Import über den Text zuordnen).
//
// Konsumenten: tests/unit/docx-review.test.mjs, tests/integration/word-review.test.js,
// scripts/docx-review-demo.js (Datei zum Ausprobieren in der App).

const JSZip = require('jszip');
const { buildDocxProfile } = require('../../lib/export-builders/docx');
const { DEMO_PROSE } = require('../../lib/demo-book');

const LEKTORAT = 'Lektorat Verlag';
const DATE = '2026-12-20T09:30:00Z';

const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const htmlEsc = xmlEsc;

/** Bundle (Form von lib/load-contents) aus dem Demo-Buch; Block-IDs deterministisch. */
function demoBundle({ bookId = 1 } = {}) {
  let n = 0;
  const bid = () => (++n).toString(16).padStart(16, 'a');
  let pageId = 0;
  const groups = DEMO_PROSE.map((ch, ci) => ({
    chapterId: ci + 1,
    chapter: { id: ci + 1, name: ch.chapter, parent_chapter_id: null },
    pages: ch.pages.map(pg => ({
      p: { id: ++pageId, name: pg.name },
      pd: { html: pg.blocks.map(t => `<p data-bid="${bid()}">${htmlEsc(t)}</p>`).join('') },
    })),
  }));
  return { scope: 'book', book: { id: bookId, name: 'Beispiel: Die Verwandlung' }, groups };
}

let _rev = 900000;
const revAttrs = (author = LEKTORAT, date = DATE) => `w:id="${_rev++}" w:author="${xmlEsc(author)}" w:date="${date}"`;

// Run, dessen Text `find` enthält, an der Fundstelle teilen. Liefert
// { before, rPr, pre, hit, post, after } oder null.
function splitRunAt(xml, find, from = 0) {
  const needle = xmlEsc(find);
  const re = /<w:r>(<w:rPr>[\s\S]*?<\/w:rPr>)?<w:t xml:space="preserve">([^<]*)<\/w:t><\/w:r>/g;
  re.lastIndex = from;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const i = m[2].indexOf(needle);
    if (i < 0) continue;
    return {
      start: m.index, end: m.index + m[0].length, rPr: m[1] || '',
      pre: m[2].slice(0, i), hit: needle, post: m[2].slice(i + needle.length),
    };
  }
  return null;
}

const run = (rPr, text) => (text ? `<w:r>${rPr}<w:t xml:space="preserve">${text}</w:t></w:r>` : '');
const delRun = (rPr, text) => `<w:r>${rPr}<w:delText xml:space="preserve">${text}</w:delText></w:r>`;

/** Ersetzung `find` → `replace` als Löschung + Einfügung (replace leer = nur Löschung, find leer + `at` = Einfügung). */
function trackReplace(xml, { find, replace = '', author, date }) {
  const s = splitRunAt(xml, find);
  if (!s) throw new Error(`Fixture: «${find}» nicht im Dokument`);
  const del = s.hit ? `<w:del ${revAttrs(author, date)}>${delRun(s.rPr, s.hit)}</w:del>` : '';
  const ins = replace ? `<w:ins ${revAttrs(author, date)}>${run(s.rPr, xmlEsc(replace))}</w:ins>` : '';
  return xml.slice(0, s.start) + run(s.rPr, s.pre) + del + ins + run(s.rPr, s.post) + xml.slice(s.end);
}

// Absatz (`<w:p>…</w:p>`), der `find` enthält.
function paragraphAt(xml, find) {
  const needle = xmlEsc(find);
  const i = xml.indexOf(needle);
  if (i < 0) throw new Error(`Fixture: Absatz mit «${find}» fehlt`);
  const start = xml.lastIndexOf('<w:p>', i) >= xml.lastIndexOf('<w:p ', i) ? xml.lastIndexOf('<w:p>', i) : xml.lastIndexOf('<w:p ', i);
  const end = xml.indexOf('</w:p>', i) + '</w:p>'.length;
  return { start, end };
}

function insertParagraphAfter(xml, { after, text, author, date }) {
  const { end } = paragraphAt(xml, after);
  const p = `<w:p><w:pPr><w:rPr><w:ins ${revAttrs(author, date)}/></w:rPr></w:pPr><w:ins ${revAttrs(author, date)}>${run('', xmlEsc(text))}</w:ins></w:p>`;
  return xml.slice(0, end) + p + xml.slice(end);
}

function deleteParagraph(xml, { containing, author, date }) {
  const { start, end } = paragraphAt(xml, containing);
  let p = xml.slice(start, end);
  p = p.replace(/<w:r>(<w:rPr>[\s\S]*?<\/w:rPr>)?<w:t xml:space="preserve">([^<]*)<\/w:t><\/w:r>/g,
    (_, rPr, t) => `<w:del ${revAttrs(author, date)}>${delRun(rPr || '', t)}</w:del>`);
  p = p.replace(/^<w:p>(<w:pPr>)?/, (m, pPr) => (pPr ? `<w:p><w:pPr><w:rPr><w:del ${revAttrs(author, date)}/></w:rPr>` : `<w:p><w:pPr><w:rPr><w:del ${revAttrs(author, date)}/></w:rPr></w:pPr>`));
  return xml.slice(0, start) + p + xml.slice(end);
}

function addComment(xml, comments, { on, text, author = LEKTORAT, date = DATE, replies = [] }) {
  const s = splitRunAt(xml, on);
  if (!s) throw new Error(`Fixture: Kommentarstelle «${on}» fehlt`);
  const id = comments.length;
  const paraId = (id + 1).toString(16).toUpperCase().padStart(8, '0');
  comments.push({ id, author, date, text, paraId, parent: null });
  for (const r of replies) {
    const rid = comments.length;
    comments.push({ id: rid, author: r.author, date: r.date || date, text: r.text, paraId: (rid + 1).toString(16).toUpperCase().padStart(8, '0'), parent: paraId });
  }
  const mid = `<w:commentRangeStart w:id="${id}"/>${run(s.rPr, s.hit)}<w:commentRangeEnd w:id="${id}"/><w:r><w:commentReference w:id="${id}"/></w:r>`;
  return xml.slice(0, s.start) + run(s.rPr, s.pre) + mid + run(s.rPr, s.post) + xml.slice(s.end);
}

const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"';

function commentsXml(comments) {
  const body = comments.map(c => `<w:comment w:id="${c.id}" w:author="${xmlEsc(c.author)}" w:date="${c.date}" w:initials="L"><w:p w14:paraId="${c.paraId}"><w:r><w:t xml:space="preserve">${xmlEsc(c.text)}</w:t></w:r></w:p></w:comment>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments ${W_NS}>${body}</w:comments>`;
}
function commentsExtendedXml(comments) {
  const body = comments.map(c => `<w15:commentEx w15:paraId="${c.paraId}"${c.parent ? ` w15:paraIdParent="${c.parent}"` : ''} w15:done="0"/>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w15:commentsEx ${W_NS}>${body}</w15:commentsEx>`;
}

// Package-Teile, damit Word die Kommentare auch öffnet (Content-Types + Relation).
async function registerCommentParts(zip, withExtended) {
  let ct = await zip.file('[Content_Types].xml').async('string');
  const add = (part, type) => {
    if (!ct.includes(`PartName="${part}"`)) ct = ct.replace('</Types>', `<Override PartName="${part}" ContentType="${type}"/></Types>`);
  };
  add('/word/comments.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml');
  if (withExtended) add('/word/commentsExtended.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtended+xml');
  zip.file('[Content_Types].xml', ct);
  let rels = await zip.file('word/_rels/document.xml.rels').async('string');
  const rel = (target, type, id) => {
    if (!rels.includes(`Target="${target}"`)) rels = rels.replace('</Relationships>', `<Relationship Id="${id}" Type="${type}" Target="${target}"/></Relationships>`);
  };
  rel('comments.xml', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments', 'rIdSwComments');
  if (withExtended) rel('commentsExtended.xml', 'http://schemas.microsoft.com/office/2011/relationships/commentsExtended', 'rIdSwCommentsEx');
  zip.file('word/_rels/document.xml.rels', rels);
}

/** Standard-Überarbeitung des Demo-Buchs: was ein Verlagslektorat typischerweise tut. */
const DEMO_EDITS = {
  replace: [
    { find: 'unruhigen Träumen', replace: 'wirren Träumen' },
    { find: 'ungeheueren', replace: 'ungeheuren' },
    { find: 'kaum noch erhalten konnte', replace: 'kaum noch halten konnte' },
    { find: 'gerade siebzehn Jahre alt', replace: 'eben siebzehn geworden', author: 'Mitautorin Mia', date: '2026-12-21T14:00:00Z' },
  ],
  insertAfter: [
    { after: 'Er erkannte den Gang des Vaters', text: 'Lange lag er so und lauschte, bis es im Haus still wurde.' },
  ],
  deleteParagraph: [],
  comments: [
    { on: 'Musterkollektion', text: 'Bitte prüfen: Ist «Musterkollektion» hier das richtige Wort?', replies: [{ author: 'Mitautorin Mia', text: 'Steht so im Original.' }] },
  ],
};

/**
 * Exportiert `bundle` (Default: Demo-Buch) und überarbeitet die Datei.
 * @returns {Promise<Buffer>}
 */
async function makeReviewedDocx({ bundle = demoBundle(), edits = DEMO_EDITS, stripBookmarks = false, exportOpts = {} } = {}) {
  const src = await buildDocxProfile(bundle, { lang: 'de', author: 'Franz Kafka', ...exportOpts });
  const zip = await JSZip.loadAsync(src);
  let xml = await zip.file('word/document.xml').async('string');
  for (const e of edits.replace || []) xml = trackReplace(xml, e);
  for (const e of edits.insertAfter || []) xml = insertParagraphAfter(xml, e);
  for (const e of edits.deleteParagraph || []) xml = deleteParagraph(xml, e);
  const comments = [];
  for (const c of edits.comments || []) xml = addComment(xml, comments, c);
  if (stripBookmarks) xml = xml.replace(/<w:bookmarkStart [^>]*\/>|<w:bookmarkEnd [^>]*\/>/g, '');
  zip.file('word/document.xml', xml);
  if (comments.length) {
    zip.file('word/comments.xml', commentsXml(comments));
    const ext = comments.some(c => c.parent);
    if (ext) zip.file('word/commentsExtended.xml', commentsExtendedXml(comments));
    await registerCommentParts(zip, ext);
  }
  return zip.generateAsync({ type: 'nodebuffer' });
}

module.exports = { demoBundle, makeReviewedDocx, DEMO_EDITS, LEKTORAT };
