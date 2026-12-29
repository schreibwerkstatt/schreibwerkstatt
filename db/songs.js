'use strict';
// Musik (Songs, Buch-Soundtrack): Schreibpfad der Komplettanalyse und Lesepfad
// der Musik-Karte. FK-CASCADE raeumt song_figures / song_chapters bei Song-DELETE.

const { db } = require('./connection');
// Prepared Statements dieses Moduls sitzen auf migrierten Spalten — die
// Migrationen muessen vor dem Anlegen gelaufen sein.
require('./migrations');
const { NOW_ISO_SQL } = require('./now');
const { toRefString: _toRefString, chapterNameMap, resolveFirstMentionPageId, chapterIdByName } = require('./write-helpers');
const { inClause: _inClause } = require('../lib/validate');
const { listSongChaptersWithNames, firstMentionChapterResolver } = require('./content-names');

const { SONG_FIG_ROLLEN } = require('../lib/song-fig-rollen');
const { SONG_ARTEN } = require('../lib/song-arten');
const _art = v => (SONG_ARTEN.includes(v) ? v : null);

const _norm = v => String(v ?? '')
  .normalize('NFKC')
  .toLowerCase()
  .replace(/[„“”"'‚‘’«»‹›]/g, '')
  .replace(/\s+/g, ' ')
  .trim();
// Interpret ohne fuehrenden Artikel: «The Beatles» und «Beatles», «Die Ärzte» und
// «Ärzte» sind dieselbe Band.
const normInterpret = v => _norm(v).replace(/^(the|die)\s+/, '');

// Normalisierter Titel allein — fuer den Abgleich, wenn der Interpret nur auf einer
// Seite belegt ist.
function songTitleKey(s) {
  return _norm(s?.titel ?? s?.title) || null;
}

// Identitaet eines Songs ueber Laeufe: normalisierter Titel + Interpret. Exakt,
// nicht fuzzy — kurze Titel sind schlechte Fuzzy-Kandidaten, und Songs fehlen
// die Indizien (Typ, Land, Koordinaten), mit denen Orte den Graubereich klaeren.
function songKey(s) {
  const titel = songTitleKey(s);
  return titel ? `${titel}\u0000${normInterpret(s?.interpret)}` : null;
}

// Der bekannte Song zu einem gemeldeten (Delta-Lauf): gleicher songKey, sonst der einzige
// gleichen Titels, bei dem nur eine Seite den Interpreten belegt. Mehrere Kandidaten: null.
function findKnownSong(rows, s) {
  const key = songKey(s), titel = songTitleKey(s);
  if (!key) return null;
  const exakt = rows.find(r => songKey(r) === key);
  if (exakt) return exakt;
  const nah = rows.filter(r => songTitleKey(r) === titel && !normInterpret(r.interpret) !== !normInterpret(s.interpret));
  return nah.length === 1 ? nah[0] : null;
}

const _insSong = db.prepare(`
  INSERT INTO songs (book_id, song_uid, titel, interpret, art, genre, beschreibung, stimmung,
    kontext_typ, erste_erwaehnung, erste_erwaehnung_page_id, sort_order, user_email, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${NOW_ISO_SQL})`);
const _insSongFigure = db.prepare('INSERT OR IGNORE INTO song_figures (song_id, figure_id, kontext_typ) VALUES (?, ?, ?)');
const _insSongChapter = db.prepare('INSERT OR IGNORE INTO song_chapters (song_id, chapter_id, haeufigkeit) VALUES (?, ?, ?)');

/** Felder eines gemeldeten Songs in Spaltenreihenfolge ab `interpret`. */
const _songFelder = (s, erstePageId, sortOrder) => [s.interpret || null, _art(s.art), s.genre || null, s.beschreibung || null,
  s.stimmung || null, s.kontext_typ || null, s.erste_erwaehnung || null, erstePageId, sortOrder];

/** Song anlegen → songs.id. Gemeinsam für Voll- und Delta-Lauf, Transaktion beim Aufrufer. */
function insertSong(bookId, userEmail, s, { uid, titel, erstePageId, sortOrder }) {
  return Number(_insSong.run(bookId, uid, titel, ..._songFelder(s, erstePageId, sortOrder), userEmail || null).lastInsertRowid);
}

/** Beteiligte und Kapitel verknüpfen; Bestehendes bleibt. → 1 wenn neu, sonst 0 */
const linkSongFigure = (songId, figureId, rolle) => _insSongFigure.run(songId, figureId, SONG_FIG_ROLLEN.includes(rolle) ? rolle : null).changes;
const linkSongChapter = (songId, chapterId, haeufigkeit = 1) => _insSongChapter.run(songId, chapterId, haeufigkeit).changes;

/** Freie song_uid neben den vergebenen (`song_1`, `song_2`, …). */
function songUidSource(vergeben) {
  const used = new Set(vergeben);
  let seq = 0;
  return () => {
    let uid;
    do { uid = `song_${++seq}`; } while (used.has(uid));
    used.add(uid);
    return uid;
  };
}

// Schreibt die Musikbibliothek eines Laufs. Die `id` der Eingabe-Songs ist nur
// lauf-intern (die Komplettanalyse nummeriert jeden Lauf neu `song_1…N`) und
// wird hier NICHT als Identitaet benutzt: ein wiedererkannter Song (gleicher
// songKey) behaelt seine songs.id und seine song_uid, damit Suchindex und
// Deep-Links (#…/song/<uid>) ueber Laeufe auf denselben Titel zeigen. Neue Songs
// bekommen eine freie song_uid, nicht mehr gefundene werden geloescht.
function saveSongsToDb(bookId, songs, userEmail, chNameToId = null, pageNameToIdByChapter = null) {
  if (chNameToId == null) {
    const rows = db.prepare('SELECT chapter_id, chapter_name FROM chapters WHERE book_id = ?').all(bookId);
    chNameToId = chapterNameMap(rows);
  }
  if (pageNameToIdByChapter == null) {
    const rows = db.prepare('SELECT page_id, page_name, chapter_id FROM pages WHERE book_id = ?').all(bookId);
    pageNameToIdByChapter = {};
    for (const r of rows) {
      const k = r.chapter_id ?? 0;
      (pageNameToIdByChapter[k] ??= {})[r.page_name] = r.page_id;
    }
  }
  const resolveErstePageIdForSong = (ersteErwaehnung, kapitel) =>
    resolveFirstMentionPageId(ersteErwaehnung, kapitel, chNameToId, pageNameToIdByChapter);
  const emailCond = userEmail ? 'user_email = ?' : 'user_email IS NULL';
  const emailVal  = userEmail ? [userEmail] : [];

  const written = [];
  db.transaction(() => {
    const existing = db.prepare(
      `SELECT id, song_uid, titel, interpret FROM songs WHERE book_id = ? AND ${emailCond} ORDER BY id`
    ).all(bookId, ...emailVal);
    // Pro Schluessel eine Warteschlange: hat der Bestand (Altdaten) Dubletten,
    // bekommt jeder Eingabe-Song hoechstens eine Zeile, der Rest faellt weg.
    const byKey = new Map();
    for (const r of existing) {
      const k = songKey(r);
      if (k) (byKey.get(k) ?? byKey.set(k, []).get(k)).push(r);
    }
    const freshUid = songUidSource(existing.map(r => r.song_uid));

    const upd = db.prepare(`
      UPDATE songs SET titel=?, interpret=COALESCE(?, interpret), art=COALESCE(?, art), genre=?, beschreibung=?, stimmung=?,
        kontext_typ=?, erste_erwaehnung=?, erste_erwaehnung_page_id=?,
        sort_order=?, updated_at=${NOW_ISO_SQL}
      WHERE id=?`);
    const delSf = db.prepare('DELETE FROM song_figures WHERE song_id = ?');
    const delSc = db.prepare('DELETE FROM song_chapters WHERE song_id = ?');
    const figRows = db.prepare(
      'SELECT id, fig_id FROM figures WHERE book_id = ? AND user_email IS ?'
    ).all(bookId, userEmail || null);
    const figIdToRowId = Object.fromEntries(figRows.map(r => [r.fig_id, r.id]));

    // Erst alle Zuordnungen, dann loeschen: eine freigegebene song_uid darf
    // nicht an einen neuen Song gehen, solange die alte Zeile noch steht.
    const plan = [];
    for (const s of songs) {
      const titel = _toRefString(s.titel ?? s.title);
      if (!titel) continue;
      const k = songKey(s);
      const match = k ? byKey.get(k)?.shift() : null;
      plan.push({ s, titel, match });
    }
    // Zweite Runde, erst nach allen exakten Treffern (ein leerer Interpret ueberschreibt
    // dabei den belegten nicht, siehe COALESCE im UPDATE): ist der Interpret nur auf
    // einer Seite belegt (dieser Lauf hat ihn nachgeliefert oder verloren), gilt
    // ein Bestands-Song mit gleichem Titel als derselbe — aber nur, wenn es genau
    // einen solchen Kandidaten gibt. Sonst wuerde ein Nachtrag die song_uid und
    // damit jeden Deep-Link neu vergeben.
    for (const p of plan) {
      if (p.match) continue;
      const t = songTitleKey(p.s);
      const mitInterpret = !!normInterpret(p.s.interpret);
      const cands = [];
      for (const rows of byKey.values()) {
        for (const r of rows) {
          if (songTitleKey(r) === t && !!normInterpret(r.interpret) !== mitInterpret) cands.push({ rows, r });
        }
      }
      if (cands.length === 1) {
        const { rows, r } = cands[0];
        rows.splice(rows.indexOf(r), 1);
        p.match = r;
      }
    }
    const kept = new Set(plan.filter(p => p.match).map(p => p.match.id));
    const del = db.prepare('DELETE FROM songs WHERE id = ?');
    for (const r of existing) if (!kept.has(r.id)) del.run(r.id);

    plan.forEach(({ s, titel, match }, i) => {
      const erstPageId = resolveErstePageIdForSong(s.erste_erwaehnung, s.kapitel);
      let songDbId;
      if (match) {
        songDbId = match.id;
        upd.run(titel, ..._songFelder(s, erstPageId, i), songDbId);
        delSf.run(songDbId);
        delSc.run(songDbId);
      } else {
        songDbId = insertSong(bookId, userEmail, s, { uid: freshUid(), titel, erstePageId: erstPageId, sortOrder: i });
      }
      written.push(songDbId);
      for (const f of (s.figuren || [])) {
        // figuren: entweder String (fig_id) oder Objekt { fig_id, kontext_typ }
        const ref = _toRefString(typeof f === 'object' && f ? (f.fig_id ?? f.id) : f);
        const rowId = ref ? figIdToRowId[ref] : null;
        if (rowId != null) linkSongFigure(songDbId, rowId, f?.kontext_typ);
      }
      for (const k of (s.kapitel || [])) {
        const chapId = chapterIdByName(chNameToId, typeof k === 'object' && k ? (k.name ?? k) : k);
        const haeufigkeit = (k && typeof k === 'object' && k.haeufigkeit) || 1;
        if (chapId != null) linkSongChapter(songDbId, chapId, haeufigkeit);
      }
    });
  })();
  return { songIds: written.map(Number) };
}

// Musikbibliothek eines Buchs fuer die Musik-Karte. `null`, wenn es keine gibt.
function listSongsForBook(bookId, userEmail) {
  const rows = db.prepare(`
    SELECT id, song_uid, titel, interpret, art, genre, kontext_typ, beschreibung,
           stimmung, erste_erwaehnung, erste_erwaehnung_page_id, updated_at
    FROM songs
    WHERE book_id = ? AND user_email IS ?
    ORDER BY sort_order, id
  `).all(bookId, userEmail || null);
  if (!rows.length) return null;

  const songIds = rows.map(r => r.id);
  const { sql: idSql, values: idVals } = _inClause(songIds);
  const figMap = {};
  for (const sf of db.prepare(`
    SELECT sf.song_id, f.fig_id, f.name, sf.kontext_typ
    FROM song_figures sf
    JOIN figures f ON f.id = sf.figure_id
    WHERE sf.song_id IN ${idSql}
  `).all(...idVals)) {
    (figMap[sf.song_id] ??= []).push({ fig_id: sf.fig_id, name: sf.name, kontext_typ: sf.kontext_typ });
  }
  const kapMap = {};
  for (const sc of listSongChaptersWithNames(songIds)) {
    (kapMap[sc.song_id] ??= []).push({ chapter_id: sc.chapter_id, name: sc.chapter_name, haeufigkeit: sc.haeufigkeit });
  }

  // «Erste Erwaehnung» darf laut Schema auch ein Kapitelname sein; ohne Abschnitts-
  // Treffer zeigt die Karte dann einen Kapitel-Verweis statt Rohtext.
  const firstMentionChapter = firstMentionChapterResolver(bookId);

  const songs = rows.map(r => ({
    id:                       r.song_uid,
    titel:                    r.titel,
    interpret:                r.interpret,
    art:                      r.art || null,
    genre:                    r.genre,
    kontext_typ:              r.kontext_typ,
    beschreibung:             r.beschreibung,
    stimmung:                 r.stimmung,
    erste_erwaehnung:         r.erste_erwaehnung,
    erste_erwaehnung_page_id: r.erste_erwaehnung_page_id || null,
    erste_erwaehnung_chapter_id: r.erste_erwaehnung_page_id ? null : firstMentionChapter(r.erste_erwaehnung),
    figuren:                  figMap[r.id] || [],
    kapitel:                  kapMap[r.id] || [],
  }));
  // Stand = juengster Schreibvorgang, nicht die erste Zeile der Sortierung.
  const updatedAt = rows.reduce((m, r) => (r.updated_at && (!m || r.updated_at > m) ? r.updated_at : m), null);
  return { songs, updated_at: updatedAt };
}

module.exports = {
  SONG_FIG_ROLLEN,
  normInterpret,
  saveSongsToDb,
  insertSong,
  linkSongFigure,
  linkSongChapter,
  songUidSource,
  listSongsForBook,
  songKey,
  songTitleKey,
  findKnownSong,
};
