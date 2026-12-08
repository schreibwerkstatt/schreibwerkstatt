'use strict';
// Schweizer Schreibung für KI-Ausgaben, deren Job den Buchtext nicht ohnehin lädt: die
// fünf Chats (Abschnitts-, Buch-, Recherche-, Plot-, Ideen-Chat) und die Synonyme.
// Entscheid wie lib/swiss-spelling.js#useSwissSpelling — deutsches Buch, Region CH/LI,
// und der ganze Buchtext ohne ß (dann kann die Umschreibung nichts Wörtliches aus dem
// Buch verfälschen). Den Buchtext liest dieses Modul über die Content-Store-Facade; der
// Befund wird je Buch kurz gemerkt, weil Chat-Runden und Synonym-Abfragen dicht folgen.
//
// Was umgeschrieben wird, entscheidet `swissChatOutput`: Antworttext und vom Modell
// formulierte Vorschlagsfelder, nie Bestand (Altwert `before`, Anzeige-`labels`, URLs).

const contentStore = require('./content-store');
const { getBookSettings } = require('../db/book-settings');
const { swissSpelling, swissSpellingDeep, isSwissRegion } = require('./swiss-spelling');

const MEMO_TTL_MS = 5 * 60 * 1000;
const _memo = new Map(); // bookId → { at, value }

// ß auch als Entity: Import-Pfade (Blog, Word) speichern es nicht immer als Zeichen.
const ESZETT_IN_HTML = /[ßẞ]|&szlig;|&#223;|&#x0*df;|&#7838;|&#x0*1e9e;/i;

/** Werden KI-Ausgaben zu diesem Buch auf ss umgeschrieben? */
async function swissSpellingForBook(bookId, userEmail = null) {
  const id = parseInt(bookId, 10);
  if (!id) return false;
  const { language, region } = getBookSettings(id, userEmail) || {};
  if (!String(language || '').toLowerCase().startsWith('de') || !isSwissRegion(region)) return false;
  const hit = _memo.get(id);
  if (hit && Date.now() - hit.at < MEMO_TTL_MS) return hit.value;
  const metas = await contentStore.listPages(id);
  const pages = await contentStore.loadPagesBatch(metas, null, { onError: () => null });
  const value = !pages.some(p => p && ESZETT_IN_HTML.test(p.html || ''));
  _memo.set(id, { at: Date.now(), value });
  return value;
}

// Bestand in Vorschlägen: Altwerte, Anzeige-Namen aus der DB, Links.
const KEEP_KEYS = new Set(['before', 'labels', 'url', 'href', 'link', 'sources']);

/** Chat-Ausgabe in place umschreiben: `antwort` (String) und `proposals` (Array). */
function swissChatOutput({ antwort, proposals } = {}) {
  return {
    antwort: typeof antwort === 'string' ? swissSpelling(antwort) : antwort,
    proposals: Array.isArray(proposals) ? swissSpellingDeep(proposals, { skipKeys: KEEP_KEYS }) : proposals,
  };
}

/** Textvorschläge des Abschnitts-Chats: `ersatz`/`begruendung` umschreiben, `original`
 *  (Fundstelle im Text) nie. Wird ein Vorschlag dadurch zum Nicht-Vorschlag (das Modell
 *  wollte «ss → ß» korrigieren), fällt er weg. */
function swissVorschlaege(list) {
  if (!Array.isArray(list)) return list;
  return list
    .map(v => ({
      ...v,
      ...(typeof v?.ersatz === 'string' ? { ersatz: swissSpelling(v.ersatz) } : {}),
      ...(typeof v?.begruendung === 'string' ? { begruendung: swissSpelling(v.begruendung) } : {}),
    }))
    .filter(v => !(typeof v.original === 'string' && v.original.trim() === String(v.ersatz ?? '').trim()));
}

function _clearMemo() { _memo.clear(); }

module.exports = { swissSpellingForBook, swissChatOutput, swissVorschlaege, _clearMemo, MEMO_TTL_MS };
