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
//     formatChanges: number,        // Formatänderungen (w:rPrChange/w:pPrChange)
//     list: boolean }               // Absatz mit Nummerierung (Listenpunkt)
//
// Was eingefügt UND wieder gelöscht wurde (`w:del` in `w:ins`, Absatzmarke mit
// beidem), gab es weder im Original noch in der Überarbeitung: es fällt weg,
// und ein so geteilter Absatz ist wieder einer.

const { readParts, parseXml, attr } = require('./parts');
const { openCappedZip, DOC_ZIP_LIMITS } = require('../zip-limits');
const { BOOKMARK_RE, PROP_BOOK, PROP_EXPORTED } = require('../export-builders/docx-review');

const kids = (n) => [...(n?.childNodes || [])].filter(c => c.nodeType === 1);
// `w:date` ist in Word Ortszeit mit angehängtem Z; neuere Versionen schreiben die
// wahre Zeit daneben (`dateUtc`).
const meta = (n) => ({ author: attr(n, 'w:author') || '', date: attr(n, 'w16du:dateUtc') || attr(n, 'w:date') || null });

// Verschieben ist Löschen am alten und Einfügen am neuen Ort.
const INS_TAGS = new Set(['w:ins', 'w:moveTo']);
const DEL_TAGS = new Set(['w:del', 'w:moveFrom']);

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
      case 'w:noBreakHyphen': t += '\u2011'; break;
      case 'w:softHyphen': t += '\u00ad'; break;
      default: break;
    }
  }
  return t;
}

function newPara() {
  return { bookmarks: [], segs: [], markIns: null, markDel: null, commentStarts: {}, commentEnds: {}, breaks: [], delBreaks: [], formatChanges: 0, list: false, _orig: 0, _refs: {} };
}

function pushSeg(p, t, kind, m) {
  if (kind === 'void') return;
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
      for (const x of kids(c)) if (x.tagName === 'w:commentReference') p._refs[attr(x, 'w:id')] = p._orig;
      pushSeg(p, runText(c), kind, m);
    } else if (INS_TAGS.has(tag)) {
      walkInline(c, p, kind === 'same' || kind === 'ins' ? 'ins' : 'void', meta(c));
    } else if (DEL_TAGS.has(tag)) {
      walkInline(c, p, kind === 'same' || kind === 'del' ? 'del' : 'void', meta(c));
    } else if (tag === 'w:bookmarkStart') {
      const mm = BOOKMARK_RE.exec(attr(c, 'w:name') || '');
      if (mm) p.bookmarks.push(mm[1]);
    } else if (tag === 'w:commentRangeStart') {
      p.commentStarts[attr(c, 'w:id')] = p._orig;
    } else if (tag === 'w:commentRangeEnd') {
      p.commentEnds[attr(c, 'w:id')] = p._orig;
    } else if (tag === 'w:pPr') {
      if (kids(c).some(x => x.tagName === 'w:pPrChange')) p.formatChanges++;
      const num = kids(kids(c).find(x => x.tagName === 'w:numPr')).find(x => x.tagName === 'w:numId');
      if (num && attr(num, 'w:val') !== '0') p.list = true;
      const rPr = kids(c).find(x => x.tagName === 'w:rPr');
      for (const x of kids(rPr)) {
        if (INS_TAGS.has(x.tagName)) p.markIns = meta(x);
        if (DEL_TAGS.has(x.tagName)) p.markDel = meta(x);
      }
    } else if (PASS_THROUGH.has(tag)) {
      walkInline(c, p, kind, m);
    }
  }
}

/** document.xml → Absätze in Dokumentreihenfolge (auch in Tabellenzellen). */
function parseDocumentXml(xml) {
  return paragraphsOf(parseXml(xml));
}

function paragraphsOf(doc) {
  const body = doc.getElementsByTagName('w:body')[0];
  const out = [];
  // Lesezeichen und Kommentar-Anfänge zwischen den Absätzen gehören zum nächsten.
  let looseBookmarks = [];
  let looseStarts = [];
  let open = null; // Absatz, dessen eingefügte Marke wieder gelöscht wurde: der nächste setzt ihn fort
  const walkBlock = (node) => {
    for (const c of kids(node)) {
      const tag = c.tagName;
      if (tag === 'w:p') {
        const p = open || newPara();
        p.markIns = null;
        p.markDel = null;
        p.bookmarks.push(...looseBookmarks);
        for (const id of looseStarts) p.commentStarts[id] = p._orig;
        looseBookmarks = [];
        looseStarts = [];
        walkInline(c, p, 'same', null);
        if (!open) out.push(p);
        open = p.markIns && p.markDel ? p : null;
      } else if (tag === 'w:bookmarkStart') {
        const mm = BOOKMARK_RE.exec(attr(c, 'w:name') || '');
        if (mm) looseBookmarks.push(mm[1]);
      } else if (tag === 'w:commentRangeStart') {
        looseStarts.push(attr(c, 'w:id'));
      } else if (tag === 'w:commentRangeEnd') {
        const last = out[out.length - 1];
        if (last) last.commentEnds[attr(c, 'w:id')] = last._orig;
      } else if (tag === 'w:tbl' || tag === 'w:tr' || tag === 'w:tc' || tag === 'w:sdt' || tag === 'w:sdtContent' || tag === 'w:customXml') {
        walkBlock(c);
      }
    }
  };
  if (body) walkBlock(body);
  if (open) { open.markIns = null; open.markDel = null; }
  // Kommentar ohne Bereich (als Punkt gesetzt, oder die Software hat ihn
  // verloren): sein Verweis im Text ist der Anker.
  const started = new Set(out.flatMap(p => Object.keys(p.commentStarts)));
  for (const p of out) {
    for (const [id, o] of Object.entries(p._refs)) {
      if (started.has(id)) continue;
      p.commentStarts[id] = o;
      p.commentEnds[id] = o;
    }
    delete p._orig;
    delete p._refs;
  }
  return out;
}

/**
 * Änderungen in einem Teilbaum, den der Abgleich nicht liest. Löschung und
 * Einfügung nebeneinander sind eine Änderung (Ersetzung), wie in Words Leiste.
 */
function countChanges(root) {
  let n = 0;
  const isChange = (x) => !!x && (INS_TAGS.has(x.tagName) || DEL_TAGS.has(x.tagName));
  const walk = (node) => {
    let prev = false;
    for (const c of kids(node)) {
      if (c.tagName === 'w:pPr' || c.tagName === 'w:rPr' || c.tagName === 'mc:Fallback') continue;
      const change = isChange(c) && kids(c).length > 0;
      if (change && !prev) n++;
      prev = change;
      if (!change) walk(c);
    }
  };
  walk(root);
  return n;
}

/** Änderungen in Textfeldern. Word schreibt den Inhalt doppelt (`mc:Fallback`). */
function countTextboxChanges(doc) {
  let n = 0;
  for (const box of [...doc.getElementsByTagName('w:txbxContent')]) {
    let up = box.parentNode;
    while (up && up.tagName !== 'mc:Fallback' && up.tagName !== 'w:txbxContent') up = up.parentNode;
    if (!up) n += countChanges(box);
  }
  return n;
}

const commentText = (p) => [...p.getElementsByTagName('w:r')]
  .map(r => (DEL_TAGS.has(r.parentNode?.tagName) ? '' : runText(r))).join('').split(BR).join('\n');

/** comments.xml (+ commentsExtended.xml für Antworten, commentsIds/-Extensible für die UTC-Zeit) → Kommentare. */
function parseComments(commentsXml, extendedXml, idsXml = null, extensibleXml = null) {
  const list = [];
  if (!commentsXml) return list;
  const byPara = new Map();
  const paraKey = (v) => String(v || '').toUpperCase();
  for (const c of [...parseXml(commentsXml).getElementsByTagName('w:comment')]) {
    const paras = [...c.getElementsByTagName('w:p')];
    const row = { id: attr(c, 'w:id'), ...meta(c), text: paras.map(commentText).join('\n').trim(), parentId: null, done: false };
    list.push(row);
    for (const p of paras) if (attr(p, 'w14:paraId')) byPara.set(paraKey(attr(p, 'w14:paraId')), row);
  }
  if (extendedXml) {
    const parentOf = new Map();
    for (const e of [...parseXml(extendedXml).getElementsByTagName('w15:commentEx')]) {
      const c = byPara.get(paraKey(attr(e, 'w15:paraId')));
      if (!c) continue;
      c.done = attr(e, 'w15:done') === '1';
      const parent = byPara.get(paraKey(attr(e, 'w15:paraIdParent')));
      if (parent && parent !== c) parentOf.set(c, parent);
    }
    // Die App kennt eine Ebene Antworten: jede hängt an der Wurzel der Kette.
    for (const c of parentOf.keys()) {
      const seen = new Set([c]);
      let up = parentOf.get(c);
      while (parentOf.has(up) && !seen.has(up)) { seen.add(up); up = parentOf.get(up); }
      if (!seen.has(up)) c.parentId = up.id;
    }
  }
  if (idsXml && extensibleXml) {
    const utc = new Map([...parseXml(extensibleXml).getElementsByTagName('w16cex:commentExtensible')]
      .map(e => [attr(e, 'w16cex:durableId'), attr(e, 'w16cex:dateUtc')]));
    for (const e of [...parseXml(idsXml).getElementsByTagName('w16cid:commentId')]) {
      const c = byPara.get(paraKey(attr(e, 'w16cid:paraId')));
      const date = utc.get(attr(e, 'w16cid:durableId'));
      if (c && date) c.date = date;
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
 * `elsewhere`: Änderungen ausserhalb des Fliesstexts — gezählt für den Bericht,
 * weil es für sie im Buch keinen Block gibt.
 * @returns {Promise<{ paragraphs, comments, origin: { bookId?, exportedAt? },
 *   elsewhere: { notes: number, textbox: number, headerFooter: number } }>}
 */
async function readReviewDocx(buffer, { zipLimits = DOC_ZIP_LIMITS } = {}) {
  const parts = await readParts(await openCappedZip(buffer, zipLimits));
  if (!parts.document) {
    const e = new Error('Hauptteil der DOCX-Datei fehlt');
    e.code = 'NOT_DOCX';
    throw e;
  }
  const doc = parseXml(parts.document);
  const sum = (xmls) => xmls.reduce((n, xml) => n + countChanges(parseXml(xml)), 0);
  return {
    paragraphs: paragraphsOf(doc),
    comments: parseComments(parts.comments, parts.commentsExtended, parts.commentsIds, parts.commentsExtensible),
    origin: parseCustomProps(parts.custom),
    elsewhere: { notes: sum(parts.notes), textbox: countTextboxChanges(doc), headerFooter: sum(parts.headerFooter) },
  };
}

module.exports = { readReviewDocx, parseDocumentXml, parseComments, parseCustomProps };
