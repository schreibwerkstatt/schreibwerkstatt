'use strict';
// Sammelt alle Kennzahlen als Samples ({ name → [{ labels, value }] }).
// Formatunabhaengig: lib/metrics/format.js macht daraus Prometheus-Text oder
// JSON. Gauges spiegeln Live-Zustand, Counter sind kumuliert seit DB-Init.
// Tokens + Kosten kommen aus dem Kosten-Ledger (ai_cost_ledger) mit zur
// Call-Zeit eingefrorener usd — monoton, auch wenn der Aufbewahrungs-Prune job_runs leert.
//
// Pro-User-Kennzahlen nur mit `includeUsers` (Scope `metrics:users`). Auch dann
// keine Buchtitel und keine Inhalte — dieselbe Grenze wie die Admin-Usage-Ansicht.

const q = require('../../db/metrics-queries');
const { allMergeCounters } = require('../../db/merge-telemetry');
const { jobs: jobsMap, jobQueue } = require('../../routes/jobs/shared/state');
const { getVersion } = require('../version');
const { localIsoDate, localDayStartIso, localMonthStartIso } = require('../local-date');
const dbBackup = require('../db-backup');
const billing = require('../anthropic-billing');
const appSettings = require('../app-settings');
const aiProfiles = require('../../db/ai-profiles');
const { METRIC_DEFS } = require('./defs');
const { normseiten } = require('../normseite');

function makeSink() {
  const samples = new Map();
  // `extra`: Zusatzfelder des Samples, nur im JSON. Kein Label: Labels sind Identitaet.
  function add(name, value, labels = {}, extra = {}) {
    if (!METRIC_DEFS[name]) throw new Error(`metrics: unbekannte Kennzahl ${name} (lib/metrics/defs.js)`);
    const n = Number(value);
    const list = samples.get(name) || [];
    list.push({ labels, value: Number.isFinite(n) ? n : 0, ...extra });
    samples.set(name, list);
  }
  return { samples, add };
}

function _server(add) {
  add('sw_build_info', 1, { version: getVersion() });
  add('sw_process_uptime_seconds', Math.round(process.uptime()));
  const mem = process.memoryUsage();
  add('sw_process_resident_memory_bytes', mem.rss);
  add('sw_process_heap_used_bytes', mem.heapUsed);
  const info = dbBackup.backupInfo();
  add('sw_db_size_bytes', info.bytes);
  add('sw_db_schema_version', info.schemaVersion);
  add('sw_js_errors_24h', q.jsErrorsSince(new Date(Date.now() - 86400_000).toISOString()));
  add('sw_registration_requests_pending', q.pendingRegistrations());
  // Feste Plattformen statt Freitext + Client-Version: jede neue Version hätte in HA
  // eine neue Entity erzeugt und die alte verwaisen lassen. Die Versionsverteilung
  // zeigt der Admin-Tab „Geräte".
  const byPlatform = new Map(DEVICE_PLATFORMS.map(p => [p, 0]));
  for (const r of q.activeDevices(new Date().toISOString())) {
    const p = devicePlatform(r);
    byPlatform.set(p, byPlatform.get(p) + r.n);
  }
  for (const [platform, n] of byPlatform) add('sw_devices', n, { platform });
}

const DEVICE_PLATFORMS = ['macos', 'android', 'extension', 'other'];

// Dieselbe Erkennung wie der Admin-Tab (public/js/admin/admin-devices.js): der
// Prefix der gemeldeten client_version (`android/…`, `chrome/…`) zuerst, das
// Freitext-Feld `platform` als Fallback; eine Version ohne Prefix meldet der Mac-Client.
function devicePlatform({ platform, client_version: version }) {
  const text = `${version || ''} ${platform || ''}`;
  if (/android/i.test(text)) return 'android';
  if (/chrome/i.test(text)) return 'extension';
  if (/mac/i.test(text) || /^\d/.test(version || '')) return 'macos';
  return 'other';
}

function _users(add) {
  const byStatus = new Map(['active', 'invited', 'suspended', 'deleted'].map(s => [s, 0]));
  for (const r of q.usersByStatus()) byStatus.set(r.status, r.n);
  for (const [status, n] of byStatus) add('sw_users', n, { status });
  const now = Date.now();
  add('sw_active_users_24h', q.usersSeenSince(new Date(now - 86400_000).toISOString()));
  add('sw_active_users_7d', q.usersSeenSince(new Date(now - 7 * 86400_000).toISOString()));
}

function _content(add) {
  add('sw_books', q.countBooks());
  add('sw_books_written', q.booksWritten());
  add('sw_pages', q.countPages());
  add('sw_chapters', q.countChapters());
  const chars = q.sumChars();
  add('sw_chars', chars);
  add('sw_words', q.sumWords());
  add('sw_normseiten', normseiten(chars));
}

function _writing(add, today, wordsToday) {
  add('sw_writing_seconds_today', q.secondsOn('writing_time', today));
  add('sw_lektorat_seconds_today', q.secondsOn('lektorat_time', today));
  add('sw_stt_seconds_today', q.secondsOn('stt_time', today));
  add('sw_stt_chars_today', q.sttCharsOn(today));
  add('sw_words_today', wordsToday.reduce((s, r) => s + (r.delta || 0), 0));
  add('sw_chars_today', wordsToday.reduce((s, r) => s + (r.chars_delta || 0), 0));
}

function _jobs(add) {
  let running = 0, queuedStatus = 0;
  // Nur nach Status, fest vorbelegt: nach Typ entstand und verschwand je Job-Art
  // eine Label-Kombination, und in HA verwaiste jedes Mal eine Entity.
  const byStatus = new Map(['queued', 'running', 'done', 'error', 'cancelled'].map(s => [s, 0]));
  for (const j of jobsMap.values()) {
    if (j.status === 'running') running++;
    if (j.status === 'queued')  queuedStatus++;
    const s = j.status || 'unknown';
    byStatus.set(s, (byStatus.get(s) || 0) + 1);
  }
  add('sw_jobs_running', running);
  add('sw_jobs_queued', Math.max(queuedStatus, jobQueue.length));
  for (const [status, n] of byStatus) add('sw_jobs_in_memory', n, { status });
  // Feste End-Status vorbelegt: eine HA-Entity soll auf 0 fallen, nicht verschwinden.
  const ended = new Map(['done', 'error', 'cancelled'].map(s => [s, 0]));
  for (const r of q.jobRunsEndedSince(new Date(Date.now() - 86400_000).toISOString())) {
    const s = r.status || 'unknown';
    ended.set(s, (ended.get(s) || 0) + r.n);
  }
  for (const [status, n] of ended) add('sw_jobs_ended_24h', n, { status });
  for (const r of q.jobRunsByTypeStatus()) {
    add('sw_jobs_finished_total', r.n, { type: r.type || 'unknown', status: r.status || 'unknown' });
  }
}

// Laeuft das Modell bei einem Cloud-Anbieter (true) oder selbst gehostet (false)?
// Das Ledger haelt nur Provider + Modell fest; bei openai-compat entscheidet der
// heutige `cloud`-Schalter des Profils mit diesem Modell, sonst der globale.
// Eigene Zugaenge fehlen in listProfiles() — und in ledgerByModel() ebenso.
// Bewusst nicht providerClass(): das faellt bei fremden Providern (embed) auf cloud.
function _cloudLookup() {
  const setting = key => appSettings.get(`ai.openai-compat.${key}`);
  const globalCloud = setting('cloud') === true;
  const byModel = new Map([[setting('model'), globalCloud]]);
  for (const p of aiProfiles.listProfiles()) {
    if (p.provider !== 'openai-compat') continue;
    const model = p.model ?? setting('model');
    byModel.set(model, (p.cloud ?? globalCloud) || byModel.get(model) === true);
  }
  return (provider, model) => {
    if (provider === 'claude') return true;
    if (provider === 'openai-compat') return byModel.get(model) ?? globalCloud;
    return ['ollama', 'llama', 'embed'].includes(provider) ? false : undefined;
  };
}

function _ai(add, dayStart, monthStart) {
  const isCloud = _cloudLookup();
  for (const r of q.ledgerByModel()) {
    const labels = { provider: r.provider || 'unknown', model: r.model || 'unknown' };
    const cloud = isCloud(r.provider, r.model);
    const extra = cloud === undefined ? {} : { cloud };
    add('sw_tokens_in_total', r.t_in, labels, extra);
    add('sw_tokens_out_total', r.t_out, labels, extra);
    add('sw_cache_read_tokens_total', r.c_r, labels, extra);
    add('sw_cache_creation_tokens_total', r.c_w, labels, extra);
    add('sw_cost_usd_total', r.usd, labels, extra);
  }
  add('sw_cost_usd_today', q.ledgerUsdSince(dayStart));
  add('sw_cost_usd_month', q.ledgerUsdSince(monthStart));
  for (const r of q.ledgerUsdByType()) {
    add('sw_cost_usd_by_type_total', r.n, { source: r.source || 'unknown', type: r.type || 'unknown' });
  }
  // Nur mit hinterlegtem Admin-Key; sonst fehlen beide Kennzahlen ganz statt 0
  // zu melden — „nicht konfiguriert" ist nicht „nichts abgerechnet".
  if (billing.isConfigured()) {
    const { totals } = billing.buildReport();
    add('sw_billed_usd_month', totals.billedUsd);
    add('sw_billed_diff_usd_month', totals.diffUsd ?? 0);
  }
}

function _merge(add) {
  const mc = allMergeCounters();
  add('sw_merge_silent_total', mc.silent_success || 0);
  add('sw_merge_conflict_shown_total', mc.conflict_shown || 0);
  add('sw_merge_fallback_overwrite_total', mc.fallback_overwrite || 0);
  for (const choice of ['local', 'remote', 'both']) {
    add('sw_merge_conflict_resolved_total', mc[`conflict_resolved_${choice}`] || 0, { choice });
  }
}

const _byEmail = (rows, field = 'n') => new Map(rows.map(r => [r.email, r[field]]));

function _perUser(add, today, dayStart, monthStart, wordsToday) {
  const writing  = _byEmail(q.secondsByUserOn('writing_time', today));
  const lektorat = _byEmail(q.secondsByUserOn('lektorat_time', today));
  const stt      = _byEmail(q.secondsByUserOn('stt_time', today));
  const books    = _byEmail(q.booksByOwner());
  const words    = _byEmail(q.wordsByOwner());
  const chars    = _byEmail(q.charsByOwner());
  const costDay  = _byEmail(q.ledgerUsdByUserSince(dayStart));
  const costMon  = _byEmail(q.ledgerUsdByUserSince(monthStart));
  const costAll  = _byEmail(q.ledgerUsdByUser());
  const wordsDay = new Map(), charsDay = new Map();
  for (const r of wordsToday) {
    if (!r.email) continue;
    wordsDay.set(r.email, (wordsDay.get(r.email) || 0) + (r.delta || 0));
    charsDay.set(r.email, (charsDay.get(r.email) || 0) + (r.chars_delta || 0));
  }

  for (const u of q.activeUsers()) {
    const labels = { user: u.email, user_name: u.display_name || u.email };
    const writingSec = writing.get(u.email) || 0;
    add('sw_user_writing_seconds_today', writingSec, labels);
    add('sw_user_lektorat_seconds_today', lektorat.get(u.email) || 0, labels);
    add('sw_user_stt_seconds_today', stt.get(u.email) || 0, labels);
    if (u.daily_goal_minutes > 0) {
      add('sw_user_daily_goal_percent',
        Math.round((writingSec / (u.daily_goal_minutes * 60)) * 1000) / 10, labels);
    }
    add('sw_user_words_today', wordsDay.get(u.email) || 0, labels);
    add('sw_user_chars_today', charsDay.get(u.email) || 0, labels);
    add('sw_user_books', books.get(u.email) || 0, labels);
    add('sw_user_words', words.get(u.email) || 0, labels);
    add('sw_user_chars', chars.get(u.email) || 0, labels);
    add('sw_user_cost_usd_today', costDay.get(u.email) || 0, labels);
    add('sw_user_cost_usd_month', costMon.get(u.email) || 0, labels);
    add('sw_user_cost_usd_total', costAll.get(u.email) || 0, labels);
    const seen = u.last_seen_at ? Date.parse(u.last_seen_at) : NaN;
    if (Number.isFinite(seen)) add('sw_user_last_seen_timestamp_seconds', Math.floor(seen / 1000), labels);
  }
}

/** @returns {{ samples: Map<string, {labels: object, value: number}[]>, today: string }} */
function collectSamples({ includeUsers = false, now = new Date() } = {}) {
  const { samples, add } = makeSink();
  const today = localIsoDate(now);
  const dayStart = localDayStartIso(now);
  const monthStart = localMonthStartIso(now);
  const wordsToday = q.wordsTodayByBook(today);

  _server(add);
  _users(add);
  _content(add);
  _writing(add, today, wordsToday);
  _jobs(add);
  _ai(add, dayStart, monthStart);
  _merge(add);
  if (includeUsers) _perUser(add, today, dayStart, monthStart, wordsToday);

  return { samples, today };
}

module.exports = { collectSamples };
