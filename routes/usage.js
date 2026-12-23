'use strict';
// Feature-Usage-Tracking pro User. Quick-Pills + Command-Palette lesen daraus
// die zuletzt genutzten Features (Recency-Sort). Allowlist verhindert Pollution
// durch beliebige Keys. Jede Karten-Oeffnung landet zusaetzlich mit Quelle
// (lib/usage-events.js#SOURCES, bestimmt in public/js/usage-source.js) als
// `card.open` in usage_events — dort liegt
// die Zeitachse; die Zaehler hier tragen nur die Recency-Liste.

const express = require('express');
const { db } = require('../db/schema');
const { guardBook, sessionEmail } = require('../lib/acl');
const { pageBookGuard } = require('../lib/page-guard');
const { setContext } = require('../lib/log-context');
const { isEvent, recordUsageEvent, clientEventTime, SOURCES } = require('../lib/usage-events');
const logger = require('../logger');

const router = express.Router();
const jsonBody = express.json();

// Erlaubte Feature-Keys — synchron mit public/js/cards/feature-registry.js.
// Erweitern bei neuen Features; unbekannte Keys werden 400-abgelehnt.
const ALLOWED_KEYS = new Set([
  'overview',
  'review',
  'stil',
  'fehlerHeatmap',
  'buchlandkarte',
  'wortschatz',
  'struktur',
  'titelwerkstatt',
  'kontinuitaet',
  'erzaehlprofil',
  'tagebuchRueckblick',
  'figuren',
  'werkstatt',
  'szenen',
  'orte',
  'songs',
  'ereignisse',
  'plot',
  'motiv',
  'weltfakten',
  'recherche',
  'ideenBoard',
  'sources',
  'bookchat',
  'stats',
  'bookSettings',
  'finetuneExport',
  'snapshots',
  'export',
  'pdfExport',
  'epubExport',
  'docxExport',
  'folderImport',
  'bookOrganizer',
  'bookEditor',
  'search',
  'shareLinks',
  'submissions',
  'druckreife',
  'help',
  'onboarding',
]);

// Hauptkarten ohne Palette-Eintrag (Avatar-Menu, Sidebar, Admin) — synchron mit
// CARD_ONLY_USAGE in public/js/cards/feature-registry.js. Sie zaehlen nur als
// `card.open` in usage_events, nicht in der Recency-Liste der Palette.
const CARD_ONLY_KEYS = new Set([
  'kapitelReview',
  'userSettings',
  'myStats',
  'myBooks',
  'autorenprofil',
  'adminUsers',
  'adminSettings',
  'adminUsage',
  'adminCategories',
  'adminBooks',
  'adminLogs',
  'adminParseFails',
  'adminJsErrors',
  'adminDevices',
  'adminBackup',
]);

router.post('/track', jsonBody, (req, res) => {
  const userEmail = sessionEmail(req);
  if (!userEmail) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });
  const key = (req.body?.key || '').toString();
  const cardOnly = CARD_ONLY_KEYS.has(key);
  if (!ALLOWED_KEYS.has(key) && !cardOnly) {
    return res.status(400).json({ error_code: 'INVALID_KEY' });
  }
  const rawSource = (req.body?.source || '').toString();
  const source = SOURCES.has(rawSource) ? rawSource : null;
  const bookId = parseInt(req.body?.book_id, 10);
  if (bookId && !guardBook(req, res, bookId, 'viewer')) return;
  const now = Date.now();
  try {
    if (!cardOnly) db.prepare(`
      INSERT INTO user_feature_usage (user_email, feature_key, last_used, use_count)
      VALUES (?, ?, ?, 1)
      ON CONFLICT(user_email, feature_key) DO UPDATE SET
        last_used = excluded.last_used,
        use_count = use_count + 1
    `).run(userEmail, key, now);
    recordUsageEvent({ userEmail, event: 'card.open', bookId: bookId || null, source, meta: { feature: key } });
    res.json({ ok: true });
  } catch (e) {
    logger.error('[usage/track] DB-Fehler: ' + e.message);
    res.status(500).json({ error_code: 'DB_ERROR' });
  }
});

// Nutzungs-Event des Clients (docs/usage-events.md). Nur Events mit
// origin 'client' — Logins, Jobs und Karten-Oeffnungen schreibt der Server
// selbst. Meta wird im Katalog auf kategoriale Felder zugeschnitten.
// Best-Effort-Vertrag: 204 auch bei verworfenem Meta, 400 nur fuer
// unbekannte Events (Aufrufer-Bug, im Drift-Test gegated).
router.post('/event', jsonBody, (req, res) => {
  const userEmail = sessionEmail(req);
  if (!userEmail) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });
  const event = String(req.body?.event || '');
  if (!isEvent(event, 'client')) return res.status(400).json({ error_code: 'INVALID_EVENT' });
  const bookId = parseInt(req.body?.book_id, 10) || null;
  if (bookId) {
    if (!guardBook(req, res, bookId, 'viewer')) return;
    setContext({ book: bookId });
  }
  // `at`: nur bei offline gepufferten Events (public/js/usage-event.js).
  recordUsageEvent({ userEmail, event, bookId, meta: req.body?.meta, createdAt: clientEventTime(req.body?.at) });
  res.status(204).end();
});

router.get('/recent', (req, res) => {
  const userEmail = sessionEmail(req);
  if (!userEmail) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });
  const limit = Math.max(1, Math.min(20, parseInt(req.query.limit, 10) || 3));
  try {
    const rows = db.prepare(`
      SELECT feature_key, last_used, use_count
      FROM user_feature_usage
      WHERE user_email = ?
      ORDER BY last_used DESC
      LIMIT ?
    `).all(userEmail, limit);
    res.json(rows);
  } catch (e) {
    logger.error('[usage/recent] DB-Fehler: ' + e.message);
    res.status(500).json({ error_code: 'DB_ERROR' });
  }
});

// Seiten-Tracking: pro (User, Seite) wird die zuletzt geöffnete Zeit + Counter
// geführt. Frontend ruft das beim Öffnen einer Seite (selectPage) auf.
router.post('/page/track', jsonBody, (req, res) => {
  // Buch aus der Seite, nie aus dem Body (lib/page-guard.js) — sonst liesse
  // sich eine fremde Seite unter dem eigenen Buch in die „Zuletzt"-Liste tragen.
  const g = pageBookGuard(req, res, { minRole: 'viewer', pageId: req.body?.page_id ?? 0 });
  if (!g) return;
  const { pageId, bookId } = g;
  const userEmail = sessionEmail(req);
  const now = Date.now();
  try {
    db.prepare(`
      INSERT INTO user_page_usage (user_email, page_id, book_id, last_used, use_count)
      VALUES (?, ?, ?, ?, 1)
      ON CONFLICT(user_email, page_id) DO UPDATE SET
        last_used = excluded.last_used,
        book_id   = excluded.book_id,
        use_count = use_count + 1
    `).run(userEmail, pageId, bookId, now);
    res.json({ ok: true });
  } catch (e) {
    logger.error('[usage/page/track] DB-Fehler: ' + e.message);
    res.status(500).json({ error_code: 'DB_ERROR' });
  }
});

// Zuletzt geöffnete Abschnitte eines Users im Buch, jüngste zuerst. `limit`
// (Default 5, Deckel 20). Geteilt mit der gebündelten Übersicht (routes/overview.js).
function listRecentPages(userEmail, bookId, limit) {
  const n = Math.max(1, Math.min(20, parseInt(limit, 10) || 5));
  return db.prepare(`
    SELECT page_id, last_used, use_count
    FROM user_page_usage
    WHERE user_email = ? AND book_id = ?
    ORDER BY last_used DESC
    LIMIT ?
  `).all(userEmail, bookId, n);
}

// Letzte N Seiten des aktuellen Buchs für Command-Palette-Sektion „Zuletzt".
router.get('/page/recent', (req, res) => {
  const bookId = parseInt(req.query.book_id, 10);
  if (!bookId) return res.status(400).json({ error_code: 'INVALID_BOOK_ID' });
  if (!guardBook(req, res, bookId, 'viewer')) return;
  const userEmail = sessionEmail(req);
  try {
    res.json(listRecentPages(userEmail, bookId, req.query.limit));
  } catch (e) {
    logger.error('[usage/page/recent] DB-Fehler: ' + e.message);
    res.status(500).json({ error_code: 'DB_ERROR' });
  }
});

// Router + benannter Export. Der Cast laesst das Import-Gate den Export am
// ungetypten Router auch unter TypeScript 7 sehen (dort greift die Expando-Form nicht).
module.exports = Object.assign(/** @type {Function} */ (router), { listRecentPages });
