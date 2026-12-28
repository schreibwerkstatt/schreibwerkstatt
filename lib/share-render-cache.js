'use strict';
// Kurzlebiger Render-Cache der oeffentlichen Leseansicht (GET /share/:token).
//
// Jeder Aufruf eines Buch-Shares laedt sonst den Text aller Abschnitte, loest
// Querverweise auf, rendert Diagramme serverseitig und misst den Umfang — fuer
// einen Reload, bei dem sich nichts geaendert hat. Gecacht wird nur das, was
// aus dem Manuskript folgt (Inhalt, Umfang, Diagramm-HTML); Kommentare,
// Zaehlung, Config und Link-Felder (Intro, Verzeichnis an/aus) bleiben live.
//
// Gueltig ist ein Eintrag nur, solange die SIGNATUR stimmt — reine Metadaten
// ohne HTML-Load: Abschnitte im Scope (ID, updated_at, Position, Kapitel,
// Name), Kapitel (Name, Position, Eltern, Ausschluss), Bearbeitungsstand,
// Titel-Werkstatt (publizistische Buecher) und Buchname. Jede Bearbeitung eines
// Abschnitts bumpt updated_at und verwirft den Eintrag beim naechsten Aufruf.
// Was nicht in der Signatur steht (z. B. die Metadaten einer Quelle, die ein
// Abschnitt zitiert), wird nach TTL_MS spaetestens neu gerendert.
//
// Schluessel: Token + Sprache (Bearbeitungsstand und Verzeichnis-Titel sind
// lokalisiert). LRU mit MAX_ENTRIES; ein einzelner Eintrag ueber
// MAX_ENTRY_CHARS wird nicht gecacht, alle zusammen bleiben unter
// MAX_TOTAL_CHARS (RAM-Deckel fuer sehr grosse Buecher).

const crypto = require('crypto');
const contentStore = require('./content-store');
const logger = require('../logger');
const { stripBlogEmbeds } = require('./blog-embed');
const { runTask } = require('./worker-task');
const {
  loadContentForLink, htmlToPlainLength, renderContentDiagrams, scopePages, scopeChapterIds,
} = require('./share-helpers');

const TTL_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 20;
const MAX_ENTRY_CHARS = 24 * 1024 * 1024;
const MAX_TOTAL_CHARS = 64 * 1024 * 1024;

const _cache = new Map(); // key → { sig, at, value, chars }
const _inFlight = new Map(); // key|sig → laufendes Rendern

function _safe(fn, fallback) {
  try { return fn(); } catch { return fallback; }
}

async function _signature(link, { pages, chapters }) {
  const inScope = await scopePages(link, { pages, chapters });
  const chapterIds = await scopeChapterIds(link, chapters);
  const chapterPart = chapters
    .filter(c => chapterIds.has(c.id) || link.kind === 'book')
    .map(c => [c.id, c.name ?? c.chapter_name, c.position, c.parent_chapter_id, c.excluded ? 1 : 0]);
  const pagePart = inScope.map(p => [p.id, p.updated_at, p.position, p.chapter_id, p.name ?? p.page_name]);
  const status = _safe(() => require('../db/redaktion').listBookStatus(link.book_id), {});
  const headlines = _safe(() => {
    const { isJournalisticBook } = require('./buchtyp');
    return isJournalisticBook(Number(link.book_id)) ? require('../db/headline').listBookHeadlines(link.book_id) : null;
  }, null);
  const raw = JSON.stringify([link.kind, link.book_name, chapterPart, pagePart, status, headlines]);
  return crypto.createHash('sha1').update(raw).digest('hex');
}

/**
 * Inhalt der Leseansicht, aus dem Cache oder frisch gerendert.
 * @returns {Promise<null | { content, contentChars: number, contentHtml: string }>}
 *   null = Inhalt nicht ladbar (Route antwortet 404).
 */
async function renderedContent(link, lang, { pages = null, chapters = null } = {}) {
  const key = `${link.token}|${lang}`;
  let sig = null;
  try {
    const p = pages || await contentStore.listPages(link.book_id);
    const c = chapters || await contentStore.listChapters(link.book_id);
    sig = await _signature(link, { pages: p, chapters: c });
  } catch (e) {
    logger.warn(`[share/render-cache] Signatur fehlgeschlagen: ${e.message}`);
  }
  const hit = sig ? _cache.get(key) : null;
  if (hit && hit.sig === sig && Date.now() - hit.at < TTL_MS) {
    _cache.delete(key);
    _cache.set(key, hit); // LRU: zuletzt benutzt ans Ende
    return hit.value;
  }

  // Gleichzeitige Aufrufe desselben Stands warten auf EINEN Lauf.
  const flightKey = sig ? `${key}|${sig}` : null;
  let flight = flightKey && _inFlight.get(flightKey);
  if (!flight) {
    flight = _isLarge(link)
      ? runTask('shareContent', [link, lang])
      : renderContent(link, lang);
    if (flightKey) {
      _inFlight.set(flightKey, flight);
      flight.finally(() => _inFlight.delete(flightKey)).catch(() => {});
    }
  }
  const value = await flight;
  if (!value) return null;

  _cache.delete(key);
  const chars = value.contentHtml.length;
  if (sig && chars <= MAX_ENTRY_CHARS) {
    _cache.set(key, { sig, at: Date.now(), value, chars });
    let total = 0;
    for (const e of _cache.values()) total += e.chars;
    for (const [k, e] of _cache) {
      if (_cache.size <= MAX_ENTRIES && total <= MAX_TOTAL_CHARS) break;
      _cache.delete(k);
      total -= e.chars;
    }
  }
  return value;
}

/** Frisch rendern, ohne Cache: { content, contentChars, contentHtml } oder null.
 *  `content.html` steht fertig in `contentHtml` und reist nicht doppelt. */
async function renderContent(link, lang) {
  const content = await loadContentForLink(link, { lang });
  if (!content) return null;
  // Umfang VOR den Diagrammen messen — Begruendung an renderContentDiagrams.
  const contentChars = htmlToPlainLength(content.html);
  // Blog-Platzhalter (lib/blog-embed.js) sind Sync-Technik, kein Lesetext.
  const contentHtml = String(await renderContentDiagrams(stripBlogEmbeds(content.html)) || '');
  const { html: _html, ...rest } = content;
  return { content: rest, contentChars, contentHtml };
}

// Ab dieser Buchgroesse rendert ein Worker (lib/worker-task.js): ein ganzes Buch
// ist sonst eine Sekunde am Stueck — ausgeloest von einem anonymen Leser. Darunter
// waere der Anlauf des Workers laenger als die Arbeit.
const WORKER_FROM_CHARS = 300_000;
function _isLarge(link) {
  if (link.kind === 'page') return false;
  const row = _safe(() => require('../db/connection').db
    .prepare('SELECT SUM(chars) AS n FROM page_stats WHERE book_id = ?').get(link.book_id), null);
  return !row || row.n == null || row.n > WORKER_FROM_CHARS;
}

/** Eintraege eines Links verwerfen (Widerruf, Loeschen). */
function invalidate(token) {
  for (const k of [..._cache.keys()]) if (k.startsWith(`${token}|`)) _cache.delete(k);
}

function _reset() { _cache.clear(); }

module.exports = { isLargeShare: _isLarge, renderedContent, renderContent, invalidate, _reset, TTL_MS, MAX_ENTRIES };
