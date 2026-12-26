'use strict';
// Belege aus dem Antworttext, wenn das Modell keine `zitate` geliefert hat — vor
// allem beim Prosa-Abschluss ohne final_answer. Ohne sie stünde die Antwort ohne
// Fussnoten da, und spätere Fragen fänden die Stellen im Verlauf nicht wieder.
//
// Gesucht wird nur, was die Antwort in Anführungszeichen setzt, und nur in den
// Abschnitten, die der Lauf gelesen hat. Ein Treffer ist ein echter Beleg; was sich
// nicht findet, bleibt weg statt als «ungültig» zu erscheinen: in Anführungszeichen
// steht auch Ironie, ein Titel oder ein Formulierungsvorschlag.

const contentStore = require('../../../lib/content-store');
const { resolvePageBookIds } = require('../../../lib/content-ownership');
const { htmlToPlainText } = require('../../../lib/html-text');
const { normalizeForQuoteMatch, quoteFoundIn } = require('../../../lib/quote-verify');
const { throwIfAborted } = require('../../../lib/abort.js');
const { MAX_FINAL_CITATIONS } = require('./citations');

const QUOTED_RE = /«([^«»]+)»|»([^«»]+)«|„([^„“”]+)[“”]|“([^“”]+)”|"([^"\n]+)"/g;
// Jeder Abschnitt kostet einen Seiten-Load.
const MAX_SEARCH_PAGES = 60;

function quotedTexts(antwort) {
  const out = new Set();
  for (const m of String(antwort || '').matchAll(QUOTED_RE)) {
    const quote = m.slice(1).find(Boolean).replace(/[*_]{1,3}/g, '').replace(/\s+/g, ' ').trim();
    if (quote) out.add(quote);
  }
  return [...out];
}

// Gelesene Abschnitte in Reihenfolge der Sicherheit: mit quote_passage geprüfte,
// einzeln gelesene/gefundene, Erst-Kontext, zuletzt die Abschnitte ganzer Kapitel.
async function _readPageIds(toolLog, preContextPageIds, bookId) {
  const calls = toolLog.filter(c => c && c.ok !== false);
  const quoted = new Set(calls.filter(c => c.name === 'quote_passage').map(c => c.input?.page_id));
  const ids = new Set(quoted);
  for (const c of calls) {
    if (c.name === 'get_pages' && Array.isArray(c.input?.ids)) c.input.ids.forEach(id => ids.add(id));
    ids.add(c.input?.page_id);
    for (const r of [...(c.view?.subject || []), ...(c.view?.hits || [])]) {
      if (r?.t === 'ref' && r.k === 'page') ids.add(Number(r.id));
    }
  }
  for (const id of preContextPageIds || []) ids.add(id);
  const chapters = calls.filter(c => c.name === 'get_chapter_text' && Number.isInteger(c.input?.chapter_id));
  if (chapters.length) {
    const outline = await contentStore.bookOutline(bookId);
    for (const c of chapters) {
      const includeSubchapters = c.input.include_subchapters !== false;
      for (const p of contentStore.chapterPages(outline, c.input.chapter_id, { includeSubchapters })) ids.add(p.id);
    }
  }
  const all = [...ids].filter(Number.isInteger);
  const owner = resolvePageBookIds(all);
  return { quoted, pageIds: all.filter(id => owner.get(id) === bookId).slice(0, MAX_SEARCH_PAGES) };
}

/**
 * @param {string} antwort
 * @param {{ bookId:number, toolLog:Array, preContextPageIds?:number[], jobSignal?:AbortSignal }} opts
 * @returns {Promise<Array<{page_id:number, quote:string}>>} auffindbare Zitate in Textreihenfolge
 */
async function citationsFromAnswer(antwort, { bookId, toolLog = [], preContextPageIds = [], jobSignal } = {}) {
  let quotes = quotedTexts(antwort);
  if (!quotes.length) return [];
  const { quoted, pageIds } = await _readPageIds(toolLog, preContextPageIds, bookId);
  const pages = [];
  for (const id of pageIds) {
    throwIfAborted(jobSignal);
    const page = await contentStore.loadPage(id).catch(() => null); // inzwischen gelöscht
    if (page) pages.push({ id, name: normalizeForQuoteMatch(page.name), text: normalizeForQuoteMatch(htmlToPlainText(page.html || '')) });
  }
  // «Die junge Familie» ist meist der Abschnitt, nicht die Textstelle.
  const names = new Set(pages.map(p => p.name));
  quotes = quotes.filter(q => !names.has(normalizeForQuoteMatch(q)));
  const out = [];
  for (const quote of quotes) {
    // Streng: mindestens drei Wörter oder 15 Zeichen je Teilstück, eine Stelle.
    const hits = pages.filter(p => quoteFoundIn(quote, p.text, { strict: true }));
    const checked = hits.filter(p => quoted.has(p.id));
    // Mehrere Abschnitte mit demselben Wortlaut: lieber kein Beleg als der falsche.
    const page = hits.length === 1 ? hits[0] : checked.length === 1 ? checked[0] : null;
    if (page) out.push({ page_id: page.id, quote });
    if (out.length >= MAX_FINAL_CITATIONS) break;
  }
  return out;
}

module.exports = { citationsFromAnswer, quotedTexts };
