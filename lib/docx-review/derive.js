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
const { clipText } = require('../esm-bridge').textClip();
const excerpt = (s) => clipText(s, EXCERPT_MAX);
const ITEM_MAX = 1000;
// Text eines neuen Absatzes: Leerraum zusammengelegt, geschützte Leerzeichen bleiben.
const tidy = (s) => String(s || '').replace(/[^\S\u00a0\u202f\u2007]+/g, ' ').replace(/^ | $/g, '');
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

// Höchstlänge eines Markertexts zwischen zwei Stücken (blocks.js#piecesOf).
const CHIP_MAX = 200;
const squash = (s) => String(s || '').replace(/\s+/g, '');

/**
 * Trägt ein Absatz noch den Text des Blocks? Leerraum zählt nicht (ein `<br>`
 * hat im Blocktext kein Zeichen, in einer Überschrift wird es ein Leerzeichen),
 * und Querverweise/Quellenbelege dürfen abweichen: ihren Text setzt der Export
 * frisch.
 */
function sameText(orig, block) {
  const o = squash(orig);
  if (o === squash(block.text)) return true;
  const parts = block.pieces?.map(squash);
  if (!parts) return false;
  if (!o.startsWith(parts[0])) return false;
  let pos = parts[0].length;
  for (let i = 1; i < parts.length; i++) {
    const at = i === parts.length - 1 ? o.length - parts[i].length : o.indexOf(parts[i], pos);
    if (at < pos || at - pos > CHIP_MAX || !o.startsWith(parts[i], at)) return false;
    pos = at + parts[i].length;
  }
  return true;
}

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
 * @param {{ paragraphs, comments, elsewhere? }} doc  aus ./parse.js
 * @param {{ bid, pageId, text, leaf?, list?, pieces? }[]} blocks  aktuelle Blöcke des Buchs (Klartext = textContent)
 * @param {{
 *   existing?: { suggestions: {bid,quote,text,kind?}[], comments: {id?,bid,quote?,body,replies?: string[],visible?}[] },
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
  // Vorhandene Fäden je Block und Text. Verglichen wird nur gegen den Bestand,
  // und jeder Faden zählt einmal: derselbe Kommentar an zwei Stellen der Datei
  // («Wiederholung») sind zwei Kommentare.
  const threads = new Map();
  const comKey = (bid, body) => `${String(bid || '').toLowerCase()}\u0000${norm(body)}`;
  for (const c of existing.comments || []) {
    const k = comKey(c.bid, c.body);
    if (!threads.has(k)) threads.set(k, []);
    threads.get(k).push({ id: c.id ?? null, quote: c.quote || '', visible: c.visible !== false, replies: new Set((c.replies || []).map(norm)) });
  }
  const takeThread = (bid, body, quote, anyPlace) => {
    for (const k of new Set([comKey(bid, body), comKey(null, body)])) {
      const list = threads.get(k);
      if (!list?.length) continue;
      const at = quote ? list.findIndex(t => t.quote && (t.quote.includes(quote) || quote.includes(t.quote))) : -1;
      if (at >= 0 || anyPlace) return list.splice(Math.max(0, at), 1)[0];
    }
    return null;
  };
  const addSuggestion = (s, before = null) => {
    if (known.some(e => sameSuggestion(e, s))) { duplicates++; return; }
    // Gleicher neuer Absatz an zwei Stellen («* * *») ist keine Dublette.
    if (s.kind === 'replace' || s.kind === 'delete_block') known.push(s);
    const at = before ? suggestions.indexOf(before) : -1;
    if (at < 0) suggestions.push(s); else suggestions.splice(at, 0, s);
  };

  // Absatz → Block, Original, Bereich der Kommentar-Anker.
  const placed = [];
  let pendingInsert = null;
  // Neue Absätze ohne Vorgängerblock (nach einem Kapitel-/Abschnittstitel oder
  // am Dokumentanfang): sie warten auf den nächsten Absatz mit Text. Ist das
  // ein zugeordneter Block, werden sie `insert_before` an ihm; sonst (noch ein
  // Titel, kein Block mehr) `unmatched`.
  let waitingBefore = null;
  // Letzter Block davor, der bleibt: ein gelöschter Absatz trägt keine Einfügung
  // — ist er weg, fände die Übernahme den Block nicht mehr.
  let prevBid = null;
  // Gelöschter Block seit dem letzten bleibenden { block, suggestion }: Notanker,
  // wenn in seinem Kapitel oder Abschnitt nichts stehen bleibt.
  let gone = null;
  // Lesezeichen eines neuen Absatzes: Enter am Absatzanfang lässt es an ihm
  // hängen, sein eigentlicher Text folgt im nächsten Absatz ohne Lesezeichen.
  let carried = null;
  const unmatchedInsert = ({ lines, author }) => report.push({ kind: 'unmatched', text: excerpt(lines.join(' ')), author });
  const flushBefore = (next) => {
    if (!waitingBefore) return;
    const w = waitingBefore;
    waitingBefore = null;
    if (next && (!w.gone || w.gone.block.pageId === next.pageId)) addInsert('insert_before', next, w);
    // Vor der Löschung angelegt, also auch vor ihr angewandt.
    else if (w.gone) addInsert('insert_after', w.gone.block, w, w.gone.suggestion);
    else unmatchedInsert(w);
  };
  // `nextGone`: der Folgeblock wird gelöscht und trägt darum keine Einfügung; `inList`: dahinter
  // kommt ein neuer Punkt derselben Liste.
  const flushInsert = (next = null, { nextGone = false, inList = false } = {}) => {
    if (!pendingInsert) return;
    const w = pendingInsert;
    pendingInsert = null;
    const block = w.bid && idx.get(w.bid);
    // Neuer Listenpunkt: ein Absatz hinter der Liste (oder im Punkt davor) wäre
    // etwas anderes, eine Vorschlagsart dafür gibt es nicht.
    // Er steht je Punkt mit ganzem Text im Bericht: den tippt der Autor von Hand ab.
    if (w.list || (block?.list && next?.bid === block.bid)) for (const l of w.lines) report.push({ kind: 'listItem', text: clipText(l, ITEM_MAX), author: w.author });
    // Prosa nach dem letzten Punkt: hinter dessen Absatz hiesse noch in der Liste.
    else if (block?.item && next && !next.list && next.pageId === block.pageId && !(nextGone && idx.get(block.listBid))) addInsert('insert_before', next, w);
    // Ebenso, wenn dahinter nichts oder eine andere Liste folgt: dann an der Liste selbst.
    else if (block?.item && !inList && block.listBid && (next?.listBid || next?.bid) !== block.listBid && idx.get(block.listBid)) addInsert('insert_after', idx.get(block.listBid), w, null, next);
    else if (block) addInsert('insert_after', block, w, null, next);
    else if (w.bid) unmatchedInsert(w);
    // Ein leerer Absatz zwischen zwei neuen hält sie zusammen.
    else if (waitingBefore) { waitingBefore.lines.push(...w.lines); waitingBefore.hosts.push(...w.hosts); }
    else waitingBefore = { ...w, gone };
  };
  function addInsert(kind, block, { lines, author, date, hosts }, beforeSuggestion = null, next = null) {
    // Anker des Einfüge-Vorschlags: die letzten Wörter des Vorgängerblocks bzw.
    // die ersten des Folgeblocks (eindeutig im Block) — die Leiste markiert
    // damit die Einfügestelle.
    const t = block.text;
    const at = kind === 'insert_before' ? 0 : t.length;
    const reg = uniqueInBlock(widen({ oA: at, oB: at }, t), t, t);
    const quote = reg ? t.slice(reg.oA, reg.oB) : t;
    for (const h of hosts) h.insertedAt = { bid: block.bid, quote, start: reg ? reg.start : 0, pageId: block.pageId };
    const add = (part) => addSuggestion({ kind, bid: block.bid, quote, start: reg ? reg.start : 0,
      end: reg ? reg.start + quote.length : t.length, text: part.join('\n\n'), author, date, pageId: block.pageId }, beforeSuggestion);
    // Aufeinanderfolgende neue Absätze sind ein Vorschlag — ausser ein Stück
    // davon ist schon ein vorhandener Einzelvorschlag an diesem Block (zwei
    // exportierte Einfügungen kommen aus Word als zwei Absätze hintereinander
    // zurück): das Stück zählt als Dublette, der Rest bleibt je zusammen-
    // hängendem Lauf ein eigener Vorschlag.
    // Dieselbe Stelle ist auch ein vorhandenes `insert_before` am Folgeblock und
    // eines hinter dem gelöschten Absatz dazwischen.
    const isAt = (e, k, b) => !!b && e.kind === k && String(e.bid || '').toLowerCase() === String(b.bid).toLowerCase();
    const knownRuns = known.filter(e => isAt(e, kind, block) || (kind === 'insert_after' && isAt(e, 'insert_before', next))
      || isAt(e, 'insert_after', gone?.block))
      .map(e => ({ e, r: String(e.text || '').split(/\n{2,}/).map(norm).filter(Boolean) })).filter(x => x.r.length)
      .sort((a, b) => b.r.length - a.r.length);
    let fresh = [];
    for (let i = 0; i < lines.length;) {
      const hit = knownRuns.find(({ r }) => r.every((l, k) => norm(lines[i + k]) === l));
      if (!hit) { fresh.push(lines[i++]); continue; }
      if (fresh.length) { add(fresh); fresh = []; }
      duplicates++;
      for (const h of hosts.slice(i, i + hit.r.length)) h.insertedAt = { ...h.insertedAt, bid: hit.e.bid, quote: hit.e.quote ?? h.insertedAt.quote };
      i += hit.r.length;
    }
    if (fresh.length) add(fresh);
  }

  const paras = doc.paragraphs || [];
  // Steht der nächste Absatz mit Originaltext davor/dahinter in einer Liste?
  // Je Richtung ein Durchgang (ein eingefügtes Kapitel hat Tausende Absätze).
  const isNew = paras.map(q => { const t = texts(q); return !t.orig.trim() && !!t.rev.trim(); });
  const oldListBefore = []; const oldListAfter = [];
  for (let k = 1; k < paras.length; k++) oldListBefore[k] = isNew[k - 1] ? !!oldListBefore[k - 1] : !!paras[k - 1].list;
  for (let k = paras.length - 2; k >= 0; k--) oldListAfter[k] = isNew[k + 1] ? !!oldListAfter[k + 1] : !!paras[k + 1].list;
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
    const allIns = !!(rev.trim() && !orig.trim() && changes.some(s => s.kind === 'ins'));
    if (allIns) {
      const host = { p, block: null, orig, breaks };
      placed.push(host);
      if (byMark) carried = byMark;
      // Punkt einer bestehenden Liste: nur Nachbarn mit Originaltext zählen — eine
      // ganz neue Liste zwischen zwei Absätzen wird ein Vorschlag wie jeder Text.
      const list = !!(p.list && (oldListBefore[i] || oldListAfter[i]));
      if (pendingInsert && pendingInsert.bid === prevBid && pendingInsert.list === list) {
        pendingInsert.lines.push(tidy(rev));
        pendingInsert.hosts.push(host);
      } else {
        flushInsert(null, { inList: list && !!oldListAfter[i] });
        pendingInsert = { bid: prevBid, lines: [tidy(rev)], author, date: firstChange?.date || null, list, hosts: [host] };
      }
      continue;
    }
    const byCarry = carried && orig.trim() && !p.bookmarks.length && squash(carried.text).includes(squash(orig)) ? carried : null;
    if (orig.trim() || byMark) carried = null;
    const block = byMark || byCarry || (orig.trim() ? idx.byText(orig) : null);
    const dropped = !!(block && orig.trim() && !rev.trim() && changes.length && sameText(orig, block));
    flushInsert(block, { nextGone: dropped });
    placed.push({ p, block, orig, breaks });
    if (dropped) {
      const s = { kind: 'delete_block', bid: block.bid, quote: block.text, start: 0, end: block.text.length,
        text: '', author, date: firstChange?.date || null, pageId: block.pageId };
      addSuggestion(s);
      // Ein gelöschter Absatz verankert nichts: der Block davor bleibt der Anker,
      // solange er im selben Abschnitt liegt.
      if (prevBid && idx.get(prevBid)?.pageId !== block.pageId) prevBid = null;
      gone = { block, suggestion: s };
      if (waitingBefore) waitingBefore.gone ??= gone;
      continue;
    }
    if (block || orig.trim()) { flushBefore(block); gone = null; }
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
    // Absatzmarke gelöscht, Text bleibt: mit dem nächsten verschmolzen. Ist der
    // nächste ganz gelöscht, gehört die Marke zu dessen Löschung — ausser auch
    // dessen eigene Marke ist weg, dann wächst der übernächste an.
    let merged = !!(p.markDel && rev.trim());
    for (let j = i + 1; merged && j < paras.length; j++) {
      const q = texts(paras[j]);
      if (!q.orig.trim() || q.rev.trim()) break;
      if (!paras[j].markDel || j === paras.length - 1) merged = false;
    }
    if (merged) report.push({ kind: 'structure', text: excerpt(orig), author: p.markDel.author || author });
    if (!changes.length) { lonelyBreaks([]); continue; }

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
  const repliesOf = new Map();
  for (const c of doc.comments || []) {
    if (!c.parentId) continue;
    if (!repliesOf.has(c.parentId)) repliesOf.set(c.parentId, []);
    repliesOf.get(c.parentId).push({ author: c.author, date: c.date, body: c.text });
  }
  const hostOf = new Map();
  for (const x of placed) for (const id of Object.keys(x.p.commentStarts)) if (!hostOf.has(id)) hostOf.set(id, x);
  const found = (doc.comments || []).filter(x => !x.parentId).map((c) => {
    const host = hostOf.get(String(c.id));
    let anchor = null;
    if (host?.block) {
      const s = host.p.commentStarts[c.id];
      const e = Object.prototype.hasOwnProperty.call(host.p.commentEnds, c.id) ? host.p.commentEnds[c.id] : host.orig.length;
      const u = uniqueInBlock(widen({ oA: s, oB: Math.max(s, e) }, host.orig, host.breaks), host.orig, host.block.text, host.breaks);
      if (u) anchor = { bid: host.block.bid, quote: host.orig.slice(u.oA, u.oB), start: u.start, pageId: host.block.pageId };
    } else if (host?.insertedAt) {
      // Kommentar an einem neuen Absatz: Anker ist die Einfügestelle.
      anchor = host.insertedAt;
    }
    // Schlüssel über den Block des Absatzes, auch wenn die Stelle selbst sich
    // nicht mehr eindeutig verankern lässt: derselbe Text am selben Block ist
    // derselbe Faden.
    const bid = anchor?.bid || host?.block?.bid;
    return { c, anchor, bid, thread: takeThread(bid, c.text, anchor?.quote, false) };
  });
  for (const { c, anchor, bid, thread: exact } of found) {
    // Erst die Fäden an derselben Stelle (oben), dann die übrigen desselben Blocks.
    const thread = exact || takeThread(bid, c.text, anchor?.quote, true);
    const wordReplies = repliesOf.get(c.id) || [];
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
    // Leerer Kommentar (der Export hängt Antworten an einen Vorschlag ohne
    // Begründung so an): ohne seinen Faden zählt die erste Antwort.
    const head = norm(c.text) ? { author: c.author, date: c.date, body: c.text } : wordReplies.shift();
    if (!head) continue;
    if (!anchor) report.push({ kind: 'comment', text: excerpt(head.body), author: head.author });
    comments.push({
      ...head,
      bid: anchor?.bid || null, quote: anchor?.quote || null,
      start: anchor ? anchor.start : null, end: anchor ? anchor.start + anchor.quote.length : null,
      pageId: anchor?.pageId || null,
      replies: wordReplies,
      // In Word als erledigt markiert (w15:done): kommt erledigt an.
      ...(c.done ? { done: true } : {}),
    });
  }

  // Änderungen ausserhalb des Fliesstexts haben keinen Block im Buch.
  for (const [kind, count] of Object.entries(doc.elsewhere || {})) if (count) report.push({ kind, count });
  const lost = (r) => (r.kind === 'notes' || r.kind === 'textbox' || r.kind === 'headerFooter' ? r.count : 1);
  if (formatChanges) report.push({ kind: 'format', count: formatChanges });
  if (duplicates) report.push({ kind: 'duplicate', count: duplicates });
  return {
    suggestions, comments, replies, report,
    unmatched: report.reduce((n, r) => n + (r.kind === 'format' || r.kind === 'duplicate' ? 0 : lost(r)), 0),
  };
}

module.exports = { deriveReview, rawRegions, widen, mergeRegions, uniqueInBlock, placeRegions, revAt, texts };
