'use strict';
// Schreibsprints (`writing_sprints`, Migration 0387): eine Zeile je
// abgeschlossenem Sprint aus dem Header. Schreibweg: POST /me/sprints
// (routes/usersettings/sprints.js), Leseweg: /me/profile-stats-history
// („Meine Statistik", Kachel Sprints). Doku: docs/my-stats.md#sprints.

const { db } = require('./connection');
require('./migrations');
const { NOW_ISO_SQL } = require('./now');
const { requireUserEmail } = require('./write-helpers');
const { qMarks } = require('../lib/validate');

const _insert = db.prepare(`
  INSERT INTO writing_sprints
    (user_email, book_id, started_at, ended_at, seconds, planned_seconds, goal_chars, chars_start, chars_end, created_at)
  VALUES
    (@user_email, @book_id, @started_at, @ended_at, @seconds, @planned_seconds, @goal_chars, @chars_start, @chars_end, ${NOW_ISO_SQL})
`);

const _findByStart = db.prepare(
  'SELECT id FROM writing_sprints WHERE user_email = ? AND book_id = ? AND started_at = ? ORDER BY id LIMIT 1');

/** Schon gespeicherter Sprint desselben Kontos mit demselben Start (ISO auf die
 *  Millisekunde, vom Client beim Start gesetzt und über localStorage zwischen
 *  Tabs geteilt) — zwei Tabs, die denselben Sprint beenden, sind ein Sprint. */
function findSprintByStart(userEmail, bookId, startedAt) {
  return _findByStart.get(userEmail, bookId, startedAt)?.id ?? null;
}

/** Legt einen abgeschlossenen Sprint an; Werte sind vom Aufrufer validiert. */
function insertSprint(userEmail, s) {
  const res = _insert.run({
    user_email: requireUserEmail(userEmail, 'insertSprint'),
    book_id: s.bookId,
    started_at: s.startedAt,
    ended_at: s.endedAt,
    seconds: s.seconds,
    planned_seconds: s.plannedSeconds ?? null,
    goal_chars: s.goalChars ?? null,
    chars_start: s.charsStart,
    chars_end: s.charsEnd,
  });
  return Number(res.lastInsertRowid);
}

/** Sprints eines Kontos über die gegebenen Bücher (alle Rollen: auch Bücher,
 *  in denen das Konto Mitautor ist), älteste zuerst. */
function listSprints(userEmail, bookIds) {
  if (!bookIds?.length) return [];
  const ph = qMarks(bookIds);
  return db.prepare(`
    SELECT id, book_id, started_at, ended_at, seconds, planned_seconds, goal_chars, chars_start, chars_end
    FROM writing_sprints WHERE user_email = ? AND book_id IN (${ph})
    ORDER BY started_at ASC, id ASC
  `).all(userEmail, ...bookIds);
}

const _get = db.prepare('SELECT id, chars_start, chars_end FROM writing_sprints WHERE id = ?');
function getSprint(id) { return _get.get(id) || null; }

module.exports = { insertSprint, findSprintByStart, listSprints, getSprint };
