'use strict';
// Mock-WP fuer die Blog-Sync-Integrationstests: gestubbtes globalThis.fetch mit
// der WP-REST-Oberflaeche, die lib/wp-client.js benutzt (users/me, posts list/
// get/create/update, media). `edit(id, patch)` simuliert eine Aenderung in
// WordPress (bumpt modified_gmt). `beforeWrite` (async, optional) laeuft in jedem
// Post-Create/-Update, bevor WordPress antwortet — so laesst sich ein lokaler
// Save WAEHREND des Pushs nachstellen. `media` zaehlt die Uploads;
// POST/GET /media/:id aendert bzw. liest ein Medium (Alt-Text, Cache-Pruefung).
// `loseNextCreateResponse = true`: der naechste Create legt den Post an, die
// Antwort geht aber verloren (Netzfehler) — der verlorene Create-Response.
// `afterListPage` (optional) laeuft nach jeder ausgelieferten Listen-Seite
// (`{ page }`), z.B. um waehrend eines Imports einen Post zu loeschen.
// Die Liste versteht `slug`, `status` (Komma-Liste), `include`, `orderby=id`
// und `_fields`.

function makeWpStub({ posts = [], me = { id: 1, name: 'Editor', capabilities: { edit_posts: true } } } = {}) {
  const state = {
    posts: posts.map(p => ({ ...p })),
    me,
    nextId: posts.reduce((m, p) => Math.max(m, p.id), 100) + 1,
    calls: [],
    media: [],
    beforeWrite: null,
    loseNextCreateResponse: false,
    afterListPage: null,
  };

  function respond(status, body, headers = {}) {
    const hdr = new Map(Object.entries(headers));
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: k => hdr.get(k) ?? hdr.get(k.toLowerCase()) ?? null },
      json: async () => body,
      text: async () => JSON.stringify(body),
      // Der Client liest JSON mit Byte-Deckel (lib/sync/request.js#readJson).
      arrayBuffer: async () => {
        const buf = Buffer.from(JSON.stringify(body));
        return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
      },
    };
  }

  state.fetch = async (rawUrl, init) => {
    const u = new URL(rawUrl);
    const method = (init?.method || 'GET').toUpperCase();
    state.calls.push({ url: rawUrl, method, body: init?.body });

    if (u.pathname === '/wp-json/wp/v2/users/me') return respond(200, state.me);

    if (u.pathname === '/wp-json/wp/v2/media' && method === 'POST') {
      const id = 5000 + state.media.length;
      const item = { id, source_url: `https://wp.test/wp-content/uploads/img-${id}.png` };
      state.media.push(item);
      return respond(201, item);
    }

    const mediaMatch = u.pathname.match(/^\/wp-json\/wp\/v2\/media\/(\d+)$/);
    if (mediaMatch) {
      const item = state.media.find(m => m.id === Number(mediaMatch[1]));
      if (!item) return respond(404, { code: 'rest_post_invalid_id' });
      if (method === 'POST') Object.assign(item, JSON.parse(init.body || '{}'));
      return respond(200, item);
    }

    if (u.pathname === '/wp-json/wp/v2/posts' && method === 'GET') {
      const perPage = parseInt(u.searchParams.get('per_page') || '10', 10);
      const page = parseInt(u.searchParams.get('page') || '1', 10);
      const modifiedAfter = u.searchParams.get('modified_after');
      let pool = state.posts.slice();
      if (modifiedAfter) pool = pool.filter(p => (p.modified_gmt || '') > modifiedAfter);
      const slug = u.searchParams.get('slug');
      if (slug) pool = pool.filter(p => p.slug === slug);
      const status = u.searchParams.get('status');
      if (status && status !== 'any') {
        const allowed = status.split(',');
        pool = pool.filter(p => allowed.includes(p.status || 'draft'));
      } else {
        pool = pool.filter(p => p.status !== 'trash');
      }
      const include = u.searchParams.get('include');
      if (include) {
        const ids = include.split(',').map(Number);
        pool = pool.filter(p => ids.includes(p.id));
      }
      if (u.searchParams.get('orderby') === 'id') pool.sort((a, b) => a.id - b.id);
      else pool.sort((a, b) => (a.modified_gmt || '').localeCompare(b.modified_gmt || ''));
      const total = pool.length;
      const totalPages = Math.max(1, Math.ceil(total / perPage));
      if (page > totalPages && page > 1) return respond(400, { code: 'rest_post_invalid_page_number' });
      let slice = pool.slice((page - 1) * perPage, page * perPage);
      const fields = u.searchParams.get('_fields');
      if (fields === 'id') slice = slice.map(p => ({ id: p.id }));
      if (state.afterListPage) await state.afterListPage({ page, fields });
      return respond(200, slice, {
        'X-WP-Total': String(total),
        'X-WP-TotalPages': String(totalPages),
      });
    }

    const updMatch = u.pathname.match(/^\/wp-json\/wp\/v2\/posts\/(\d+)$/);
    if (updMatch && method === 'GET') {
      const post = state.posts.find(p => p.id === Number(updMatch[1]));
      return post ? respond(200, post) : respond(404, { code: 'rest_post_invalid_id' });
    }
    if (updMatch && method === 'POST') {
      const id = Number(updMatch[1]);
      const post = state.posts.find(p => p.id === id);
      if (!post) return respond(404, { code: 'rest_post_invalid_id' });
      if (state.beforeWrite) await state.beforeWrite({ id, method });
      const payload = JSON.parse(init.body || '{}');
      if (payload.title) post.title = { rendered: payload.title, raw: payload.title };
      if (payload.content) post.content = { rendered: payload.content, raw: payload.content };
      if (payload.excerpt !== undefined) post.excerpt = { rendered: payload.excerpt ? `<p>${payload.excerpt}</p>` : '', raw: payload.excerpt };
      if (payload.status) post.status = payload.status;
      if (payload.date_gmt) post.date_gmt = payload.date_gmt;
      post.modified_gmt = new Date().toISOString().replace('Z', '');
      return respond(200, post);
    }

    if (u.pathname === '/wp-json/wp/v2/posts' && method === 'POST') {
      if (state.beforeWrite) await state.beforeWrite({ id: null, method });
      const payload = JSON.parse(init.body || '{}');
      const newPost = {
        id: state.nextId++,
        title: { rendered: payload.title || '', raw: payload.title || '' },
        content: { rendered: payload.content || '', raw: payload.content || '' },
        excerpt: { rendered: '', raw: payload.excerpt || '' },
        status: payload.status || 'draft',
        slug: payload.slug || `post-${Date.now()}`,
        modified_gmt: new Date().toISOString().replace('Z', ''),
        date_gmt: new Date().toISOString().replace('Z', ''),
      };
      state.posts.push(newPost);
      if (state.loseNextCreateResponse) {
        state.loseNextCreateResponse = false;
        throw new TypeError('fetch failed');
      }
      return respond(201, newPost);
    }

    return respond(404, { code: 'rest_no_route' });
  };

  // Aenderung „in WordPress": Felder mergen, modified_gmt auf jetzt (+1 s, damit
  // der Stamp sicher juenger ist als alles, was der Test vorher sah).
  state.edit = (id, patch) => {
    const post = state.posts.find(p => p.id === id);
    Object.assign(post, patch);
    post.modified_gmt = new Date(Date.now() + 1000).toISOString().slice(0, 19);
    return post;
  };

  return state;
}

function installFetch(stub) {
  const prev = globalThis.fetch;
  globalThis.fetch = stub.fetch;
  return () => { globalThis.fetch = prev; };
}

module.exports = { makeWpStub, installFetch };
