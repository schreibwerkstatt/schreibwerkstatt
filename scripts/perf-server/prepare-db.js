'use strict';
// Kopie der lokalen DB für scripts/perf-server.js: Original nur lesend öffnen,
// Zugangsdaten und Verbindungen nach aussen aus der Kopie entfernen.

const Database = require('better-sqlite3');

// Ganze Dienste statt einzelner Schlüssel: ohne Zeile gilt der Default (aus).
const SERVICE_KEYS = /^(embed|rerank|image|stt|tts|languagetool|websearch|geocode|smtp|mail|analytics)\./;
const SECRET_KEYS = /(api_key|password|secret|[._]token|token_pw|_dsn)$/;

// Kindtabellen zuerst; Reste ohne Elternzeile liessen die nächste Migration am
// foreign_key_check scheitern.
const CLEAR_TABLES = [
  'blog_page_links', 'hubspot_page_links', 'sync_media_cache', 'blog_link_tombstones',
  'blog_connections', 'hubspot_connections', 'device_tokens', 'user_tokens', 'sessions',
];

function stripSecrets(db) {
  const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  for (const t of CLEAR_TABLES) if (has(t)) db.prepare(`DELETE FROM "${t}"`).run();
  const del = db.prepare('DELETE FROM app_settings WHERE key = ?');
  for (const { key } of db.prepare('SELECT key FROM app_settings').all()) {
    if (SERVICE_KEYS.test(key) || SECRET_KEYS.test(key)) del.run(key);
  }
  db.prepare("UPDATE ai_profiles SET api_key = NULL, host = 'http://127.0.0.1:9'").run();
}

/** Zwei Bücher, die verschiedene Grenzen treffen: die meisten Abschnitte und der
 *  längste einzelne Abschnitt. */
function pickBooks(db) {
  const most = db.prepare('SELECT book_id FROM pages GROUP BY book_id ORDER BY COUNT(*) DESC LIMIT 1').get();
  const longest = db.prepare('SELECT book_id FROM pages ORDER BY LENGTH(body_html) DESC LIMIT 1').get();
  return [...new Set([most, longest].filter(Boolean).map(r => r.book_id))];
}

function describeBook(db, bookId) {
  const r = db.prepare(`SELECT COUNT(*) AS pages, COALESCE(SUM(LENGTH(body_html)), 0) AS chars
    FROM pages WHERE book_id = ?`).get(bookId);
  const top = db.prepare(`SELECT page_id, LENGTH(body_html) AS chars FROM pages
    WHERE book_id = ? ORDER BY LENGTH(body_html) DESC LIMIT 1`).get(bookId);
  return top ? { bookId, pages: r.pages, chars: r.chars, longestPageId: top.page_id, longestChars: top.chars } : null;
}

async function prepareDb(source, target, bookIds) {
  const src = new Database(source, { readonly: true, fileMustExist: true });
  try { await src.backup(target); } finally { src.close(); }
  const db = new Database(target);
  try {
    stripSecrets(db);
    const ids = bookIds.length ? bookIds : pickBooks(db);
    const books = ids.map((id) => {
      const b = describeBook(db, id);
      if (!b) throw new Error(`Buch ${id} fehlt oder hat keine Abschnitte`);
      return b;
    });
    // Ohne gespeicherte Statistik rechnet der Sync jeden Abschnitt neu (ungünstigster Fall).
    for (const { bookId } of books) db.prepare('DELETE FROM page_stats WHERE book_id = ?').run(bookId);
    // Kein Catch-up-Sync beim Start (lib/startup.js), er liefe in die Messung.
    db.prepare(`UPDATE book_stats_history SET recorded_at = date('now', '+1 day')
      WHERE id = (SELECT MAX(id) FROM book_stats_history)`).run();
    return books;
  } finally { db.close(); }
}

module.exports = { prepareDb, stripSecrets, pickBooks };
