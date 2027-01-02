// Icon-Sprite im Tab OHNE Service Worker: einmal je Seitenladung revalidieren und
// einspringen, wenn er später nicht mehr ladbar ist. Klassisch und im <head>, damit
// die Anfrage VOR dem ersten `<use href="/icons.svg#…">` läuft.
//
// Revalidieren: der Sprite kommt mit `stale-while-revalidate` (lib/static-headers.js).
// Nach einem Deploy gäbe das zuerst die alte Kopie heraus: ein neues Icon bliebe bis
// zum nächsten Load leer. `no-cache` prüft per ETag (meist 304) und frischt den
// HTTP-Cache auf; die `<use>`-Anfragen warten auf den laufenden Eintrag.
//
// Einspringen: jedes neue oder umgehängte `<use>` fragt den Sprite neu an. Offline
// gibt Chromium die Cache-Kopie nach der ersten gescheiterten Rückfrage nur noch
// 60 s heraus, danach bliebe das Icon leer. Dann kommt das Symbol aus der hier
// geladenen Kopie, als Verweis ins eigene Dokument. Ein langes `max-age` ist kein
// Ersatz: Chromium nimmt dann beim Reload nach einem Deploy die alte Kopie aus dem
// Arbeitsspeicher.
//
// Gesteuerte Tabs brauchen beides nicht: der SW liefert den Sprite seiner Generation.
// Gegated: tests/e2e-app/sprite-nach-deploy.spec.js, offline-icons-uncontrolled.spec.js.
(function () {
  if (navigator.serviceWorker && navigator.serviceWorker.controller) return;
  var REF = '/icons.svg#';
  var LOCAL = 'sprite-local-';
  var holder = null; // verstecktes <svg> mit den bisher gebrauchten Symbolen
  var sprite = fetch('/icons.svg', { cache: 'no-cache' })
    .then(function (r) { return r.ok ? r.text() : null; }) // Body ganz lesen, sonst bleibt der Cache-Eintrag offen
    .then(function (text) { return text && new DOMParser().parseFromString(text, 'image/svg+xml'); })
    .catch(function () { return null; }); // offline: die HTTP-Cache-Kopie bleibt gültig

  function localSymbol(doc, id) {
    if (document.getElementById(LOCAL + id)) return true;
    var symbol = doc.getElementById(id);
    if (!symbol) return false;
    if (!holder) {
      holder = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      holder.setAttribute('aria-hidden', 'true');
      holder.style.display = 'none';
      document.body.appendChild(holder);
    }
    var copy = document.importNode(symbol, true);
    copy.id = LOCAL + id;
    holder.appendChild(copy);
    return true;
  }

  // `error` an <use> bubbelt nicht, darum in der Capture-Phase.
  document.addEventListener('error', function (e) {
    var use = e.target;
    if (!use || use.localName !== 'use') return;
    var href = use.getAttribute('href') || '';
    if (href.indexOf(REF) !== 0) return;
    sprite.then(function (doc) {
      // Inzwischen auf ein anderes Icon umgehängt: dessen eigener Fehler zählt.
      if (!doc || use.getAttribute('href') !== href) return;
      var id = href.slice(REF.length);
      if (localSymbol(doc, id)) use.setAttribute('href', '#' + LOCAL + id);
    });
  }, true);
})();
