// Sender der Nutzungs-Events (docs/usage-events.md). Eigenes Modul ohne
// Abhängigkeiten, damit Sitzungs-Buchhaltung (usage-sessions.js) und
// Unterkarten es laden, ohne die Karten-Registry mitzuziehen. Nicht im
// OTA-Editor-Bundle verwenden (docs/usage-events.md#regeln).
//
// OFFLINE-PUFFER (docs/usage-events.md#offline): erreicht ein Event den Server
// nicht (Browser offline oder Netzfehler), liegt es pro Konto in localStorage
// und geht beim Wiederverbinden nach — mit dem Zeitpunkt, zu dem es entstand
// (`at`; der Server übernimmt ihn gedeckelt, lib/usage-events.js#
// clientEventTime). **Why:** auf Prod fehlte eine 3,5-h-Offline-Schreibsitzung
// komplett in der Auswertung — keine Editor-, Abschnitts- oder Werkzeug-Zeile.
// Vor der Anmeldung (Konto unbekannt) wartet ein Offline-Event im Speicher und
// geht in den Puffer, sobald `setUsageEventOwner` das Konto setzt. Der Puffer
// eines Kontos spielt nie unter einem anderen ab.

const QUEUE_PREFIX = 'usage_event_queue_u:';
// Deckel des Puffers je Konto: ein Arbeitstag offline erzeugt um die hundert
// Events (Editor, Abschnitte, Leisten); darüber fällt das älteste.
export const USAGE_QUEUE_MAX = 200;

let _owner = null;
let _pendingNoOwner = [];
let _flushing = null;

const queueKey = (email) => QUEUE_PREFIX + email;

export function readUsageEventQueue(email) {
  if (!email) return [];
  try {
    const raw = JSON.parse(localStorage.getItem(queueKey(email)) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

function writeQueue(email, list) {
  try {
    if (list.length) localStorage.setItem(queueKey(email), JSON.stringify(list.slice(-USAGE_QUEUE_MAX)));
    else localStorage.removeItem(queueKey(email));
  } catch { /* Speicher voll/gesperrt: Event fällt, Tracking ist Best-Effort */ }
}

function enqueue(rec) {
  if (!_owner) { _pendingNoOwner = [..._pendingNoOwner, rec].slice(-USAGE_QUEUE_MAX); return; }
  writeQueue(_owner, [...readUsageEventQueue(_owner), rec]);
}

// Konto bekannt (Config geladen, app-init.js) bzw. abgemeldet (null).
export function setUsageEventOwner(email) {
  _owner = email || null;
  if (_owner && _pendingNoOwner.length) {
    const pending = _pendingNoOwner;
    _pendingNoOwner = [];
    writeQueue(_owner, [...readUsageEventQueue(_owner), ...pending]);
  }
}

function isBrowserOffline() {
  try { return typeof navigator !== 'undefined' && navigator.onLine === false; } catch { return false; }
}

function post(body, keepalive) {
  return fetch('/usage/event', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    credentials: 'same-origin',
    keepalive,
  });
}

// Nutzungs-Event an /usage/event (docs/usage-events.md). Nur Events mit
// origin 'client' aus lib/usage-events.js; der Server schneidet `meta` auf die
// kategorialen Felder des Katalogs zu — nie Text uebergeben. `keepalive`, damit
// `editor.close` beim Schliessen des Tabs noch rausgeht. Best-Effort, wirft nie.
export function trackUsageEvent(event, meta = null, bookId = undefined) {
  try {
    const book = bookId !== undefined ? bookId : (window.Alpine?.store('nav')?.selectedBookId || null);
    const rec = { event, meta, book_id: book, at: new Date().toISOString() };
    if (isBrowserOffline()) { enqueue(rec); return; }
    // Online ohne `at`: die Serverzeit gilt, Uhren-Abweichungen des Geräts
    // verschieben nichts. Der Request startet synchron — `editor.close` beim
    // Schliessen des Tabs muss noch im selben Tick raus.
    let req;
    try { req = post({ event, meta, book_id: book }, true); } catch { enqueue(rec); return; }
    Promise.resolve(req).catch(() => enqueue(rec));
  } catch (e) { /* Tracking ist Best-Effort, niemals UI blockieren. */ }
}

// Puffer des angemeldeten Kontos nachsenden: in Reihenfolge, je Event ein
// Request. Ein Netzfehler hält den Rest zurück (nächster Anlass: Reconnect);
// jede Server-Antwort räumt den Eintrag — auch 4xx (Buch weg, Event unbekannt):
// ein Wiederholen bekäme dieselbe Antwort.
export function flushUsageEventQueue() {
  if (_flushing) return _flushing;
  const email = _owner;
  if (!email || isBrowserOffline()) return Promise.resolve();
  _flushing = (async () => {
    try {
      let queue = readUsageEventQueue(email);
      while (queue.length && _owner === email) {
        const [rec] = queue;
        try { await post(rec, false); } catch { return; }
        // Frisch lesen: während des Requests kann ein neues Event dazugekommen sein.
        queue = readUsageEventQueue(email).slice(1);
        writeQueue(email, queue);
      }
    } finally { _flushing = null; }
  })();
  return _flushing;
}
