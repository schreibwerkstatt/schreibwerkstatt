'use strict';
// HubSpot REST-API-Wrapper. PAT-Auth (Bearer-Token), Endpoints:
//   GET   /account-info/v3/details          → Token-Test (Portal-Info, portalId)
//   GET   /cms/v3/blogs/authors             → Autorenliste (paged via `after`)
//   GET   /cms/v3/blog-settings/settings    → Blog-Liste (Content-Groups, paged via `after`)
//   GET   /cms/v3/blogs/posts               → Post-Liste (Filter contentGroupId/blogAuthorId/state)
//   GET   /cms/v3/blogs/posts/{id}          → Post (Abgleich)
//   GET   /cms/v3/blogs/posts/{id}/draft    → Draft-Buffer (Push-Vorab-Pruefung, Konflikt-Diff)
//   POST  /cms/v3/blogs/posts               → Post anlegen (Draft)
//   PATCH /cms/v3/blogs/posts/{id}/draft    → Draft-Buffer eines bestehenden Posts updaten
//                                             (Live-Version bleibt, bis der User in HubSpot
//                                             den Buffer publiziert)
//   POST  /cms/v3/blogs/posts/{id}/draft/push-live → Draft-Buffer in den Post uebernehmen (204);
//                                             veroeffentlicht nur einen schon live gewesenen Post
//   PATCH /cms/v3/blogs/posts/{id}          → `state: 'PUBLISHED'`: nie veroeffentlichten Entwurf
//                                             live schalten
//   POST  /cms/v3/blogs/posts/schedule      → Veroeffentlichung planen ({ id, publishDate }, 204)
//   PATCH /cms/v3/blogs/posts/{id}          → `state: 'DRAFT'`: veroeffentlichten Post zurueckziehen
//                                             (nicht dokumentiert — der Adapter liest danach nach),
//                                             `archivedInDashboard: true`: im Dashboard archivieren
//   GET   /cms/v3/blogs/tags                → Tags des Portals (paged via `after`)
//   POST  /cms/v3/blogs/tags                → Tag anlegen ({ name })
//   GET   /analytics/v2/reports/blog-posts/total → Aufrufe je Post (start/end YYYYMMDD, offset)
//   POST  /files/v3/files                   → Bild in den File-Manager laden (Push)
//   GET   /files/v3/files/{id}              → Datei noch da? (Bild-Cache beim Abgleich)
//
// Retry, Fehler-Codes und Byte-Deckel: lib/sync/request.js (Praefix HUBSPOT,
// 401 → HUBSPOT_AUTH_FAILED, 403 → HUBSPOT_FORBIDDEN). Jeder Request hat einen
// Zeitdeckel (fetchWithTimeout) — der Host ist fest verdrahtet, kein SSRF-Guard.
//
// Rate-Limit: clientseitiges Token-Bucket (100 req / 10 s) je Token — ein PAT
// gehoert zu einem Portal, parallele Clients desselben Tokens teilen sich
// dessen Quota, verschiedene Portale bremsen sich nicht gegenseitig. Nach einem
// 429 ohne `Retry-After` wartet der Retry ein ganzes Fenster: das Limit rollt
// ueber 10 s, und andere Integrationen desselben Portals zaehlen mit.

const crypto = require('crypto');
const { fetchWithTimeout, sleep } = require('./http-util');
const { requestWithRetry, readJson, codedError, isNotFound } = require('./sync/request');

const HUBSPOT_BASE = 'https://api.hubapi.com';
const MAX_RETRIES = 3;
const REQUEST_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 120_000;
const RATE_LIMIT_PER_WINDOW = 100;
const RATE_LIMIT_WINDOW_MS = 10_000;
// Ordner im HubSpot-File-Manager, in den der Push Bilder laedt.
const UPLOAD_FOLDER = '/schreibwerkstatt';

// Unbenutzte Buckets fallen beim naechsten Zugriff weg (kein Timer): ein
// Bucket haelt nur das laufende 10-s-Fenster, nach 10 min ohne Request ist er
// wertlos. Schluessel ist sha256(Token) — das Klartext-Token liegt nicht in
// einer langlebigen Map (Heap-Dump, Debugger).
const BUCKET_IDLE_MS = 10 * 60_000;
const _buckets = new Map(); // sha256(Token) → { tokens, resetAt, usedAt }

function _bucket(token) {
  const key = crypto.createHash('sha256').update(String(token)).digest('hex');
  const now = Date.now();
  for (const [k, v] of _buckets) {
    if (k !== key && now - v.usedAt > BUCKET_IDLE_MS) _buckets.delete(k);
  }
  let b = _buckets.get(key);
  if (!b) {
    b = { tokens: RATE_LIMIT_PER_WINDOW, resetAt: now + RATE_LIMIT_WINDOW_MS, usedAt: now };
    _buckets.set(key, b);
  }
  b.usedAt = now;
  return b;
}

/** Einen Request-Platz des Tokens nehmen; wartet bis zum naechsten Fenster.
 *  Ein Abbruch (`signal`) beendet das Warten sofort. */
async function _acquireToken(key, signal = null) {
  const b = _bucket(key);
  for (;;) {
    if (signal?.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError');
    const now = Date.now();
    if (now >= b.resetAt) {
      b.tokens = RATE_LIMIT_PER_WINDOW;
      b.resetAt = now + RATE_LIMIT_WINDOW_MS;
    }
    if (b.tokens > 0) {
      b.tokens--;
      return;
    }
    await (signal
      ? sleep(Math.max(10, b.resetAt - Date.now()), signal)
      : new Promise(r => setTimeout(r, Math.max(10, b.resetAt - Date.now()))));
  }
}

async function _request(client, path, opts = {}) {
  const { method = 'GET', body, form, query, idempotent = method !== 'POST', timeoutMs = REQUEST_TIMEOUT_MS } = opts;
  const url = new URL(HUBSPOT_BASE + path);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null || v === '') continue;
      url.searchParams.set(k, String(v));
    }
  }
  const headers = {
    'Authorization': `Bearer ${client.token}`,
    'Accept': 'application/json',
    'User-Agent': 'schreibwerkstatt-hubspot-sync',
  };
  // Multipart (Datei-Upload): Boundary setzt fetch selbst.
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  return requestWithRetry(() => fetchWithTimeout(url.toString(), {
    method,
    headers,
    body: form || (body !== undefined ? JSON.stringify(body) : undefined),
    signal: client.signal || undefined,
  }, timeoutMs, { fetchImpl: client.fetch }), {
    prefix: 'HUBSPOT',
    signal: client.signal,
    idempotent,
    maxRetries: MAX_RETRIES,
    statusCodes: { 401: 'AUTH_FAILED', 403: 'FORBIDDEN' },
    beforeAttempt: () => _acquireToken(client.token, client.signal),
    rateLimitFallbackMs: RATE_LIMIT_WINDOW_MS,
  });
}

const _json = (res) => readJson(res, { prefix: 'HUBSPOT' });

async function* _paged(client, path, query = {}, limit = 100) {
  let after;
  for (;;) {
    const res = await _request(client, path, { query: { ...query, limit, after } });
    const data = await _json(res);
    for (const r of (Array.isArray(data?.results) ? data.results : [])) yield r;
    after = data?.paging?.next?.after;
    if (!after) return;
  }
}

async function _collect(gen) {
  const all = [];
  for await (const x of gen) all.push(x);
  return all;
}

/** Beitrag drueben wirklich weg? Nur der Entwurfs-Endpunkt (`…/posts/{id}/draft`)
 *  sagt es: 404 mit `"errorType":"NOT_FOUND"`. `GET …/posts/{id}` antwortet auf
 *  einen fehlenden Beitrag mit einer LEEREN 404 — genau wie auf einen falschen
 *  Pfad oder einen Proxy davor (gemessen 2026-12). Eine leere 404 ist darum
 *  kein Beleg; sonst verloere der Abgleich bei einem API-Umbau alle Links und
 *  der naechste Push legte jeden Beitrag doppelt an. */
function isHubspotGone(err) {
  if (!isNotFound(err)) return false;
  return /"errorType"\s*:\s*"NOT_FOUND"/.test(String(err?.body || ''));
}

function createHubspotClient({ token, fetch: fetchImpl, signal } = {}) {
  if (!token || typeof token !== 'string') throw codedError('HUBSPOT_TOKEN_REQUIRED');
  const client = {
    token,
    fetch: fetchImpl || null,
    signal: signal || null,
  };
  const enc = (id) => encodeURIComponent(String(id));

  return {
    async me() {
      return _json(await _request(client, '/account-info/v3/details'));
    },
    async listAuthors() {
      return _collect(_paged(client, '/cms/v3/blogs/authors'));
    },
    async listBlogs() {
      return _collect(_paged(client, '/cms/v3/blog-settings/settings'));
    },
    // Filter-Syntax der v3-API: Property ohne Operator-Suffix = Gleichheit.
    iteratePosts({ authorId, blogId, state = 'PUBLISHED', limit = 100 } = {}) {
      return _paged(client, '/cms/v3/blogs/posts',
        { blogAuthorId: authorId, contentGroupId: blogId, state }, limit);
    },
    /** Posts eines Blogs mit genau diesem Titel (`name`). Der Filter geht als
     *  Gleichheits-Parameter mit; da HubSpot unbekannte Filter still ignoriert,
     *  wird zusaetzlich lokal verglichen und nach `maxPages` Seiten abgebrochen. */
    async findPostsByName({ blogId, name, state, maxPages = 20 } = {}) {
      const want = String(name || '').trim();
      if (!want) return [];
      const out = [];
      let pages = 0;
      let after;
      for (;;) {
        const res = await _request(client, '/cms/v3/blogs/posts', {
          query: { contentGroupId: blogId, name: want, state, archived: false, limit: 100, after },
        });
        const data = await _json(res);
        for (const p of (Array.isArray(data?.results) ? data.results : [])) {
          if (String(p?.name || '').trim() !== want) continue;
          if (blogId && p.contentGroupId != null && String(p.contentGroupId) !== String(blogId)) continue;
          if (state && postStatus(p).state && postStatus(p).state !== state) continue;
          if (p.archived || p.archivedAt) continue;
          out.push(p);
        }
        after = data?.paging?.next?.after;
        if (!after || ++pages >= maxPages) return out;
      }
    },
    async getPost(postId) {
      return _json(await _request(client, `/cms/v3/blogs/posts/${enc(postId)}`));
    },
    async getPostDraft(postId) {
      return _json(await _request(client, `/cms/v3/blogs/posts/${enc(postId)}/draft`));
    },
    async createPost(payload) {
      return _json(await _request(client, '/cms/v3/blogs/posts', { method: 'POST', body: payload }));
    },
    async updatePostDraft(postId, payload) {
      return _json(await _request(client, `/cms/v3/blogs/posts/${enc(postId)}/draft`, {
        method: 'PATCH',
        body: payload,
      }));
    },
    /** Draft-Buffer in den Post uebernehmen. Bei einem schon veroeffentlichten
     *  Post ist das „live schalten"; ein nie veroeffentlichter Entwurf bleibt
     *  dabei Entwurf (dafuer `setPostState`). */
    async publishDraft(postId) {
      return _json(await _request(client, `/cms/v3/blogs/posts/${enc(postId)}/draft/push-live`, {
        method: 'POST', idempotent: true,
      }));
    },
    /** Status des Posts selbst setzen (`PUBLISHED` veroeffentlicht einen nie
     *  live gewesenen Entwurf). Nicht idempotent markiert: ein zweiter Versuch
     *  nach einem Timeout schadet nicht, aber HubSpot validiert dabei neu. */
    async setPostState(postId, state) {
      return _json(await _request(client, `/cms/v3/blogs/posts/${enc(postId)}`, {
        method: 'PATCH', body: { state },
      }));
    },
    /** Veroeffentlichung planen; `publishDate` als ISO-8601 oder Date. */
    async schedule(postId, publishDate) {
      const d = publishDate instanceof Date ? publishDate : new Date(publishDate);
      if (!postId || Number.isNaN(d.getTime())) throw codedError('HUBSPOT_SCHEDULE_INVALID');
      return _json(await _request(client, '/cms/v3/blogs/posts/schedule', {
        method: 'POST', idempotent: true, body: { id: String(postId), publishDate: d.toISOString() },
      }));
    },
    /** Post-Felder setzen (Zurueckziehen, Archivieren). Wie setPostState. */
    async patchPost(postId, fields) {
      return _json(await _request(client, `/cms/v3/blogs/posts/${enc(postId)}`, {
        method: 'PATCH', body: fields,
      }));
    },
    async listTags() {
      return _collect(_paged(client, '/cms/v3/blogs/tags'));
    },
    /** Tag anlegen; HubSpot vergibt die ID. Ohne Retry (POST): ein doppelt
     *  angelegter Tag faellt beim naechsten listTags als Dublette auf, die
     *  Namensaufloesung nimmt dann die erste. */
    async createTag(name) {
      return _json(await _request(client, '/cms/v3/blogs/tags', { method: 'POST', body: { name: String(name) } }));
    },
    /** Aufrufe je Blog-Post (Reporting v2, Zeitraum `total`). Liefert
     *  `[{ id, views }]` — `breakdown` ist die Post-ID. Blaettert ueber
     *  `offset`, hoechstens `maxPages` Seiten. 403 = Token ohne Analytics-Scope. */
    async blogPostViews({ start, end, maxPages = 20 } = {}) {
      const out = [];
      let offset = 0;
      for (let page = 0; page < maxPages; page++) {
        const data = await _json(await _request(client, '/analytics/v2/reports/blog-posts/total', {
          query: { start, end, limit: 300, offset },
        }));
        const rows = Array.isArray(data?.breakdowns) ? data.breakdowns : [];
        for (const r of rows) {
          const id = String(r?.breakdown ?? '').trim();
          const views = Number(r?.rawViews ?? r?.pageviews ?? r?.views);
          if (id && Number.isFinite(views)) out.push({ id, views });
        }
        const total = Number(data?.total);
        offset = Number.isFinite(Number(data?.offset)) && Number(data.offset) > offset ? Number(data.offset) : offset + rows.length;
        if (!rows.length || (Number.isFinite(total) && offset >= total)) break;
      }
      return out;
    },
    /** Datei im File-Manager (Bild-Cache-Pruefung beim Abgleich); 404 → wirft
     *  mit `HUBSPOT_HTTP_404`. */
    async getFile(fileId) {
      return _json(await _request(client, `/files/v3/files/${enc(fileId)}`));
    },
    // Bild in den File-Manager. Rueckgabe enthaelt `id` + `url` (oeffentlich,
    // nicht indexiert — die Bilder gehoeren zum Post, nicht in die Suche).
    async uploadFile({ data, filename, mimeType } = {}) {
      if (!Buffer.isBuffer(data) || !data.length) throw codedError('HUBSPOT_INVALID_MEDIA');
      const form = new FormData();
      form.append('file', new Blob([data], { type: mimeType || 'application/octet-stream' }), filename || 'upload.bin');
      form.append('fileName', filename || 'upload.bin');
      form.append('folderPath', UPLOAD_FOLDER);
      form.append('options', JSON.stringify({ access: 'PUBLIC_NOT_INDEXABLE', overwrite: false, duplicateValidationStrategy: 'RETURN_EXISTING', duplicateValidationScope: 'EXACT_FOLDER' }));
      return _json(await _request(client, '/files/v3/files', {
        method: 'POST', form, timeoutMs: UPLOAD_TIMEOUT_MS,
      }));
    },
  };
}

function _resetRateLimitForTests() {
  _buckets.clear();
}
function _bucketKeysForTests() {
  return [..._buckets.keys()];
}

/** Zeitstempel der letzten Aenderung eines Post-/Draft-Objekts (v3 liefert
 *  `updated`, neuere Versionen `updatedAt`). */
function postUpdatedAt(post) {
  return String(post?.updated || post?.updatedAt || '');
}

/** Status-Felder eines Post-/Draft-Objekts: `state` (DRAFT | PUBLISHED |
 *  SCHEDULED …; v3 liefert je nach Endpunkt `state` oder `currentState`),
 *  `currentState` (wie HubSpot ihn meldet), `publishDate`, `url` (Live-Adresse;
 *  bei Drafts die kuenftige). Fehlendes → null. */
function postStatus(post) {
  const str = (v) => (v == null || v === '' ? null : String(v));
  return {
    state: str(post?.state || post?.currentState),
    currentState: str(post?.currentState || post?.state),
    publishDate: str(post?.publishDate),
    url: str(post?.url || post?.absoluteUrl),
  };
}

module.exports = {
  createHubspotClient,
  postUpdatedAt,
  postStatus,
  isHubspotGone,
  HUBSPOT_BASE,
  _resetRateLimitForTests,
  _bucketKeysForTests,
  BUCKET_IDLE_MS,
  _acquireToken, // Unit-Test
  RATE_LIMIT_PER_WINDOW,
  RATE_LIMIT_WINDOW_MS,
};
