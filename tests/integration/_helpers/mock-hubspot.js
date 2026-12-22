'use strict';
// Mock-HubSpot fuer Integration-Tests. Intercept-Fetch fuer HUBSPOT_BASE,
// gesteuerte Posts/Authors/Blogs/Drafts. Stellt sich als globalThis.fetch in den
// Weg und filtert nur HubSpot-URLs; alle anderen Requests gehen durch.
//
// Jeder Post hat einen Draft-Buffer (`state.drafts[id]`) mit eigenem
// `updated`-Stempel — genau den liest die Push-Vorab-Pruefung. Helfer:
//   editDraft(id)   Draft drueben aendern (Stempel springt vor)
//   deletePost(id)  Post drueben loeschen (GET/PATCH → 404)
//   state.routeGone Pfad weg (Proxy, API-Umbau): jede Beitrags-Anfrage → leere 404
// 404-Formen wie gemessen (2026-12): GET …/posts/{id} und …/files/{id} antworten
// mit LEEREM Body, der Entwurfs-Endpunkt mit `"errorType":"NOT_FOUND"`.
//   publish(id)     Post drueben publizieren (state + url)
// Push-Dialog, Semantik wie dokumentiert: POST …/draft/push-live uebernimmt den
// Buffer in den Post, veroeffentlicht aber nur einen schon live gewesenen Post;
// ein nie veroeffentlichter Entwurf geht per PATCH …/posts/{id} mit
// `state: 'PUBLISHED'` live. Was live ging, landet in `state.published` (Weg in
// `state.publishedVia`), Planen in `state.scheduled`. `rejectPublish` (Text)
// laesst PATCH state=PUBLISHED mit 400 scheitern (fehlendes Beitragsbild …),
// `ignorePublish` laesst ihn still DRAFT, `failGetAfterPublish` laesst GET
// …/posts/{id} nach einem Veroeffentlichen scheitern (Nachlesen unmoeglich); `onBeforeDraftPatch(id)` laeuft
// direkt vor einem PATCH (Race-Tests: drueben aendert jemand waehrend des Pushs).
// PATCH state=DRAFT zieht einen Live-Post zurueck (`ignoreUnpublish`: bleibt
// live), `archivedInDashboard` wird am Post gesetzt. Tags: GET/POST
// /cms/v3/blogs/tags (`state.tags`). Aufrufe: GET
// /analytics/v2/reports/blog-posts/total liefert `state.views` ({ postId: n }),
// `state.statsForbidden` antwortet 403.

const { HUBSPOT_BASE, _resetRateLimitForTests } = require('../../../lib/hubspot-client');

function makeMock() {
  // Jeder Mock startet mit leerem Rate-Limit: alle Tests teilen das Token
  // `pat-x`, und 100 Requests je 10 s liessen spaetere Tests sonst warten.
  _resetRateLimitForTests();
  let clock = Date.parse('2026-01-01T00:00:00.000Z');
  const tick = () => new Date(clock += 1000).toISOString();

  const state = {
    me: { portalId: 4242, accountType: 'STANDARD' },
    authors: [
      { id: '111', fullName: 'Autor Eins', email: 'a1@example.com' },
      { id: '222', fullName: 'Autor Zwei', email: null },
    ],
    blogs: [
      { id: '555', name: 'Mein Blog' },
    ],
    posts: [],          // GET /cms/v3/blogs/posts liefert das hier (Import)
    created: [],        // POST /cms/v3/blogs/posts schiebt rein
    updated: [],        // PATCH /cms/v3/blogs/posts/{id}/draft schiebt rein
    drafts: {},         // id → Draft-Buffer
    deleted: new Set(),
    files: [],          // POST /files/v3/files
    calls: [],
    published: [],      // live gegangen (push-live auf Live-Post, PATCH state=PUBLISHED)
    publishedVia: [],   // { id, via: 'push-live' | 'patch' }
    rejectPublish: null,
    ignorePublish: false,
    failGetAfterPublish: false,
    scheduled: [],      // POST /cms/v3/blogs/posts/schedule
    failOnCreate: false,
    routeGone: false,
    onBeforeDraftPatch: null,
    ignoreUnpublish: false,
    tags: [],           // { id, name }
    views: {},          // postId → Aufrufe
    statsForbidden: false,
  };

  const findPost = (id) => state.created.find(p => p.id === id) || state.posts.find(p => p.id === id);

  const original = globalThis.fetch;
  globalThis.fetch = async function (url, opts = {}) {
    const u = typeof url === 'string' ? url : url.toString();
    if (!u.startsWith(HUBSPOT_BASE)) return original(url, opts);
    const path = u.slice(HUBSPOT_BASE.length).split('?')[0];
    const method = (opts.method || 'GET').toUpperCase();
    state.calls.push({ method, path, url: u });
    if (state.routeGone && path.startsWith('/cms/v3/blogs/posts/')) return emptyNotFound();

    if (path === '/account-info/v3/details' && method === 'GET') {
      return jsonResponse(state.me);
    }
    if (path === '/cms/v3/blogs/authors' && method === 'GET') {
      return jsonResponse({ results: state.authors, paging: {} });
    }
    if (path === '/cms/v3/blog-settings/settings' && method === 'GET') {
      return jsonResponse({ results: state.blogs, total: state.blogs.length, paging: {} });
    }
    if (path === '/cms/v3/blogs/posts' && method === 'GET') {
      return jsonResponse({ results: state.posts, paging: {} });
    }
    if (path === '/cms/v3/blogs/posts' && method === 'POST') {
      if (state.failOnCreate) return new Response('boom', { status: 500 });
      const body = JSON.parse(opts.body || '{}');
      const id = String(900000 + state.created.length + 1);
      const now = tick();
      const created = { id, ...body, created: now, updated: now };
      state.created.push(created);
      state.drafts[id] = { ...created };
      return jsonResponse(created);
    }
    if (path === '/cms/v3/blogs/tags' && method === 'GET') {
      return jsonResponse({ results: state.tags, paging: {} });
    }
    if (path === '/cms/v3/blogs/tags' && method === 'POST') {
      const body = JSON.parse(opts.body || '{}');
      const tag = { id: String(3000 + state.tags.length + 1), name: body.name };
      state.tags.push(tag);
      return jsonResponse(tag, 201);
    }
    if (path === '/analytics/v2/reports/blog-posts/total' && method === 'GET') {
      if (state.statsForbidden) return jsonResponse({ status: 'error', category: 'MISSING_SCOPES' }, 403);
      const breakdowns = Object.entries(state.views).map(([id, n]) => ({ breakdown: id, rawViews: n }));
      return jsonResponse({ breakdowns, total: breakdowns.length, offset: breakdowns.length });
    }
    if (path === '/files/v3/files' && method === 'POST') {
      const id = String(7000 + state.files.length + 1);
      const name = opts.body?.get?.('fileName') || 'upload.bin';
      state.files.push({ id, name, folderPath: opts.body?.get?.('folderPath') });
      return jsonResponse({ id, url: `https://f.hubspotusercontent-eu1.net/hubfs/4242/${name}` });
    }
    const fileMatch = path.match(/^\/files\/v3\/files\/([^/]+)$/);
    if (fileMatch && method === 'GET') {
      const f = state.files.find(x => x.id === decodeURIComponent(fileMatch[1]));
      return f ? jsonResponse(f) : emptyNotFound();
    }
    const liveMatch = path.match(/^\/cms\/v3\/blogs\/posts\/([^/]+)\/draft\/push-live$/);
    if (liveMatch && method === 'POST') {
      const id = decodeURIComponent(liveMatch[1]);
      const p = findPost(id);
      if (!p) return new Response('not found', { status: 404 });
      // Live schalten ist ein Schreibvorgang: HubSpot setzt `updated` neu,
      // auch am Entwurf (der jetzt dem Live-Stand entspricht).
      const at = tick();
      const wasLive = p.state === 'PUBLISHED';
      // Nie veroeffentlicht: der Buffer wandert in den Post, der bleibt Entwurf.
      Object.assign(p, state.drafts[id] || {}, { state: p.state, updated: at });
      state.drafts[id] = { ...(state.drafts[id] || p), state: p.state, updated: at };
      if (wasLive) {
        p.url = `https://blog.example.com/p/${id}`;
        state.published.push(id);
        state.publishedVia.push({ id, via: 'push-live' });
      }
      return new Response(null, { status: 204 });
    }
    if (path === '/cms/v3/blogs/posts/schedule' && method === 'POST') {
      const body = JSON.parse(opts.body || '{}');
      const p = findPost(String(body.id));
      if (!p) return new Response('not found', { status: 404 });
      const at = tick();
      Object.assign(p, { state: 'SCHEDULED', publishDate: body.publishDate, updated: at });
      state.drafts[String(body.id)] = { ...(state.drafts[String(body.id)] || p), state: 'SCHEDULED', publishDate: body.publishDate, updated: at };
      state.scheduled.push({ id: String(body.id), publishDate: body.publishDate });
      return new Response(null, { status: 204 });
    }
    const draftMatch = path.match(/^\/cms\/v3\/blogs\/posts\/([^/]+)\/draft$/);
    if (draftMatch) {
      const id = decodeURIComponent(draftMatch[1]);
      if (state.deleted.has(id) || !findPost(id)) return modelNotFound(id);
      if (method === 'GET') return jsonResponse(state.drafts[id] || findPost(id));
      if (method === 'PATCH') {
        if (state.onBeforeDraftPatch) state.onBeforeDraftPatch(id);
        const body = JSON.parse(opts.body || '{}');
        const updated = { ...(state.drafts[id] || findPost(id)), ...body, id, updated: tick() };
        state.drafts[id] = updated;
        state.updated.push(updated);
        return jsonResponse(updated);
      }
    }
    const getMatch = path.match(/^\/cms\/v3\/blogs\/posts\/([^/]+)$/);
    if (getMatch && method === 'PATCH') {
      const id = decodeURIComponent(getMatch[1]);
      const p = findPost(id);
      if (!p || state.deleted.has(id)) return modelNotFound(id);
      const body = JSON.parse(opts.body || '{}');
      if (body.state === 'PUBLISHED' && state.rejectPublish) {
        return jsonResponse({ status: 'error', category: 'VALIDATION_ERROR', message: state.rejectPublish }, 400);
      }
      const at = tick();
      const { state: wanted, ...rest } = body;
      Object.assign(p, rest, { updated: at });
      if (wanted === 'DRAFT' && !state.ignoreUnpublish) p.state = 'DRAFT';
      if (wanted === 'PUBLISHED' && !state.ignorePublish) {
        Object.assign(p, { state: 'PUBLISHED', url: `https://blog.example.com/p/${id}` });
        state.published.push(id);
        state.publishedVia.push({ id, via: 'patch' });
      }
      state.drafts[id] = { ...(state.drafts[id] || p), state: p.state, updated: at };
      return jsonResponse(p);
    }
    if (getMatch && method === 'GET') {
      const id = decodeURIComponent(getMatch[1]);
      if (state.failGetAfterPublish && (state.published.length || state.publishedVia.length || state.scheduled.length)) {
        return jsonResponse({ status: 'error', message: 'kaputt' }, 400);
      }
      const found = findPost(id);
      if (found && !state.deleted.has(id)) return jsonResponse(found);
      return emptyNotFound();
    }
    return new Response('nope', { status: 404 });
  };

  return {
    state,
    editDraft(id, patch = {}) {
      state.drafts[id] = { ...(state.drafts[id] || findPost(id)), ...patch, updated: tick() };
    },
    deletePost(id) { state.deleted.add(String(id)); },
    publish(id) {
      const p = findPost(id);
      Object.assign(p, { state: 'PUBLISHED', url: `https://blog.example.com/p/${id}` });
    },
    restore() { globalThis.fetch = original; },
  };
}

const emptyNotFound = () => new Response(null, { status: 404 });
const modelNotFound = (id) => jsonResponse({
  errorTokens: { id: [String(id)] }, errorType: 'NOT_FOUND',
  message: `Unable to find model with id ${id}`, status: 'error',
}, 404);

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

module.exports = { makeMock };
