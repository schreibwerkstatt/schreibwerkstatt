// Geteilte Helper fuer alle Specs gegen die ECHTE App (playwright.app.config.js).
//
// Boot-/Buchauswahl-Sequenz ist SSoT hier, nicht pro Spec kopiert: sie haengt an
// internen Root-/Store-Details (window.__app, Alpine.store('nav')), die sich beim
// Refactoring verschieben — dann bricht eine Stelle, nicht jede Spec.

const { expect } = require('@playwright/test');

// Seiten, die `_helpers/warm-app.js` schon gestartet und zurueckgesetzt hat:
// das NAECHSTE `bootApp` navigiert dort nicht. Nur eines je Test, damit ein
// zweites `bootApp` weiterhin wirklich neu laedt.
const warmPages = new WeakSet();
// Seite → Funktion, die `waitBooted` nach jedem echten Start ruft (dort merkt sich
// warm-app.js den Ausgangsstand).
const bootHooks = new WeakMap();

// App-Boot abwarten: Alpine-Root in window.__app verfuegbar + Buecher geladen.
async function bootApp(page) {
  if (warmPages.delete(page)) return;
  // Die Fensteraufteilung haengt am Konto, das sich alle Specs des Shards teilen.
  await page.request.patch('/me/settings', { data: { layout: null } });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await waitBooted(page);
}

// Warten, bis der Boot durch ist: Root da, Buchliste da, Buch gewaehlt.
// Getrennt von `bootApp`, weil ein Test auch OHNE `goto` neu booten kann
// (`reload()`) — und ein `reload()` mit direkt folgendem `goto()` waere eine
// zweite Navigation, die die noch laufenden Fetches des Reloads abbricht
// (i18n-Fetch → console.error → Console-Guard schlaegt zu). Ein Dokument-Load,
// dann warten.
async function waitBooted(page) {
  await page.waitForFunction(
    () => window.__app && Array.isArray(window.Alpine.store('nav').books) && window.Alpine.store('nav').books.length > 0,
    null,
    { timeout: 30000 },
  );
  // Auch auf die Buchwahl warten, nicht nur auf die Liste: das Startbuch faellt
  // eine Netzantwort spaeter (`GET /me/books/last-opened`, siehe
  // book/tree/load.js#pickStartBook). Ohne dieses Warten laufen Specs los,
  // waehrend `nav.selectedBookId` noch leer ist — und buchgebundene Karten
  // rendern dann nicht.
  await page.waitForFunction(
    () => !!window.Alpine.store('nav').selectedBookId,
    null,
    { timeout: 30000 },
  );
  // Und auf das Ende von init(): `selectedBookId` steht schon mitten im Boot,
  // der `hashchange`-Listener haengt aber erst danach (app-init.js →
  // `_setupHashRouting`), und davor schreibt `_syncUrlNow` den Hash aus dem
  // State neu. Ein Spec, das in diesem Fenster `location.hash` setzt, verliert
  // den Sprung still — und landet auf der Buchuebersicht statt auf seiner Karte.
  await page.waitForFunction(
    () => window.Alpine.store('shell').appReady === true,
    null,
    { timeout: 30000 },
  );
  // Testdaten anlegen/abraeumen: `const contentRepo = await window.__testContentRepo()`.
  // Hier statt als `import('/js/…')` in der Spec: die Spec laeuft so gegen das
  // Prod-Bündel (scripts/app-spec-sets.js), und der Boot kostet weniger als die Haelfte.
  await page.evaluate(() => {
    window.__testContentRepo = async () => (await import('/js/repo/content.js')).contentRepo;
  });
  await bootHooks.get(page)?.();
}

// Frischer Boot vom Server ohne zweite Navigation: Hash weg (sonst wendet der
// Hash-Router beim Start wieder die alte Ansicht an), dann EIN Dokument-Load.
async function reboot(page) {
  await page.evaluate(() => history.replaceState(null, '', '/'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitBooted(page);
}

// Seed-Buch auswaehlen + Seiten laden (via Hash-Deeplink → _applyHash).
async function selectSeededBook(page) {
  const bookId = await page.evaluate(() => window.Alpine.store('nav').books[0].id);
  // Auf das Ende des Sprungs warten, nicht nur auf `selectedBookId`: das steht schon,
  // wenn `nav.pages` noch die Abschnitte des vorigen Buchs traegt.
  await page.evaluate((id) => new Promise((resolve) => {
    const hash = '#book/' + id;
    if (location.hash === hash) { resolve(); return; }
    window.addEventListener('hashchange', () => resolve(), { once: true });
    location.hash = hash;
  }), bookId);
  await page.waitForFunction(
    (id) => String(window.Alpine.store('nav').selectedBookId) === String(id)
            && Array.isArray(window.Alpine.store('nav').pages) && window.Alpine.store('nav').pages.length > 0,
    bookId,
    { timeout: 20000 },
  );
  // Hoechstens kurz: haengt die Landung an einer Route, die der Test zurueckhaelt, geht es weiter.
  await page.waitForFunction(() => !window.__app._hashJumps, null, { timeout: 5000 }).catch(() => {});
  return bookId;
}

// Fokus setzen und NACHFASSEN, bis er wirklich sitzt. `locator.focus()` ist ein
// einmaliger Aufruf ohne Wartebedingung: der Editor zieht den Fokus nach dem
// Seitenwechsel/Kartenwechsel gelegentlich noch an sich, und Alpine ersetzt
// `x-for`-Zeilen beim Filterwechsel. Der folgende Tastendruck geht dann ins
// Leere — je nach Maschinenlast trifft das lokal nie und in CI dreimal
// hintereinander (kontinuitaet-card, 2026-10-12/13). Wer per Tastatur prüft,
// fasst hiermit nach, statt auf `toBeFocused` zu vertrauen.
async function focusUntilItSticks(locator, { timeout = 10000 } = {}) {
  await expect(async () => {
    await locator.focus();
    await expect(locator).toBeFocused({ timeout: 500 });
  }).toPass({ timeout });
}

// Booten und das Seed-Buch waehlen — der Vorspann fast jeder buchgebundenen Spec.
async function bootSeededBook(page) {
  await bootApp(page);
  return selectSeededBook(page);
}

// Antwort-Attrappen fuer `page.route`: `json(body)` ist der Route-Handler,
// `jsonResponse(body)` nur die Optionen fuer `route.fulfill` (fuer Handler,
// die erst entscheiden, ob sie antworten).
function jsonResponse(body, status = 200) {
  return { status, contentType: 'application/json', body: JSON.stringify(body) };
}
function json(body, status = 200) {
  return (route) => route.fulfill(jsonResponse(body, status));
}

// POST mit JSON-Body aus der Seite heraus (Session-Cookie inklusive); liefert
// die geparste Antwort.
function postJson(page, url, body) {
  return page.evaluate(async ({ u, b }) => {
    const res = await fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    return res.json();
  }, { u: url, b: body });
}

// Buchtyp des gewaehlten Buchs setzen. Der Buchtyp haengt am Buch-Objekt im
// nav-Store (currentBuchtyp liest von dort) — nach dem PUT die Buecherliste neu
// ziehen, sonst greift ein buchtyp-gegatetes Template erst nach einem Reload.
async function setBuchtyp(page, buchtyp) {
  await page.evaluate(async (bt) => {
    const bookId = window.Alpine.store('nav').selectedBookId;
    const res = await fetch(`/booksettings/${bookId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language: 'de', region: 'CH', buchtyp: bt }),
    });
    if (!res.ok) throw new Error('booksettings PUT ' + res.status);
    await window.__app.loadBooks();
  }, buchtyp);
}

// Zweites Buch namens `name` sicherstellen (anlegen, falls es fehlt) und warten,
// bis es in der Buecherliste steht. Liefert seine id.
async function ensureSecondBook(page, name) {
  const id = await page.evaluate(async (n) => {
    const existing = window.Alpine.store('nav').books.find(b => b.name === n);
    if (existing) return existing.id;
    const r = await fetch('/content/books', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ name: n }),
    });
    if (!r.ok) throw new Error('Buch anlegen fehlgeschlagen: HTTP ' + r.status);
    return (await r.json()).id;
  }, name);
  await page.evaluate(() => window.__app.loadBooks({ fresh: true, skipPages: true }));
  await page.waitForFunction(
    (n) => (window.Alpine.store('nav').books || []).some(b => b.name === n),
    name,
    { timeout: 20000 },
  );
  return id;
}

// Gespeicherter Stand eines Abschnitts auf dem Server (am SW-Cache vorbei);
// ohne `id` der gerade im Notebook-Editor offene Abschnitt.
function serverHtml(page, id = null) {
  return page.evaluate(async (pid) => {
    const pageId = pid ?? window.__app.currentPage.id;
    const r = await fetch(`/content/pages/${pageId}?__fresh=1`, { headers: { Accept: 'application/json' } });
    return (await r.json()).html || '';
  }, id);
}

// Figuren-Entwurf (Figur-Werkstatt) wieder loeschen.
async function deleteDraftFigure(page, id) {
  await page.evaluate((did) => fetch(`/draft-figures/${did}`, { method: 'DELETE' }), id);
}

// Klappbereich (`collapsible`) oeffnen und das Ende der Aufklapp-Animation
// abwarten, bevor darin geklickt wird. Playwright scrollt ein Ziel im noch flachen
// Panel (overflow: hidden) intern ins Bild; waechst das Panel weiter, nimmt der
// Browser diesen Versatz zurueck und die Zeile springt zwischen Druecken und
// Loslassen unter dem Zeiger weg: der Klick geht verloren. Von Hand passiert das
// nicht, ohne internes Scrollen bleibt die Zeile stehen.
async function openFold(toggle) {
  await toggle.click();
  const panel = toggle.locator('xpath=following-sibling::*[1]');
  await expect.poll(() => panel.evaluate(p => p.clientHeight > 0 && p.clientHeight >= p.scrollHeight)).toBe(true);
}

module.exports = {
  openFold,
  bootApp, waitBooted, reboot, warmPages, bootHooks, selectSeededBook, bootSeededBook, focusUntilItSticks,
  json, jsonResponse, postJson, serverHtml, setBuchtyp, ensureSecondBook, deleteDraftFigure,
};
