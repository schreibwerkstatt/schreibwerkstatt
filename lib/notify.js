'use strict';
// notify: drei fire-and-forget-Mailer-Pfade fuer Job-Crash, Token-Cap und
// Budget-Overrun. Aufrufer (failJob/completeJob/chat-send) duerfen blockieren
// nicht — alle Funktionen swallowen interne Fehler in den Logger.
//
// Throttle:
//   Job-Crash/Token-Cap: in-memory Map<dedupKey, lastSentMs>, Fenster aus
//     mail.notify.job_fail_throttle_min (default 60 min). Restart resettet —
//     im Worst-Case 1 Extra-Mail pro Restart pro Fehler, akzeptabel.
//   Budget-Overrun: persistent via budget_alerts (PK email+period), ein
//     Eintrag pro Monat.

const logger = require('../logger');
const mailer = require('./mailer');
const appSettings = require('./app-settings');
const appUsers = require('../db/app-users');
const books = require('../db/books');
const budgetAlerts = require('../db/budget-alerts');
const { checkBudget } = require('./budget');
const { publicUrl } = require('./public-url');
const { isDemoAccount } = require('./demo-user');

const _crashThrottle = new Map();
const DEFAULT_SKIP_ERRORS = [
  'job.cancelled',
  'BUDGET_EXCEEDED',
  'job.error.aiTruncated',
  'job.error.parseFailed',
  'job.error.aiInvalidJson',
];

function _skipErrorSet() {
  const raw = appSettings.get('mail.notify.skip_errors');
  if (!raw || typeof raw !== 'string') return new Set(DEFAULT_SKIP_ERRORS);
  const list = raw.split(',').map(s => s.trim()).filter(Boolean);
  return new Set(list.length ? list : DEFAULT_SKIP_ERRORS);
}

function _isHttp4xx(status) {
  return Number.isInteger(status) && status >= 400 && status < 500;
}

function _shouldSkip(errorMsg, httpStatus) {
  if (!errorMsg) return true;
  if (_isHttp4xx(httpStatus)) return true;
  const skipSet = _skipErrorSet();
  if (skipSet.has(errorMsg)) return true;
  for (const key of skipSet) {
    if (key && errorMsg.includes(key)) return true;
  }
  return false;
}

function _throttleMs() {
  const min = Number(appSettings.get('mail.notify.job_fail_throttle_min'));
  return (Number.isFinite(min) && min > 0 ? min : 60) * 60_000;
}

function _adminRecipients() {
  const override = String(appSettings.get('mail.notify.admin_recipient') || '').trim();
  if (override) return [override];
  return appUsers.getActiveAdminEmails();
}

function _underThrottle(key) {
  const now = Date.now();
  const last = _crashThrottle.get(key);
  if (last && now - last < _throttleMs()) return true;
  _crashThrottle.set(key, now);
  return false;
}

function _fmtDuration(startedAt, endedAt) {
  if (!startedAt || !endedAt) return '—';
  const ms = new Date(endedAt).getTime() - new Date(startedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${rem}s`;
}

function _ctxFromJob(job, errorMsg) {
  const bookName = job.bookId ? (books.getBookName(job.bookId) || '—') : '—';
  return {
    jobType:     job.type,
    jobId:       job.id,
    userEmail:   job.userEmail || '—',
    bookId:      job.bookId || '—',
    bookName,
    errorMsg:    errorMsg || job.error || '—',
    errorParams: job.errorParams || null,
    provider:    job.provider || '—',
    model:       job.model || '—',
    tokensIn:    job.tokensIn || 0,
    tokensOut:   job.tokensOut || 0,
    duration:    _fmtDuration(job.startedAt, job.endedAt),
    errorStack:  job._errorStack || null,
    logExcerpt:  job._logExcerpt || null,
  };
}

async function _sendToMany(recipients, template, ctx, fallbackLocale) {
  for (const email of recipients) {
    // Kontosprache des Empfaengers; ohne Account (z.B. Share-Reader) die
    // mitgegebene Ersatzsprache (z.B. Buch-Owner-Locale) bzw. 'de'.
    const locale = mailer.localeFor(email, fallbackLocale);
    try {
      await mailer.send({ to: email, template, ctx, locale });
    } catch (e) {
      logger.warn(`notify ${template} to=${email}: ${e.message}`);
    }
  }
}

async function maybeNotifyJobFailed(job, errorMsg, httpStatus = null) {
  if (!appSettings.get('mail.notify.admin_on_job_fail')) return;
  if (_shouldSkip(errorMsg, httpStatus)) return;
  const dedupKey = `${job.type}:${(errorMsg || '').slice(0, 80)}`;
  if (_underThrottle(dedupKey)) return;
  const admins = _adminRecipients();
  if (!admins.length) return;
  await _sendToMany(admins, 'job-failed-admin', _ctxFromJob(job, errorMsg));
}

async function maybeNotifyTokenCapHit(job, errorMsg) {
  if (!appSettings.get('mail.notify.admin_on_token_cap')) return;
  const dedupKey = `token-cap:${job.type}`;
  if (_underThrottle(dedupKey)) return;
  const admins = _adminRecipients();
  if (!admins.length) return;
  const ctx = _ctxFromJob(job, errorMsg);
  // Echten Per-Call-Cap aus den i18nError-Params melden (aiTruncated traegt `max`).
  // Job-Sites deckeln den Output oft job-spezifisch unter dem globalen Setting —
  // das globale `ai.claude.max_tokens_out` waere hier irrefuehrend (Admin sucht
  // sonst am falschen Knopf). Fallback auf das globale Setting, falls kein Param.
  ctx.maxTokens = Number(job?.errorParams?.max)
    || Number(appSettings.get('ai.claude.max_tokens_out')) || 64000;
  await _sendToMany(admins, 'token-cap-hit-admin', ctx);
}

// Zugangsanfrage aus dem oeffentlichen Formular. Kein Master-Toggle: der
// Admin muss die Anfrage freigeben, sonst wartet der Anfragende ewig.
async function notifyRegistrationRequest(ctx) {
  const admins = _adminRecipients();
  if (!admins.length) return;
  await _sendToMany(admins, 'registration-request-admin', ctx);
}

function _fmtUsd(n) {
  if (!Number.isFinite(n)) return '0.00';
  return n.toFixed(2);
}

async function maybeNotifyBudgetOverrun(userEmail) {
  if (!userEmail) return;
  let status;
  try { status = checkBudget(userEmail); }
  catch (e) { logger.warn(`notify budget checkBudget(${userEmail}): ${e.message}`); return; }
  if (!status.overrun) return;
  const period = budgetAlerts.currentPeriod();
  if (budgetAlerts.wasSent(userEmail, period)) return;
  if (!budgetAlerts.markSent(userEmail, period)) return;

  const ctx = {
    userEmail,
    period,
    usd:    _fmtUsd(status.usd),
    budget: _fmtUsd(status.budget),
    mode:   status.mode,
  };

  if (appSettings.get('mail.notify.user_on_budget_overrun')) {
    await _sendToMany([userEmail], 'budget-overrun-user', ctx);
  }
  if (appSettings.get('mail.notify.admin_on_budget_overrun')) {
    const admins = _adminRecipients().filter(e => e !== userEmail);
    if (admins.length) await _sendToMany(admins, 'budget-overrun-admin', ctx);
  }
}

// Owner-Benachrichtigung bei neuem Beta-Leser-Feedback auf einem Share-Link.
// Opt-out via mail.notify.owner_on_share_comment === false (Default an).
// Gedrosselt pro Link (ein Throttle-Fenster), damit eine Lese-Sitzung mit vielen
// Inline-Anmerkungen nicht eine Mail-Flut ausloest — der Owner oeffnet die
// Share-Karte und sieht dort alle. Owner-eigene Antworten loesen nichts aus.
async function maybeNotifyShareComment(link, comment) {
  if (!link || !comment) return;
  if (comment.is_author || comment.author_email) return; // eigene Owner-Antwort
  if (!appSettings.get('mail.notify.owner_on_share_comment')) return;
  const ownerEmail = link.owner_email;
  if (!ownerEmail) return;
  if (_underThrottle(`share-comment:${link.token}`)) return;

  const bookName = link.book_id ? (books.getBookName(link.book_id) || '—') : '—';
  const targetName = link.kind === 'page'    ? (link.page_name || '—')
                   : link.kind === 'chapter' ? (link.chapter_name || '—')
                   : bookName;
  const appUrl = shareCommentsUrl(link);

  const ctx = {
    bookName,
    targetName,
    readerName: comment.reader_name || null,
    snippet: String(comment.body || '').slice(0, 280),
    suggestion: comment.suggestion_text == null ? null : String(comment.suggestion_text).slice(0, 280),
    anchorQuote: comment.anchor_quote || null,
    isReply: !!comment.parent_id,
    appUrl,
  };
  await _sendToMany([ownerEmail], 'share-comment-owner', ctx);
}

// Direktlink in die App auf die Kommentare eines Links: der Hash-Router
// oeffnet die passende Leiste (Seiten-Share → Notebook-Leseansicht, Buch-/
// Kapitel-Share → Bucheditor) und springt zum ersten offenen Thread —
// public/js/app/app-hash-router/apply.js, Ansicht `kommentare`.
function shareCommentsUrl(link) {
  const base = publicUrl();
  if (!base || !link?.book_id || !link?.token) return base || '';
  return `${base}/#book/${encodeURIComponent(link.book_id)}/kommentare/${encodeURIComponent(link.token)}`;
}

// Leser-Benachrichtigung, wenn der Autor (Owner) auf einen Thread antwortet —
// holt die Leser zurueck (sie haben keinen Account, nur eine optionale
// Mailadresse an ihren Kommentaren). Empfaenger: alle Leser des Threads, die
// eine Adresse hinterlassen haben (Root-Verfasser und wer im Thread geantwortet
// hat, `participants`); jede Adresse bekommt nur ihre eigene Mail (kein Leak
// fremder Adressen). Opt-out via mail.notify.reader_on_owner_reply (Default an).
// Gedrosselt pro Thread und Empfaenger.
async function maybeNotifyReaderReply(link, reply, root, participants = []) {
  if (!link || !reply || !root) return;
  if (!reply.author_email) return;           // nur Owner-Antworten loesen das aus
  // Demo-Konto: jeder Besucher koennte ueber einen eigenen Link beliebigen Text an
  // beliebige Adressen schicken (Kommentar mit fremder Adresse, dann antworten).
  if (isDemoAccount(reply.author_email)) return;
  if (!appSettings.get('mail.notify.reader_on_owner_reply')) return;
  const rootTo = String(root.reader_email || '').trim().toLowerCase();
  const seen = new Set();
  const recipients = [];
  for (const raw of [root.reader_email, ...participants]) {
    const to = String(raw || '').trim();
    const key = to.toLowerCase();
    if (!to || seen.has(key)) continue;
    seen.add(key);
    if (_underThrottle(`share-reply:${root.id}:${key}`)) continue;
    recipients.push(to);
  }
  if (!recipients.length) return;

  const bookName = link.book_id ? (books.getBookName(link.book_id) || '—') : '—';
  const targetName = link.kind === 'page'    ? (link.page_name || '—')
                   : link.kind === 'chapter' ? (link.chapter_name || '—')
                   : bookName;
  const base = publicUrl();
  const shareUrl = base ? `${base}/share/${link.token}` : '';
  // Leser hat keine gespeicherte Sprachpraeferenz → Locale des Buch-Owners als
  // Proxy fuer die Buchsprache.
  const locale = mailer.localeFor(link.owner_email);

  const ctx = {
    bookName,
    targetName,
    authorName: reply.author_display_name || null,
    readerName: root.reader_name || null,
    snippet: String(reply.body || '').slice(0, 280),
    anchorQuote: root.anchor_quote || null,
    appUrl: shareUrl,
  };
  for (const to of recipients) {
    // Teilnehmer, die nicht den Thread eroeffnet haben: «in einer Unterhaltung»
    // statt «auf deinen Kommentar».
    const own = { ...ctx, isParticipant: to.toLowerCase() !== rootTo };
    await _sendToMany([to], 'share-reply-reader', own, locale);
  }
}

// Autor-Benachrichtigung, wenn ein Reviewer sein Review abschliesst (Review-
// Link, «Review abschliessen»), samt Schlussnotiz. Gleicher Opt-out wie neue
// Kommentare (mail.notify.owner_on_share_comment): beides ist Rueckmeldung
// ueber einen geteilten Link an seinen Ersteller. Gedrosselt pro Link und
// Reviewer (ein Hin und Her mit «wieder oeffnen» loest keine Mail-Serie aus).
async function maybeNotifyReviewDone(link, reviewer, note) {
  if (!link || !reviewer) return;
  if (!appSettings.get('mail.notify.owner_on_share_comment')) return;
  const ownerEmail = link.owner_email;
  if (!ownerEmail) return;
  if (_underThrottle(`share-review-done:${link.token}:${reviewer.id}`)) return;
  const bookName = link.book_id ? (books.getBookName(link.book_id) || '—') : '—';
  const targetName = link.kind === 'page'    ? (link.page_name || '—')
                   : link.kind === 'chapter' ? (link.chapter_name || '—')
                   : bookName;
  const ctx = {
    bookName,
    targetName,
    readerName: reviewer.name || null,
    note: note ? String(note).slice(0, 2000) : null,
    appUrl: shareCommentsUrl(link),
  };
  await _sendToMany([ownerEmail], 'share-review-done-owner', ctx);
}

function _resetThrottleForTests() {
  _crashThrottle.clear();
}

module.exports = {
  maybeNotifyJobFailed,
  maybeNotifyTokenCapHit,
  maybeNotifyBudgetOverrun,
  maybeNotifyShareComment,
  maybeNotifyReaderReply,
  maybeNotifyReviewDone,
  shareCommentsUrl,
  notifyRegistrationRequest,
  _resetThrottleForTests,
  DEFAULT_SKIP_ERRORS,
};
