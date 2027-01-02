'use strict';
// Erwähnungen von Schauplätzen und Songs im Text (page_location_mentions,
// page_song_mentions). Ein Durchlauf über die Wörter statt einer Suche je Name: ein
// Katalog hat Hunderte Schauplätze, ein Abschnitt bis über eine Million Zeichen.
//
// Gezählt wird nur der ganze Name, nie ein Teil davon: «Café am See» steht nicht in
// jedem «Café». Der längste Name an einer Stelle gewinnt und Treffer überlappen nicht;
// gleichnamige Einträge zählen beide. Was der Text nur umschreibt, fehlt hier.

const { listMentionEntities, replacePageMentions } = require('../db/catalog-mentions');
const { linkFirstMentions } = require('../db/first-mentions');
const { htmlToPlainText } = require('./html-text');
const { countCurrentText } = require('./count-current-text');
const { WORDS: WORD, WORD_CHAR } = require('./text-search');
const { stripNameQualifier } = require('./name-normalize');
const { foldSharpS } = require('../public/js/shared/fold-sharp-s.js');
const { createPacer } = require('./yield-loop');

const MIN_LEN = 3;
const PACE_EVERY = 2000;
const BATCH = 20;

// Name und Text in derselben Form: ß und ss sind dieselbe Schreibung.
const _form = (s) => foldSharpS(String(s || '').normalize('NFC'));
const _clean = (s) => _form(s).replace(/\s+/g, ' ')
  .replace(/^[^\p{L}\p{N}]+/u, '').replace(/[\s"'«»„“”‚‘’]+$/u, '');

/** Such-Index der Einträge: erstes Wort (klein) → Namen, längste zuerst. Je Konto
 *  getrennt gezählt, darum trägt jeder Name die Einträge aller Konten. */
function buildMentionIndex(entities) {
  const byName = new Map();
  for (const e of entities) {
    for (const raw of new Set(e.names.map(n => _clean(e.kind === 'location' ? stripNameQualifier(n) : n)))) {
      if (raw.length < MIN_LEN) continue;
      // Songtitel sind oft Alltagswörter («Heute»): nur in genau dieser Schreibung.
      const exact = e.kind === 'song';
      const key = `${exact ? '=' : '~'}${exact ? raw : raw.toLowerCase()}`;
      if (!byName.has(key)) byName.set(key, { text: raw, lower: raw.toLowerCase(), exact, targets: [] });
      byName.get(key).targets.push(e);
    }
  }
  const byWord = new Map();
  for (const n of byName.values()) {
    const first = n.lower.match(WORD)[0];
    if (!byWord.has(first)) byWord.set(first, []);
    byWord.get(first).push(n);
  }
  for (const list of byWord.values()) list.sort((a, b) => b.text.length - a.text.length);
  return byWord;
}

// Endposition des Treffers oder -1. Genitiv-s zählt nur bei Schauplätzen («Zürichs»).
function _matchAt(text, pos, n) {
  const end = pos + n.text.length;
  const hit = text.slice(pos, end);
  if (n.exact ? hit !== n.text : hit.toLowerCase() !== n.lower) return -1;
  // «die alte post» nennt nicht «Alte Post»: gross, ausser der Name beginnt selbst klein.
  if (!n.exact && hit[0] !== n.text[0] && !/\p{Lu}/u.test(hit[0])) return -1;
  if (end >= text.length || !WORD_CHAR.test(text[end])) return end;
  return !n.exact && text[end] === 's' && !WORD_CHAR.test(text[end + 1] || ' ') ? end + 1 : -1;
}

/** Zählt die Erwähnungen in `rawText` → [{ kind, id, count }]. */
async function countMentions(rawText, index, pace = createPacer()) {
  if (!index.size) return [];
  const text = _form(rawText);
  const counts = new Map();
  const free = new Map(); // Art + Konto → ab hier ist der Text noch nicht vergeben
  let i = 0;
  for (const m of text.matchAll(WORD)) {
    if (++i % PACE_EVERY === 0) await pace();
    const w = m[0].toLowerCase();
    const names = [...(index.get(w) || []), ...(w.endsWith('s') ? index.get(w.slice(0, -1)) || [] : [])];
    for (const n of names) {
      const end = _matchAt(text, m.index, n);
      if (end < 0) continue;
      const claimed = new Set();
      for (const e of n.targets) {
        const slot = `${e.kind}|${e.user ?? ''}`;
        if (!claimed.has(slot) && m.index < (free.get(slot) ?? 0)) continue;
        claimed.add(slot);
        free.set(slot, end);
        counts.set(e, (counts.get(e) || 0) + 1);
      }
    }
  }
  return [...counts].map(([e, count]) => ({ kind: e.kind, id: e.id, count }));
}

const loadMentionIndex = (bookId) => buildMentionIndex(listMentionEntities(bookId));

/** Erwähnungen eines Abschnitts neu schreiben. `index` für ganze Bücher vorladen;
 *  `stamp` = `updated_at` zum `fullText` (count-current-text.js). */
async function writeCatalogMentionsForPage(pageId, bookId, fullText, index = loadMentionIndex(bookId), pace = undefined, stamp = undefined) {
  await countCurrentText(pageId, { text: fullText, stamp },
    (text) => countMentions(text, index, pace), (mentions) => replacePageMentions(pageId, mentions));
}

const _jobs = new Map();

async function _run(bookId) {
  const index = loadMentionIndex(bookId);
  const contentStore = require('./content-store');
  const pages = await contentStore.listPages(bookId, null);
  const pace = createPacer();
  for (let i = 0; i < pages.length; i += BATCH) {
    await pace();
    const loaded = await contentStore.loadPagesBatch(
      pages.slice(i, i + BATCH).map(p => ({ id: p.id })), null, { onError: () => null });
    for (const pd of loaded) {
      if (!pd) continue;
      await pace();
      await writeCatalogMentionsForPage(pd.id, bookId, htmlToPlainText(pd.html || ''), index, pace, pd.updated_at);
    }
  }
  await linkFirstMentions(bookId);
  return { pages: pages.length };
}

/** Volltext-Neuaufbau nach einer Katalog-Änderung, je Buch gebündelt: ein Anstoss
 *  während eines Laufs löst genau einen Nachlauf aus. */
function refreshCatalogMentions(bookId) {
  const running = _jobs.get(bookId);
  if (running) { running.dirty = true; return running.promise; }
  const job = { dirty: false };
  job.promise = (async () => {
    try {
      let res;
      do { job.dirty = false; res = await _run(bookId); } while (job.dirty);
      return res;
    } finally { _jobs.delete(bookId); }
  })();
  _jobs.set(bookId, job);
  return job.promise;
}

module.exports = { buildMentionIndex, countMentions, loadMentionIndex, writeCatalogMentionsForPage, refreshCatalogMentions };
