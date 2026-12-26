'use strict';
// Je Abschnitt ausgeblendete Stilprüfungen des Notebook-Editors, pro Person
// (Tabelle page_style_hidden). Bedeutung der Werte und Normalisierung:
// public/js/shared/writing-aids.js#SECTION_HIDE_KINDS.
const { db } = require('./connection');
require('./migrations');
const { NOW_ISO_SQL } = require('./now');
const { requireUserEmail } = require('./write-helpers');
const { esmSync } = require('../lib/esm-bridge');

const _normalize = (kinds) => esmSync('public/js/shared/writing-aids.js').normalizeSectionHidden(kinds);

const _stmtBook = db.prepare(`
  SELECT h.page_id, h.kind
    FROM page_style_hidden h JOIN pages p ON p.page_id = h.page_id
   WHERE p.book_id = ? AND h.user_email = ? COLLATE NOCASE
`);
const _stmtPage = db.prepare('SELECT kind FROM page_style_hidden WHERE page_id = ? AND user_email = ? COLLATE NOCASE');
const _stmtInBook = db.prepare('SELECT 1 FROM pages WHERE page_id = ? AND book_id = ?');
const _stmtHide = db.prepare(`
  INSERT INTO page_style_hidden (page_id, user_email, kind, created_at)
  VALUES (?, ?, ?, ${NOW_ISO_SQL})
  ON CONFLICT(page_id, user_email, kind) DO NOTHING
`);
const _stmtShow = db.prepare('DELETE FROM page_style_hidden WHERE page_id = ? AND user_email = ? COLLATE NOCASE AND kind = ?');

/** Alle Abschnitte des Buchs mit Ausgeblendetem: { [page_id]: kinds[] }. */
function hiddenForBook(bookId, userEmail) {
  const email = userEmail == null ? '' : String(userEmail).trim();
  if (!email) return {};
  const raw = {};
  for (const r of _stmtBook.all(bookId, email)) (raw[r.page_id] ||= []).push(r.kind);
  const out = {};
  for (const [id, kinds] of Object.entries(raw)) {
    const norm = _normalize(kinds);
    if (norm.length) out[id] = norm;
  }
  return out;
}

/** Ausgeblendetes eines Abschnitts (kinds[], leer = nichts). */
function hiddenForPage(pageId, userEmail) {
  const email = userEmail == null ? '' : String(userEmail).trim();
  return email && pageId ? _normalize(_stmtPage.all(pageId, email).map(r => r.kind)) : [];
}

/** Eine Prüfung im Abschnitt aus- oder wieder einblenden. Liefert den Stand
 *  danach und ob sich etwas geändert hat; `null`, wenn der Abschnitt nicht zum
 *  Buch gehört. `kind` ist vom Aufrufer geprüft. */
function setHidden(bookId, pageId, userEmail, kind, hidden) {
  const email = requireUserEmail(userEmail, 'page-style-hidden.setHidden');
  if (!_stmtInBook.get(pageId, bookId)) return null;
  const { changes } = hidden ? _stmtHide.run(pageId, email, kind) : _stmtShow.run(pageId, email, kind);
  return { kinds: hiddenForPage(pageId, email), changed: changes > 0 };
}

module.exports = { hiddenForBook, hiddenForPage, setHidden };
