'use strict';
// Word-Rücklauf, Lese-Seite (docs/word-review.md): DOCX mit Änderungs-
// verfolgung → Absatzmodell. Rein und ohne DB — der Abgleich mit dem Buch
// steckt in ./derive.js.
//
// Eigener Parser statt mammoth: mammoth übernimmt `w:ins` stillschweigend und
// verwirft `w:del`, kennt also nur die angenommene Fassung. Hier braucht es
// beide Fassungen eines Absatzes (Original = unverändert + gelöscht,
// Überarbeitung = unverändert + eingefügt) samt Urheber und Datum.
//
// Absatzmodell:
//   { bookmarks: string[],          // Block-IDs aus `_sw_<bid>`-Lesezeichen
//     segs: [{ t, kind: 'same'|'ins'|'del', author?, date? }],
//     markIns, markDel,             // Absatzmarke eingefügt/gelöscht ({ author, date } | null)
//     commentStarts: { id: offset }, commentEnds: { id: offset },  // Offsets im Original
//     breaks: number[],             // Offsets im Original, an denen ein Zeilenumbruch stand
//     delBreaks: [{ o, author, date }],  // davon in Word gelöscht (w:br in w:del)
//     formatChanges: number }       // Formatänderungen (w:rPrChange/w:pPrChange)

const { DOMParser } = require('linkedom');
const { openCappedZip, DOC_ZIP_LIMITS } = require('../zip-limits');
const { BOOKMARK_RE, PROP_BOOK, PROP_EXPORTED } = require('../export-builders/docx-review');

const parseXml = (xml) => new DOMParser().parseFromString(String(xml || ''), 'text/xml');
const kids = (n) => [...(n?.childNodes || [])].filter(c => c.nodeType === 1);
const attr = (n, name) => (n && n.getAttribute ? n.getAttribute(name) : null);
const meta = (n) => ({ author: attr(n, 'w:author') || '', date: attr(n, 'w:date') || null });

// Zeilenumbruch (`w:br`/`w:cr`, im Export aus `<br>`). Der Blocktext, gegen den
// abgeglichen wird, ist textContent — dort hat `<br>` kein Zeichen. Im Original
// fällt der Umbruch darum weg und wird nur als Wortgrenze gemerkt (`breaks`);
// ein in Word eingefügter Umbruch wird im Ersatztext ein Leerzeichen.
const BR = '\u0000'; // kommt in XML-Text nicht vor

// Container, deren Inhalt zum Absatz gehört (Links, Inhaltssteuerelemente, Felder).
const PASS_THROUGH = new Set(['w:hyperlink', 'w:smartTag', 'w:sdt', 'w:sdtContent', 'w:customXml', 'w:fldSimple', 'w:dir', 'w:bdo']);

function runText(r) {
  let t = '';
  for (const c of kids(r)) {
    switch (c.tagName) {
      case 'w:t': case 'w:delText': t += c.textContent || ''; break;
      case 'w:tab': t += '\t'; break;
      case 'w:br': case 'w:cr': t += BR; break;
      case 'w:noBreakHyphen': t += '-'; break;
      default: break;
    }
  }
  return t;
}

function newPara() {
  return { bookmarks: [], segs: [], markIns: null, markDel: null, commentStarts: {}, commentEnds: {}, breaks: [], delBreaks: [], formatChanges: 0, _orig: 0 };
}

function pushSeg(p, t, kind, m) {
  if (t.includes(BR)) {
    if (kind === 'ins') t = t.split(BR).join(' ');
    else {
      let out = '';
      for (const ch of t) {
        if (ch !== BR) { out += ch; continue; }
        p.breaks.push(p._orig + out.length);
        if (kind === 'del') p.delBreaks.push({ o: p._orig + out.length, author: m?.author || '', date: m?.date || null });
      }
      t = out;
    }
  }
  if (!t) return;
  const last = p.segs[p.segs.length - 1];
  if (last && last.kind === kind && last.author === m?.author && last.date === m?.date) last.t += t;
  else p.segs.push(kind === 'same' ? { t, kind } : { t, kind, author: m?.author || '', date: m?.date || null });
  if (kind !== 'ins') p._orig += t.length;
}

function walkInline(node, p, kind, m) {
  for (const c of kids(node)) {
    const tag = c.tagName;
    if (tag === 'w:r') {
      const rPr = kids(c).find(x => x.tagName === 'w:rPr');
      if (rPr && kids(rPr).some(x => x.tagName === 'w:rPrChange')) p.formatChanges++;
      pushSeg(p, runText(c), kind, m);
    } else if (tag === 'w:ins' || tag === 'w:moveTo') {
      walkInline(c, p, 'ins', meta(c));
    } else if (tag === 'w:del' || tag === 'w:moveFrom') {
      walkInline(c, p, 'del', meta(c));
    } else if (tag === 'w:bookmarkStart') {
      const mm = BOOKMARK_RE.exec(attr(c, 'w:name') || '');
      if (mm) p.bookmarks.push(mm[1]);
    } else if (tag === 'w:commentRangeStart') {
      p.commentStarts[attr(c, 'w:id')] = p._orig;
    } else if (tag === 'w:commentRangeEnd') {
      p.commentEnds[attr(c, 'w:id')] = p._orig;
    } else if (tag === 'w:pPr') {
      if (kids(c).some(x => x.tagName === 'w:pPrChange')) p.formatChanges++;
      const rPr = kids(c).find(x => x.tagName === 'w:rPr');
      for (const x of kids(rPr)) {
        if (x.tagName === 'w:ins') p.markIns = meta(x);
        if (x.tagName === 'w:del') p.markDel = meta(x);
      }
    } else if (PASS_THROUGH.has(tag)) {
      walkInline(c, p, kind, m);
    }
  }
}

/** document.xml → Absätze in Dokumentreihenfolge (auch in Tabellenzellen). */
function parseDocumentXml(xml) {
  const doc = parseXml(xml);
  const body = doc.getElementsByTagName('w:body')[0];
  const out = [];
  let looseBookmarks = [];
  const walkBlock = (node) => {
    for (const c of kids(node)) {
      const tag = c.tagName;
      if (tag === 'w:p') {
        const p = newPara();
        p.bookmarks.push(...looseBookmarks);
        looseBookmarks = [];
        walkInline(c, p, 'same', null);
        delete p._orig;
        out.push(p);
      } else if (tag === 'w:bookmarkStart') {
        const mm = BOOKMARK_RE.exec(attr(c, 'w:name') || '');
        if (mm) looseBookmarks.push(mm[1]);
      } else if (tag === 'w:tbl' || tag === 'w:tr' || tag === 'w:tc' || tag === 'w:sdt' || tag === 'w:sdtContent' || tag === 'w:customXml') {
        walkBlock(c);
      }
    }
  };
  if (body) walkBlock(body);
  return out;
}

/** comments.xml (+ commentsExtended.xml für Antworten) → Kommentare nach ID. */
function parseComments(commentsXml, extendedXml) {
  const list = [];
  if (!commentsXml) return list;
  const doc = parseXml(commentsXml);
  for (const c of [...doc.getElementsByTagName('w:comment')]) {
    const paras = [...c.getElementsByTagName('w:p')];
    const text = paras.map(p => [...p.getElementsByTagName('w:t')].map(t => t.textContent || '').join('')).join('\n').trim();
    const last = paras[paras.length - 1];
    list.push({ id: attr(c, 'w:id'), ...meta(c), text, paraId: attr(last, 'w14:paraId'), parentId: null, done: false });
  }
  if (extendedXml) {
    const ext = parseXml(extendedXml);
    const byPara = new Map(list.filter(c => c.paraId).map(c => [c.paraId, c]));
    for (const e of [...ext.getElementsByTagName('w15:commentEx')]) {
      const c = byPara.get(attr(e, 'w15:paraId'));
      if (!c) continue;
      c.done = attr(e, 'w15:done') === '1';
      const parent = byPara.get(attr(e, 'w15:paraIdParent'));
      if (parent) c.parentId = parent.id;
    }
  }
  return list;
}

/** docProps/custom.xml → Herkunft (Buch-ID, Exportzeitpunkt) oder leer. */
function parseCustomProps(xml) {
  const out = {};
  if (!xml) return out;
  const doc = parseXml(xml);
  for (const p of [...doc.getElementsByTagName('property')]) {
    const name = attr(p, 'name');
    const val = (p.textContent || '').trim();
    if (name === PROP_BOOK) out.bookId = parseInt(val, 10) || null;
    if (name === PROP_EXPORTED) out.exportedAt = val || null;
  }
  return out;
}

/**
 * DOCX-Buffer lesen (gedeckelt, lib/zip-limits.js).
 * @returns {Promise<{ paragraphs, comments, origin: { bookId?, exportedAt? } }>}
 */
async function readReviewDocx(buffer, { zipLimits = DOC_ZIP_LIMITS } = {}) {
  const z = await openCappedZip(buffer, zipLimits);
  const docXml = await z.read('word/document.xml', 'string');
  if (!docXml) {
    const e = new Error('word/document.xml fehlt');
    e.code = 'NOT_DOCX';
    throw e;
  }
  const [commentsXml, extXml, customXml] = await Promise.all([
    z.read('word/comments.xml', 'string'),
    z.read('word/commentsExtended.xml', 'string'),
    z.read('docProps/custom.xml', 'string'),
  ]);
  return {
    paragraphs: parseDocumentXml(docXml),
    comments: parseComments(commentsXml, extXml),
    origin: parseCustomProps(customXml),
  };
}

module.exports = { readReviewDocx, parseDocumentXml, parseComments, parseCustomProps };
