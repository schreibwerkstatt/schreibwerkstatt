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
// MAX_ENTRY_CHARS wird nicht gecacht (RAM-Deckel fuer sehr grosse Buecher).

const crypto = require('crypto');
const contentStore = require('./content-store');
const logger = require('../logger');
const { stripBlogEmbeds } = require('./blog-embed');
const {
  loadContentForLink, htmlToPlainLength, renderContentDiagrams, scopePages, scopeChapterIds,
} = require('./share-helpers');

const TTL_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 20;
const MAX_ENTRY_CHARS = 8 * 1024 * 1024;

const _cache = new Map(); // key → { sig, at, value }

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

  const content = await loadContentForLink(link, { lang });
  if (!content) return null;
  // Umfang VOR den Diagrammen messen — Begruendung an renderContentDiagrams.
  const contentChars = htmlToPlainLength(content.html);
  // Blog-Platzhalter (lib/blog-embed.js) sind Sync-Technik, kein Lesetext.
  const contentHtml = await renderContentDiagrams(stripBlogEmbeds(content.html));
  const value = { content, contentChars, contentHtml };

  _cache.delete(key);
  if (sig && String(contentHtml || '').length <= MAX_ENTRY_CHARS) {
    _cache.set(key, { sig, at: Date.now(), value });
    while (_cache.size > MAX_ENTRIES) _cache.delete(_cache.keys().next().value);
  }
  return value;
}

/** Eintraege eines Links verwerfen (Widerruf, Loeschen). */
function invalidate(token) {
  for (const k of [..._cache.keys()]) if (k.startsWith(`${token}|`)) _cache.delete(k);
}

function _reset() { _cache.clear(); }

module.exports = { renderedContent, invalidate, _reset, TTL_MS, MAX_ENTRIES };
