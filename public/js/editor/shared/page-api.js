// Dünner Save-Wrapper. Alle Save-Pfade (Notebook, Focus, Book-Editor,
// Lektorat-/Chat-Apply) rufen diese Funktion mit dem reinen PUT-Body aus
// buildSavePayload, damit Payload-Schema + Source-Whitelist nicht pro
// Aufrufer driften. Die Offline-Queue-Anbindung (writeDraft, online-Retry)
// bleibt am Editor-Lifecycle und wird hier nicht gekapselt — sie hängt am
// Karten-State (`saveOffline`, `_onlineHandler`), den eine pure Lib nicht
// kennen darf.
//
// Verantwortung dieser Datei:
//   - PUT-Aufruf an /content/pages/:id über contentRepo
//   - Conflict-Body normalisieren (409 PAGE_CONFLICT)
//
// Nicht hier:
//   - Draft-Schreiben in localStorage (gehört in editor/draft-storage.js)
//   - Status-Banner / setStatus (gehört in Karte)
//   - Listener-Lifecycle (gehört in Karte)

import { contentRepo } from '../../repo/content.js';
import { buildSavePayload } from './save-pipeline.js';

// Führt den PUT durch. Wirft mit dem ursprünglichen Error-Objekt — Aufrufer
// entscheidet, ob 409 als Konflikt-Modal oder als stilles Banner gerendert
// wird (saveEdit vs. quickSave-Pfad).
// `writer` (`notebook`/`book`/`outbox`) + `extraOwnSaveIds`: Save-Kennungen für
// die Eigen-Save-Erkennung bei verlorener Antwort (repo/save-ids.js).
// `timeoutMs`: kürzerer Write-Timeout (Notebook-Editor); ohne Angabe der
// Repo-Default.
export async function savePage(pageId, { html, source, expectedUpdatedAt, reason, writer = null, extraOwnSaveIds = [], timeoutMs }) {
  const payload = buildSavePayload({ html, source, expectedUpdatedAt, reason });
  const run = contentRepo.savePage(pageId, payload, { writer, extraOwnSaveIds, ...(timeoutMs ? { timeoutMs } : {}) });
  const key = Number(pageId);
  if (!inFlight.has(key)) inFlight.set(key, new Set());
  inFlight.get(key).add(run);
  try { return await run; } finally {
    const runs = inFlight.get(key);
    runs.delete(run);
    if (!runs.size) inFlight.delete(key);
  }
}

// Laufende Saves je Abschnitt. Die Outbox wartet sie ab: überholte sie den Autosave
// des eben verlassenen Editors, liefe der auf den eigenen neueren Text in einen Konflikt.
const inFlight = new Map();
const SETTLE_MAX_MS = 5000;

/** false = ein Save hängt noch: der Aufrufer kommt später wieder, statt alles
 *  andere bis zu dessen Timeout aufzuhalten. */
export async function pageSavesSettled(pageId) {
  const runs = inFlight.get(Number(pageId));
  if (!runs?.size) return true;
  let timer;
  const late = new Promise((r) => { timer = setTimeout(r, SETTLE_MAX_MS, false); });
  const done = await Promise.race([Promise.allSettled([...runs]).then(() => true), late]);
  clearTimeout(timer);
  // Einen Task lang warten: der Aufrufer des Saves räumt danach seinen Entwurf
  // bzw. setzt ihn auf die neue Basis.
  if (done) await new Promise((r) => { setTimeout(r, 0); });
  return done;
}

// Liefert true, wenn der Error ein PAGE_CONFLICT ist (409 + code). Aufrufer
// dürfen sich auf diese Signatur verlassen, statt zwei Felder manuell zu
// vergleichen.
export function isPageConflict(err) {
  return err?.status === 409 && err?.code === 'PAGE_CONFLICT';
}

// Extrahiert die remote-User-/Timestamp-Felder aus einem PAGE_CONFLICT-Error.
// `remoteIsSelf` trennt das eigene Zweit-Gerät (Mac-Client, zweiter Laptop,
// Android) vom fremden ACL-User; `remoteDevice` trägt dessen Label. Alle
// Felder können null sein.
export function readConflictBody(err) {
  return {
    remoteUserName: err?.body?.server_editor_name || null,
    remoteUpdatedAt: err?.body?.server_updated_at || null,
    remoteIsSelf: !!err?.body?.server_is_self,
    remoteDevice: err?.body?.server_editor_device || null,
  };
}
