'use strict';
// TTL-basierter Cleanup für Cache-Tabellen + Job-/Stats-Historie.
// Hält die DB schlank, beschleunigt Sequential-Scans, reduziert Backup-Grösse.
//
// Per-Tabelle: Timestamp-Spalte (Cache-Tabellen tragen historisch unterschiedliche
// Spaltennamen — `cached_at`, `checked_at`, `recorded_at`, `queued_at`, `fetched_at`)
// + TTL in Tagen + optionaler WHERE-Filter (z.B. nur abgeschlossene Job-Runs).
//
// Stale-Detection: cleanup-Hit-Rate auf alte Rows ist nach 30/60/90 Tagen praktisch
// null — PROMPTS_VERSION-Bumps und pages_sig-Mismatches sortieren stale Rows
// lautlos via Cache-Miss aus, alte Rows bleiben aber liegen. TTL ist die einfachste
// Garbage-Collection.
//
// Trigger: täglicher Cron (lib/cron.js, 00:05-Tick, in Scheiben: `runCacheCleanupPaced`)
// + manuelles Script `npm run cache:cleanup [-- --vacuum]` (`runCacheCleanup`).

const { db } = require('../db/connection');
const logger = require('../logger');
const { excludeChatSourcedSql } = require('./usage-sources');
const { runSteps, runStepsPaced } = require('./yield-loop');

// app-settings + page-revisions werden lazy importiert (siehe
// _prunePerPageLimit). Eager-Import zwingt sonst test-setups, die mit
// minimal-Schema gegen db/connection arbeiten, durch die volle
// Migrationspipeline — die das Test-Schema nicht hat.

// `tsColumn` matched die historische Spalten-Namensgebung der jeweiligen Tabelle.
// `tsKind`: 'iso' → datetime('now', '-N days'); 'epoch' → strftime('%s','now')-N*86400.
// `ttlSetting` statt `ttlDays`: Frist kommt zur Laufzeit aus app_settings; 0 = nie loeschen.
const POLICIES = [
  { table: 'chapter_extract_cache',      tsColumn: 'cached_at',   tsKind: 'iso',   ttlDays: 90 },
  { table: 'book_extract_cache',         tsColumn: 'cached_at',   tsKind: 'iso',   ttlDays: 90 },
  { table: 'chapter_review_cache',       tsColumn: 'cached_at',   tsKind: 'iso',   ttlDays: 90 },
  { table: 'book_review_cache',          tsColumn: 'cached_at',   tsKind: 'iso',   ttlDays: 90 },
  { table: 'ungrouped_review_cache',     tsColumn: 'cached_at',   tsKind: 'iso',   ttlDays: 90 },
  { table: 'ungrouped_extract_cache',    tsColumn: 'cached_at',   tsKind: 'iso',   ttlDays: 90 },
  { table: 'chapter_macro_review_cache', tsColumn: 'cached_at',   tsKind: 'iso',   ttlDays: 90 },
  { table: 'synonym_cache',              tsColumn: 'cached_at',   tsKind: 'iso',   ttlDays: 90 },
  { table: 'lektorat_cache',             tsColumn: 'cached_at',   tsKind: 'iso',   ttlDays: 60 },
  { table: 'finetune_ai_cache',          tsColumn: 'cached_at',   tsKind: 'iso',   ttlDays: 60 },
  { table: 'languagetool_para_cache',    tsColumn: 'created_at',  tsKind: 'iso',   ttlDays: 30 },
  { table: 'font_cache',                 tsColumn: 'fetched_at',  tsKind: 'epoch', ttlDays: 90 },
  // Diagramm-Renderings (Mermaid). `last_used_at`, nicht `created_at`: ein
  // Diagramm, das seit Jahren im Manuskript steht, wird bei jedem Export neu
  // getroffen und soll nicht verfallen. Rein rekonstruierbar — ein zu frueh
  // geloeschter Eintrag kostet einen Render-Lauf, keine Daten.
  { table: 'mermaid_cache',              tsColumn: 'last_used_at', tsKind: 'iso',  ttlDays: 90 },
  // job_runs: zwei Fristen, beide Admin-Settings. Die Chat-Laeufe (alle fuenf
  // Chats) haben eine eigene — ein fehlgeschlagener oder abgebrochener Chat-Lauf
  // hinterlaesst ausser dieser Zeile keine Spur (die Antwort fehlt in
  // chat_messages), und die Fehlerquote der Chats (Admin-Usage,
  // db/chat-quality.js) braucht sie ueber laengere Zeitraeume. chat_messages
  // selbst wird nie per TTL geloescht.
  { table: 'job_runs',                   tsColumn: 'queued_at',   tsKind: 'iso',   ttlSetting: 'app.job_runs_retention_days',
    where: `status IN ('done','error','cancelled') AND ${excludeChatSourcedSql('type')}` },
  { table: 'job_runs',                   tsColumn: 'queued_at',   tsKind: 'iso',   ttlSetting: 'app.chat_job_runs_retention_days',
    where: `status IN ('done','error','cancelled') AND NOT (${excludeChatSourcedSql('type')})` },
  // Nutzungs-Events: reine Zeitreihe, Frist als Admin-Setting (docs/usage-events.md).
  { table: 'usage_events',               tsColumn: 'created_at',  tsKind: 'iso',   ttlSetting: 'app.usage_events_retention_days' },
  // page_checks (Lektorate pro Seite) werden bewusst NICHT geprunt — sie sind die
  // Lektorat-History und sollen dauerhaft erhalten bleiben.
  // book_stats_history: Ausduennen statt Loeschen. Die juengsten 365 Tage
  // bleiben taeglich; aelter bleibt je Buch und Kalendermonat nur der letzte
  // Snapshot (Monatsend-Stand). Ein reiner TTL-Delete nimmt Zeitraum-Rechnungen
  // („Meine Statistik" 1 J / Vorperioden-Vergleich, Buchstatistik „Alle") die
  // Basis vor dem Fenster — der Zuwachs eines Jahres sah dann aus wie der
  // gesamte Bestand. Regel: docs/my-stats.md „Aufbewahrung".
  { table: 'book_stats_history', kind: 'thin-monthly', tsColumn: 'recorded_at',
    groupColumn: 'book_id', keepDailyDays: 365 },
  // page_revisions: tiered GFS-Retention (siehe db/page-revisions.js#pruneTiered).
  // `setting` haelt den Floor (jueng­ste N pro Seite immer behalten) zur Laufzeit
  // aus app_settings — Admin kann ohne Code-Change adjusten. Bucket-Schema
  // selbst ist hardcoded. Behandelt im runCacheCleanup-Branch unten.
  { table: 'page_revisions', kind: 'tiered', setting: 'app.page_revision_limit' },
  // Einmal-Links fuer Passwort setzen/zuruecksetzen: verbrauchte sofort,
  // abgelaufene nach 30 Tagen (Regel + SQL in db/user-credentials.js#purgeTokens).
  // Lazy require: das Modul bereitet beim Import Statements auf Tabellen vor, die
  // ein Minimal-Test-Schema nicht hat.
  { table: 'user_password_tokens', kind: 'custom', run: () => require('../db/user-credentials').purgeTokens() },
  // Gelöschte Passagen der Ablage nach der Rückgängig-Frist; vor den Bildern, weil
  // sie ihre noch gebrauchten Bilder dem Abschnitt übergibt (db/book-stash.js).
  { table: 'book_stash', kind: 'custom', run: () => require('../db/book-stash').purgeDeletedStash() },
  // Manuskript-Bilder, die seit 30 Tagen nirgends mehr referenziert sind
  // (Text, Revision, Papierkorb, Fassung, Beitragsbild) — Regel und Quellen in
  // db/page-images-gc.js.
  { table: 'page_images', kind: 'custom', steps: () => require('../db/page-images-gc').pruneOrphanPageImagesSteps() },
];

function _tableExists(table) {
  const row = db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name = ?"
  ).get(table);
  return !!row;
}

function _deleteOlderThan(policy, ttlDays) {
  const { table, tsColumn, tsKind, where } = policy;
  const cutoffExpr = tsKind === 'epoch'
    ? `strftime('%s','now') - ${ttlDays * 86400}`
    : `datetime('now', '-${ttlDays} days')`;
  const whereClause = where ? ` AND (${where})` : '';
  const sql = `DELETE FROM ${table} WHERE ${tsColumn} < ${cutoffExpr}${whereClause}`;
  return db.prepare(sql).run().changes;
}

// Aelter als `keepDailyDays`: je (groupColumn, Kalendermonat) nur die juengste
// Zeile behalten (bei Gleichstand die hoechste id). `tsColumn` traegt ein
// lokales ISO-Datum (YYYY-MM-DD) bzw. einen ISO-Zeitstempel — beide beginnen
// mit `YYYY-MM`, darum reicht substr(…, 1, 7) als Monatsschluessel.
// `now` (Date) macht den Stichtag testbar; ohne ihn rechnet SQLite mit 'now'.
function _thinMonthly(policy, now) {
  const { table, tsColumn, groupColumn, keepDailyDays } = policy;
  const cutoff = now
    ? new Date(new Date(now).getTime() - keepDailyDays * 86400000).toISOString().slice(0, 10)
    : db.prepare(`SELECT date('now', '-${keepDailyDays} days') AS d`).get().d;
  const sql = `
    DELETE FROM ${table}
     WHERE ${tsColumn} < @cutoff
       AND id NOT IN (
         SELECT id FROM (
           SELECT id, ROW_NUMBER() OVER (
                    PARTITION BY ${groupColumn}, substr(${tsColumn}, 1, 7)
                    ORDER BY ${tsColumn} DESC, id DESC) AS rn
             FROM ${table}
            WHERE ${tsColumn} < @cutoff
         ) WHERE rn = 1
       )`;
  return db.prepare(sql).run({ cutoff }).changes;
}

function* _pruneTieredSteps(policy, now) {
  const appSettings = require('./app-settings');
  const pageRevisions = require('../db/page-revisions');
  const floor = parseInt(appSettings.get(policy.setting), 10);
  if (!Number.isInteger(floor) || floor <= 0) {
    throw new Error(`tiered: ${policy.setting} muss positiver Int sein (got ${floor})`);
  }
  return yield* pageRevisions.pruneTieredSteps(now ? { floor, now } : { floor });
}

// Frist einer Policy in Tagen: fest (`ttlDays`) oder aus app_settings
// (`ttlSetting`, lazy wie in _pruneTiered). `getSetting` macht das testbar.
function _resolveTtlDays(policy, getSetting) {
  if (!policy.ttlSetting) return policy.ttlDays;
  const get = getSetting || (k => require('./app-settings').get(k));
  const days = parseInt(get(policy.ttlSetting), 10);
  if (!Number.isInteger(days) || days < 0) {
    throw new Error(`${policy.ttlSetting} muss Int >= 0 sein (got ${days})`);
  }
  return days;
}

function* _cleanupSteps({ vacuum = false, now = null, getSetting = null } = {}) {
  const summary = { tables: [], totalRemoved: 0, vacuumed: false };
  for (const policy of POLICIES) {
    yield;
    if (!_tableExists(policy.table)) {
      summary.tables.push({ table: policy.table, removed: 0, skipped: 'table-missing' });
      continue;
    }
    try {
      const ttlDays = policy.kind ? null : _resolveTtlDays(policy, getSetting);
      if (ttlDays === 0) {
        summary.tables.push({ table: policy.table, removed: 0, ttlDays: 0, skipped: 'keep-forever' });
        continue;
      }
      const removed = policy.kind === 'tiered' ? yield* _pruneTieredSteps(policy, now)
        : policy.kind === 'custom' ? (policy.steps ? yield* policy.steps() : policy.run())
          : policy.kind === 'thin-monthly' ? _thinMonthly(policy, now)
            : _deleteOlderThan(policy, ttlDays);
      summary.totalRemoved += removed;
      summary.tables.push({
        table: policy.table,
        removed,
        ...(policy.kind === 'tiered' ? { kind: 'tiered', setting: policy.setting }
          : policy.kind === 'custom' ? { kind: 'custom' }
            : policy.kind === 'thin-monthly' ? { kind: 'thin-monthly', keepDailyDays: policy.keepDailyDays }
              : { ttlDays }),
      });
      if (removed > 0) {
        const meta = policy.kind === 'tiered' ? `setting=${policy.setting}`
          : policy.kind === 'custom' ? 'custom'
            : policy.kind === 'thin-monthly' ? `thin-monthly keepDailyDays=${policy.keepDailyDays}`
              : `ttlDays=${ttlDays}`;
        logger.info(`[cache-cleanup] table=${policy.table} removed=${removed} ${meta}`);
      }
    } catch (err) {
      logger.error(`[cache-cleanup] table=${policy.table} Fehler: ${err.message}`);
      summary.tables.push({ table: policy.table, removed: 0, error: err.message });
    }
  }
  if (vacuum) {
    try {
      db.prepare('VACUUM').run();
      summary.vacuumed = true;
      logger.info('[cache-cleanup] VACUUM abgeschlossen.');
    } catch (err) {
      logger.error(`[cache-cleanup] VACUUM Fehler: ${err.message}`);
    }
  }
  return summary;
}

/** Am Stück, für das Skript. */
const runCacheCleanup = (opts) => runSteps(_cleanupSteps(opts));
/** In Scheiben, für den laufenden Server (lib/CLAUDE.md «Server nie blockieren»). */
const runCacheCleanupPaced = () => runStepsPaced(_cleanupSteps());

module.exports = { runCacheCleanup, runCacheCleanupPaced, POLICIES };
