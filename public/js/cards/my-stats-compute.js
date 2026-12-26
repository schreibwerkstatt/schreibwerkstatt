// Pure Compute-Funktionen fuer „Meine Statistik" (my-stats-card.js) — Facade
// ueber cards/my-stats-compute/ (series, volume, rhythm, readability, goals, work).
// Bewusst frei von Alpine/DOM → unit-testbar (tests/unit/my-stats-compute.test.mjs).
// Kennzahl-Definitionen und Datenquellen: docs/my-stats.md.

export { isoAddDays, isoDaysBetween, isoWeekdayMon, bucketizeIso, bucketRange, aggregateByBucket,
         filterByWindow, secondsByDate, latestSnapshotPerBook, earliestSnapshotPerBook,
         snapshotPerBookOnOrBefore, firstSnapshotPerBookInWindow, resolveWindow, carryForwardTotals,
         autoGranularity, withLiveToday, rowsWithMetric } from './my-stats-compute/series.js';
export { computeVolumeDelta, computeWeeklyDelta, valuesOfSnap, HISTORY_DAILY_DAYS,
         SNAPSHOT_GAP_TOLERANCE_DAYS } from './my-stats-compute/volume.js';
export { computeStreakStats, computeWritingTimeStreak, computeWritingTimeGrid, computeWeekdayPattern, computeDerived,
         computeMilestones, computePerBookTime, computeHourPattern, computeGoalAttainment,
         computeEffortSplit, computeWeekdayGoalRate, computeHourCoverage } from './my-stats-compute/rhythm.js';
export { computeReadability, commonBookIds, TREND_REF_DAYS } from './my-stats-compute/readability.js';
export { computeWritingPace, computeErrorTypes, computeActivity } from './my-stats-compute/work.js';
export { computeBookGoals, FORECAST_PACE_DAYS } from './my-stats-compute/goals.js';
