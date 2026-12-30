// Service-Worker-Teil „Werkstatt-Daten offline lesen" — von sw.js per
// importScripts geladen (eigene Datei, weil sw.js am LOC-Deckel steht).
// Klassisches Skript, exportiert genau ein Objekt: self.__swDomain.
//
// WARUM ES DAS BRAUCHT: Der CONTENT_CACHE hält nur Buch, Baum und Abschnitte.
// Buch-Übersicht, Figuren, Orte, Szenen, Ideen, Recherche, Buch-Einstellungen,
// Lektorat-Historie und der Volltext des Bucheditors (`/book-editor/:id/contents`)
// liefen ohne Verbindung ins Leere — im Zug war das Buch lesbar, aber jede
// Werkstatt-Karte leer und der Bucheditor öffnete gar nicht.
//
// STRATEGIE: Netz zuerst, die letzte gute Antwort nur als Offline-Rückfall.
// Online ändert sich damit nichts — jede Karte sieht den Serverstand wie
// bisher, kein Stale-Hit, keine Nachzug-Meldung nötig (anders als SWR im
// CONTENT_CACHE). Eine Fehlerantwort (401/500) geht unverändert durch, der
// globale 401-Wrapper sieht sie. Ohne Netz und ohne Eintrag scheitert der
// Request wie ohne SW (`Response.error()` → TypeError beim Aufrufer).
//
// WAS ABGELEGT WIRD: nur JSON-Antworten auf GET. Bilder, Dokumente und Audio der
// Recherche (`/research/:id/image|doc|audio`) behandelt der SW gar nicht — sie
// wären gross, taugen ohne Netz ohnehin nur zum Ansehen des Fundstücks, und
// Range-Requests auf Medien gehören nicht durch respondWith. Suchanfragen
// (`q=`, Pfade auf `-search`) auch nicht: jede Eingabe wäre ein eigener Eintrag
// und verdrängte die Karten-Listen. Gedeckelt nach Einfüge-Reihenfolge, für
// den Volltext des Bucheditors (ein ganzes Buch je Eintrag) mit eigenem,
// kleinerem Deckel, damit ihn die vielen kleinen Listen nicht verdrängen.
//
// WACKLIGES NETZ: Kommt nach NET_TIMEOUT_MS keine Antwort, liefert der SW den
// abgelegten Stand, sofern es einen gibt — `navigator.onLine` lügt im Zug, und
// ein hängender Fetch liesse jede Karte minutenlang drehen. Ohne Eintrag wird
// weiter aufs Netz gewartet.
//
// RÜCKFALL ERKENNBAR: Jede Antwort aus der Ablage trägt `X-SW-Fallback: domain`.
// Der Bucheditor gleicht so den Volltext gegen den frischeren Content-Cache ab
// (cards/book-editor/blocks.js#fetchBookContents) — die Ablage hier wird bei
// Writes nicht nachgeführt, der Content-Cache schon.
//
// ÜBERSICHT (`/overview/:id?skip=figuren,…`): der Client lässt Teile aus, die er
// schon hat — eine solche Antwort ist unvollständig. Jede liegt unter ihrer
// eigenen URL; als Rückfall dient die jüngste, der höchstens das fehlt, was der
// Request selbst auslässt (die vollständige also immer). Ausgeliefert wird sie
// ohne die ausgelassenen Teile: alte Figuren ersetzten sonst den frischeren
// Katalog des Tabs (book-overview/apply-bundle.js#applyCatalog). Sie trägt
// `fallback: true` im Inhalt: der Tab überschreibt damit nichts, was er schon
// zeigt (book-overview/load.js). Eine Antwort mit ausgefallenem Teil (`error`)
// wird nicht abgelegt, sie ersetzte sonst den letzten vollständigen Stand.
//
// SITZUNG: fällt mit CONTENT_CACHE/CONFIG_CACHE (`drop`, sw.js
// SESSION_CACHE_DROP_TYPES) — die Antworten sind Daten EINES Kontos.
(function () {
  const CACHE = 'schreibwerkstatt-domain-v1';
  const MAX_ENTRIES = 150;
  const MAX_BOOK_ENTRIES = 8;
  const NET_TIMEOUT_MS = 6000;
  const FALLBACK_HEADER = 'X-SW-Fallback';
  const PREFIXES = ['/figures', '/locations', '/ideen', '/research', '/book-editor', '/history', '/booksettings', '/overview'];
  const MEDIA_RE = /^\/research\/[^/]+\/(?:image|doc|audio)(?:\/|$)/;
  const BOOK_RE = /^\/book-editor\//;
  const OVERVIEW_RE = /^\/overview\/[^/]+$/;

  // Exakter Pfad oder echter Unterpfad — kein nackter Prefix-Match.
  function handles(url) {
    if (MEDIA_RE.test(url.pathname)) return false;
    if (url.searchParams?.has('q') || /-search$/.test(url.pathname)) return false;
    return PREFIXES.some((p) => url.pathname === p || url.pathname.startsWith(p + '/'));
  }

  function storable(res) {
    if (!res || !res.ok || res.type === 'opaqueredirect') return false;
    return /\bapplication\/json\b/i.test(res.headers.get('Content-Type') || '');
  }

  function isBook(req) {
    try { return BOOK_RE.test(new URL(req.url).pathname); } catch { return false; }
  }

  async function evict(cache) {
    const keys = await cache.keys();
    const books = keys.filter(isBook);
    const rest = keys.filter((k) => !isBook(k));
    for (let i = 0; i < books.length - MAX_BOOK_ENTRIES; i++) await cache.delete(books[i]);
    for (let i = 0; i < rest.length - MAX_ENTRIES; i++) await cache.delete(rest[i]);
  }

  const skipOf = (url) => (url.searchParams.get('skip') || '').split(',').filter(Boolean);
  const dateOf = (res) => Date.parse(res.headers.get('Date') || '') || 0;

  async function overviewHit(cache, url) {
    const skip = skipOf(url);
    const full = url.origin + url.pathname;
    let hit = await self.__swOffline?.matchDomain(full);
    for (const key of await cache.keys()) {
      const k = new URL(key.url);
      if (k.pathname !== url.pathname || !skipOf(k).every((part) => skip.includes(part))) continue;
      const res = await cache.match(key);
      if (res && (!hit || dateOf(res) >= dateOf(hit))) hit = res;
    }
    if (!hit) return hit;
    const body = await hit.json();
    for (const part of skip) delete body.parts?.[part];
    body.fallback = true;
    return new Response(JSON.stringify(body), { status: hit.status, headers: hit.headers });
  }

  // Abgelegte Antwort, markiert als Rückfall. Nach einem Miss die Kopie eines
  // offline gehaltenen Buchs (sw-offline.js, nie verdrängt, auch für Karten,
  // die auf diesem Gerät nie geöffnet wurden).
  async function cached(req) {
    const cache = await caches.open(CACHE);
    const url = new URL(req.url);
    const hit = OVERVIEW_RE.test(url.pathname)
      ? await overviewHit(cache, url)
      : (await cache.match(req)) || (await self.__swOffline?.matchDomain(req));
    if (!hit) return null;
    try {
      const headers = new Headers(hit.headers);
      headers.set(FALLBACK_HEADER, 'domain');
      return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers });
    } catch { return hit; }
  }

  // Übersicht mit ausgefallenem Teil: nicht ablegen (Kopf «ÜBERSICHT»).
  async function complete(req, res) {
    if (!OVERVIEW_RE.test(new URL(req.url).pathname)) return true;
    const { parts } = await res.clone().json();
    return !Object.values(parts || {}).some((p) => p?.error);
  }

  async function store(req, res) {
    if (!(await complete(req, res))) return;
    const forOffline = self.__swOffline ? res.clone() : null;
    const cache = await caches.open(CACHE);
    await cache.put(req, res);
    await evict(cache);
    if (forOffline) await self.__swOffline.refreshDomain(req, forOffline);
  }

  // `event`: der Ablage-Write läuft per waitUntil neben der Auslieferung — die
  // Antwort (beim Bucheditor ein ganzes Buch) streamt sofort an den Aufrufer.
  async function respond(req, event) {
    // sw-net.js meldet den Tabs das Ergebnis (Erreichbarkeit); ohne ihn plain.
    const netP = self.__swNet ? self.__swNet.fetch(req) : fetch(req);
    let net;
    try {
      net = await Promise.race([
        netP,
        new Promise((resolve) => setTimeout(() => resolve(null), NET_TIMEOUT_MS)),
      ]);
      if (net === null) {
        const hit = await cached(req);
        if (hit) { netP.then((r) => (storable(r) ? store(req, r) : null)).catch(() => {}); return hit; }
        net = await netP;
      }
    } catch {
      return (await cached(req)) || Response.error();
    }
    if (storable(net)) {
      const put = store(req, net.clone()).catch(() => {});
      if (event?.waitUntil) event.waitUntil(put);
    }
    return net;
  }

  function drop() { return caches.delete(CACHE); }

  self.__swDomain = { CACHE, FALLBACK_HEADER, handles, respond, drop, complete };
})();
