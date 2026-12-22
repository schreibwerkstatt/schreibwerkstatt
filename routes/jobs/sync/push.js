'use strict';
// Push-Job beider Blog-Syncs (WordPress, HubSpot). Die Schleife ist identisch;
// was sich unterscheidet, liefert der Anbieter-Adapter (lib/sync/providers/).
//
// Adapter-Vertrag (Push-Teil):
//   key, prefix, logTag, remoteLabel, pushErrorKeys[]
//   requireBook(bookId, userEmail) · resolveConn(bookId) · client(conn, signal)
//   db.{getLinkByPage, deleteLink, setConflictState, setLockedParts?}
//   linkStamp(link) · remoteStamp(remote) · remoteId(link)
//   fetchRemote(client, link, 'precheck'|'reconcile') · isGone(remote)
//   lossyParts(remote, { pageId, bookId, html }) → string[] (darf async sein;
//     `html` = aktueller Abschnitt, damit HubSpot fehlende Bilder erkennt)
//   preparePush({ conn, client, bookId, signal, logger }) → state (u.a. resolveImage)
//   render({ appHtml, bib, hl, state }) → Post-Body
//   create({ client, conn, state, title, body, teaser, metaDescription, slug, meta, prepared }) → Remote
//   update({ client, link, state, title, body, teaser, metaDescription, slug, meta, prepared, current }) → Remote
//     `teaser` geht als Excerpt/Summary mit, `metaDescription` = Meta-Description
//     der Blog-Daten oder sonst der Teaser; `slug` beim Anlegen (Blog-Daten oder
//     aus dem Titel), beim Update nur, wenn die Blog-Daten einen tragen;
//     `meta` = Blog-Daten des Abschnitts (db/blog-meta.js, null = keine),
//     `prepared` = Ergebnis von `prepareMeta` (Beitragsbild hochgeladen, Tags
//     aufgeloest);
//     `current` = der in der Vorab-Pruefung gelesene Stand (HubSpot haengt
//     daraus den Rand am Ende wieder an, lib/hubspot-html.js)
//   linkAfterPush({ pageId, conn, remote, link, pushedAt, teaser }) · touchPush(conn)
//   prepareMeta({ client, conn, state, meta, logger }) → prepared (optional):
//     Blog-Daten anbieterspezifisch vorbereiten, vor dem Remote-Write
//   reclaimLink({ client, conn, pageId, logger }) → Link | null (optional):
//     Abschnitt ohne Link, dessen frueherer Beitrag drueben wiederhergestellt
//     ist, bekommt den alten Link zurueck statt eines zweiten Beitrags
//   findExistingRemote({ client, conn, title, slug, logger }) → Remote | null,
//     linkFromRemote(remote) → Link-Form fuer `update`,
//     remoteDiffers(remote, { appHtml, hl, bookId, pageId, userEmail }) → bool
//     und adoptRemote({ pageId, conn, remote, pageRow, conflict }) — optional,
//     alle vier zusammen. Ein gefundener Beitrag wird nur ueberschrieben, wenn
//     er textgleich ist und nichts Unuebernehmbares traegt; sonst haengt
//     `adoptRemote` ihn als Link an (bei abweichendem Text mit Konflikt), und
//     der Abschnitt bleibt diesmal ungepusht — ein gleichnamiger, von Hand
//     geschriebener Entwurf drueben verschwindet nie still.
//   remoteUnchanged(remote, link) → bool — optional (WordPress): Remote-Stempel
//     juenger als der gesehene, Inhalt aber gleich (Hash am Link) → der Adapter
//     uebernimmt den Stempel als gesehen, true = kein Konflikt in der Vorab-Pruefung
//   errorKeys[] — optional: weitere Codes mit eigenem Text (`errorI18n`)
//   publish({ client, conn, pageId, remote, publish }) → Remote (optional;
//     `publish` = { mode: 'now' } | { mode: 'schedule', at }). Setzt den
//     Status am Link selbst. `publishNeedsTeaser`: Anbieter verlangt eine
//     Meta-Description zum Veroeffentlichen (HubSpot) — ohne Teaser wird der
//     Abschnitt vor dem Schreiben abgewiesen, statt halb gepusht zu scheitern.
//
// Ablauf pro Abschnitt (fuer beide Anbieter gleich):
//   0. Sync-Punkt `pushedAt` nehmen, BEVOR die Seite gelesen wird (siehe unten)
//   1. offener Konflikt → P_CONFLICT, kein Schreib-Call
//   2. Vorab-Pruefung gegen den Remote-Stand (nur mit Link):
//        404 / Papierkorb       → Link weg, P_REMOTE_GONE (Badge „neu"; der
//                                 naechste Push legt bewusst neu an — nie still)
//        drueben juenger        → Konflikt setzen, P_CONFLICT
//        nicht uebernehmbar     → P_UNSUPPORTED_BLOCKS
//   3. Quellen (Einheit = Seite), Titel-Werkstatt, Media-Pass, Create/Update —
//      ein Fehler hier trifft nur diesen Abschnitt, nie den ganzen Job
//   4. Link schreiben, SOFORT nach dem Remote-Write: ohne Link legte der
//      naechste Push denselben Beitrag ein zweites Mal an
//   5. Optional veroeffentlichen/planen (`publish`). Scheitert nur das, ist der
//      Push gelungen und der Toast warnt gelb — der Inhalt liegt drueben.
//   6. Create: lokaler Name bekommt den app-internen Datums-Praefix von heute
//      (`result.renamed`, sync-core.js#_applyPushRenames); scheitert das, ist
//      der Push trotzdem gelungen
// Geht kein Abschnitt durch, endet der Job als Fehler mit dem ersten Grund —
// sonst meldete der Toast Erfolg, waehrend der Abschnitt gesperrt ist.

const { updateJob, completeJob, failJob, makeJobLogger, jobAbortControllers, i18nError } = require('../shared');
const contentStore = require('../../../lib/content-store');
const { buildBibliography, resolveCitesInHtml } = require('../../../lib/bibliography');
const { newer } = require('../../../lib/blog-merge');
const { splitDatePrefix, outgoingTitle } = require('../../../lib/blog-title');
const { getHeadline } = require('../../../db/headline');
const { getBlogMeta } = require('../../../db/blog-meta');
const { localIsoDate } = require('../../../lib/local-date');
const { isNotFound, codedError } = require('../../../lib/sync/request');
const { slugify } = require('../../../lib/slug');
const { pushErrorKey, pushErrorI18n, errorKey, errorI18n, syncErrorI18n } = require('../../../lib/sync/error-keys');
const { throwIfAborted: throwIfSignalAborted } = require('../../../lib/abort.js');
const { labelImgPlaceholders, imgPlaceholderBlocksPublish } = require('../../../lib/sync/img-placeholder');
const { getBookLocale } = require('../../../db/book-settings');

function abortSignal(jobId) {
  return jobAbortControllers.get(jobId)?.signal || null;
}

function throwIfAborted(jobId) {
  throwIfSignalAborted(abortSignal(jobId));
}

/** Lesefehler = Remote geloescht? Der Adapter darf das enger fassen als „404"
 *  (`isGoneError`, WordPress: nur `rest_post_invalid_id`, HubSpot: nur die
 *  `NOT_FOUND`-404 des Entwurfs) — ein 404, weil die
 *  ganze API weg ist, darf keinen Link kosten. */
function isRemoteGoneError(provider, err) {
  return typeof provider.isGoneError === 'function' ? provider.isGoneError(err) : isNotFound(err);
}

// Fehler-Codes → i18n-Keys: lib/sync/error-keys.js (auch Import/Adapter).

/** Sync-Job mit Fehler beenden — fuer jeden Job beider Anbieter (Push,
 *  Abgleich, Import, Pull, Neu-Einlesen, Bilder-Nachzug). Ein Fehler mit
 *  Anbieter-Code wird `<key>.error.<CODE>` (`<P>_HTTP_<n>` mit `{ status }`,
 *  Weiterleitung mit `{ location }`, unbekannte Codes → `fallback`, z.B.
 *  `BLOG_PULL_FAILED`); der Code bleibt am Fehler. AbortError bleibt
 *  AbortError (Status `cancelled`), ein Fehler ohne Code (schon ein
 *  i18n-Fehler, oder ein Bug) geht unveraendert durch. */
function failSyncJob(provider, jobId, err, fallback) {
  if (err?.name === 'AbortError' || !err?.code) return failJob(jobId, err);
  const { key, params } = syncErrorI18n(provider, err, fallback);
  const mapped = i18nError(key, params);
  mapped.code = err.code;
  return failJob(jobId, mapped);
}

/** Vorab-Pruefung. Liefert null (weiter) oder `{ code, blocks? }` (Abschnitt
 *  ueberspringen). Wirft nicht fuer Remote-Fehler — die landen im Ergebnis.
 *  `seen.stamp` bekommt den Remote-Stempel, gegen den `changedSincePrecheck`
 *  unmittelbar vor dem Schreiben noch einmal vergleicht, `seen.remote` den
 *  gelesenen Stand fuer `update`. */
async function precheck(provider, { client, link, pageId, pageName, pageHtml = '', bookId = null, logger, seen: out = {} }) {
  const P = provider.prefix;
  const tag = `${provider.logTag}-Push: Page ${pageId} "${pageName}"`;
  const remoteRef = `${provider.remoteLabel} ${provider.remoteId(link)}`;
  if (link.conflict_state === 'detected') {
    logger.info(`${tag} Konflikt offen, skip`);
    return { code: `${P}_CONFLICT` };
  }
  let current;
  try {
    current = await provider.fetchRemote(client, link, 'precheck');
  } catch (e) {
    if (isRemoteGoneError(provider, e)) {
      provider.db.deleteLink(pageId);
      logger.info(`${tag} -> ${remoteRef} weg (404), Link entfernt`);
      return { code: `${P}_REMOTE_GONE` };
    }
    logger.warn(`${tag} Vorab-Pruefung fehlgeschlagen: ${e.code || e.message}`);
    return { code: e.code || `${P}_PUSH_FAILED` };
  }
  if (provider.isGone(current)) {
    provider.db.deleteLink(pageId);
    logger.info(`${tag} -> ${remoteRef} im Papierkorb/archiviert, Link entfernt`);
    return { code: `${P}_REMOTE_GONE` };
  }
  const seen = provider.linkStamp(link);
  const now = provider.remoteStamp(current);
  out.stamp = now || null;
  out.remote = current;
  // Ohne gesehenen Stempel (der Adapter hat keinen, auch keinen Rueckfall wie
  // HubSpots Sync-Punkt) laesst sich „drueben juenger" nicht ausschliessen:
  // Konflikt statt blindem Ueberschreiben.
  // Optionaler Haken `remoteUnchanged`: Stempel juenger, Inhalt gleich (nur
  // Status drueben geaendert) → Adapter merkt den Stempel als gesehen, kein Konflikt.
  if (now && seen && newer(now, seen) && provider.remoteUnchanged?.(current, link)) {
    logger.info(`${tag} — ${remoteRef} drueben nur Status/Stempel geaendert (${now}), Inhalt gleich`);
  } else if (now && (!seen || newer(now, seen))) {
    provider.db.setConflictState(pageId, 'detected');
    logger.info(`${tag} — ${remoteRef} drueben geaendert (${now} > ${seen}), Konflikt gesetzt`);
    return { code: `${P}_CONFLICT` };
  }
  const lossy = await provider.lossyParts(current, { pageId, bookId, html: pageHtml });
  // Befund am Link merken (Badge „nur im Blog bearbeitbar"), auch wenn er weg ist.
  provider.db.setLockedParts?.(pageId, lossy);
  if (lossy.length) {
    logger.info(`${tag} — ${remoteRef} enthaelt nicht uebernehmbare Bloecke (${lossy.join(', ')}), gesperrt`);
    return { code: `${P}_UNSUPPORTED_BLOCKS`, blocks: lossy };
  }
  return null;
}

/** Zweiter Stempel-Vergleich direkt vor dem Remote-Write. Zwischen Vorab-
 *  Pruefung und Update liegen Quellen, Rendering und Bild-Uploads (bis zu
 *  Minuten) — wer den Beitrag in dieser Zeit drueben bearbeitet, haette sonst
 *  keinen Konflikt bekommen, sein Edit waere still ueberschrieben worden.
 *  Liefert true, wenn drueben inzwischen jemand geschrieben hat. */
async function changedSincePrecheck(provider, { client, link, stamp }) {
  const current = await provider.fetchRemote(client, link, 'precheck');
  const now = provider.remoteStamp(current);
  if (!now) return false;
  // Vorab ohne Stempel, jetzt mit: unklar, ob drueben geschrieben wurde → ja.
  return !stamp || newer(now, stamp);
}

/** Ein vor dem Create gefundener, unverknuepfter Beitrag (siehe Vertrag oben).
 *  Liefert null (ueberschreiben ist sicher) oder `{ code, blocks? }`: dann ist
 *  er als Link angehaengt und der Abschnitt wird diesmal nicht gepusht. */
async function _claimExisting(provider, { existing, conn, pageId, pageRow, appHtml, hl, bookId, userEmail, logger }) {
  const P = provider.prefix;
  const tag = `${provider.logTag}-Push: Page ${pageId} "${pageRow.name}"`;
  const ref = `${provider.remoteLabel} ${existing.id}`;
  if (await provider.remoteDiffers(existing, { appHtml, hl, bookId, pageId, userEmail })) {
    provider.adoptRemote({ pageId, conn, remote: existing, pageRow, conflict: true });
    logger.info(`${tag} — unverknuepfter ${ref} gleichen Titels hat anderen Text: verknuepft, Konflikt gesetzt`);
    return { code: `${P}_CONFLICT` };
  }
  const lossy = await provider.lossyParts(existing, { pageId, bookId, html: pageRow.html || pageRow.body_html || '' });
  if (lossy.length) {
    provider.adoptRemote({ pageId, conn, remote: existing, pageRow, conflict: false });
    provider.db.setLockedParts?.(pageId, lossy);
    logger.info(`${tag} — unverknuepfter ${ref} enthaelt nicht uebernehmbare Bloecke (${lossy.join(', ')}): verknuepft, gesperrt`);
    return { code: `${P}_UNSUPPORTED_BLOCKS`, blocks: lossy };
  }
  return null;
}

// Sync-Jobs einer Verbindung (Anbieter + Buch) laufen nacheinander: Push,
// Import, Pull, Neu-Einlesen. Zwei parallele Pushes (anderer Abschnitts-Satz,
// Mitautor, `jobs.max_concurrent > 1`) riefen sonst fuer denselben neuen
// Abschnitt beide `create` auf. Und ein Pull/Import, der den eben angelegten
// Beitrag sieht, bevor der Push den Link schreibt, legte eine zweite Seite samt
// Link an — der Push scheiterte danach an UNIQUE(Verbindung, Post-ID), der
// Abschnitt blieb unverknuepft, und der naechste Push legte den Beitrag doppelt an.
const _pushChains = new Map();
function _serialized(key, fn) {
  const prev = _pushChains.get(key) || Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  const tail = run.catch(() => {});
  _pushChains.set(key, tail);
  tail.then(() => { if (_pushChains.get(key) === tail) _pushChains.delete(key); });
  return run;
}

/** Lokaler Name nach einem Create (Datums-Praefix). Liefert
 *  `{ renamed, syncedAt }`: `syncedAt` ist der Stempel der eigenen Umbenennung,
 *  wenn seit dem Lesen der Seite niemand gespeichert hat (sonst null — dann
 *  gilt der fremde Save als offene lokale Aenderung, und das ist er auch).
 *  Scheitert die Umbenennung ganz, ist der Push trotzdem gelungen. */
async function _renameAfterCreate({ pageId, pageRow, localName, logger, tag }) {
  try {
    const saved = await contentStore.savePage(pageId, {
      name: localName, expected_updated_at: pageRow.updated_at,
    }, null);
    return { renamed: true, syncedAt: saved?.updated_at || null };
  } catch (e) {
    if (e?.code !== 'PAGE_CONFLICT') {
      logger.warn(`${tag}-Push: Page ${pageId} angelegt, aber Umbenennung fehlgeschlagen: ${e.code || e.message}`);
      return { renamed: false, syncedAt: null };
    }
  }
  // Waehrend des Pushs gespeichert: nur den Namen nachziehen, Inhalt bleibt.
  try {
    await contentStore.savePage(pageId, { name: localName }, null);
    return { renamed: true, syncedAt: null };
  } catch (e) {
    logger.warn(`${tag}-Push: Page ${pageId} angelegt, aber Umbenennung fehlgeschlagen: ${e.code || e.message}`);
    return { renamed: false, syncedAt: null };
  }
}

/** `fn` in der Sync-Kette der Verbindung (Anbieter + Buch) ausfuehren — fuer
 *  jeden Job und jede Route, die Seiten oder Links des Buchs schreibt (siehe
 *  oben). Nicht verschachteln: ein `serializedSync` desselben Schluessels
 *  innerhalb von `fn` wartete auf sich selbst. */
function serializedSync(provider, bookId, fn) {
  return _serialized(`${provider.key}:${bookId}`, fn);
}

/** Laeuft gerade etwas in der Sync-Kette dieser Verbindung (oder wartet darin)? */
function syncChainBusy(provider, bookId) {
  return _pushChains.has(`${provider.key}:${bookId}`);
}

function runSyncPushJob(provider, jobId, bookId, userEmail, pageIds, publish = null) {
  return serializedSync(provider, bookId, () => _runSyncPushJob(provider, jobId, bookId, userEmail, pageIds, publish));
}

async function _runSyncPushJob(provider, jobId, bookId, userEmail, pageIds, publish) {
  const logger = makeJobLogger(jobId);
  const P = provider.prefix;
  try {
    provider.requireBook(bookId, userEmail);
    const conn = provider.resolveConn(bookId);
    const signal = abortSignal(jobId);
    const client = provider.client(conn, signal);

    const ids = (pageIds || []).map(x => parseInt(x, 10)).filter(n => Number.isInteger(n) && n > 0);
    if (!ids.length) throw codedError(`${P}_NO_PAGES`);
    if (publish && typeof provider.publish !== 'function') throw codedError(`${P}_PUBLISH_UNSUPPORTED`);

    const state = await provider.preparePush({ conn, client, bookId, signal, logger });
    // Neu hochgeladene Bilder zaehlen (src geaendert = Upload). Verworfene
    // (Format, Groesse, nicht erreichbar) fehlen im Beitrag, ohne dass der Push
    // scheitert — sie zaehlen pro Abschnitt und gehen nach einem gelungenen Push
    // als Toast-Warnung zum User; sonst faellt das Loch erst im Blog auf.
    let imagesUploaded = 0;
    let pageImagesDropped = 0;
    // Fremd gehostete Bilder, die sich nicht hochladen liessen, bleiben verlinkt
    // stehen (`linked`, lib/sync/image-resolver.js) — kein Loch, aber ein Hinweis.
    let pageImagesLinked = 0;
    if (typeof state.resolveImage === 'function') {
      const inner = state.resolveImage;
      state.resolveImage = async (src, opts) => {
        const r = await inner(src, opts);
        if (r && r.src && r.src !== src && !r.cached) imagesUploaded++;
        if (!r || !r.src) pageImagesDropped++;
        if (r && r.linked) pageImagesLinked++;
        return r;
      };
    }
    let imagesDropped = 0;
    const imagesDroppedPages = [];
    let imagesLinked = 0;
    const imagesLinkedPages = [];

    let pushed = 0;
    let createdRemote = 0;
    let conflictSkipped = 0;
    let published = 0;
    const publishFailed = [];
    // Grund eines gescheiterten Veroeffentlichens (Code mit eigenem Text), je
    // Code einmal — HubSpot lehnt z.B. ohne Beitragsbild ab.
    const publishReasons = new Map();
    const errors = [];
    const renamed = [];

    for (let i = 0; i < ids.length; i++) {
      throwIfAborted(jobId);
      const pageId = ids[i];
      updateJob(jobId, {
        statusText: `job.${provider.key}.push.upload`,
        statusParams: { current: i + 1, total: ids.length },
        progress: Math.round((i / ids.length) * 95) + 2,
      });
      // Sync-Punkt dieses Pushs, genommen BEVOR Seite und Titel-Werkstatt
      // gelesen werden. Wer den Abschnitt speichert, waehrend der Push laeuft
      // (Bild-Upload, HTTP), hat einen juengeren Stand als den gepushten — ein
      // Stempel „jetzt" nach dem Push erklaerte diese Aenderung fuer
      // uebertragen, und das Badge zeigte „synchron", obwohl sie nie ankam.
      const pushedAt = new Date().toISOString();
      const pageRow = await contentStore.loadPage(pageId).catch(() => null);
      if (!pageRow) {
        logger.warn(`${provider.logTag}-Push: Page ${pageId} nicht gefunden`);
        errors.push({ pageId, code: 'PAGE_NOT_FOUND' });
        continue;
      }
      if (pageRow.book_id !== bookId) {
        logger.warn(`${provider.logTag}-Push: Page ${pageId} gehoert nicht zu Buch ${bookId}`);
        errors.push({ pageId, code: 'PAGE_WRONG_BOOK' });
        continue;
      }

      // Link erst hier lesen (nicht vor der Schleife): ein vorausgegangener,
      // serialisierter Job kann ihn eben angelegt haben.
      let link = provider.db.getLinkByPage(pageId);
      // Ohne Link: war der Abschnitt mit einem Beitrag verknuepft, der drueben
      // inzwischen wiederhergestellt ist (`reclaimLink`, optional)? Dann den
      // alten Link zurueck statt eines zweiten Beitrags — die Vorab-Pruefung
      // unten sieht die Wiederherstellung als Aenderung drueben (Konflikt).
      // Unklarer Remote-Zustand: lieber diesmal nicht pushen als doppelt anlegen.
      if (!link && typeof provider.reclaimLink === 'function') {
        try {
          link = await provider.reclaimLink({ client, conn, pageId, logger });
        } catch (e) {
          logger.warn(`${provider.logTag}-Push: Page ${pageId} "${pageRow.name}" frueherer ${provider.remoteLabel} nicht pruefbar: ${e.code || e.message}`);
          errors.push({ pageId, code: e.code || `${P}_PUSH_FAILED` });
          continue;
        }
      }
      const seen = {};
      if (link) {
        const blocked = await precheck(provider, {
          client, link, pageId, pageName: pageRow.name, pageHtml: pageRow.html || pageRow.body_html || '', bookId, logger, seen,
        });
        if (blocked) {
          if (blocked.code === `${P}_CONFLICT`) conflictSkipped++;
          errors.push({ pageId, ...blocked });
          continue;
        }
      }

      // Create: der Datums-Praefix `YYYY-MM-DD:` ist app-intern und bekommt das
      // Datum von heute (leerer Rest → nur das Datum).
      let localName = pageRow.name || '';
      if (!link) {
        const { rest } = splitDatePrefix(pageRow.name);
        localName = rest ? `${localIsoDate()}: ${rest}` : localIsoDate();
      }

      // Vorbau UND Remote-Write in einem try: ein Fehler im Verzeichnis, im
      // Zitat-Aufloesen oder im Serializer trifft nur diesen Abschnitt — sonst
      // brach er den ganzen Job ab, auch nach schon gepushten Abschnitten.
      try {
        // Quellen: Einheit ist die SEITE — ein Post ist genau eine Seite, die
        // Nummern des numerischen Stils folgen den Fundstellen dieses Posts ab 1.
        // `resolveCitesInHtml` setzt den Kurzbeleg frisch (der gespeicherte Text
        // ist nur ein Cache) und laeuft vor dem Serializer des Anbieters.
        const bib = await buildBibliography({ bookId, pageIds: [pageId], userEmail });
        const appHtml = await resolveCitesInHtml(pageRow.html || pageRow.body_html || '<p></p>', bib);
        // Titel-Werkstatt (lib/blog-title.js): Titel gewinnt, sonst Seitenname
        // ohne Datums-Praefix. Teaser nur, wenn gesetzt — ein leeres Feld
        // ueberschreibt drueben nichts.
        const hl = getHeadline(pageId);
        const title = outgoingTitle(pageRow.name, hl) || String(pageRow.name || `Page ${pageId}`).trim();
        const teaser = String(hl?.teaser || '').trim();
        // Blog-Daten (Beitragsbild, Tags, SEO-Titel, Meta-Description, Slug):
        // leeres Feld = drueben bleibt, was dort steht.
        const meta = getBlogMeta(pageId);
        const metaDescription = String(meta?.metaDescription || '').trim() || teaser;
        if (publish && provider.publishNeedsTeaser && !metaDescription) {
          logger.info(`${provider.logTag}-Push: Page ${pageId} "${pageRow.name}" ohne Teaser, Veroeffentlichen abgewiesen`);
          errors.push({ pageId, code: `${P}_PUBLISH_NEEDS_TEASER` });
          continue;
        }
        // Bildplatzhalter sind ein Arbeitsauftrag fuer den Entwurf, nie live.
        if (imgPlaceholderBlocksPublish({ publish, html: appHtml })) {
          logger.info(`${provider.logTag}-Push: Page ${pageId} "${pageRow.name}" mit Bildplatzhalter, Veroeffentlichen abgewiesen`);
          errors.push({ pageId, code: `${P}_PUBLISH_IMG_PLACEHOLDER` });
          continue;
        }
        pageImagesDropped = 0;
        pageImagesLinked = 0;
        const body = await provider.render({ appHtml: labelImgPlaceholders(appHtml, getBookLocale(bookId)), bib, hl, state });

        if (link && await changedSincePrecheck(provider, { client, link, stamp: seen.stamp })) {
          provider.db.setConflictState(pageId, 'detected');
          logger.info(`${provider.logTag}-Push: Page ${pageId} "${pageRow.name}" — ${provider.remoteLabel} ${provider.remoteId(link)} waehrend des Pushs drueben geaendert, Konflikt gesetzt`);
          conflictSkipped++;
          errors.push({ pageId, code: `${P}_CONFLICT` });
          continue;
        }
        // Slug beim Anlegen aus den Blog-Daten, sonst aus dem Titel. Danach nur,
        // wenn die Blog-Daten einen tragen (der User hat ihn bewusst gesetzt
        // oder er kam beim Import vom Beitrag) — nie neu aus einem geaenderten
        // Titel, das braeche jeden Link auf den Beitrag.
        const slug = (meta?.slug || '') || (link ? undefined : (slugify(title) || undefined));
        // Beitragsbild hochladen, Tags aufloesen. Ein Fehler hier (Tag nicht
        // anlegbar) trifft nur diesen Abschnitt.
        const prepared = typeof provider.prepareMeta === 'function'
          ? await provider.prepareMeta({ client, conn, state, meta, logger })
          : null;
        const args = { client, conn, link, state, title, body, teaser, metaDescription, slug, meta, prepared };
        // Vor einem Create: liegt drueben schon ein passender, unverknuepfter
        // Entwurf (Antwort eines frueheren Creates verloren, Link mit dem
        // Trennen weg)? Dann den aktualisieren statt einen zweiten anzulegen.
        let remote;
        const existing = !link && typeof provider.findExistingRemote === 'function'
          ? await provider.findExistingRemote({ client, conn, title, slug, logger })
          : null;
        // Link-Form des Ziels: bestehender Link oder der gefundene Beitrag.
        const target = link || (existing ? provider.linkFromRemote(existing) : null);
        if (existing) {
          const blocked = await _claimExisting(provider, {
            existing, conn, pageId, pageRow, appHtml, hl, bookId, userEmail, logger,
          });
          if (blocked) {
            if (blocked.code === `${P}_CONFLICT`) conflictSkipped++;
            errors.push({ pageId, ...blocked });
            continue;
          }
          remote = await provider.update({ ...args, link: target, current: existing });
          logger.info(`${provider.logTag}-Push: Page ${pageId} -> bestehender ${provider.remoteLabel} ${existing.id} wiederverwendet statt neu angelegt`);
        } else {
          remote = link ? await provider.update({ ...args, current: seen.remote }) : await provider.create(args);
        }
        provider.linkAfterPush({ pageId, conn, remote, link: target, pushedAt, teaser });
        if (pageImagesDropped) {
          imagesDropped += pageImagesDropped;
          imagesDroppedPages.push(title);
          logger.warn(`${provider.logTag}-Push: Page ${pageId} "${pageRow.name}" ohne ${pageImagesDropped} Bild(er) gepusht`);
        }
        if (pageImagesLinked) {
          imagesLinked += pageImagesLinked;
          imagesLinkedPages.push(title);
          logger.warn(`${provider.logTag}-Push: Page ${pageId} "${pageRow.name}" mit ${pageImagesLinked} verlinktem Bild(ern) gepusht (nicht hochladbar)`);
        }
        if (!link && localName !== pageRow.name) {
          const r = await _renameAfterCreate({ pageId, pageRow, localName, logger, tag: provider.logTag });
          if (r.renamed) renamed.push({ pageId, name: localName });
          // Die eigene Umbenennung ist kein lokaler Edit: ihr Stempel wird der
          // Sync-Punkt — aber nur, wenn dazwischen niemand gespeichert hat.
          if (r.syncedAt) provider.linkAfterPush({ pageId, conn, remote, link: target, pushedAt: r.syncedAt, teaser });
        }
        // Veroeffentlichen erst nach dem letzten linkAfterPush: der setzte den
        // Status sonst auf den des eben geschriebenen Entwurfs zurueck.
        if (publish) {
          try {
            await provider.publish({ client, conn, pageId, remote, publish });
            published++;
            logger.info(`${provider.logTag}-Push: Page ${pageId} "${pageRow.name}" ${publish.mode === 'schedule' ? `geplant auf ${publish.at}` : 'veroeffentlicht'}`);
          } catch (e) {
            logger.warn(`${provider.logTag}-Push: Page ${pageId} "${pageRow.name}" gepusht, Veroeffentlichen fehlgeschlagen: ${e.code || e.message}`);
            publishFailed.push(title);
            const reason = e?.code ? errorI18n(provider, e.code, null) : null;
            if (reason && !publishReasons.has(e.code)) publishReasons.set(e.code, reason);
          }
        }
        if (link) {
          logger.info(`${provider.logTag}-Push: Page ${pageId} "${pageRow.name}" -> ${provider.remoteLabel} ${remote?.id || provider.remoteId(link)} aktualisiert`);
          pushed++;
        } else {
          logger.info(`${provider.logTag}-Push: Page ${pageId} "${localName}" -> ${provider.remoteLabel} ${remote?.id} neu angelegt`);
          createdRemote++;
        }
      } catch (e) {
        if (link && isRemoteGoneError(provider, e)) {
          provider.db.deleteLink(pageId);
          logger.info(`${provider.logTag}-Push: Page ${pageId} "${pageRow.name}" -> ${provider.remoteLabel} ${provider.remoteId(link)} weg (404), Link entfernt`);
          errors.push({ pageId, code: `${P}_REMOTE_GONE` });
        } else {
          logger.warn(`${provider.logTag}-Push: Page ${pageId} "${pageRow.name}" Fehler ${e.code || e.message}`);
          errors.push({ pageId, code: e.code || `${P}_PUSH_FAILED`, ...(e.location ? { location: e.location } : {}) });
        }
      }
    }

    // „Letzter Push" in den Einstellungen: nur, wenn auch etwas ankam.
    if (pushed + createdRemote > 0) provider.touchPush(conn);
    logger.info(`${provider.logTag}-Push: ${pushed} aktualisiert, ${createdRemote} neu, ${conflictSkipped} Konflikt, ${imagesUploaded} Bilder hochgeladen, ${imagesDropped} verworfen, ${imagesLinked} verlinkt, ${errors.length} Fehler.`);
    if (errors.length && pushed + createdRemote === 0) {
      const first = errors[0];
      // Weiterleitung mit bekanntem Ziel: der Toast nennt die vermutlich
      // richtige Blog-URL (`<key>.error.<CODE>_TO`).
      if (first.location && first.code === `${P}_REDIRECT`) throw i18nError(`${pushErrorKey(provider, first.code)}_TO`, { location: first.location });
      const { key, params } = pushErrorI18n(provider, first.code);
      const allParams = { ...(params || {}), ...(first.blocks ? { blocks: first.blocks.join(', ') } : {}) };
      throw i18nError(key, Object.keys(allParams).length ? allParams : null);
    }
    const toastWarnings = imagesDropped
      ? [{ key: 'sync.push.imagesDropped', n: imagesDropped, params: { pages: imagesDroppedPages.join(', ') } }]
      : [];
    if (imagesLinked) toastWarnings.push({ key: 'sync.push.imagesLinked', n: imagesLinked, params: { pages: imagesLinkedPages.join(', ') } });
    if (publishFailed.length) toastWarnings.push({ key: 'sync.publish.failed', params: { pages: publishFailed.join(', ') } });
    for (const { key, params } of publishReasons.values()) toastWarnings.push(params ? { key, params } : { key });
    completeJob(jobId, {
      pushed, createdRemote, conflictSkipped, published, imagesUploaded, imagesDropped, imagesLinked, errors, renamed, toastWarnings,
    }, null,
      `${pushed + createdRemote} gepusht / ${published} veroeffentlicht / ${errors.length} Fehler`);
  } catch (e) {
    if (e.name !== 'AbortError') makeJobLogger(jobId).error(`${provider.logTag}-Push-Fehler: ${e.code || e.message}`);
    failSyncJob(provider, jobId, e, `${P}_PUSH_FAILED`);
  }
}

module.exports = {
  runSyncPushJob, serializedSync, syncChainBusy, failSyncJob, abortSignal, throwIfAborted,
  pushErrorKey, errorKey, errorI18n, isRemoteGoneError,
};
