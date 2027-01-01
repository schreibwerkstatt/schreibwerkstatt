'use strict';
// Neue Ideen, die ein Chat vorgeschlagen und der Autor weder festgehalten noch
// verworfen hat — Bereich «Aus Chats» im Ideen-Board (docs/ideen-board.md § 3e).
// Nur lesend; Festhalten und Verwerfen laufen über dieselben Routen wie im Chat.
//
// Gezeigt wird ein Gedanke einmal: ein Vorschlag entfällt, wenn ihn ein SPÄTERER
// Vorschlag (egal welcher Status), ein festgehaltener oder eine vorhandene Idee
// abdeckt. Abgedeckt heisst: fast alle seine Wörter und ALLE seine Zahlen stehen
// dort — gerichtet, damit ein ausführlicherer Vorschlag neben einer knappen Idee
// stehen bleibt. Ob die Stelle im Text schon korrigiert ist, weiss niemand:
// darum die Trennung nach Alter statt einer Vermutung.

const { listChatAnswers, proposalsWithIdeen } = require('../db/chat-idee-proposals');
const { getPageWithChapter, getChapterRow } = require('../db/book-chat/text');
const { listBoardIdeen } = require('../db/ideen');
const { createPacer } = require('./yield-loop');
const { words } = require('./text-search');

const RECENT_DAYS = 30;
const COVER_MIN = 0.8;   // Anteil der Wörter, die im anderen Text stehen
const MIN_WORDS = 3;     // darunter zählt nur der gleiche Text
const MAX_KEY_CHARS = 4000; // = routes/ideen.js MAX_LEN

/** Vergleichsform eines Ideen-Texts: Wörter ab 4 Zeichen, alle Zahlen, ganzer Text. */
function ideeTextKey(text) {
  const t = String(text || '').slice(0, MAX_KEY_CHARS);
  const tokens = words(t);
  return {
    flat: tokens.join(' '),
    words: new Set(tokens.filter(w => w.length >= 4 && !/\d/.test(w))),
    nums: new Set(tokens.filter(w => /\d/.test(w))),
  };
}

/** Steht der Gedanke `a` schon in `b`? Pure. */
function ideeCoveredBy(a, b) {
  if (a.flat === b.flat) return true;
  if (a.words.size < MIN_WORDS) return false;
  for (const n of a.nums) if (!b.nums.has(n)) return false;
  let hit = 0;
  for (const w of a.words) if (b.words.has(w)) hit++;
  return hit / a.words.size >= COVER_MIN;
}

// Ort des Vorschlags heute: gibt es Abschnitt/Kapitel nicht mehr, hängt er am Buch
// (wie eine Idee, deren Abschnitt gelöscht wird) — sonst liesse er sich nicht festhalten.
function _currentAnchor(fields, bookId) {
  if (fields.page_id != null) {
    return getPageWithChapter(fields.page_id)?.book_id === bookId ? { page_id: fields.page_id } : {};
  }
  if (fields.chapter_id != null) {
    return getChapterRow(fields.chapter_id)?.book_id === bookId ? { chapter_id: fields.chapter_id } : {};
  }
  return {};
}

/**
 * @returns {Promise<{ recent_days: number, items: Array<{ message_id, index, session_id,
 *   kind, session_page_id, created_at, recent, content, begruendung, page_id, chapter_id }> }>}
 *   neueste zuerst
 */
async function listOpenIdeeProposals(bookId, userEmail, { now = Date.now() } = {}) {
  const pace = createPacer();
  const all = [];
  for (const a of listChatAnswers(bookId, userEmail)) {
    await pace();
    proposalsWithIdeen(a.message_id).forEach((p, index) => {
      // `aus_befund`: Widerspruch der Logik-Prüfung, kein Vorschlag des Modells.
      if (p?.type !== 'idee_create' || p.aus_befund || !p.fields?.content) return;
      all.push({ a, p, index, key: ideeTextKey(p.fields.content) });
    });
  }
  const result = { recent_days: RECENT_DAYS, items: [] };
  const isOpen = (e) => !e.p.applied_at && e.p.status !== 'discarded';
  if (!all.some(isOpen)) return result;

  const ideen = [];
  for (const i of listBoardIdeen(bookId, userEmail)) { await pace(); ideen.push(ideeTextKey(i.content)); }
  const cutoff = new Date(now - RECENT_DAYS * 86400000).toISOString().slice(0, 10);
  for (let i = all.length - 1; i >= 0; i--) {
    const e = all[i];
    if (!isOpen(e)) continue;
    let covered = false;
    for (let j = 0; j < all.length && !covered; j++) {
      await pace();
      if (j !== i && (j > i || all[j].p.applied_at)) covered = ideeCoveredBy(e.key, all[j].key);
    }
    for (let j = 0; j < ideen.length && !covered; j++) {
      await pace();
      covered = ideeCoveredBy(e.key, ideen[j]);
    }
    if (covered) continue;
    const anchor = _currentAnchor(e.p.fields, bookId);
    result.items.push({
      message_id: e.a.message_id, index: e.index, session_id: e.a.session_id,
      kind: e.a.kind, session_page_id: e.a.session_page_id, created_at: e.a.created_at,
      recent: String(e.a.created_at || '').slice(0, 10) >= cutoff,
      content: e.p.fields.content, begruendung: e.p.begruendung || '',
      page_id: anchor.page_id ?? null, chapter_id: anchor.chapter_id ?? null,
    });
  }
  return result;
}

module.exports = { listOpenIdeeProposals, ideeTextKey, ideeCoveredBy, RECENT_DAYS };
