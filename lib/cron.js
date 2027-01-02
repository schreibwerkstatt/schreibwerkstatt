'use strict';
// Taegliche Cron-Jobs (node-cron). Registriert beim Boot aus server.js.
//
// Zeitzone explizit aus app.timezone — ohne expliziten Wert läuft node-cron in
// Server-TZ; in manchen LXC-Templates ist die TZ UTC → "00:05" wäre dann
// 02:05/01:05 CH-Zeit.

const logger = require('../logger');
const appSettings = require('./app-settings');
const { runWithContext } = require('./log-context');
const { localIsoDaysAgo } = require('./local-date');
const { cleanupStuckJobRuns } = require('../db/schema');
const { jobs } = require('../routes/jobs/shared/state');
const { syncAllBooks } = require('../routes/sync');
const { runCacheCleanupPaced } = require('./cache-cleanup');
const { reindexAllBooks, whenIndexIdle } = require('../routes/jobs/embed-index');
const { reindexAllUserSources } = require('../routes/jobs/source-embed-index');
const { reindexAllChats } = require('../routes/jobs/chat-embed-index');
const { reindexAllXrefs } = require('./xref-index');
const { scanAllBooks: scanAllMotifs } = require('../routes/jobs/motif-scan');
const { anchorAllBooks: anchorAllBeats } = require('../routes/jobs/beat-anchor');
const { anchorAllDraftFigures } = require('../routes/jobs/figur-anchor');
const { scanAllBooks: scanAllLexicons } = require('../routes/jobs/lexicon-scan');
const { summarizeAllBooks } = require('../routes/jobs/page-summaries');
const { scanAllBooks: scanAllRedundancy } = require('../routes/jobs/redundancy');

async function _nightlySync() {
  logger.info('Cron: Starte täglichen Buchstatistik-Sync…');
  // Wortschatz-Analyse hängt sich HINTER den Sync (nicht in die Embedding-
  // Kette weiter unten): sie liest reinen Seitentext, keine Vektoren, und
  // braucht dafür den frischen Stand aus dem Sync. Der Delta-Skip
  // (content_sig über die Seiten in Leserichtung) macht den Lauf für
  // unveränderte Bücher praktisch kostenlos.
  // Der Lauf startet kurz nach Mitternacht und schreibt den Snapshot unter dem
  // eben beendeten Tag: so enthält der Tagesstand alles bis Mitternacht.
  syncAllBooks({ day: localIsoDaysAgo(1) })
    .then(() => scanAllLexicons())
    .catch(e => logger.error('Cron-Sync/Wortschatz Fehler: ' + e.message));
  // Inhaltsangaben je Abschnitt (KI, Stufe «light», gedeckelt je Lauf): nur Bücher
  // mit neuen oder geänderten Abschnitten. Der Job reiht danach selbst einen
  // Index-Lauf ein (Kind `summary`).
  summarizeAllBooks()
    .catch(e => logger.error('Cron Inhaltsangaben Fehler: ' + e.message));

  // Laufende und wartende Jobs dieses Prozesses hängen nicht — nur verwaiste Zeilen räumen.
  const liveJobIds = [...jobs.values()]
    .filter(j => j && (j.status === 'running' || j.status === 'queued'))
    .map(j => j.id);
  const stuck = cleanupStuckJobRuns({ keepJobIds: liveJobIds });
  if (stuck > 0) logger.warn(`Cron: ${stuck} hängender Job-Run(s) auf 'error' gesetzt.`);
  else logger.info('Cron: Keine hängenden Job-Runs gefunden.');

  try {
    const summary = await runCacheCleanupPaced();
    logger.info(`Cron: Cache-Cleanup entfernt ${summary.totalRemoved} Row(s) aus ${summary.tables.length} Tabellen.`);
  } catch (e) {
    logger.error('Cron Cache-Cleanup Fehler: ' + e.message);
  }

  // FTS5-Optimize. Faltet die Segmente zu einem grossen B-Tree
  // zusammen — billig nach naechtlichen Schreibern, beschleunigt Querys.
  try {
    await require('./search').optimize();
  } catch (e) {
    logger.error('Cron Search-Optimize Fehler: ' + e.message);
  }

  // Abgelaufene page_locks wegraeumen. Funktional ist es nicht
  // noetig (Guards filtern `WHERE expires_at > now`), nur DB-Hygiene.
  try {
    const { purgeExpiredLocks } = require('../db/book-access');
    const removed = purgeExpiredLocks();
    if (removed > 0) logger.info(`Cron: ${removed} abgelaufene page_locks entfernt.`);
  } catch (e) {
    logger.error('Cron page_locks-Cleanup Fehler: ' + e.message);
  }

  // Querverweis-Index nachziehen: holt Bestandsinhalte nach, die seit
  // Einfuehrung des Features nie gespeichert wurden, und heilt Drift, die
  // kein Seiten-Write mehr anfassen wuerde (Verweis auf ein Ziel, das erst
  // spaeter angelegt wurde — siehe Buch-Guard in db/xrefs.js). Kein Job:
  // reine Klempnerei ohne callAI, wie der FTS-Index.
  reindexAllXrefs().catch(e => logger.error('Cron Querverweis-Index Fehler: ' + e.message));

  // Semantische Suche: Embedding-Indizes aller Bücher frisch halten. Reiht
  // pro Buch einen Job ein (Delta-Cache → nur geänderte Chunks neu
  // embeddet); nie-indizierte Bücher bekommen ihren Erst-Index. Danach den
  // Motiv-Ist-Index + Plot-Beat- + Figurenbogen-Verankerung nachziehen
  // (motif-scan / beat-anchor / figur-anchor pro Buch/User). Die Queue arbeitet
  // mehrere Jobs parallel ab — eingereiht direkt hinter den Embed-Jobs, läse ein
  // Scan den Index eines Buchs, dessen Lauf noch im anderen Slot steckt, und
  // ersetzte seine Fundstellen durch ein Teilergebnis. Darum erst warten, bis
  // jeder Index-Lauf durch ist. Keiner ruft callAI; sie nutzen nur den
  // Embedding-/FTS-Index.
  //
  // Quellen-PDF-Index (eigene Tabelle, eigener Job — user-skopiert, nicht
  // buchskopiert) erst, wenn alle Buch-Index-Läufe durch sind: beide gehen an
  // dasselbe Embedding-Backend, gleichzeitig eingereiht teilten sie sich die GPU
  // und verlängerten beide Läufe. Er hängt bewusst nicht hinter den Scans/Anchors
  // (die rufen nur einzelne Query-Embeddings ab) und scheitert unabhängig von
  // ihnen. Delta-Cache hält billig, was schon indiziert war; frisch hochgeladene
  // PDFs bekommen Erst-Index.
  const booksIdle = reindexAllBooks()
    .then(({ bookIds = [] } = {}) => Promise.all(bookIds.map(id => whenIndexIdle(id))));
  booksIdle
    .then(() => scanAllMotifs())
    .then(() => anchorAllBeats())
    .then(() => anchorAllDraftFigures())
    .catch(e => logger.error('Cron Embedding-Reindex/Motiv-Scan/Beat-/Figur-Anchor Fehler: ' + e.message));
  // Redundanz-Radar: liest denselben Index, darum auch erst nach dem Reindex.
  // Eigener Zweig — ein Fehler der Scans oben hält ihn nicht auf.
  booksIdle
    .then(() => scanAllRedundancy())
    .catch(e => logger.error('Cron Redundanz-Radar Fehler: ' + e.message));
  booksIdle
    .catch(() => {}) // Buch-Index-Fehler ist oben geloggt; Quellen-Index läuft trotzdem
    .then(() => reindexAllUserSources())
    .catch(e => logger.error('Cron Quellen-Embedding-Reindex Fehler: ' + e.message));

  // Chat-Verlauf (Bedeutungs-Hälfte der Verlaufssuche): nur Bücher mit noch
  // nicht vektorisierten Gesprächs-Runden bekommen einen Lauf.
  reindexAllChats()
    .catch(e => logger.error('Cron Chat-Embedding-Index Fehler: ' + e.message));
}

function registerCrons() {
  let cron;
  try { cron = require('node-cron'); }
  catch {
    logger.warn('node-cron nicht verfügbar – keine automatischen Cron-Jobs (npm install ausführen)');
    return;
  }
  const cronTz = appSettings.get('app.timezone') || 'Europe/Zurich';
  const asCron = (fn) => () => runWithContext({ job: 'cron', user: 'system' }, fn);

  // 00:05 – Buchstatistik-Sync + hängende Jobs bereinigen + TTL-Cache-Cleanup.
  // Tagesscharfe Statistik: recorded_at am Tag X ist der Stand am Ende von Tag X
  // (der Sync schreibt den Vortag, siehe _nightlySync).
  cron.schedule('5 0 * * *', asCron(_nightlySync), { timezone: cronTz });
  logger.info(`Cron-Job registriert: Buchstatistik-Sync + Job-Cleanup + Cache-TTL-Cleanup + page_locks-Purge täglich 00:05 (${cronTz})`);

  // 02:30 – pending registration_requests aelter als N Tage auf
  // 'expired' setzen. Default 30 Tage; konfigurierbar via app_settings
  // auth.registration.expire_days. Status-Wechsel ohne Mail (siehe Spec).
  cron.schedule('30 2 * * *', asCron(() => {
    try {
      const regRequests = require('../db/registration-requests');
      const days = Math.max(1, parseInt(appSettings.get('auth.registration.expire_days'), 10) || 30);
      const changed = regRequests.expireStale(days);
      if (changed > 0) logger.info(`Cron: ${changed} pending registration_requests auf 'expired' gesetzt (Schwelle ${days} Tage).`);
    } catch (e) {
      logger.error('Cron registration-expire Fehler: ' + e.message);
    }
  }), { timezone: cronTz });
  logger.info(`Cron-Job registriert: registration_requests-Expire täglich 02:30 (${cronTz})`);

  // 04:20 – Blog-Abgleich (WordPress + HubSpot): Status/URL jedes verknüpften
  // Beitrags nachziehen, drüben gelöschte Beiträge entknüpfen. Ohne ihn bleibt
  // ein direkt im Blog veröffentlichter Beitrag in der App «Entwurf», bis jemand
  // von Hand pullt (docs/blog-sync.md).
  cron.schedule('20 4 * * *', asCron(() => {
    try { require('../routes/jobs/sync/nightly').reconcileAllConnections(); }
    catch (e) { logger.error('Cron Blog-Abgleich Fehler: ' + e.message); }
  }), { timezone: cronTz });
  logger.info(`Cron-Job registriert: Blog-Abgleich (WordPress + HubSpot) täglich 04:20 (${cronTz})`);

  // 05:15 – Anthropic-Kosten aus der Cost-Report-API nachziehen (Abgleich
  // gegen das Ledger, Admin-Usage → Abrechnung). No-op ohne Admin-Key.
  cron.schedule('15 5 * * *', asCron(() => {
    require('./anthropic-billing').syncBilling()
      .catch(e => logger.error('Cron Anthropic-Billing Fehler: ' + (e.code || e.message)));
  }), { timezone: cronTz });
  logger.info(`Cron-Job registriert: Anthropic-Kostenabgleich täglich 05:15 (${cronTz})`);

  // Der nächtliche Delta-Lauf der Komplettanalyse ist bewusst NICHT registriert
  // (runKomplettDeltaAll in routes/jobs, docs/komplett.md «Nacht-Cron»). Beim Einschalten wie
  // oben über asCron() einhängen, damit die enqueue-Logs den ALS-Context tragen.
}

module.exports = { registerCrons };
