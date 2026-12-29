'use strict';
// In welchen Abschnitten ein Katalog-Eintrag beim Namen genannt wird: Figuren
// (page_figure_mentions, geschrieben von lib/figure-mentions.js), Schauplätze und
// Songs (lib/catalog-mentions.js). Reine Ableitung aus dem Text, je Katalog eines Users.

const { db } = require('./connection');
require('./migrations');
const { parseJsonArray } = require('../lib/json-col');

const KINDS = {
  figure: { table: 'page_figure_mentions', col: 'figure_id', entities: 'figures', key: 'fig_id' },
  location: { table: 'page_location_mentions', col: 'location_id', entities: 'locations', key: 'loc_id' },
  song: { table: 'page_song_mentions', col: 'song_id', entities: 'songs', key: 'song_uid' },
};

const _read = Object.fromEntries(Object.entries(KINDS).map(([kind, k]) => [kind, db.prepare(`
  SELECT e.${k.key} AS id, m.page_id, m.count FROM ${k.table} m
    JOIN ${k.entities} e ON e.id = m.${k.col}
    JOIN pages p ON p.page_id = m.page_id AND p.book_id = e.book_id
   WHERE e.book_id = ? AND e.user_email IS ?
   ORDER BY m.page_id`)]));

/** Map(öffentliche Kennung fig_id/loc_id/song_uid → [{ page_id, count }]). Die Leseordnung stellt die Karte her. */
function listMentionPages(kind, bookId, userEmail) {
  const out = new Map();
  for (const r of _read[kind].all(bookId, userEmail || null)) {
    if (!out.has(r.id)) out.set(r.id, []);
    out.get(r.id).push({ page_id: r.page_id, count: r.count });
  }
  return out;
}

/** Musikbibliothek samt Abschnitten je Song (Musik-Karte und Buchübersicht). */
function listSongsWithMentions(bookId, userEmail) {
  const data = require('./songs').listSongsForBook(bookId, userEmail);
  if (!data) return data;
  const vorkommen = listMentionPages('song', bookId, userEmail);
  return { ...data, songs: data.songs.map(s => ({ ...s, vorkommen: vorkommen.get(s.id) || [] })) };
}

const _locations = db.prepare(`SELECT l.id, l.user_email, l.name, l.ki_name,
    (SELECT json_group_array(a.alias) FROM location_aliases a WHERE a.location_id = l.id) AS aliases
  FROM locations l WHERE l.book_id = ?`);
const _songs = db.prepare('SELECT id, user_email, titel FROM songs WHERE book_id = ?');

/** Schauplätze und Songs eines Buchs über alle Konten: [{ kind, id, user, names }]. */
function listMentionEntities(bookId) {
  return [
    ..._locations.all(bookId).map(l => ({ kind: 'location', id: l.id, user: l.user_email ?? null,
      names: [l.name, l.ki_name, ...parseJsonArray(l.aliases)] })),
    ..._songs.all(bookId).map(s => ({ kind: 'song', id: s.id, user: s.user_email ?? null, names: [s.titel] })),
  ];
}

const _write = ['location', 'song'].map(kind => {
  const { table, col, entities } = KINDS[kind];
  return {
    kind,
    del: db.prepare(`DELETE FROM ${table} WHERE page_id = ?`),
    // Abschnitt oder Eintrag können seit dem Zählen gelöscht sein: dann schreibt es nichts.
    ins: db.prepare(`INSERT INTO ${table} (page_id, ${col}, count)
      SELECT p.page_id, e.id, ? FROM pages p, ${entities} e WHERE p.page_id = ? AND e.id = ?`),
  };
});

/** Erwähnungen eines Abschnitts ersetzen: [{ kind, id, count }]. */
const replacePageMentions = db.transaction((pageId, mentions) => {
  for (const w of _write) {
    w.del.run(pageId);
    for (const m of mentions) if (m.kind === w.kind) w.ins.run(m.count, pageId, m.id);
  }
});

module.exports = { listMentionPages, listSongsWithMentions, listMentionEntities, replacePageMentions };
