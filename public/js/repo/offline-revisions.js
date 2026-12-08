// Offline-Zwischenstände des Notebook-Editors (docs/revisionen.md →
// «Offline-Zwischenstände»).
//
// Schreibt jemand lange ohne Netz, kommt beim Wiederverbinden nur der letzte
// Stand als Revision an — eine Sitzung von Stunden wäre eine einzige Zeile in
// der Revisionsliste, kein Zwischenstand wiederherstellbar. Darum legt der
// Draft-Flush (editor/notebook/edit/autosave.js) während eines Offline-Ausfalls
// höchstens alle OFFLINE_SNAPSHOT_INTERVAL_MS einen Zwischenstand in IndexedDB
// ab; `flushOfflineRevisions` reicht sie beim Wiederverbinden je Abschnitt an
// POST /content/pages/:id/offline-revisions nach (rückdatiert, Quelle
// 'offline', idempotent je Zeitpunkt). **Why:** Prod 2026-11 — eine Autorin
// schrieb einen Abschnitt in 3,5 h offline von 0 auf 9'400 Zeichen; die
// Revisionsliste zeigte danach einen einzigen Sprung.
//
// Nur Geschichte, nie der aktuelle Stand: der läuft weiter über Draft, Retry
// und Outbox (draft-storage.js, app/app-outbox.js). Geht ein Zwischenstand
// verloren, fehlt eine Revision — kein Text.
//
// Der erste Offline-Draft eines Abschnitts setzt nur den Anker (der Stand davor
// liegt auf dem Server); ein gelungener Save beendet die Sitzung
// (`endOfflineSession`). Der Anker lebt im Speicher dieses Tabs — nach einem
// Neuladen beginnt die Zählung neu.
import { openIdbStore } from '../shared/idb-store.js';

export const OFFLINE_REVISIONS_DB = 'schreibwerkstatt-offline-revisions';
const STORE = 'snaps';
export const OFFLINE_SNAPSHOT_INTERVAL_MS = 15 * 60 * 1000;
// 12 h Offline-Schreiben je Abschnitt; der Server nimmt je Aufruf ebenso viele.
export const OFFLINE_SNAPSHOTS_PER_PAGE = 48;
// Deckel einer Nachreich-Anfrage: deutlich unter dem Body-Limit des Servers
// (10 MB, routes/content/shared.js#jsonBody). 48 Zwischenstände eines grossen
// Abschnitts passen sonst nicht in eine Anfrage, und die 413 dazu räumte alles.
export const OFFLINE_FLUSH_MAX_BYTES = 4 * 1024 * 1024;

// ISO-Zeitstempel: lexikografisch = zeitlich, kein Anzeige-Text.
const byAt = (a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);

let _owner = null;
let _store = null;
let _flushing = null;
// Hat der Abschnitt einen Save, der noch nicht auf dem Server ist (Entwurf in
// der Outbox, offener Editor)? Dann warten seine Zwischenstände: landeten sie
// vor dem Save, wäre ein Zwischenstand kurz die jüngste Revision, ohne im
// Abschnitt zu stehen. Die App setzt den Draft-Spiegel ein (app-init.js).
let _pendingCheck = null;
const _anchors = new Map(); // pageId → Zeitpunkt des Ankers bzw. letzten Zwischenstands

// Tests reichen eine Attrappe herein ({ usable, getAll, put, del }).
export function initOfflineRevisions(store = openIdbStore(OFFLINE_REVISIONS_DB, STORE, { keyPath: 'sid' })) { _store = store; }

// Konto wie bei Entwürfen und Warteschlangen: nie unter einem fremden abspielen.
export function setOfflineRevisionsOwner(email) { _owner = email || null; }

export function _resetOfflineAnchors() { _anchors.clear(); }

// `fn(pageId)` → true/Promise<true>, solange ein Save dieses Abschnitts aussteht.
export function setOfflineRevisionsPendingCheck(fn) { _pendingCheck = typeof fn === 'function' ? fn : null; }

// Einträge (Zeitreihenfolge) → Stapel unter OFFLINE_FLUSH_MAX_BYTES bzw. dem
// Server-Deckel je Aufruf; ein Eintrag allein über dem Deckel ist ein eigener
// Stapel (der Server lehnt ihn dann ab — mehr ist nicht zu tun).
function _batches(recs) {
  const out = [];
  let cur = [];
  let bytes = 0;
  for (const r of recs) {
    const n = JSON.stringify({ html: r.html, at: r.at }).length + 1;
    if (cur.length && (bytes + n > OFFLINE_FLUSH_MAX_BYTES || cur.length >= OFFLINE_SNAPSHOTS_PER_PAGE)) {
      out.push(cur);
      cur = [];
      bytes = 0;
    }
    cur.push(r);
    bytes += n;
  }
  if (cur.length) out.push(cur);
  return out;
}

function _usable() {
  if (!_store) initOfflineRevisions();
  return !!_owner && _store.usable();
}

async function _mine() {
  const all = (await _store.getAll()) || [];
  return all.filter((r) => r.owner === _owner);
}

// Draft offline geschrieben. Liefert true, wenn ein Zwischenstand abgelegt wurde.
export async function noteOfflineDraft(pageId, html, now = Date.now()) {
  if (pageId == null || typeof html !== 'string' || !_usable()) return false;
  const key = String(pageId);
  const ref = _anchors.get(key);
  if (ref == null) { _anchors.set(key, now); return false; }
  if (now - ref < OFFLINE_SNAPSHOT_INTERVAL_MS) return false;
  _anchors.set(key, now);
  try {
    await _store.put({ sid: `${_owner}|${key}|${now}`, owner: _owner, pageId: Number(pageId), html, at: new Date(now).toISOString() });
    const page = (await _mine()).filter((r) => String(r.pageId) === key).sort((a, b) => byAt(a, b));
    for (const r of page.slice(0, Math.max(0, page.length - OFFLINE_SNAPSHOTS_PER_PAGE))) await _store.del(r.sid);
    return true;
  } catch { return false; }
}

// Save gelungen: die Offline-Sitzung dieses Abschnitts ist vorbei.
export function endOfflineSession(pageId) {
  if (pageId != null) _anchors.delete(String(pageId));
}

// Abgelegte Zwischenstände des Kontos nachreichen, je Abschnitt in
// Zeitreihenfolge, in Stapeln unter OFFLINE_FLUSH_MAX_BYTES. Eine Antwort räumt
// ihren Stapel (2xx, und 4xx: Abschnitt weg, kein Recht — ein Wiederholen
// bekäme dieselbe); 413 räumt nur einen Einzel-Eintrag (passt nie), 5xx lässt
// den Rest des Abschnitts liegen, Netzfehler und 401 halten den ganzen
// Durchgang an. Abschnitte mit ausstehendem Save warten (`_pendingCheck`);
// nachgeholt wird beim nächsten gelungenen Save bzw. Outbox-Durchgang.
export function flushOfflineRevisions() {
  if (_flushing) return _flushing;
  if (!_usable()) return Promise.resolve();
  const owner = _owner;
  _flushing = (async () => {
    try {
      const byPage = new Map();
      for (const r of await _mine()) {
        if (!byPage.has(r.pageId)) byPage.set(r.pageId, []);
        byPage.get(r.pageId).push(r);
      }
      for (const [pageId, recs] of byPage) {
        if (_owner !== owner) return;
        if (_pendingCheck && await _pendingCheck(pageId)) continue;
        recs.sort((a, b) => byAt(a, b));
        for (const batch of _batches(recs)) {
          let res;
          try {
            res = await fetch(`/content/pages/${pageId}/offline-revisions`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'same-origin',
              body: JSON.stringify({ revisions: batch.map((r) => ({ html: r.html, at: r.at })) }),
            });
          } catch { return; }
          if (res.status === 401) return;          // Sitzung weg: nach dem Login weiter
          if (res.status >= 500) break;            // Rest dieses Abschnitts beim nächsten Anlass
          if (res.status === 413 && batch.length > 1) break;
          for (const r of batch) await _store.del(r.sid);
        }
      }
    } catch { /* IndexedDB weg: nächster Anlass */ } finally { _flushing = null; }
  })();
  return _flushing;
}
