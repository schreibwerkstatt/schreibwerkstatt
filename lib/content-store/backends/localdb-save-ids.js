'use strict';
// Save-Kennungen des Page-Writes (Migration 331, Client-Vertrag docs/clients.md
// → «Save-Kennung»): Auflösung aus dem Body und Replay-Erkennung für
// localdb.js#savePage.
//
// `save_id` schickt der Client. `merged_save_id` setzt nur der Server-Merge
// (routes/content/pages.js#_mergeStaleWrite; der Route-Handler verwirft das
// Feld aus dem Request). Gespeichert wird es mit Präfix: eine Wiederholung
// desselben Pushs wird so als Replay erkannt, der Stand gilt aber nie als
// «eigener» Vorgänger (`own_save_ids` enthält nur nackte UUIDs) — er enthält
// fremde Blöcke, die der Client erst mit der Antwort sieht. Nach aussen
// (`last_save_id`) erscheint er als `null`.

const { db } = require('../../../db/connection');

const MERGED_SAVE_PREFIX = 'merged:';

function resolveSaveIds(body) {
  const saveId = typeof body?.save_id === 'string' && body.save_id ? body.save_id : null;
  const mergedSaveId = !saveId && typeof body?.merged_save_id === 'string' && body.merged_save_id ? body.merged_save_id : null;
  return {
    replayId: saveId || mergedSaveId,
    storedSaveId: saveId || (mergedSaveId ? MERGED_SAVE_PREFIX + mergedSaveId : null),
    ownSaveIds: Array.isArray(body?.own_save_ids) ? body.own_save_ids : [],
  };
}

// Ist der aktuelle Stand schon von diesem Push geschrieben (Antwort verloren)?
// `null` = nein; sonst `{ merged }` — war es ein Server-Merge, trägt die
// Replay-Antwort `merged` wie die ursprüngliche.
function findReplay(pageId, replayId) {
  if (!replayId) return null;
  const cur = db.prepare('SELECT last_save_id FROM pages WHERE page_id = ?').get(pageId);
  if (!cur) return null;
  if (cur.last_save_id === replayId) return { merged: false };
  if (cur.last_save_id === MERGED_SAVE_PREFIX + replayId) return { merged: true };
  return null;
}

const publicSaveId = (v) => (v && !v.startsWith(MERGED_SAVE_PREFIX) ? v : null);

module.exports = { resolveSaveIds, findReplay, publicSaveId };
