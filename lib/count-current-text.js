'use strict';
// Erwähnungen zählen dauert und gibt zwischendurch ab (lib/yield-loop.js). Speichert oder
// teilt in dieser Zeit jemand den Abschnitt, gehört das Ergebnis zu einem Text, den es
// nicht mehr gibt, und überschriebe das des neuen. Darum zählt der Stempel mit.

const { db } = require('../db/connection');
const { htmlToPlainText } = require('./html-text');

const MAX_TRIES = 3;
// Derselbe Stempel, den die Content-Store-Facade als `updated_at` ausliefert.
const _stamp = db.prepare('SELECT COALESCE(local_updated_at, updated_at) FROM pages WHERE page_id = ?').pluck();

/** Trägt der Abschnitt noch den Text, zu dem `stamp` gehört? */
const isCurrentText = (pageId, stamp) => (_stamp.get(pageId) ?? null) === (stamp ?? null);

/** `write(await count(text))`, sofern `text` beim Schreiben noch gilt; sonst mit dem neuen
 *  Text von vorn. Nach MAX_TRIES gilt das letzte Ergebnis (jemand speichert laufend).
 *  `stamp` = `updated_at` zum `text`; `undefined` prüft nicht. Ein gelöschter Abschnitt
 *  schreibt nichts. Liefert das Ergebnis von `count` oder null. */
async function countCurrentText(pageId, { text, stamp }, count, write) {
  for (let i = 1; ; i++) {
    const result = await count(text);
    if (stamp === undefined || i === MAX_TRIES || isCurrentText(pageId, stamp)) { write(result); return result; }
    const page = await loadText(pageId);
    if (!page) return null;
    ({ text, stamp } = page);
  }
}

async function loadText(pageId) {
  const [page] = await require('./content-store').loadPagesBatch([{ id: pageId }], null, { onError: () => null });
  return page ? { text: htmlToPlainText(page.html || ''), stamp: page.updated_at ?? null } : null;
}

module.exports = { countCurrentText, isCurrentText, loadText };
