'use strict';
// Veraltet-Signal des Ideen-Boards: welche offenen Abschnitts-Ideen hängen an
// einem Abschnitt, der seit dem Notieren der Idee stark umgeschrieben wurde?
// Dort ist die Pendenz womöglich eingelöst oder überholt. Das ist ein Hinweis
// zum Nachsehen, keine Aussage: geschrieben wird an der Idee nichts
// (docs/ideen-board.md → «Prüf-Filter»).
//
// Messung: Wort-Multimenge (lib/word-diff.js) zwischen dem Stand bei der
// Anlage (page_revisions, db/page-revisions.js#bodyAt) und dem aktuellen Text.
// «Stark» heisst beides: mindestens REWRITE_MIN_WORDS geänderte Wörter UND
// mindestens REWRITE_MIN_SHARE des alten Umfangs. Auf Prod (12.12.2026, 100
// offene Abschnitts-Ideen) trennte der Anteil sauber: ein Drittel der Ideen
// steht als Szenenplan an einem damals leeren oder fast leeren Abschnitt, der
// seither geschrieben wurde (Anteil ≫ 1); bei den übrigen lag er unter 0,12,
// auch wenn in einem langen Abschnitt Hunderte Wörter geändert wurden.
//
// Ohne Revision vor der Anlage gilt die älteste danach (früheste bekannte
// Fassung, unterschätzt die Änderung eher); ohne jede Revision wurde der
// Abschnitt seit Einführung der Revisionen nicht bearbeitet → nicht umgeschrieben.

const contentStore = require('./content-store');
const pageRevisions = require('../db/page-revisions');
const { htmlToPlainText } = require('./html-text');
const { wordBag, bagSize, changedWordCount } = require('./word-diff');
const { isOpenIdeeStatus } = require('./ideen-status');
const logger = require('../logger');

const REWRITE_MIN_WORDS = 40;
const REWRITE_MIN_SHARE = 0.2;

// Ergebnis je (Revision, aktueller Stand): beides ändert sich nicht, solange
// der Abschnitt nicht gespeichert wird — das Board lädt bei jedem Öffnen.
// Gemessen wird ab dem Zeitpunkt, seit dem die Idee an diesem Abschnitt hängt
// (`anchored_at`), nicht ab ihrer Anlage: eine später zugeordnete Idee gälte
// sonst wegen Änderungen als veraltet, die vor ihrer Zuordnung lagen.
const CACHE_MAX = 2000;
const _cache = new Map();

/** Pure: ist `after` gegenüber `before` stark umgeschrieben? */
function isRewritten(beforeText, afterText) {
  const changed = changedWordCount(beforeText, afterText);
  if (changed < REWRITE_MIN_WORDS) return false;
  const base = bagSize(wordBag(beforeText));
  return base === 0 || changed / base >= REWRITE_MIN_SHARE;
}

/**
 * IDs der offenen Abschnitts-Ideen, deren Abschnitt seit ihrer Zuordnung
 * (`anchored_at`, sonst Anlage) stark umgeschrieben wurde. Wirft nie: ein
 * Fehler hier darf das Board nicht kippen — dann fehlt nur das Signal.
 *
 * Billig im Normalfall: der Cache-Schluessel (Revision, aktueller Stand) kommt
 * aus EINER Meta-Abfrage des Buchs und einer Id-Abfrage je Idee; den Abschnitt
 * samt Revisions-Body liest erst ein Cache-Fehlschlag. Das Board fragt bei
 * jedem Laden, auch beim stillen Nachladen nach jeder Tab-Rueckkehr.
 * @param {Array<{id:number, book_id?:number, page_id:number|null, status:string, created_at:string, anchored_at?:string|null}>} ideen
 * @returns {Promise<number[]>}
 */
async function rewrittenIdeenIds(ideen, ctx) {
  const out = [];
  const todo = (ideen || []).filter(i => i?.page_id && isOpenIdeeStatus(i.status) && (i.anchored_at || i.created_at));
  if (!todo.length) return out;
  const stamps = new Map(); // page_id → updated_at
  try {
    for (const bookId of new Set(todo.map(i => i.book_id).filter(Boolean))) {
      for (const p of (await contentStore.listPages(bookId, ctx)) || []) stamps.set(p.id, p.updated_at || '');
    }
  } catch (e) {
    logger.warn(`[ideen] Umschreib-Signal Meta: ${e.message}`);
  }
  const pages = new Map(); // page_id → { html, updated_at } | null (nur bei Cache-Fehlschlag)
  const loadPage = async (pageId) => {
    if (!pages.has(pageId)) {
      const p = await contentStore.loadPage(pageId, ctx).catch(() => null);
      pages.set(pageId, p ? { html: p.html || '', updated_at: p.updated_at || '' } : null);
    }
    return pages.get(pageId);
  };
  for (const idee of todo) {
    const at = idee.anchored_at || idee.created_at;
    try {
      const revId = pageRevisions.revisionIdAt(idee.page_id, at)?.id;
      if (!revId) continue;
      let stamp = stamps.get(idee.page_id);
      if (stamp === undefined) {
        const page = await loadPage(idee.page_id);
        if (!page) continue;
        stamp = page.updated_at;
      }
      const key = `${idee.page_id}|${revId}|${stamp}`;
      let hit = _cache.get(key);
      if (hit === undefined) {
        const page = await loadPage(idee.page_id);
        const rev = pageRevisions.bodyAt(idee.page_id, at);
        if (!page || !rev) continue;
        hit = isRewritten(htmlToPlainText(rev.body_html || ''), htmlToPlainText(page.html));
        // Unter dem Stand, der wirklich verglichen wurde — weicht er von der
        // Meta-Abfrage ab (gerade gespeichert), bleibt der alte Schluessel leer.
        if (_cache.size >= CACHE_MAX) _cache.clear();
        _cache.set(`${idee.page_id}|${rev.id}|${page.updated_at}`, hit);
      }
      if (hit) out.push(idee.id);
    } catch (e) {
      logger.warn(`[ideen] Umschreib-Signal Idee ${idee.id}: ${e.message}`);
    }
  }
  return out;
}

module.exports = { rewrittenIdeenIds, isRewritten, REWRITE_MIN_WORDS, REWRITE_MIN_SHARE };
