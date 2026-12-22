'use strict';
// Schreibsprints: POST /me/sprints legt einen abgeschlossenen Sprint an, GET
// /me/sprints/progress liefert die eigenen Zeichen eines laufenden. Der laufende
// Sprint lebt nur im Browser (Alpine.store('sprint')); erst die Bilanz wird
// gespeichert. Die Zeichen zählt der Server aus den eigenen Revisionen im
// Sprint-Fenster (db/page-revisions.js#ownCharsBetween) — so zählt jeder Client
// (Web-Editoren, Mac-App) gleich. Gelesen wird über /me/profile-stats-history.
// Doku: docs/my-stats.md#sprints.
const express = require('express');
const { guardBook, sessionEmail } = require('../../lib/acl');
const { toIntId } = require('../../lib/validate');
const { insertSprint, findSprintByStart, getSprint } = require('../../db/writing-sprints');
const { ownCharsBetween } = require('../../db/page-revisions');
const logger = require('../../logger');
const { setContext } = require('../../lib/log-context');

const MIN_SECONDS = 60;
const MAX_SECONDS = 12 * 3600;
const MAX_PLANNED = 4 * 3600;
const MAX_CHARS = 1e9;
const MAX_GOAL = 1e6;
const FUTURE_SLACK_MS = 5 * 60 * 1000;
// Nachlauf: Revisionen bis so lange nach dem Ende zählen noch — ein Save, der
// beim Ablauf unterwegs war (Editor-Flush, Mac-App-Sync), landet kurz danach.
const GRACE_MS = 20 * 1000;
// Grösster Uhrenversatz Client ↔ Server, den der Abgleich glaubt.
const MAX_CLOCK_OFFSET_MS = 12 * 3600 * 1000;

/** Versatz Server- minus Client-Uhr (ms) aus `client_now` (ISO, vom Client beim
 *  Senden gesetzt), sonst 0. Start und Ende setzt die Client-Uhr, `created_at`
 *  der Revisionen die Server-Uhr: ohne Abgleich fehlte bei falsch gehender
 *  Client-Uhr Anfang oder Ende des Sprints. */
function clockOffsetMs(clientNow, now = Date.now()) {
  const c = Date.parse(clientNow);
  if (!Number.isFinite(c)) return 0;
  const off = now - c;
  return Math.abs(off) <= MAX_CLOCK_OFFSET_MS ? off : 0;
}

function _int(v, min, max) {
  return Number.isInteger(v) && v >= min && v <= max;
}

/** Body → Sprint oder `{ error }` (error_code + params). Zeit rechnet der Server
 *  aus Start und Ende; die Dauer des Clients zählt nicht, ein `chars_end` des
 *  Clients ebenso wenig (zählt der Server, siehe register). */
function normalizeSprint(body, now = Date.now()) {
  const b = body && typeof body === 'object' ? body : {};
  const start = Date.parse(b.started_at);
  const end = Date.parse(b.ended_at);
  const offset = clockOffsetMs(b.client_now, now);
  if (!Number.isFinite(start)) return { error: { error_code: 'INVALID_VALUE', params: { field: 'started_at' } } };
  if (!Number.isFinite(end) || end < start || end + offset > now + FUTURE_SLACK_MS) {
    return { error: { error_code: 'INVALID_VALUE', params: { field: 'ended_at' } } };
  }
  const seconds = Math.round((end - start) / 1000);
  if (seconds < MIN_SECONDS) return { error: { error_code: 'SPRINT_TOO_SHORT' } };
  if (seconds > MAX_SECONDS) return { error: { error_code: 'INVALID_VALUE', params: { field: 'ended_at' } } };
  const planned = b.planned_seconds ?? null;
  const goal = b.goal_chars ?? null;
  if (planned !== null && !_int(planned, MIN_SECONDS, MAX_PLANNED)) {
    return { error: { error_code: 'INVALID_VALUE', params: { field: 'planned_seconds' } } };
  }
  if (goal !== null && !_int(goal, 1, MAX_GOAL)) return { error: { error_code: 'INVALID_VALUE', params: { field: 'goal_chars' } } };
  if (planned === null && goal === null) return { error: { error_code: 'INVALID_VALUE', params: { field: 'goal' } } };
  if (!_int(b.chars_start, 0, MAX_CHARS)) return { error: { error_code: 'INVALID_VALUE', params: { field: 'chars_start' } } };
  return {
    sprint: {
      startedAt: new Date(start).toISOString(),
      endedAt: new Date(end).toISOString(),
      seconds,
      plannedSeconds: planned,
      goalChars: goal,
      charsStart: b.chars_start,
      // Zählfenster in Server-Zeit (Revisionen): Start und Ende um den
      // Uhrenversatz verschoben, das Ende plus Nachlauf, nie nach «jetzt».
      countStart: new Date(start + offset).toISOString(),
      countEnd: new Date(Math.min(end + offset + GRACE_MS, now)).toISOString(),
    },
  };
}

function register(router) {
  // Eigene Zeichen eines laufenden Sprints (Header fragt periodisch): zählt
  // auch, was ein anderes Gerät (Mac-App) gespeichert hat.
  router.get('/sprints/progress', (req, res) => {
    const bookId = toIntId(req.query.book_id);
    if (!bookId) return res.status(400).json({ error_code: 'INVALID_BOOK_ID' });
    setContext({ book: bookId });
    if (!guardBook(req, res, bookId, 'editor')) return;
    const now = Date.now();
    const start = Date.parse(req.query.started_at) + clockOffsetMs(req.query.client_now, now);
    if (!Number.isFinite(start) || start > now + FUTURE_SLACK_MS || now - start > MAX_SECONDS * 1000 + FUTURE_SLACK_MS) {
      return res.status(400).json({ error_code: 'INVALID_VALUE', params: { field: 'started_at' } });
    }
    const chars = ownCharsBetween(sessionEmail(req), bookId, new Date(start).toISOString(), new Date(now).toISOString());
    res.json({ chars });
  });

  router.post('/sprints', express.json(), (req, res) => {
    const bookId = toIntId(req.body?.book_id);
    if (!bookId) return res.status(400).json({ error_code: 'INVALID_BOOK_ID' });
    setContext({ book: bookId });
    if (!guardBook(req, res, bookId, 'editor')) return;
    const { sprint, error } = normalizeSprint(req.body);
    if (error) return res.status(400).json(error);
    const email = sessionEmail(req);
    // Zwei Tabs teilen den laufenden Sprint (localStorage) und beenden ihn
    // womöglich beide: derselbe Start ist derselbe Sprint.
    const existing = findSprintByStart(email, bookId, sprint.startedAt);
    if (existing) {
      logger.info(`Schreibsprint id=${existing} schon gespeichert (zweiter Tab), nicht doppelt angelegt.`);
      const row = getSprint(existing);
      return res.status(200).json({ id: existing, duplicate: true, chars: row ? row.chars_end - row.chars_start : null });
    }
    const chars = ownCharsBetween(email, bookId, sprint.countStart, sprint.countEnd);
    const charsEnd = Math.max(0, sprint.charsStart + chars);
    const id = insertSprint(email, { bookId, ...sprint, charsEnd });
    logger.info(`Schreibsprint gespeichert: id=${id}, ${sprint.seconds} s, ${chars} Zeichen netto (Revisionen), Client meldete ${Number.isInteger(req.body.chars_end) ? req.body.chars_end - sprint.charsStart : '–'}.`);
    res.status(201).json({ id, chars: charsEnd - sprint.charsStart });
  });
}

module.exports = { register, normalizeSprint, clockOffsetMs, GRACE_MS };
