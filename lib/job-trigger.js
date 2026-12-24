'use strict';
// Wer einen Job angestossen hat — Meta-Feld `trigger` von `job.queued`/
// `job.finished` (docs/usage-events.md). Abgeleitet aus dem ALS-Kontext, in dem
// `createJob` läuft (lib/log-context.js):
//   - HTTP-Request (`job: 'http'`) → `user`; schickt der Client den Header
//     `X-Job-Trigger: auto` (Automatik ohne Klick), → `auto`.
//   - Cron und Server-Start (`job: 'cron'`) → `cron`.
//   - Worker eines anderen Jobs (`job: <typ>`) → `chain`.
//   - kein Kontext (Timer ausserhalb jedes Requests) → `auto`.
// Server-Automatik, die aus einem Request heraus geplant wird (Entprell-Timer
// nach einem Save), erbt dessen Kontext und läuft deshalb über `runAsAutoJob`.
const { getContext, runWithContext } = require('./log-context');

const TRIGGER_HEADER = 'x-job-trigger';

function jobTrigger(ctx = getContext()) {
  if (ctx.jobTrigger) return ctx.jobTrigger;
  if (ctx.job === 'http') return 'user';
  if (ctx.job === 'cron') return 'cron';
  if (ctx.job) return 'chain';
  return 'auto';
}

// Request-Middleware-Helfer: Kontext-Patch aus dem Client-Header.
function triggerFromHeader(req) {
  return req.get?.(TRIGGER_HEADER) === 'auto' ? { jobTrigger: 'auto' } : {};
}

function runAsAutoJob(fn) {
  return runWithContext({ ...getContext(), jobTrigger: 'auto' }, fn);
}

module.exports = { jobTrigger, triggerFromHeader, runAsAutoJob, TRIGGER_HEADER };
