'use strict';
// Erwähnungen der Figuren im Text (page_figure_mentions): Zählung, Index-Schreiber und
// der Volltext-Neuaufbau nach einer Katalog-Änderung. lib/page-index.js exportiert die
// älteren Namen weiter.
//
// Volltext-Neuaufbau (`refreshFigureMentions`) — für Umbenennen (PATCH) und
// Zusammenführen (routes/figures.js):
// * Text über den Content-Store (CLAUDE.md: einziger Eintrittspunkt für Buchinhalte),
//   in kurzen Stücken (lib/yield-loop.js) — ein grosses Buch blockiert den Server nicht.
// * Gebündelt je (Buch, User): ein Anstoss während eines laufenden Laufs hängt sich
//   an und löst genau einen Nachlauf aus, statt einen zweiten parallelen Scan.
// * Nur die Figuren des Users (`replaceUserFigureMentions`): der Katalog ist je User
//   skopiert, fremde Erwähnungen bleiben stehen.

const { createPacer, pacedWrites } = require('./yield-loop');
const { db } = require('../db/schema');
const { linkFirstMentions } = require('../db/first-mentions');
const { parseJsonArray } = require('./json-col');
const { htmlToPlainText } = require('./html-text');
const { countCurrentText, isCurrentText, loadText } = require('./count-current-text');
// Namensmuster einer Figur (Name, Kurzname, Tokens, weitere Rufnamen):
// lib/figure-name-patterns.js — geteilt mit Alters-Analyse, Idiolekt und den Vorschlags-Jobs.
const { figurePatterns, NAME_BEFORE, NAME_AFTER, isNameCased } = require('./figure-name-patterns');
const { nameSource } = require('./text-search');

/** Zählt Erwähnungen aller Figuren in `text`.
 *  figures: [{ id (DB-PK), name, kurzname, weitere_namen?, aliases?, namenlos?, kapitel? }]
 *  Rückgabe: [{ figure_id, count, first_offset }] — nur Figuren mit count > 0.
 *
 *  Eine Textstelle zählt höchstens einmal: Treffer überlappen nicht. Über alle
 *  Figuren hinweg gewinnt der stärkere (Gewicht), dann der längere Treffer — «Anna
 *  Berg» zählt einmal, nicht zusätzlich als Kurzname «Anna» und Token «Berg», und der
 *  Kurzname «Deutschlehrerin» einer Figur zählt nicht in «Deutschlehrerin am Bifang»
 *  einer anderen. Trifft dieselbe Stelle mit gleichem Gewicht mehrere Figuren (ein
 *  geteilter Kurzname), bekommt jede einen gleichen Anteil. */
// Suchmuster je Figur-Objekt: die Aufrufer reichen dieselbe Figurenliste für jede Seite
// herein, das Übersetzen der Muster kostete sonst mehr als die Suche.
const _compiledPatterns = new WeakMap();
function _compiledFor(fig) {
  const key = JSON.stringify([fig.name, fig.kurzname, fig.weitere_namen, fig.aliases, fig.namenlos ?? null]);
  const hit = _compiledPatterns.get(fig);
  if (hit && hit.key === key) return hit.list;
  const list = figurePatterns(fig).filter(p => !p.nurAbsender)
    // Wortgrenzen umlaut-sicher, Genitiv/Possessiv zählt mit (NAME_BEFORE/NAME_AFTER).
    // 'i'-Flag — Namen matchen auch bei abweichender Gross-/Kleinschreibung, nur
    // der erste Buchstabe muss gross sein (isNameCased: «weiss» ist nicht Weiss).
    .map(({ text: p, weight, rolle }) => ({ p, weight, rolle, re: new RegExp(`${NAME_BEFORE}(${nameSource(p)})${NAME_AFTER}`, 'gi') }));
  _compiledPatterns.set(fig, { key, list });
  return list;
}

// Ausserhalb der Kapitel, die die Analyse der Figur zuordnet (`fig.kapitel`), zählt ein
// Treffer nur, wenn er wie eine Nennung aussieht. Kein pauschaler Kapitelfilter: die
// Analyse nennt nicht jedes Kapitel einer Nebenfigur, und eine Bekannte, die in fünf
// Kapiteln einmal fällt, ist dort trotzdem gemeint. Im eigenen Kapitel gilt alles.
//   «Kurt Cobain», «Thomas von Aquin» — es folgt ein (weiterer) Name
//   «der Ernst des Lebens», «ein passender Beat» — davor ein Artikel, mit oder ohne Eigenschaftswort
//   «Danke, Mami» — ein Rufname, der eine Rolle ist
const _FOLGT_NAME = /^ (?:(?:von|van|de) )?\p{Lu}/u;
// Nur der Artikel darf gross beginnen: «den Bruder Thomas» enthält kein Eigenschaftswort.
const _DAVOR_ARTIKEL = /(?:^|[^\p{L}])(?:[Dd]er|[Dd]e[nms]|[Ee]in(?:e[nmrs]?)?|[Kk]ein(?:e[nmrs]?)?|[Ii]m|[Aa]m|[Zz]um|[Vv]om)(?: \p{Ll}+e[nmrs]?)? $/u;
function _istFremd(text, start, nameEnd, end, { p, rolle }) {
  if (rolle) return true;
  if (/\s/.test(p)) return false;
  // «Maries Klavier»: nach dem Genitiv folgt eine Sache, kein Nachname.
  const genitiv = end > nameEnd;
  return (!genitiv && _FOLGT_NAME.test(text.slice(end, end + 8))) || _DAVOR_ARTIKEL.test(text.slice(Math.max(0, start - 48), start));
}

/** `chapterIds`: Kapitel des Abschnitts samt Oberkapiteln (pageChapterChain). Fehlt es oder
 *  kennt die Figur keine Kapitel, wird nichts verworfen. */
function computeFigureMentions(text, figures, { chapterIds = null } = {}) {
  const hits = [];
  for (const fig of figures) _collectHits(hits, text, fig, chapterIds);
  return _countHits(hits, text, figures);
}

/** Dasselbe in kurzen Stücken (`pace`: lib/yield-loop.js), eine Figur nach der anderen:
 *  hundert Figuren auf einem langen Abschnitt sind über 100 ms am Stück. */
async function countFigureMentions(text, figures, { chapterIds = null, pace = createPacer() } = {}) {
  const hits = [];
  for (const fig of figures) { await pace(); _collectHits(hits, text, fig, chapterIds); }
  await pace();
  return _countHits(hits, text, figures);
}

function _collectHits(hits, text, fig, chapterIds) {
  const eigene = chapterIds?.length ? parseJsonArray(fig.kapitel) : [];
  const ausserhalb = eigene.length > 0 && !chapterIds.some(c => eigene.includes(c));
  for (const pat of _compiledFor(fig)) {
    const { p, weight, re } = pat;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (!isNameCased(m[0], p)) continue;
      const end = m.index + m[0].length;
      if (ausserhalb && _istFremd(text, m.index, m.index + m[1].length, end, pat)) continue;
      hits.push({ fig: fig.id, start: m.index, end, weight, ausserhalb });
    }
  }
}

function _countHits(hits, text, figures) {
  if (!hits.length) return [];
  // Gleiche Stelle + gleiches Gewicht = eine Gruppe (geteilter Name mehrerer Figuren).
  const groups = new Map();
  for (const h of hits) {
    const key = `${h.start}:${h.end}:${h.weight}`;
    const g = groups.get(key);
    if (!g) { groups.set(key, { start: h.start, end: h.end, weight: h.weight, figs: [h.fig], ausserhalb: h.ausserhalb }); continue; }
    // «Andreas Zustand» trifft Andrea und Andreas: wer in diesem Kapitel vorkommt, gewinnt.
    if (g.ausserhalb && !h.ausserhalb) { g.figs = [h.fig]; g.ausserhalb = false; }
    else if (g.ausserhalb === h.ausserhalb && !g.figs.includes(h.fig)) g.figs.push(h.fig);
  }
  const ordered = [...groups.values()].sort((x, y) =>
    (y.weight - x.weight) || ((y.end - y.start) - (x.end - x.start)) || (x.start - y.start));
  // Vergebene Zeichen, eins je Textstelle: der Vergleich mit jedem früheren Treffer
  // wäre bei tausenden Nennungen quadratisch.
  const claimed = new Uint8Array(text.length);
  const total = new Map();
  const first = new Map();
  for (const g of ordered) {
    let taken = false;
    for (let i = g.start; i < g.end && !taken; i++) taken = claimed[i] === 1;
    if (taken) continue;
    claimed.fill(1, g.start, g.end);
    const share = g.weight / g.figs.length;
    for (const id of g.figs) {
      total.set(id, (total.get(id) || 0) + share);
      if (!first.has(id) || g.start < first.get(id)) first.set(id, g.start);
    }
  }
  const results = [];
  for (const fig of figures) {
    const count = Math.round(total.get(fig.id) || 0);
    if (count > 0) results.push({ figure_id: fig.id, count, first_offset: first.get(fig.id) });
  }
  return results;
}

// Figuren-Spalten des Erwähnungs-Scans, inkl. der Aliasse (figure_aliases: alter
// Name nach Umbenennen oder Zusammenführen) als JSON-Array.
// `figureAliasesSql(t)`: db/figures/aliases.js.
const { figureAliasesSql } = require('../db/figures/aliases');
const _MENTION_FIGURE_COLS = `id, name, kurzname, weitere_namen, namenlos,
  (SELECT json_group_array(fa.chapter_id) FROM figure_appearances fa WHERE fa.figure_id = figures.id) AS kapitel,
  ${figureAliasesSql('figures')} AS aliases`;

// Kapitel eines Abschnitts und seine Oberkapitel: nennt die Analyse «Teil I», gehören
// dessen Unterkapitel dazu.
const _chapterChain = db.prepare(`
  WITH RECURSIVE k(id) AS (
    SELECT chapter_id FROM pages WHERE page_id = ? AND chapter_id IS NOT NULL
    UNION SELECT c.parent_chapter_id FROM chapters c JOIN k ON c.chapter_id = k.id WHERE c.parent_chapter_id IS NOT NULL
  ) SELECT id FROM k`).pluck();
const pageChapterChain = (pageId) => _chapterChain.all(pageId);

// Kapitel, das die Analyse keiner Figur zuordnet: neu geschrieben, noch nicht ausgewertet.
// Dort sagt «ausserhalb ihrer Kapitel» nichts, jede Nennung zählt.
function _analysedChain(pageId, figures) {
  const chain = pageChapterChain(pageId);
  return figures.some(f => parseJsonArray(f.kapitel).some(c => chain.includes(c))) ? chain : null;
}

const _delMentionsForPage = db.prepare('DELETE FROM page_figure_mentions WHERE page_id = ?');
const _insMention = db.prepare(
  `INSERT INTO page_figure_mentions (page_id, figure_id, count, first_offset)
   SELECT p.page_id, f.id, ?, ? FROM pages p, figures f WHERE p.page_id = ? AND f.id = ?`
);
// Zwischen Zählen und Schreiben kann der Abschnitt oder die Figur gelöscht worden
// sein: dann schreibt die Abfrage nichts.
const _putMention = (pageId, m) => _insMention.run(m.count, m.first_offset, pageId, m.figure_id);

// Erwähnungen EINES Users auf einer Seite ersetzen. Der Katalog ist je User
// skopiert (figures.user_email): ein Löschen über die ganze Seite nähme den
// Figuren der übrigen Mitarbeitenden desselben Buchs ihre Erwähnungen, und der
// Neuaufbau schriebe nur die eigenen zurück.
const _delUserMentionsForPage = db.prepare(`
  DELETE FROM page_figure_mentions
   WHERE page_id = ?
     AND figure_id IN (SELECT id FROM figures WHERE book_id = ? AND user_email IS ?)
`);

/** Figuren eines Users für den Erwähnungs-Scan (inkl. Aliasse). */
function loadUserFiguresForMentions(bookId, userEmail) {
  return db.prepare(
    `SELECT ${_MENTION_FIGURE_COLS} FROM figures WHERE book_id = ? AND user_email IS ?`
  ).all(bookId, userEmail || null);
}

/** Schreibt die Erwähnungen der Figuren eines Users für die übergebenen Seiten
 *  (Map page_id → [{figure_id,count,first_offset}]) in einer Transaktion. Erwähnungen
 *  anderer User bleiben stehen. */
function replaceUserFigureMentions(bookId, userEmail, mentionsByPage) {
  db.transaction(() => {
    for (const entry of mentionsByPage) _replaceUserPage(bookId, userEmail, entry);
  })();
}

function _replaceUserPage(bookId, userEmail, [pageId, mentions]) {
  _delUserMentionsForPage.run(pageId, bookId, userEmail || null);
  for (const m of mentions) _putMention(pageId, m);
}

const _selectBookFigures = db.prepare(`SELECT ${_MENTION_FIGURE_COLS}, user_email FROM figures WHERE book_id = ?`);

/** Lädt die Figuren-Liste eines Buchs (über alle User) für die Mention-Berechnung.
 *  Einmal pro Sync-Buch laden und in writeFigureMentionsForPageAllUsers durchreichen,
 *  statt die identische Query pro Seite zu wiederholen. */
function loadBookFiguresForMentions(bookId) {
  return _selectBookFigures.all(bookId);
}

/** Berechnet Figuren-Mentions für eine Seite über alle User, die Figuren für das Buch haben.
 *  Wird von syncBook() mit dem Volltext aufgerufen (präziser als Preview-Text).
 *  Atomic pro Seite: löscht vorhandene Mentions aller User und schreibt neu.
 *  `figures` optional vorgeladen (loadBookFiguresForMentions) durchreichen, um die
 *  Figuren-Query nicht pro Seite zu wiederholen; ohne Param Fallback auf eigene Query.
 *  Gezählt wird je User getrennt: steht dieselbe Figur in zwei Katalogen, teilten sich
 *  die Einträge sonst jede Textstelle (computeFigureMentions) und verschwänden ab drei.
 *  In kurzen Stücken; `stamp` = `updated_at` zum `fullText` (count-current-text.js).
 *  Gibt die Anzahl geschriebener Mentions zurück. */
async function writeFigureMentionsForPageAllUsers(pageId, bookId, fullText, figures = null, pace = createPacer(), stamp = undefined) {
  const figs = figures || loadBookFiguresForMentions(bookId);
  if (!figs.length) return 0;
  const byUser = new Map();
  for (const f of figs) {
    const key = f.user_email ?? null;
    if (!byUser.has(key)) byUser.set(key, []);
    byUser.get(key).push(f);
  }
  const count = async (text) => {
    const mentions = [];
    for (const own of byUser.values()) {
      mentions.push(...await countFigureMentions(text, own, { chapterIds: _analysedChain(pageId, own), pace }));
    }
    return mentions;
  };
  const written = await countCurrentText(pageId, { text: fullText, stamp }, count, db.transaction((mentions) => {
    _delMentionsForPage.run(pageId);
    for (const m of mentions) _putMention(pageId, m);
  }));
  return written?.length || 0;
}

const BATCH = 20;
const _jobs = new Map();

async function _run(bookId, userEmail) {
  const figures = loadUserFiguresForMentions(bookId, userEmail);
  if (!figures.length) return { figures: 0, pagesProcessed: 0 };
  const contentStore = require('./content-store');
  const pages = await contentStore.listPages(bookId, null);
  const byPage = new Map(); // page_id → { stamp, mentions }
  const pace = createPacer();
  const count = (pageId, text) => countFigureMentions(text, figures, { chapterIds: _analysedChain(pageId, figures), pace });
  for (let i = 0; i < pages.length; i += BATCH) {
    await pace();
    const loaded = await contentStore.loadPagesBatch(
      pages.slice(i, i + BATCH).map(p => ({ id: p.id })), null, { onError: () => null },
    );
    for (const pd of loaded) {
      if (!pd) continue;
      await pace();
      byPage.set(pd.id, { stamp: pd.updated_at, mentions: await count(pd.id, htmlToPlainText(pd.html || '')) });
    }
  }
  // Ändert sich der Katalog während des Ladens, hat der Anstoss dazu `dirty` gesetzt
  // und der Nachlauf schreibt den neuen Stand.
  const changed = [];
  await pacedWrites(db, [...byPage], ([pageId, { stamp, mentions }]) => {
    if (isCurrentText(pageId, stamp)) _replaceUserPage(bookId, userEmail, [pageId, mentions]);
    else changed.push(pageId);
  });
  // Seit dem Laden gespeichert oder geteilt: mit dem Text von jetzt.
  for (const pageId of changed) {
    const page = await loadText(pageId);
    if (page) await countCurrentText(pageId, page, (text) => count(pageId, text), db.transaction((mentions) => _replaceUserPage(bookId, userEmail, [pageId, mentions])));
  }
  const ersteErwaehnungen = await linkFirstMentions(bookId);
  return { figures: figures.length, pagesProcessed: byPage.size, ersteErwaehnungen };
}

/** Stösst den Volltext-Neuaufbau für (Buch, User) an. Läuft schon einer, hängt sich
 *  der Anstoss an (`coalesced: true`) und der laufende Lauf wiederholt sich einmal.
 *  Resolves mit `{ figures, pagesProcessed, ersteErwaehnungen, runs }`. */
function refreshFigureMentions(bookId, userEmail) {
  const key = `${bookId}|${userEmail ?? ''}`;
  const running = _jobs.get(key);
  if (running) {
    running.dirty = true;
    return running.promise.then(r => ({ ...r, coalesced: true }));
  }
  const job = { dirty: false, promise: null };
  job.promise = (async () => {
    let res;
    let runs = 0;
    try {
      do {
        job.dirty = false;
        res = await _run(bookId, userEmail);
        runs++;
      } while (job.dirty);
    } finally {
      _jobs.delete(key);
    }
    return { ...res, runs };
  })();
  _jobs.set(key, job);
  return job.promise;
}

module.exports = {
  computeFigureMentions,
  loadUserFiguresForMentions,
  replaceUserFigureMentions,
  loadBookFiguresForMentions,
  writeFigureMentionsForPageAllUsers,
  refreshFigureMentions,
};
