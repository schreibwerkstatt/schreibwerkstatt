'use strict';
// Schreibsprints: POST /me/sprints legt einen abgeschlossenen Sprint an. Der
// laufende Sprint lebt nur im Browser (Alpine.store('sprint')); erst die Bilanz
// wird gespeichert. Gelesen wird über /me/profile-stats-history.
// Doku: docs/my-stats.md#sprints.
const express = require('express');
const { guardBook, sessionEmail } = require('../../lib/acl');
const { toIntId } = require('../../lib/validate');
const { insertSprint, findSprintByStart } = require('../../db/writing-sprints');
const logger = require('../../logger');

const MIN_SECONDS = 60;
const MAX_SECONDS = 12 * 3600;
const MAX_PLANNED = 4 * 3600;
const MAX_CHARS = 1e9;
const MAX_GOAL = 1e6;
const FUTURE_SLACK_MS = 5 * 60 * 1000;

function _int(v, min, max) {
  return Number.isInteger(v) && v >= min && v <= max;
}

/** Body → Sprint oder `{ error }` (error_code + params). Zeit rechnet der Server
 *  aus Start und Ende; die Dauer des Clients zählt nicht. */
function normalizeSprint(body, now = Date.now()) {
  const b = body && typeof body === 'object' ? body : {};
  const start = Date.parse(b.started_at);
  const end = Date.parse(b.ended_at);
  if (!Number.isFinite(start)) return { error: { error_code: 'INVALID_VALUE', params: { field: 'started_at' } } };
  if (!Number.isFinite(end) || end < start || end > now + FUTURE_SLACK_MS) {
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
  for (const k of ['chars_start', 'chars_end']) {
    if (!_int(b[k], 0, MAX_CHARS)) return { error: { error_code: 'INVALID_VALUE', params: { field: k } } };
  }
  return {
    sprint: {
      startedAt: new Date(start).toISOString(),
      endedAt: new Date(end).toISOString(),
      seconds,
      plannedSeconds: planned,
      goalChars: goal,
      charsStart: b.chars_start,
      charsEnd: b.chars_end,
    },
  };
}

function register(router) {
  router.post('/sprints', express.json(), (req, res) => {
    const bookId = toIntId(req.body?.book_id);
    if (!bookId) return res.status(400).json({ error_code: 'INVALID_BOOK_ID' });
    if (!guardBook(req, res, bookId, 'editor')) return;
    const { sprint, error } = normalizeSprint(req.body);
    if (error) return res.status(400).json(error);
    const email = sessionEmail(req);
    // Zwei Tabs teilen den laufenden Sprint (localStorage) und beenden ihn
    // womöglich beide: derselbe Start ist derselbe Sprint.
    const existing = findSprintByStart(email, bookId, sprint.startedAt);
    if (existing) {
      logger.info(`Schreibsprint id=${existing} schon gespeichert (zweiter Tab), nicht doppelt angelegt.`);
      return res.status(200).json({ id: existing, duplicate: true });
    }
    const id = insertSprint(email, { bookId, ...sprint });
    logger.info(`Schreibsprint gespeichert: id=${id}, ${sprint.seconds} s, ${sprint.charsEnd - sprint.charsStart} Zeichen netto.`);
    res.status(201).json({ id });
  });
}

module.exports = { register, normalizeSprint };
