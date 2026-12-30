'use strict';
// In welchen Abschnitten ein Katalog-Eintrag vorkommt, je Katalog eines Users:
// - beim Namen genannt: Figuren (page_figure_mentions, geschrieben von
//   lib/figure-mentions.js), Schauplätze und Songs (lib/catalog-mentions.js), reine
//   Ableitung aus dem Text;
// - belegt durch eine Szene oder ein Ereignis, auch wenn der Text ihn nur umschreibt
//   («die Frau hinter dem Tresen»);
// - von der Analyse genannt: Figuren ohne Eigennamen (./figures/page-belege.js).
// Vermutungen der Bedeutungssuche sind keine Belege: listMentionPages reicht sie markiert
// durch, occurrencesSql (erste Erwähnung) kennt sie nicht.

const { db } = require('./connection');
require('./migrations');
const { parseJsonArray } = require('../lib/json-col');
const { listSemanticBelege } = require('./figures/page-belege');

// `belege`: [Herkunft, Abschnitts-Spalte], verbunden mit dem Eintrag `e`.
const KINDS = {
  figure: { table: 'page_figure_mentions', col: 'figure_id', entities: 'figures', key: 'fig_id', belege: [
    ['JOIN scene_figures sf ON sf.figure_id = e.id JOIN figure_scenes s ON s.id = sf.scene_id AND s.stale = 0', 's.page_id'],
    ['JOIN figure_events ev ON ev.figure_id = e.id', 'ev.page_id'],
    ["JOIN figure_page_belege b ON b.figure_id = e.id AND b.quelle = 'analyse'", 'b.page_id'],
  ] },
  location: { table: 'page_location_mentions', col: 'location_id', entities: 'locations', key: 'loc_id', belege: [
    ['JOIN scene_locations sl ON sl.location_id = e.id JOIN figure_scenes s ON s.id = sl.scene_id AND s.stale = 0', 's.page_id'],
  ] },
  song: { table: 'page_song_mentions', col: 'song_id', entities: 'songs', key: 'song_uid', belege: [] },
};

/** SELECT eid, page_id, n: die Abschnitte der Einträge eines Buchs (Parameter @book). `n`
 *  zählt die wörtlichen Nennungen, ein Beleg trägt 0. `where` grenzt die Einträge `e` ein. */
function occurrencesSql(kind, { where = '1', belege = [] } = {}) {
  const k = KINDS[kind];
  const arm = ([join, page], n) => `SELECT e.id AS eid, ${page} AS page_id, ${n} AS n
      FROM ${k.entities} e ${join} WHERE e.book_id = @book AND ${where} AND ${page} IS NOT NULL`;
  return [
    arm([`JOIN ${k.table} m ON m.${k.col} = e.id`, 'm.page_id'], 'm.count'),
    ...[...k.belege, ...belege].map(b => arm(b, 0)),
  ].join('\n    UNION ALL ');
}

const _read = Object.fromEntries(Object.entries(KINDS).map(([kind, k]) => [kind, db.prepare(`
  SELECT x.${k.key} AS id, o.page_id, SUM(o.n) AS count
    FROM (${occurrencesSql(kind, { where: 'e.user_email IS @user', belege: [['', 'e.erste_erwaehnung_page_id']] })}) o
    JOIN ${k.entities} x ON x.id = o.eid
    JOIN pages p ON p.page_id = o.page_id AND p.book_id = @book
   GROUP BY o.eid, o.page_id
   ORDER BY o.page_id`)]));

/** Map(öffentliche Kennung fig_id/loc_id/song_uid → [{ page_id, count, vermutet? }]); `count` 0:
 *  der Name fällt dort nicht. `vermutet`: Vorschlag der Bedeutungssuche, nur wo nichts belegt ist. Die Leseordnung stellt die Karte her. */
function listMentionPages(kind, bookId, userEmail) {
  const out = new Map();
  for (const r of _read[kind].all({ book: bookId, user: userEmail || null })) {
    if (!out.has(r.id)) out.set(r.id, []);
    out.get(r.id).push({ page_id: r.page_id, count: r.count });
  }
  if (kind === 'figure') {
    for (const v of listSemanticBelege(bookId, userEmail)) {
      if (!out.has(v.id)) out.set(v.id, [{ page_id: v.page_id, count: 0, vermutet: true }]);
    }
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

module.exports = { occurrencesSql, listMentionPages, listSongsWithMentions, listMentionEntities, replacePageMentions };
