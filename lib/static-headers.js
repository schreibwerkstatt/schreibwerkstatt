'use strict';
// Antwort-Header der statischen Auslieferung aus public/ (server.js#staticServe).
// ETag bleibt dort aktiv: `no-cache` heisst Revalidieren mit If-None-Match
// (304 wenn unverändert, nur Header-Roundtrip, keine Bytes).

function setStaticHeaders(res, filePath) {
  // Positiv-Marker der SPA-Shell fuer den Service Worker. Er ist noetig, weil
  // `GET /` unter EINER URL zwei verschiedene Dokumente liefert: eingeloggt
  // die Shell (dieses index.html), anonym die Landing-Seite (routes/public.js)
  // — beide mit 200. Ein URL-Cache kann die zwei nicht auseinanderhalten;
  // ohne Marker legt der SW bei abgelaufener Session die Landing-Seite als
  // Shell ab und bedient sie danach cache-only weiter (nur Hard-Refresh
  // kommt daran vorbei). Der SW cacht und serviert `/` nur mit diesem Header,
  // siehe public/sw.js#isShellResponse.
  if (/(?:^|[\\/])index\.html$/i.test(filePath)) {
    res.setHeader('X-App-Shell', '1');
  }
  // sw.js darf nie HTTP-gecached werden, sonst frieren Clients auf alter
  // Service-Worker-Version fest und sehen Asset-Updates nicht.
  if (/(?:^|[\\/])sw\.js$/i.test(filePath)) {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  } else if (/\.(png|jpe?g|gif|webp|ico|woff2?)$/i.test(filePath)) {
    // Bilder/Fonts ändern sich praktisch nie.
    res.setHeader('Cache-Control', 'public, max-age=604800');
  } else if (/(?:^|[\\/])icons\.svg$/i.test(filePath)) {
    // Icon-Sprite: jedes neu gemountete `<use href="/icons.svg#…">` (x-if,
    // x-for) holt den Sprite erneut. Mit `no-cache` muss der Browser dafür
    // revalidieren — in einem Tab, den der Service Worker NICHT steuert
    // (Hard-Reload, erster Load nach Deploy), scheitert das offline und die
    // neuen Icons bleiben leer. `stale-while-revalidate` liefert die
    // HTTP-Cache-Kopie sofort und prüft im Hintergrund: offline bleibt das Icon
    // stehen. Damit nach einem Deploy nicht zuerst die alte Kopie erscheint,
    // revalidiert public/js/sprite-fresh.js sie einmal je Seitenladung.
    // Gesteuerte Tabs berührt das nicht (SW precacht mit cache:'reload').
    // Gegated: tests/e2e-app/offline-icons-uncontrolled.spec.js.
    res.setHeader('Cache-Control', 'max-age=0, stale-while-revalidate=2592000');
  } else {
    // JS/CSS/HTML/übrige SVGs zählen als Code — via ETag revalidieren,
    // sonst halten Browser bis zu 7 Tage alte Versionen.
    res.setHeader('Cache-Control', 'no-cache');
  }
}

module.exports = { setStaticHeaders };
