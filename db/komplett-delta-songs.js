'use strict';
// Delta-Lauf der Komplettanalyse: bekannte Songs nachführen. Neue Songs legt
// ./komplett-delta-katalog.js an. Ergänzen läuft in der Transaktion eines Blocks,
// Entfernen einmal am Ende des Laufs (routes/jobs/komplett/delta-songs.js).
const { db } = require('./connection');
require('./migrations');
const { NOW_ISO_SQL } = require('./now');
const { findKnownSong, linkSongFigure, linkSongChapter } = require('./songs');
const { requireUserEmail, chapterIdByName } = require('./write-helpers');

/** Songs eines Users mit den Kapiteln, in denen sie vorkommen. */
function listDeltaSongs(bookId, userEmail) {
  const args = [parseInt(bookId), userEmail || null];
  const rows = db.prepare(`SELECT id, titel, interpret FROM songs
     WHERE book_id = ? AND user_email IS ? ORDER BY sort_order, id`).all(...args);
  const byId = new Map(rows.map(r => [r.id, { ...r, kapitel: [] }]));
  for (const r of db.prepare(`SELECT sc.song_id, sc.chapter_id FROM song_chapters sc JOIN songs s ON s.id = sc.song_id
     WHERE s.book_id = ? AND s.user_email IS ? ORDER BY sc.chapter_id`).all(...args)) byId.get(r.song_id).kapitel.push(r.chapter_id);
  return [...byId.values()];
}

/** Kapitel, Figuren und fehlenden Interpreten bekannter Songs ergänzen, nie etwas kürzen.
 *  `before`: listDeltaSongs vor dem Anlegen der neuen Songs.
 *  @returns {{ geaendert: number, gesehen: Set<number> }} `gesehen`: im Text des Blocks belegt */
function addSongMentions(bookId, email, ops, before, { pages, maps, idMaps, touched }) {
  const updInterpret = db.prepare(`UPDATE songs SET interpret = ?, updated_at = ${NOW_ISO_SQL} WHERE id = ? AND COALESCE(interpret, '') = ''`);
  const own = db.prepare('SELECT 1 FROM songs WHERE id = ? AND book_id = ? AND user_email = ?');
  const gesehen = new Set(), geaendert = new Set();
  const add = (id, { kapitel = [], figuren = [], interpret = null }) => {
    if (!own.get(id, bookId, email)) return;
    gesehen.add(id);
    let n = interpret ? updInterpret.run(interpret, id).changes : 0;
    for (const { chapterId, haeufigkeit = 1 } of kapitel) if (chapterId != null) n += linkSongChapter(id, chapterId, haeufigkeit);
    for (const { figId, rolle } of figuren) if (figId != null) n += linkSongFigure(id, figId, rolle);
    if (n) { geaendert.add(id); touched.songs.add(id); }
  };
  for (const s of ops.songsImText || []) {
    add(s.id, { kapitel: [{ chapterId: pages.get(s.pageId)?.chapter_id }], figuren: s.figuren.map(f => ({ figId: maps.fig(f.ref), rolle: f.rolle })) });
  }
  for (const s of ops.neu.songs) {
    const da = findKnownSong(before, s);
    if (!da) continue;
    add(da.id, {
      kapitel: (s.kapitel || []).map(k => ({ chapterId: chapterIdByName(idMaps.chNameToId, k), haeufigkeit: k?.haeufigkeit || 1 })),
      figuren: (s.figuren_namen || []).map(f => ({ figId: maps.figName(f), rolle: f?.rolle })),
      interpret: String(s.interpret || '').trim() || null,
    });
  }
  return { geaendert: geaendert.size, gesehen };
}

/** Kapitel-Bezüge lösen, deren Titel aus dem Text verschwunden ist; ohne Kapitel wird der
 *  Song gelöscht, wie im Volllauf.
 *  @param {Array<{ id, kapitel: number[] }>} weg
 *  @returns {{ geloescht: number[], geaendert: number[] }} */
function detachSongs(bookId, userEmail, weg) {
  const email = requireUserEmail(userEmail, 'detachSongs');
  const bid = parseInt(bookId);
  const own = db.prepare('SELECT 1 FROM songs WHERE id = ? AND book_id = ? AND user_email = ?');
  const unlink = db.prepare('DELETE FROM song_chapters WHERE song_id = ? AND chapter_id = ?');
  const rest = db.prepare('SELECT COUNT(*) FROM song_chapters WHERE song_id = ?').pluck();
  const del = db.prepare('DELETE FROM songs WHERE id = ?');
  const erste = db.prepare(`UPDATE songs SET erste_erwaehnung = NULL, erste_erwaehnung_page_id = NULL, updated_at = ${NOW_ISO_SQL}
     WHERE id = ? AND erste_erwaehnung_page_id IN (SELECT page_id FROM pages WHERE chapter_id = ?)`);
  return db.transaction(() => {
    const geloescht = [], geaendert = [];
    for (const { id, kapitel } of weg) {
      if (!own.get(id, bid, email)) continue;
      const n = kapitel.reduce((sum, c) => sum + unlink.run(id, c).changes, 0);
      if (!n) continue;
      if (rest.get(id) === 0) { del.run(id); geloescht.push(id); continue; }
      for (const c of kapitel) erste.run(id, c);
      geaendert.push(id);
    }
    return { geloescht, geaendert };
  })();
}

module.exports = { listDeltaSongs, addSongMentions, detachSongs };
