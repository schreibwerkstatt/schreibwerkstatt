'use strict';
// Kapitel-Heatmap der Stil-Karte aus der DB (Rechnung: lib/stil-heatmap.js). Ein
// Buch mit tausenden Abschnitten rechnet ein Worker, sonst der Request selbst.

const { db } = require('../db/connection');
const { loadStyleRows, loadChapterList } = require('../db/style-stats');
const { buildStilHeatmap } = require('./stil-heatmap');
const { METRICS_VERSION } = require('./page-index');
const { stalePageIds } = require('./page-style-index');
const { runTask } = require('./worker-task');

const WORKER_PAGES = 400;
const _count = db.prepare('SELECT COUNT(*) FROM page_stats WHERE book_id = ?').pluck();

function loadStilHeatmap(bookId) {
  return buildStilHeatmap({
    rows: loadStyleRows(bookId),
    chapters: loadChapterList(bookId),
    metricsVersion: METRICS_VERSION,
    stalePages: stalePageIds(bookId).length,
  });
}

async function stilHeatmap(bookId) {
  return _count.get(bookId) > WORKER_PAGES ? runTask('styleHeatmap', [bookId]) : loadStilHeatmap(bookId);
}

module.exports = { stilHeatmap, loadStilHeatmap };
