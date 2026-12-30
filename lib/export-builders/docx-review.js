'use strict';
// Word-Rücklauf, Export-Seite (docs/word-review.md). Zwei Aufgaben im DOCX-
// Export, beide an den Absätzen, die der Walker mit ihrer Block-ID (`bid`)
// liefert:
//
//   1. Lesezeichen `_sw_<bid>` um jeden Absatz und jede Überschrift des Texts.
//      Daran findet der Import einer überarbeiteten Datei den Absatz wieder
//      (lib/docx-review/). Der Unterstrich macht es in Word zum versteckten
//      Lesezeichen: es erscheint nicht in der Lesezeichen-Liste des Lektorats.
//   2. Optional (`threads`): offene Änderungsvorschläge als Word-Änderungen
//      (`w:del` + `w:ins` mit Urheber und Datum) und offene Kommentare als
//      Word-Kommentare an der verankerten Stelle.
//
// Die Stelle wird im Klartext des Absatzes gesucht (Runs des Walkers): genau
// ein Treffer oder der dem Anker-Offset nächste. Eine Stelle, die nicht
// gefunden wird, über eine Fussnote/einen Link reicht oder eine andere
// überlappt, wird ohne Markierung exportiert und gezählt (`skipped`). Ebenso
// gezählt wird ein Faden an einem exportierten Block, den der Builder nie
// über `children`/`after` gereicht hat (Liste ohne eigene Absätze, Gedicht,
// Tabelle, Codeblock): `finish` gleicht das am Ende gegen die Block-IDs der
// exportierten Abschnitte ab, damit nichts still wegfällt.

const {
  Bookmark, DeletedTextRun, InsertedTextRun, TextRun, Paragraph,
  CommentRangeStart, CommentRangeEnd, CommentReference,
} = require('docx');

const BOOKMARK_PREFIX = '_sw_';
const BOOKMARK_RE = /^_sw_([0-9a-f]{8,32})$/;
// Dokument-Eigenschaften, an denen der Import die Herkunft erkennt.
const PROP_BOOK = 'schreibwerkstatt.bookId';
const PROP_EXPORTED = 'schreibwerkstatt.exportedAt';

const bookmarkName = (bid) => BOOKMARK_PREFIX + bid;

// Word schreibt Datumsangaben ohne Millisekunden.
const wordDate = (iso) => {
  const d = iso ? new Date(iso) : new Date();
  return (isNaN(d.getTime()) ? new Date() : d).toISOString().replace(/\.\d+Z$/, 'Z');
};

// Klartext eines Absatzes wie textContent im Browser: ein Zeilenumbruch
// (`<br>`, Run mit Text '\n') hat dort kein Zeichen. Auf diesem Text liegen die
// gespeicherten Stellen (anchor_quote/anchor_start), und gegen ihn gleicht der
// Rückweg ab (lib/docx-review/parse.js).
const isBreak = (r) => r.text === '\n';
const runsText = (runs) => (runs || []).map(r => (isBreak(r) ? '' : r.text || '')).join('');

/** Stelle `quote` im Absatztext: genau ein Treffer, sonst der dem Hinweis nächste. */
function locateQuote(text, quote, hint) {
  if (!quote) return null;
  const hits = [];
  for (let i = text.indexOf(quote); i >= 0; i = text.indexOf(quote, i + 1)) hits.push(i);
  if (!hits.length) return null;
  let a = hits[0];
  if (hits.length > 1) {
    if (!Number.isInteger(hint)) return null;
    a = hits.reduce((best, h) => (Math.abs(h - hint) < Math.abs(best - hint) ? h : best), hits[0]);
  }
  return { a, b: a + quote.length };
}

/**
 * Runs im Zeichenbereich [a, b) — Runs an den Rändern werden geschnitten.
 * Ein Umbruch hat keine Breite: `inner` (die markierte Stelle) nimmt nur
 * Umbrüche echt innerhalb, sonst gehört ein Umbruch auf der Grenze zum
 * unmarkierten Text davor bzw. danach.
 */
function sliceRuns(runs, a, b, { inner = false } = {}) {
  const out = [];
  let pos = 0;
  for (const r of runs || []) {
    if (isBreak(r)) {
      if (inner ? (pos > a && pos < b) : (pos >= a && pos <= b)) out.push(r);
      continue;
    }
    const t = r.text || '';
    const s = pos, e = pos + t.length;
    pos = e;
    if (e <= a || s >= b) continue;
    out.push({ ...r, text: t.slice(Math.max(0, a - s), Math.min(t.length, b - s)) });
  }
  return out;
}

// Auszeichnung eines Runs für die geänderten Stücke (dieselben Felder wie
// docx.js#_runsToChildren, ohne Link/Fussnote — die blocken die Markierung).
const runProps = (r, base = {}) => ({
  bold: r.bold || base.bold || undefined,
  italics: r.italic || base.italic || undefined,
  underline: r.underline ? {} : undefined,
  strike: r.strike || undefined,
  superScript: r.sup || undefined,
  subScript: r.sub || undefined,
});

const markable = (runs) => runs.every(r => !Number.isInteger(r.noteId) && !r.link);

function authorOf(row, labels) {
  return row.reader_name || row.author_display_name || (row.is_author ? labels.author : labels.reader);
}

/**
 * @param {{ threads?: object[], labels: { reader: string, author: string } }} opts
 *   threads: offene Wurzeln aus db/review-imports.js#openThreadsForExport
 */
function createReviewMarks({ threads = [], labels }) {
  const byBid = new Map();
  for (const t of threads) {
    const bid = String(t.anchor_bid || '').toLowerCase();
    if (!bid) continue;
    if (!byBid.has(bid)) byBid.set(bid, []);
    byBid.get(bid).push(t);
  }
  // Eigener Nummernbereich: Lesezeichen zählen ab 1, Word verlangt eindeutige IDs.
  let revId = 100000;
  let commentId = 0;
  const comments = [];
  const usedBookmarks = new Set();
  const stats = { suggestions: 0, comments: 0, skipped: 0 };
  // Block-IDs, deren Absatz der Builder gereicht hat — je für Markierungen im
  // Absatz und für Einfügungen dahinter (`finish`).
  const seenChildren = new Set();
  const seenAfter = new Set();
  const seenBefore = new Set();
  const INSERTS = new Set(['insert_after', 'insert_before']);
  const bidKey = (bid) => String(bid || '').toLowerCase();

  // Word-Kommentar samt Antworten anlegen und `kids` damit umschliessen. Word
  // verlangt für jede Antwort einen eigenen Bereich und Verweis im Text; ohne sie
  // fällt die Antwort beim Speichern weg. Antworten an einem Vorschlag ohne
  // Begründung hängen an einem leeren Kommentar.
  const withComment = (row, kids) => {
    if (!row.body && !row.replies?.length) return kids;
    const id = commentId++;
    const para = (s) => new Paragraph({ children: [new TextRun(String(s || ''))] });
    comments.push({ id, author: authorOf(row, labels), date: new Date(wordDate(row.created_at)), children: [para(row.body)] });
    for (const r of row.replies || []) {
      comments.push({ id: commentId++, parentId: id, author: authorOf(r, labels), date: new Date(wordDate(r.created_at)), children: [para(r.body)] });
    }
    stats.comments++;
    const ids = Array.from({ length: commentId - id }, (_, k) => id + k);
    return [
      ...ids.map(n => new CommentRangeStart(n)), ...kids,
      ...ids.flatMap(n => [new CommentRangeEnd(n), new TextRun({ children: [new CommentReference(n)] })]),
    ];
  };

  // Markierungen eines Absatzes: Bereiche sortiert, überlappende verworfen.
  const marksFor = (block, text) => {
    const list = byBid.get(String(block.bid || '').toLowerCase()) || [];
    const marks = [];
    for (const t of list) {
      if (INSERTS.has(t.suggestion_kind)) continue;
      const whole = t.suggestion_kind === 'delete_block';
      const loc = whole ? { a: 0, b: text.length } : locateQuote(text, t.anchor_quote, t.anchor_start);
      if (!loc || loc.b <= loc.a) { stats.skipped++; continue; }
      marks.push({ ...loc, t });
    }
    marks.sort((x, y) => x.a - y.a);
    const kept = [];
    for (const m of marks) {
      if (kept.length && m.a < kept[kept.length - 1].b) { stats.skipped++; continue; }
      kept.push(m);
    }
    return kept;
  };

  // Einfüge-Vorschläge einer Art an `block` als Absätze mit w:ins.
  function insertedParas(block, kind, seen, paraProps, brk = null) {
    if (!block.bid) return [];
    seen.add(bidKey(block.bid));
    const out = [];
    for (const t of (byBid.get(bidKey(block.bid)) || []).filter(x => x.suggestion_kind === kind)) {
      const author = authorOf(t, labels);
      const date = wordDate(t.created_at);
      const lines = String(t.suggestion_text || '').split(/\n{2,}/).filter(s => s.trim());
      lines.forEach((line, i) => {
        const pageBreakBefore = (!out.length && brk?.take()) || undefined;
        const kids = [new InsertedTextRun({ id: revId++, author, date, text: line })];
        // Begründung und Antworten hängen am ersten neuen Absatz.
        out.push(new Paragraph({ ...paraProps, pageBreakBefore, children: i ? kids : withComment(t, kids) }));
      });
      stats.suggestions++;
    }
    return out;
  }

  return {
    /**
     * Kinder eines Absatzes bzw. einer Überschrift. `rtc` = docx.js#_runsToChildren.
     * Ohne `bid` unverändert; sonst im Lesezeichen, mit Änderungen/Kommentaren.
     */
    children(block, rtc, base = {}) {
      const runs = block.runs || [{ text: block.text || '' }];
      if (!block.bid) return rtc(runs, base);
      seenChildren.add(bidKey(block.bid));
      const text = runsText(runs);
      const out = [];
      let pos = 0;
      for (const { a, b, t } of marksFor(block, text)) {
        const cut = sliceRuns(runs, a, b, { inner: true });
        if (!markable(cut)) { stats.skipped++; continue; }
        out.push(...rtc(sliceRuns(runs, pos, a), base));
        const author = authorOf(t, labels);
        const date = wordDate(t.created_at);
        const isSuggestion = t.suggestion_text != null;
        const kids = [];
        if (isSuggestion) {
          for (const r of cut) {
            if (isBreak(r)) { kids.push(new DeletedTextRun({ id: revId++, author, date, text: '', break: 1 })); continue; }
            kids.push(new DeletedTextRun({ id: revId++, author, date, text: r.text, ...runProps(r, base) }));
          }
          if (t.suggestion_kind !== 'delete_block' && t.suggestion_text) {
            kids.push(new InsertedTextRun({ id: revId++, author, date, text: t.suggestion_text, ...runProps(cut[0] || {}, base) }));
          }
          stats.suggestions++;
        } else {
          kids.push(...rtc(cut, base));
        }
        out.push(...withComment(t, kids));
        pos = b;
      }
      out.push(...rtc(sliceRuns(runs, pos, text.length), base));
      // Ein Lesezeichen je Block-ID: ein durch ein Bild geteilter Absatz trägt
      // es nur am ersten Stück, sonst hätte das Dokument zwei gleichnamige.
      const name = bookmarkName(String(block.bid).toLowerCase());
      if (usedBookmarks.has(name)) return out;
      usedBookmarks.add(name);
      return [new Bookmark({ id: name, children: out })];
    },

    /** Vorgeschlagene neue Absätze hinter `block` (Art insert_after) als Einfügung. */
    after(block, paraProps = {}) {
      return insertedParas(block, 'insert_after', seenAfter, paraProps);
    },

    /**
     * Vorgeschlagene neue Absätze vor `block` (Art insert_before). Steht ein
     * Seitenumbruch an (`brk`, docx.js), nimmt ihn der erste eingefügte Absatz
     * — in Word beginnt die neue Seite dann mit der Einfügung.
     */
    before(block, paraProps = {}, brk = null) {
      return insertedParas(block, 'insert_before', seenBefore, paraProps, brk);
    },

    /**
     * Nach dem Text: Fäden an Blöcken der exportierten Abschnitte, die nie
     * gereicht wurden, zählen als übersprungen. Fäden an Blöcken ausserhalb
     * (anderes Kapitel beim Teil-Export) zählen nicht.
     * @param {{ pages: { pd: { html: string } }[] }[]} groups  exportierte Gruppen
     */
    finish(groups) {
      const exported = new Set();
      for (const g of groups || []) {
        for (const pg of g.pages || []) {
          for (const m of String(pg.pd?.html || '').matchAll(/data-bid="([^"]+)"/g)) exported.add(bidKey(m[1]));
        }
      }
      for (const [bid, list] of byBid) {
        if (!exported.has(bid)) continue;
        for (const t of list) {
          const seen = t.suggestion_kind === 'insert_after' ? seenAfter
            : t.suggestion_kind === 'insert_before' ? seenBefore : seenChildren;
          if (!seen.has(bid)) stats.skipped++;
        }
      }
      return stats;
    },

    /** `comments`-Option für new Document() — undefined ohne Kommentare. */
    documentComments() {
      return comments.length ? { children: comments } : undefined;
    },
    stats,
  };
}

/** Dokument-Eigenschaften der Herkunft (Buch + Exportzeitpunkt). */
function originProperties(bookId) {
  if (!bookId) return [];
  return [
    { name: PROP_BOOK, value: String(bookId) },
    { name: PROP_EXPORTED, value: wordDate() },
  ];
}

module.exports = {
  createReviewMarks, originProperties, locateQuote, sliceRuns, runsText, bookmarkName,
  BOOKMARK_PREFIX, BOOKMARK_RE, PROP_BOOK, PROP_EXPORTED,
};
