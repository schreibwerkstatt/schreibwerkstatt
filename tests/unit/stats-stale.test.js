'use strict';
// Stale-Urteil der Buchstatistik (lib/stats-stale.js, Route POST
// /history/stats-stale/:book_id): drei Signale, Tagesvergleich im App-Kalender.
const test = require('node:test');
const assert = require('node:assert/strict');
const { statsStaleVerdict } = require('../../lib/stats-stale');

const TZ = 'Europe/Zurich';
const stats = new Map([[1, { page_id: 1, chars: 1000, updated_at: '2026-12-23T23:30:00.000Z' }]]);

test('neuer Tag nach lokalem Kalender: 00:30 Zürich ist schon der Folgetag', () => {
  // 23:30 UTC am 23. = 00:30 am 24. in Zürich; letzter Snapshot ist der 23.
  const v = statsStaleVerdict({
    pages: [{ id: 1, updated_at: '2026-12-23T23:30:00.000Z' }],
    stats,
    lastSnapshot: { recorded_at: '2026-12-23', chars: 1000 },
    tz: TZ,
  });
  assert.deepEqual(v, { stale: true, reason: 'new-day' });
});

test('Aktivität am Snapshot-Tag selbst ist kein neuer Tag', () => {
  const s = new Map([[1, { page_id: 1, chars: 1000, updated_at: '2026-12-23T10:00:00.000Z' }]]);
  const v = statsStaleVerdict({
    pages: [{ id: 1, updated_at: '2026-12-23T10:00:00.000Z' }],
    stats: s,
    lastSnapshot: { recorded_at: '2026-12-23', chars: 1000 },
    tz: TZ,
  });
  assert.deepEqual(v, { stale: false });
});

test('page-edited, no-snapshot, char-growth', () => {
  const pages = [{ id: 1, updated_at: '2026-12-23T10:00:00.000Z' }];
  const s = new Map([[1, { page_id: 1, chars: 1000, updated_at: '2026-12-23T10:00:00.000Z' }]]);
  assert.deepEqual(statsStaleVerdict({ pages: [{ id: 1, updated_at: 'x' }], stats: s, lastSnapshot: null, tz: TZ }),
    { stale: true, reason: 'page-edited' });
  assert.deepEqual(statsStaleVerdict({ pages, stats: s, lastSnapshot: null, tz: TZ }),
    { stale: true, reason: 'no-snapshot' });
  assert.deepEqual(statsStaleVerdict({ pages, stats: s, lastSnapshot: { recorded_at: '2026-12-23', chars: 500 }, tz: TZ }),
    { stale: true, reason: 'char-growth' });
  assert.deepEqual(statsStaleVerdict({ pages: [], stats: s, lastSnapshot: null, tz: TZ }),
    { stale: false, reason: 'no-pages' });
});
