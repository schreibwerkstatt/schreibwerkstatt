'use strict';
// Nachzug der seitengebundenen Tabellen, wenn splitPage einen Abschnitt teilt.
// Laeuft INNERHALB der splitPage-Transaktion (Aufrufer oeffnet sie). Gegenstueck
// zu localdb-move.js; ausgelagert, damit localdb-split.js klein bleibt.
//
// Der Kopf behaelt die page_id, also haengt zunaechst alles an ihm. Ein Zeiger
// ist danach falsch, wenn die Stelle, auf die er zeigt, jetzt im Schwanz steht.
// Modell — jede Tabelle mit page_id gehoert in genau eine Gruppe:
//   - Mit Textbeleg → ZIEHT MIT, wenn der Beleg nur noch im Schwanz steht:
//     Fundstellen der Ist-Index-Jobs (Motiv, Plot-Beat, Entwurfsfigur; Auszug
//     aus dem Live-Seitentext, lib/anchor-snippet.js), Figuren-Belege mit Zitat
//     (Alter, Beruf, Hobby), Kontinuitaets-Stellen, Recherche-Befunde und
//     Erledigt-Hinweise der Ideen; ebenso Ideen mit gemerkter Textstelle. Steht der Beleg in beiden Haelften oder in
//     keiner, bleibt die Zeile, wo sie ist.
//   - Erste Erwaehnung (Figur, Ort, Song) → zum Schwanz, wenn der Name nur dort
//     vorkommt. Der Kopf steht im Buch vor dem Schwanz; kommt der Name im Kopf
//     vor, bleibt die erste Erwaehnung dort.
//   - Eigenschaft des Abschnitts → KOPIE auf den Schwanz: Bearbeitungsstand,
//     Textsorte und ausgeblendete Stilpruefungen (je Person). Ebenso die Belege
//     namenloser Figuren: ohne Textbeleg ist offen, in welcher Haelfte sie auftreten. Der Text beider Haelften ist derselbe wie vorher; ein Stand,
//     der vor dem Teilen aktuell war, bleibt auf beiden aktuell (der Anker
//     `content_updated_at` folgt dem neuen `pages.updated_at`), ein veralteter
//     bleibt veraltet.
//   - Bleibt beim Kopf: was der Autor bewusst an diesen Abschnitt gehaengt hat
//     oder was keinen Beleg traegt — Revisionen, Seiten-Chats, Ideen ohne Stelle,
//     Recherche-Verknuepfungen, Share-Links, Schreibzeit, Titel-Werkstatt,
//     Szenen, Lebensereignisse, Zeitstrahl. Szenen/Ereignisse ordnet die
//     naechste Komplettanalyse neu zu. Lektorat-Befunde und -Cache bleiben
//     ebenfalls unberuehrt (stabilisiertes Modul, docs/stabilisiert.md).
//   - Abgeleitet aus dem Volltext → zieht die Facade nach dem Commit neu:
//     Figuren-Erwaehnungen, FTS, Beleg- und Verweis-Index; Embeddings baut der
//     Index-Job aus dem Buch-Event.

const { db } = require('../../../db/connection');
const { htmlToPlainText } = require('../../html-text');
const { containsWord, normalizeForQuoteMatch, quoteFoundIn, quotedPart, quoteMatchPieces } = require('../../text-search');
const { createPacer } = require('../../yield-loop');
const { computeFigureMentions } = require('../../page-index');
const { figureAliasesSql } = require('../../../db/figures/aliases');

// Ein Beleg kann seit dem Lauf leicht veraendert sein — dann entscheidet sein Anfang.
const PREFIX_CHARS = 60;
const MIN_QUOTE_CHARS = 8;

const _sides = (headText, tailText) => [false, true].map(ignorePunctuation => ({
  ignorePunctuation,
  head: normalizeForQuoteMatch(headText, { ignorePunctuation }),
  tail: normalizeForQuoteMatch(tailText, { ignorePunctuation }),
}));

/** Beide Haelften in Vergleichsform, in Stuecken: splitPage ruft das VOR seiner Transaktion,
 *  in der nichts mehr den Prozess abgeben kann. */
async function prepareSplitTexts(headHtml, tailHtml) {
  const pace = createPacer();
  const sides = [{ ignorePunctuation: false }, { ignorePunctuation: true }];
  for (const [side, html] of [['head', headHtml], ['tail', tailHtml]]) {
    const text = htmlToPlainText(html || '');
    for (const s of sides) {
      const out = [];
      for (const piece of quoteMatchPieces(text)) {
        await pace();
        out.push(normalizeForQuoteMatch(piece, s));
      }
      s[side] = out.filter(Boolean).join(' ');
    }
  }
  return sides;
}

/** 'tail' nur, wenn der Beleg im Schwanz und NICHT im Kopf steht. Gesucht wird der ganze
 *  Beleg, dann das Zitat darin («Kapitel 3: «…»»), dann sein Anfang; je streng, dann ohne
 *  Satzzeichen. */
function locateQuote(quote, headText, tailText, sides = _sides(headText, tailText)) {
  const q = normalizeForQuoteMatch(quote);
  for (const probe of [q, quotedPart(quote), q.length > PREFIX_CHARS ? q.slice(0, PREFIX_CHARS) : '']) {
    if (normalizeForQuoteMatch(probe).length < MIN_QUOTE_CHARS) continue;
    for (const { ignorePunctuation, head, tail } of sides) {
      const inHead = quoteFoundIn(probe, head, { ignorePunctuation });
      const inTail = quoteFoundIn(probe, tail, { ignorePunctuation });
      if (inHead || inTail) return inTail && !inHead ? 'tail' : null;
    }
  }
  return null;
}

// [Tabelle, Seiten-Spalte, Beleg-Spalte, Schluessel-Spalte(n)]
const QUOTED = [
  ['motif_occurrences', 'page_id', 'snippet', 'id'],
  ['plot_beat_occurrences', 'page_id', 'snippet', 'id'],
  ['plot_beat_abgleich', 'page_id', 'zitat', 'beat_id'],
  ['draft_figure_occurrences', 'page_id', 'snippet', 'id'],
  ['figure_age_belege', 'page_id', 'zitat', 'id'],
  ['figure_inner_facts', 'page_id', 'zitat', 'id'],
  ['figure_jobs', 'page_id', 'zitat', 'id'],
  ['figure_hobbies', 'page_id', 'zitat', 'id'],
  ['research_item_findings', 'page_id', 'stelle', 'id'],
  ['continuity_issues', 'page_a_id', 'stelle_a', 'id'],
  ['continuity_issues', 'page_b_id', 'stelle_b', 'id'],
  ['idee_check_hints', 'page_id', 'beleg', 'idee_id'],
  ['ideen', 'page_id', 'passage_quote', 'id'],
];

function _moveQuoted(pageId, newId, headText, tailText, sides) {
  const moved = {};
  for (const [table, pageCol, quoteCol, key] of QUOTED) {
    const rows = db.prepare(`SELECT ${key} AS k, ${quoteCol} AS q FROM ${table} WHERE ${pageCol} = ?`).all(pageId);
    const upd = db.prepare(`UPDATE ${table} SET ${pageCol} = ? WHERE ${key} = ?`);
    let n = 0;
    for (const r of rows) {
      sides ??= _sides(headText, tailText);
      if (locateQuote(r.q, headText, tailText, sides) === 'tail') n += upd.run(newId, r.k).changes;
    }
    if (n) moved[`${table}.${pageCol}`] = n;
  }
  return moved;
}

const _containsName = (text, name) => {
  const n = String(name || '').trim();
  return n.length >= 2 && containsWord(text, n, { genitive: true, ignoreCase: true, flexSpace: true });
};

function _moveFirstMentions(pageId, newId, bookId, headText, tailText) {
  const moved = {};
  const figs = db.prepare(
    `SELECT id, name, kurzname, weitere_namen, namenlos, ${figureAliasesSql('figures')} AS aliases FROM figures WHERE erste_erwaehnung_page_id = ?`
  ).all(pageId);
  if (figs.length) {
    const inHead = new Set(computeFigureMentions(headText, figs).map(m => m.figure_id));
    const inTail = new Set(computeFigureMentions(tailText, figs).map(m => m.figure_id));
    const upd = db.prepare('UPDATE figures SET erste_erwaehnung_page_id = ? WHERE id = ?');
    let n = 0;
    for (const f of figs) if (inTail.has(f.id) && !inHead.has(f.id)) n += upd.run(newId, f.id).changes;
    if (n) moved.figures = n;
  }
  for (const [table, nameCol] of [['locations', 'name'], ['songs', 'titel']]) {
    const rows = db.prepare(`SELECT id, ${nameCol} AS name FROM ${table} WHERE erste_erwaehnung_page_id = ? AND book_id = ?`)
      .all(pageId, bookId);
    const upd = db.prepare(`UPDATE ${table} SET erste_erwaehnung_page_id = ? WHERE id = ?`);
    let n = 0;
    for (const r of rows) {
      if (_containsName(tailText, r.name) && !_containsName(headText, r.name)) n += upd.run(newId, r.id).changes;
    }
    if (n) moved[table] = n;
  }
  return moved;
}

// `prevUpdatedAt`: pages.updated_at VOR dem Teilen, `now`: Stempel beider Haelften.
function _copyPageProperties(pageId, newId, prevUpdatedAt, now) {
  const st = db.prepare('SELECT * FROM page_editorial_status WHERE page_id = ?').get(pageId);
  if (st) {
    const wasCurrent = !!st.content_updated_at && !(String(prevUpdatedAt || '') > String(st.content_updated_at));
    const anchor = wasCurrent ? now : st.content_updated_at;
    db.prepare('UPDATE page_editorial_status SET content_updated_at = ? WHERE page_id = ?').run(anchor, pageId);
    db.prepare(`
      INSERT INTO page_editorial_status (page_id, book_id, status, note, content_updated_at, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(newId, st.book_id, st.status, st.note, anchor, st.updated_by, st.updated_at);
  }
  db.prepare(`
    INSERT INTO page_textsorte (page_id, book_id, textsorte, updated_at)
    SELECT ?, book_id, textsorte, updated_at FROM page_textsorte WHERE page_id = ?
  `).run(newId, pageId);
  db.prepare(`
    INSERT INTO page_style_hidden (page_id, user_email, kind, created_at)
    SELECT ?, user_email, kind, created_at FROM page_style_hidden WHERE page_id = ?
  `).run(newId, pageId);
  db.prepare(`
    INSERT OR IGNORE INTO figure_page_belege (figure_id, page_id, quelle)
    SELECT figure_id, ?, quelle FROM figure_page_belege WHERE page_id = ?
  `).run(newId, pageId);
}

/**
 * Innerhalb der splitPage-Transaktion aufrufen, nachdem Kopf und Schwanz
 * geschrieben sind. Liefert die Zahl umgehaengter Zeilen je Tabelle (fuers Log).
 */
function applySplitSideEffects({ pageId, newId, bookId, headHtml, tailHtml, sides = null, prevUpdatedAt, now }) {
  const headText = htmlToPlainText(headHtml);
  const tailText = htmlToPlainText(tailHtml);
  _copyPageProperties(pageId, newId, prevUpdatedAt, now);
  return {
    ..._moveQuoted(pageId, newId, headText, tailText, sides),
    ..._moveFirstMentions(pageId, newId, bookId, headText, tailText),
  };
}

module.exports = { applySplitSideEffects, prepareSplitTexts, locateQuote, QUOTED };
