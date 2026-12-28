// Icon-Sprite einmal je Seitenladung revalidieren — klassisch und im <head>, damit
// die Anfrage VOR dem ersten `<use href="/icons.svg#…">` läuft.
//
// Der Sprite kommt mit `stale-while-revalidate` (lib/static-headers.js), damit
// Icons in einem Tab ohne Service Worker offline stehen bleiben. Dieselbe Regel
// gäbe nach einem Deploy zuerst die alte Kopie heraus: ein neues Icon bliebe bis
// zum nächsten Load leer. `no-cache` prüft per ETag (meist 304) und frischt den
// HTTP-Cache auf; die `<use>`-Anfragen warten auf den laufenden Eintrag.
// Gesteuerte Tabs brauchen das nicht: der SW liefert den Sprite seiner Generation.
// Gegated: tests/e2e-app/sprite-nach-deploy.spec.js.
(function () {
  if (navigator.serviceWorker && navigator.serviceWorker.controller) return;
  fetch('/icons.svg', { cache: 'no-cache' })
    .then(function (r) { return r.blob(); }) // Body ganz lesen, sonst bleibt der Cache-Eintrag offen
    .catch(function () {}); // offline: die HTTP-Cache-Kopie bleibt gültig
})();
