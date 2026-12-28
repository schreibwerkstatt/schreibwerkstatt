'use strict';
// Abgleich-Job beider Blog-Syncs: prueft jeden Link gegen den Remote.
//   404 / Papierkorb / archiviert → Link weg (Abschnitt bleibt; Badge „neu",
//                                   der naechste Push legt einen neuen Post an)
//   lebt                          → Status/URL nachziehen (z.B. drueben publiziert)
//   anderer Fehler                → geloggt und gezaehlt (`failed`), Link bleibt;
//                                   Anmeldung abgelehnt/gesperrt/umgeleitet
//                                   bricht sofort ab, scheitert JEDER Link,
//                                   endet der Job als Fehler — sonst meldete der
//                                   Toast „geprueft", obwohl nichts geprueft ist
// Deckt Hard-Delete und Papierkorb drueben — beides taucht in keinem Delta auf.
// Danach der Bild-Cache der Verbindung (db/sync-media-cache.js): ein drueben
// geloeschtes Bild faellt sonst nie auf, der Push setzte weiter die tote Adresse
// ein. Kann der Anbieter ein Medium einzeln pruefen (`mediaExists`), fliegen nur
// die nachweislich toten Eintraege raus — den ganzen Cache zu verwerfen, liesse
// den naechsten Push JEDES Bild noch einmal hochladen (Dubletten in der
// Mediathek). Scheitert eine Einzelpruefung unklar (Anmeldung, 429, Timeout,
// 5xx), endet die Pruefung dort und der Rest des Caches bleibt. Ohne
// Einzelpruefung bleibt nur das Verwerfen.
// Laeuft in der Sync-Kette der Verbindung (push.js#serializedSync): ein Link,
// den ein Push gerade anlegt oder ein Pull gerade schreibt, wird nicht
// gleichzeitig geprueft und entfernt.

const { updateJob, completeJob, makeJobLogger } = require('../shared');
const { abortSignal, throwIfAborted, isRemoteGoneError, serializedSync, failSyncJob } = require('./push');
const { listCachedMedia, deleteCachedMedia } = require('../../../db/sync-media-cache');
const baseLogger = require('../../../logger');

/** Bild-Cache pruefen: Anzahl verworfener Eintraege. */
async function _pruneMediaCache(provider, { conn, client, jobId, logger, tag }) {
  const owner = provider.mediaOwner?.(conn);
  if (!owner || typeof provider.mediaExists !== 'function') {
    return provider.db.clearMediaCache ? provider.db.clearMediaCache(conn.id) : 0;
  }
  let dropped = 0;
  for (const entry of listCachedMedia(owner)) {
    throwIfAborted(jobId);
    let alive;
    try { alive = await provider.mediaExists(client, entry); }
    catch (e) {
      if (e?.name === 'AbortError') throw e;
      if (isRemoteGoneError(provider, e)) alive = false;
      else {
        // Unklar (Anmeldung, 429, Timeout, 5xx): kein Beleg, dass ein Bild weg
        // ist — Pruefung beenden, der restliche Cache bleibt.
        logger.warn(`${tag}: Bild-Pruefung abgebrochen (${e.code || e.message}), Bild-Cache bleibt`);
        return dropped;
      }
    }
    if (alive === false) dropped += deleteCachedMedia(owner, entry.srcKey);
  }
  return dropped;
}

/**
 * Einen Link gegen den Remote pruefen — der Abgleich-Job (alle Links) und die
 * Statuspruefung beim Oeffnen eines Abschnitts (routes/sync-router.js, ein Link)
 * teilen diesen Schritt. Rueckgabe:
 *   'removed'   — 404 / Papierkorb / archiviert, Link entfernt (nur `removeGone`)
 *   'gone'      — dasselbe, Link aber stehen gelassen (`removeGone: false`)
 *   'refreshed' — Status/URL nachgezogen, Push-Sperre neu gemessen
 *                 (`refreshLinkMeta`, optional `refreshLocks(client, link)`)
 * Andere Fehler des Remote wirft er weiter.
 */
async function refreshLink(provider, client, link, { removeGone = true, logger = baseLogger } = {}) {
  let remote;
  try {
    remote = await provider.fetchRemote(client, link, 'reconcile');
  } catch (e) {
    if (!isRemoteGoneError(provider, e)) throw e;
    remote = null;
  }
  if (!remote || provider.isGone(remote)) {
    if (!removeGone) return 'gone';
    provider.db.deleteLink(link.page_id);
    return 'removed';
  }
  await provider.db.refreshLinkMeta(link.page_id, remote);
  // Push-Sperre neu messen, wo der Anbieter sie nicht am gelesenen Beitrag
  // ablesen kann (HubSpot: der Push ueberschreibt den Entwurf, nicht den
  // Live-Post). Scheitert das, bleibt die bisherige Sperre stehen.
  if (typeof provider.refreshLocks === 'function') {
    try { await provider.refreshLocks(client, link); }
    catch (e) {
      if (e?.name === 'AbortError') throw e;
      logger.warn(`${provider.logTag}: Push-Sperre fuer Page ${link.page_id} nicht neu gemessen (${e?.code || e?.message}), bisherige bleibt`);
    }
  }
  return 'refreshed';
}

/** Codes, bei denen kein weiterer Link etwas anderes ergaebe: Zugang
 *  abgelehnt, gesperrt, Blog-URL leitet um. */
function _fatalForAll(provider, e) {
  const P = provider.prefix;
  return [`${P}_AUTH_FAILED`, `${P}_FORBIDDEN`, `${P}_REDIRECT`].includes(e?.code);
}

function runSyncReconcileJob(provider, jobId, bookId, userEmail) {
  return serializedSync(provider, bookId, () => _runSyncReconcileJob(provider, jobId, bookId, userEmail));
}

async function _runSyncReconcileJob(provider, jobId, bookId, userEmail) {
  const logger = makeJobLogger(jobId);
  const tag = `${provider.logTag}-Abgleich`;
  try {
    provider.requireBook(bookId, userEmail);
    const conn = provider.resolveConn(bookId);
    const client = provider.client(conn, abortSignal(jobId));

    const links = provider.db.listLinks(conn.id);
    const total = links.length;
    let checked = 0;
    let removed = 0;
    let refreshed = 0;
    let failed = 0;
    let firstError = null;
    updateJob(jobId, {
      statusText: `job.${provider.key}.reconcile.check`,
      statusParams: { current: 0, total },
      progress: 1,
    });

    for (const link of links) {
      throwIfAborted(jobId);
      checked++;
      const ref = `Page ${link.page_id} -> ${provider.remoteLabel} ${provider.remoteId(link)}`;
      try {
        const outcome = await refreshLink(provider, client, link, { logger });
        if (outcome === 'removed') {
          removed++;
          logger.info(`${tag}: ${ref} weg/im Papierkorb/archiviert, Link entfernt`);
        } else if (outcome === 'refreshed') {
          refreshed++;
        }
      } catch (e) {
        if (e?.name === 'AbortError') throw e;
        logger.warn(`${tag}: ${ref} Fehler ${e.code || e.message}`);
        if (_fatalForAll(provider, e)) throw e;
        failed++;
        if (!firstError) firstError = e;
      }
      updateJob(jobId, {
        statusText: `job.${provider.key}.reconcile.check`,
        statusParams: { current: checked, total },
        progress: Math.min(98, 2 + Math.round((checked / Math.max(1, total)) * 95)),
      });
    }

    // Kein Link pruefbar: Fehler statt „fertig" (und den Bild-Cache nicht
    // gegen einen Remote pruefen, der eben jede Anfrage abgewiesen hat).
    if (total > 0 && failed === total) throw firstError;

    const mediaCleared = await _pruneMediaCache(provider, { conn, client, jobId, logger, tag });
    logger.info(`${tag}: ${checked} geprüft, ${removed} verwaiste Links entfernt, ${failed} nicht pruefbar, ${mediaCleared} Bild-Cache-Eintraege verworfen.`);
    const toastWarnings = failed
      ? [{ key: 'sync.reconcile.linksFailed', n: failed, params: { total } }]
      : [];
    completeJob(jobId, { checked, removed, refreshed, failed, toastWarnings }, null, `${removed} verwaiste Links entfernt / ${failed} nicht pruefbar`);
  } catch (e) {
    if (e.name !== 'AbortError') makeJobLogger(jobId).error(`${tag}-Fehler: ${e.code || e.message}`);
    failSyncJob(provider, jobId, e, `${provider.prefix}_RECONCILE_FAILED`);
  }
}

module.exports = { runSyncReconcileJob, refreshLink };
