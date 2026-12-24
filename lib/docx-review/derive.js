'use strict';
// Word-Rücklauf, Abgleich (docs/word-review.md): Absatzmodell aus ./parse.js +
// aktuelle Blöcke des Buchs → Vorschläge und Kommentare im Format von
// db/review-imports.js#createImport, dazu ein Bericht über alles, was sich
// nicht automatisch zuordnen liess. Rein, ohne DB und ohne Netz.
//
// Zuordnung Absatz → Block: zuerst das Lesezeichen `_sw_<bid>` aus dem Export,
// sonst der Originaltext (ohne Einfügungen, mit Löschungen) als Teilstring
// genau eines Blocks — so findet auch eine Datei, deren Software die
// Lesezeichen verliert, ihre Absätze; ein Listenpunkt findet seine Liste.
//
// Zuschnitt: zusammenhängende Änderungen eines Absatzes bilden je einen
// Vorschlag, auf ganze Wörter erweitert; liegen zwei nach der Erweiterung
// aneinander, werden sie einer. Das Zitat muss im aktuellen Block genau einmal
// stehen (die Übernahme ersetzt genau einen Treffer, editor/comment-suggestion.js),
// sonst wächst es wortweise, bis es eindeutig ist.

const MIN_FALLBACK_CHARS = 20;
const EXCERPT_MAX = 160;

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const excerpt = (s) => { const t = norm(s); return t.length > EXCERPT_MAX ? t.slice(0, EXCERPT_MAX - 1) + '…' : t; };
const isWs = (ch) => /\s/.test(ch);

function texts(p) {
  let orig = '', rev = '';
  for (const s of p.segs) {
    if (s.kind !== 'ins') orig += s.t;
    if (s.kind !== 'del') rev += s.t;
  }
  return { orig, rev };
}

const changedSegs = (p) => p.segs.filter(s => s.kind !== 'same' && s.t);

/** Rohbereiche: zusammenhängende ins/del-Segmente mit Offsets im Original. */
function rawRegions(p) {
  const out = [];
  let o = 0, cur = null;
  for (const s of p.segs) {
    if (s.kind === 'same') {
      if (cur) { out.push(cur); cur = null; }
      o += s.t.length;
      continue;
    }
    if (!cur) cur = { oA: o, oB: o, authors: new Set(), date: null };
    if (s.kind === 'del') { o += s.t.length; cur.oB = o; }
    if (s.author) cur.authors.add(s.author);
    if (s.date && (!cur.date || s.date > cur.date)) cur.date = s.date;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Offset in der Überarbeitung zur Original-Position `o`. Einfügungen genau an
 * `o` gehören zum Bereich: am Anfang (`end` false) davor, am Ende danach. Die
 * Ersatz-Offsets werden so aus den Grenzen im Original gerechnet, nie
 * mitgezählt — ein Bereich, der über eine zweite Änderung wächst, nimmt deren
 * Ersatz vollständig mit.
 */
function revAt(p, o, end) {
  let oo = 0, r = 0;
  for (const s of p.segs) {
    const len = s.t.length;
    if (s.kind === 'ins') { if (oo < o || (end && oo === o)) r += len; continue; }
    if (oo + len <= o) { oo += len; if (s.kind === 'same') r += len; continue; }
    return s.kind === 'same' ? r + (o - oo) : r;
  }
  return r;
}

/**
 * Wortgrenzen im Original: Leerraum und Zeilenumbrüche. Ein Umbruch (`<br>`)
 * hat im Blocktext (textContent) kein Zeichen, trennt aber trotzdem Wörter —
 * `breaks` sind die Original-Offsets, an denen einer stand (./parse.js).
 */
function edges(orig, breaks) {
  const len = orig.length;
  const leftEdge = (i) => i <= 0 || isWs(orig[i - 1]) || breaks.has(i);
  const rightEdge = (i) => i >= len || isWs(orig[i]) || breaks.has(i);
  return {
    wordStart(i) { while (!leftEdge(i)) i--; return i; },
    wordEnd(i) { while (!rightEdge(i)) i++; return i; },
    prevWord(i) { while (i > 0 && isWs(orig[i - 1])) i--; if (i > 0) { i--; while (!leftEdge(i)) i--; } return i; },
    nextWord(i) { while (i < len && isWs(orig[i])) i++; if (i < len) { i++; while (!rightEdge(i)) i++; } return i; },
  };
}

/** Auf ganze Wörter erweitern; leere Stelle (reine Einfügung) nimmt ein Nachbarwort mit. */
function widen(reg, orig, breaks = new Set()) {
  const e = edges(orig, breaks);
  let oA = e.wordStart(reg.oA), oB = e.wordEnd(reg.oB);
  if (oA === oB) {
    if (oA > 0) oA = e.prevWord(oA);
    else oB = e.nextWord(oB);
  }
  return { ...reg, oA, oB };
}

function mergeRegions(list) {
  const out = [];
  for (const g of list) {
    const prev = out[out.length - 1];
    if (prev && g.oA <= prev.oB) {
      prev.oA = Math.min(prev.oA, g.oA);
      prev.oB = Math.max(prev.oB, g.oB);
      for (const a of g.authors) prev.authors.add(a);
      if (g.date && (!prev.date || g.date > prev.date)) prev.date = g.date;
    } else {
      out.push({ ...g, authors: new Set(g.authors) });
    }
  }
  return out;
}

function countOf(hay, needle) {
  if (!needle) return 0;
  let n = 0;
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) n++;
  return n;
}

/**
 * Zitat eindeutig machen: wortweise nach links/rechts im Original erweitern,
 * bis es im aktuellen Block UND im Word-Original genau einmal steht. Nur im
 * Block eindeutig reicht nicht: stand die Stelle im Original zweimal und ist
 * das gemeinte Vorkommen seit dem Export aus dem Block verschwunden, träfe der
 * Vorschlag sonst das andere. Liefert den Bereich samt Block-Offset oder null
 * (Stelle steht so nicht mehr im Block → Bericht `changed`).
 */
function uniqueInBlock(reg, orig, blockText, breaks = new Set()) {
  const e = edges(orig, breaks);
  let { oA, oB } = reg;
  for (let guard = 0; guard < 200; guard++) {
    const quote = orig.slice(oA, oB);
    const n = countOf(blockText, quote);
    if (n === 0) return null;
    if (n === 1 && countOf(orig, quote) === 1) return { oA, oB, start: blockText.indexOf(quote) };
    if (oA === 0 && oB === orig.length) return null;
    if (oA > 0) oA = e.prevWord(oA);
    if (oB < orig.length) oB = e.nextWord(oB);
  }
  return null;
}

/**
 * Bereiche eines Absatzes zuschneiden: erweitern, zusammenlegen, eindeutig
 * machen. Wächst ein Bereich dabei in einen Nachbarn, werden beide einer und
 * neu geprüft, bis nichts mehr überlappt. `start` null = Stelle nicht im Block.
 */
function placeRegions(p, orig, blockText, breaks) {
  let regs = mergeRegions(rawRegions(p).map(g => widen(g, orig, breaks)));
  for (let guard = 0; guard < 200; guard++) {
    const grown = regs.map(g => {
      const u = uniqueInBlock(g, orig, blockText, breaks);
      return u ? { ...g, ...u } : { ...g, start: null };
    });
    const merged = mergeRegions(grown);
    if (merged.length === grown.length) return grown;
    regs = merged;
  }
  return regs.map(g => ({ ...g, start: null }));
}

// Trenner zwischen den Blatttexten im Suchindex: kommt in normalisiertem Text
// nicht vor, ein Treffer reicht also nie über eine Blockgrenze.
const SEP = '\u0000';

function blockIndex(blocks) {
  const byBid = new Map();
  for (const b of blocks) byBid.set(String(b.bid).toLowerCase(), b);
  // Alle Blatttexte einmal normalisiert und hintereinander in einem String: die
  // Textzuordnung sucht dann mit indexOf darin, statt je Absatz jeden Block neu
  // zu normalisieren (vorher O(Absätze × Blöcke) Normalisierungen).
  const leaves = blocks.filter(b => b.leaf !== false);
  const starts = [];
  const texts = [];
  let hay = '';
  for (const b of leaves) {
    const t = norm(b.text).replaceAll(SEP, ' ');
    starts.push(hay.length);
    texts.push(t);
    hay += t + SEP;
  }
  // Blatt, in dem Position `pos` liegt (binäre Suche über die Anfänge).
  const leafAt = (pos) => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= pos) lo = mid; else hi = mid - 1; }
    return lo;
  };
  return {
    get: (bid) => byBid.get(String(bid || '').toLowerCase()) || null,
    // Original genau eines Blattblocks (normalisiert) als Teilstring.
    byText(orig) {
      const n = norm(orig).replaceAll(SEP, ' ');
      if (!n) return null;
      const at = hay.indexOf(n);
      if (at < 0) return null;
      const i = leafAt(at);
      // Steht es auch in einem späteren Blatt, ist die Zuordnung mehrdeutig.
      if (i + 1 < starts.length && hay.indexOf(n, starts[i + 1]) >= 0) return null;
      const exact = texts[i] === n;
      return exact || n.length >= MIN_FALLBACK_CHARS ? leaves[i] : null;
    },
  };
}

/**
 * Ist `s` ein schon vorhandener Vorschlag? Gleiche Stelle und gleicher Text —
 * oder ein exportierter Vorschlag, dessen Stelle nicht auf Wortgrenzen lag
 * («Hund» → «Katze» in «Hund,»): Word bringt ihn zurück, der Zuschnitt erweitert
 * ihn auf «Hund,» → «Katze,». Dann steckt der alte Ersatz genau im neuen.
 */
function sameSuggestion(e, s) {
  if (String(e.bid || '').toLowerCase() !== String(s.bid).toLowerCase()) return false;
  if (e.quote === s.quote && e.text === s.text) return true;
  if (s.kind === 'insert_after' || s.kind === 'insert_before') return e.kind === s.kind && norm(e.text) === norm(s.text);
  if (s.kind !== 'replace' || !e.quote || e.text == null) return false;
  for (let i = s.quote.indexOf(e.quote); i >= 0; i = s.quote.indexOf(e.quote, i + 1)) {
    if (s.quote.slice(0, i) + e.text + s.quote.slice(i + e.quote.length) === s.text) return true;
  }
  return false;
}

/**
 * @param {{ paragraphs, comments }} doc  aus ./parse.js
 * @param {{ bid, pageId, text, leaf? }[]} blocks  aktuelle Blöcke des Buchs (Klartext = textContent)
 * @param {{
 *   existing?: { suggestions: {bid,quote,text,kind?}[], comments: {id?,bid,body,replies?: string[]}[] },
 *   foreignBook?: boolean,
 * }} [opts]  foreignBook: Datei stammt aus einem anderen Buch — Lesezeichen
 *   zählen nicht, zugeordnet wird nur über den Text.
 * @returns {{ suggestions, comments, replies: {parentId,author,date,body}[], report, unmatched }}
 *   replies: neue Word-Antworten auf schon vorhandene Kommentare.
 */
function deriveReview(doc, blocks, { existing = { suggestions: [], comments: [] }, foreignBook = false } = {}) {
  const idx = blockIndex(blocks);
  const suggestions = [];
  const comments = [];
  const replies = [];
  const report = [];
  let formatChanges = 0;
  let duplicates = 0;
  const known = [...(existing.suggestions || [])];
  const threads = new Map();
  const comKey = (bid, body) => `${String(bid || '').toLowerCase()}\u0000${norm(body)}`;
  for (const c of existing.comments || []) {
    const k = comKey(c.bid, c.body);
    if (!threads.has(k)) threads.set(k, { id: c.id ?? null, visible: c.visible !== false, replies: new Set((c.replies || []).map(norm)) });
  }
  const addSuggestion = (s) => {
    if (known.some(e => sameSuggestion(e, s))) { duplicates++; return; }
    known.push(s);
    suggestions.push(s);
  };

  // Absatz → Block, Original, Bereich der Kommentar-Anker.
  const placed = [];
  let pendingInsert = null;
  // Neue Absätze ohne Vorgängerblock (nach einem Kapitel-/Abschnittstitel oder
  // am Dokumentanfang): sie warten auf den nächsten Absatz mit Text. Ist das
  // ein zugeordneter Block, werden sie `insert_before` an ihm; sonst (noch ein
  // Titel, kein Block mehr) `unmatched`.
  let waitingBefore = null;
  let prevBid = null;
  const unmatchedInsert = ({ lines, author }) => report.push({ kind: 'unmatched', text: excerpt(lines.join(' ')), author });
  const flushBefore = (next) => {
    if (!waitingBefore) return;
    const w = waitingBefore;
    waitingBefore = null;
    if (next) addInsert('insert_before', next, w); else unmatchedInsert(w);
  };
  const flushInsert = () => {
    if (!pendingInsert) return;
    const w = pendingInsert;
    pendingInsert = null;
    const block = w.bid && idx.get(w.bid);
    if (block) addInsert('insert_after', block, w);
    else if (w.bid) unmatchedInsert(w);
    // Ein leerer Absatz zwischen zwei neuen hält sie zusammen.
    else if (waitingBefore) waitingBefore.lines.push(...w.lines);
    else waitingBefore = w;
  };
  function addInsert(kind, block, { lines, author, date }) {
    // Anker des Einfüge-Vorschlags: die letzten Wörter des Vorgängerblocks bzw.
    // die ersten des Folgeblocks (eindeutig im Block) — die Leiste markiert
    // damit die Einfügestelle.
    const t = block.text;
    const at = kind === 'insert_before' ? 0 : t.length;
    const reg = uniqueInBlock(widen({ oA: at, oB: at }, t), t, t);
    const quote = reg ? t.slice(reg.oA, reg.oB) : t;
    const add = (part) => addSuggestion({ kind, bid: block.bid, quote, start: reg ? reg.start : 0,
      end: reg ? reg.start + quote.length : t.length, text: part.join('\n\n'), author, date, pageId: block.pageId });
    // Aufeinanderfolgende neue Absätze sind ein Vorschlag — ausser ein Stück
    // davon ist schon ein vorhandener Einzelvorschlag an diesem Block (zwei
    // exportierte Einfügungen kommen aus Word als zwei Absätze hintereinander
    // zurück): das Stück zählt als Dublette, der Rest bleibt je zusammen-
    // hängendem Lauf ein eigener Vorschlag.
    const knownRuns = known.filter(e => e.kind === kind && String(e.bid || '').toLowerCase() === String(block.bid).toLowerCase())
      .map(e => String(e.text || '').split(/\n{2,}/).map(norm).filter(Boolean)).filter(r => r.length)
      .sort((a, b) => b.length - a.length);
    let fresh = [];
    for (let i = 0; i < lines.length;) {
      const hit = knownRuns.find(r => r.every((l, k) => lines[i + k] === l));
      if (!hit) { fresh.push(lines[i++]); continue; }
      if (fresh.length) { add(fresh); fresh = []; }
      duplicates++;
      i += hit.length;
    }
    if (fresh.length) add(fresh);
  }

  const paras = doc.paragraphs || [];
  for (let i = 0; i < paras.length; i++) {
    const p = paras[i];
    formatChanges += p.formatChanges;
    const { orig, rev } = texts(p);
    const breaks = new Set(p.breaks || []);
    const changes = changedSegs(p);
    const delBreaks = p.delBreaks || [];
    const firstChange = changes[0] || p.markIns || p.markDel || delBreaks[0];
    const author = firstChange?.author || '';
    const byMark = foreignBook ? null : p.bookmarks.map(b => idx.get(b)).find(Boolean);
    const block = byMark || (orig.trim() ? idx.byText(orig) : null);
    const allIns = !!(rev.trim() && !orig.trim() && changes.some(s => s.kind === 'ins'));
    if (!block && allIns) {
      if (pendingInsert && pendingInsert.bid === prevBid) pendingInsert.lines.push(norm(rev));
      else { flushInsert(); pendingInsert = { bid: prevBid, lines: [norm(rev)], author, date: firstChange?.date || null }; }
      placed.push({ p, block: null, orig, breaks });
      continue;
    }
    flushInsert();
    placed.push({ p, block, orig, breaks });
    if (block || orig.trim()) flushBefore(block);
    if (!block) {
      if (changes.length || delBreaks.length) report.push({ kind: 'unmatched', text: excerpt(rev || orig), author });
      // Absatz mit Text, aber ohne Block (Kapitel-/Abschnittstitel, Titelei):
      // ein neuer Absatz dahinter gehört nicht mehr zum Block davor, sondern
      // wird `insert_before` am nächsten zugeordneten Block (flushBefore).
      if (orig.trim()) prevBid = null;
      continue;
    }
    prevBid = block.bid;
    // Eingefügte Absatzmarke hinter bestehendem Text, und der nächste Absatz
    // trägt ebenfalls Originaltext: der Absatz wurde geteilt. Dafür gibt es
    // keine Vorschlagsart (ein neuer Absatz aus eingefügtem Text ist dagegen
    // insert_after, s. oben).
    const next = paras[i + 1];
    if (p.markIns && orig.trim() && next && texts(next).orig.trim()) {
      report.push({ kind: 'structure', text: excerpt(orig), author: p.markIns.author || author });
    }
    // In Word gelöschter Zeilenumbruch, der nicht in einer geänderten Stelle
    // liegt: als Vorschlag nicht ausdrückbar (im Blocktext hat <br> kein
    // Zeichen, Zitat und Ersatz wären gleich, die Übernahme fände ihn schon
    // «angewandt»). Darum Bericht `linebreak` mit den Wörtern links und rechts.
    const lonelyBreaks = (covered) => {
      if (!delBreaks.length) return;
      const e = edges(orig, breaks);
      for (const b of delBreaks) {
        if (covered.some(([a, z]) => a < b.o && b.o < z)) continue;
        report.push({ kind: 'linebreak', text: excerpt(`${orig.slice(e.prevWord(b.o), b.o)} ↵ ${orig.slice(b.o, e.nextWord(b.o))}`), author: b.author || author });
      }
    };
    if (!changes.length) { lonelyBreaks([]); continue; }
    if (p.markDel && rev.trim()) report.push({ kind: 'structure', text: excerpt(orig), author });

    const allDel = !rev.trim();
    if (allDel && norm(orig) === norm(block.text)) {
      addSuggestion({ kind: 'delete_block', bid: block.bid, quote: block.text, start: 0, end: block.text.length,
        text: '', author, date: firstChange?.date || null, pageId: block.pageId });
      continue;
    }
    const regions = placeRegions(p, orig, block.text, breaks);
    lonelyBreaks(regions.map(g => [g.oA, g.oB]));
    for (const g of regions) {
      const who = [...g.authors].join(', ');
      if (g.start == null) { report.push({ kind: 'changed', text: excerpt(orig.slice(g.oA, g.oB) || orig), author: who }); continue; }
      const quote = orig.slice(g.oA, g.oB);
      const text = rev.slice(revAt(p, g.oA, false), revAt(p, g.oB, true));
      if (quote === text) continue;
      addSuggestion({ kind: 'replace', bid: block.bid, quote, start: g.start, end: g.start + quote.length,
        text, author: who, date: g.date, pageId: block.pageId });
    }
  }
  flushInsert();
  flushBefore(null);

  // Word-Kommentare: Anker = Text zwischen Start und Ende im Absatz des Starts.
  const roots = (doc.comments || []).filter(c => !c.parentId);
  const repliesOf = (id) => (doc.comments || []).filter(c => c.parentId === id);
  for (const c of roots) {
    const host = placed.find(x => Object.prototype.hasOwnProperty.call(x.p.commentStarts, c.id));
    let anchor = null;
    if (host?.block) {
      const s = host.p.commentStarts[c.id];
      const e = Object.prototype.hasOwnProperty.call(host.p.commentEnds, c.id) ? host.p.commentEnds[c.id] : host.orig.length;
      const u = uniqueInBlock(widen({ oA: s, oB: Math.max(s, e) }, host.orig, host.breaks), host.orig, host.block.text, host.breaks);
      if (u) anchor = { bid: host.block.bid, quote: host.orig.slice(u.oA, u.oB), start: u.start, pageId: host.block.pageId };
    }
    const wordReplies = repliesOf(c.id).map(r => ({ author: r.author, date: r.date, body: r.text }));
    // Schlüssel über den Block des Absatzes, auch wenn die Stelle selbst sich
    // nicht mehr eindeutig verankern lässt: derselbe Text am selben Block ist
    // derselbe Faden.
    const key = comKey(anchor?.bid || host?.block?.bid, c.text);
    const thread = threads.get(key);
    if (thread) {
      // Schon vorhanden (erneuter Import, exportierter Kommentar oder die
      // Begründung eines Vorschlags): nur die in Word neu geschriebenen
      // Antworten kommen an den bestehenden Faden — und nur, wenn der
      // Importeur diesen Faden in seiner Leiste sieht. Sonst Bericht.
      duplicates++;
      let hidden = 0;
      for (const r of wordReplies) {
        if (thread.replies.has(norm(r.body))) continue;
        thread.replies.add(norm(r.body));
        if (!thread.visible) { hidden++; continue; }
        if (thread.id != null) replies.push({ parentId: thread.id, ...r });
      }
      if (hidden) report.push({ kind: 'hiddenThread', text: excerpt(c.text), count: hidden });
      continue;
    }
    threads.set(key, { id: null, visible: true, replies: new Set(wordReplies.map(r => norm(r.body))) });
    if (!anchor) report.push({ kind: 'comment', text: excerpt(c.text), author: c.author });
    comments.push({
      author: c.author, date: c.date, body: c.text,
      bid: anchor?.bid || null, quote: anchor?.quote || null,
      start: anchor ? anchor.start : null, end: anchor ? anchor.start + anchor.quote.length : null,
      pageId: anchor?.pageId || null,
      replies: wordReplies,
      // In Word als erledigt markiert (w15:done): kommt erledigt an.
      ...(c.done ? { done: true } : {}),
    });
  }

  if (formatChanges) report.push({ kind: 'format', count: formatChanges });
  if (duplicates) report.push({ kind: 'duplicate', count: duplicates });
  return {
    suggestions, comments, replies, report,
    unmatched: report.filter(r => r.kind !== 'format' && r.kind !== 'duplicate').length,
  };
}

module.exports = { deriveReview, rawRegions, widen, mergeRegions, uniqueInBlock, placeRegions, revAt, texts };
