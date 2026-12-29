'use strict';
// Ausgefallene Schritte und Kapitel eines Laufs: melden, fürs Nachholen vormerken und den
// Bestand ausgefallener Kapitel schützen.

/** Ein Katalog-Schritt lief nur ersatzweise: Warnung fürs Job-Ergebnis. `nachholbar` merkt
 *  ihn zusätzlich vor (`ctx.katalogOffen`): dann gilt der Konsolidierungs-Checkpoint nicht,
 *  und der nächste Lauf holt den Schritt nach (docs/komplett.md F5). Nicht nachholbar ist,
 *  was derselbe Text wieder gleich ergäbe, etwa eine Antwort über dem Ausgabe-Limit. */
function warnDegraded(ctx, key, { params = null, nachholbar = true } = {}) {
  ctx.warnings?.push(params ? { key, params } : { key });
  if (nachholbar) ctx.katalogOffen?.add(key);
}

/** Führt eine nicht-kritische Phase aus – Fehler werden geloggt, nicht geworfen.
 *  `onFail`: meldet den Ausfall im Job-Ergebnis (`warnDegraded`). */
async function runNonCritical(label, fn, log, { onFail = null } = {}) {
  try {
    return await fn();
  } catch (e) {
    // Lazy require: `shared/jobs` öffnet beim Laden die DB-Verbindung. Dieses Modul
    // wird von Tests vor bootstrap() geladen (komplett.test.js) — ein Top-Level-
    // Import bände die Verbindung an das DB_PATH von davor statt an die Test-DB.
    const { i18nErrText } = require('../shared/jobs');
    log.warn(`${label} fehlgeschlagen (ignoriert): ${i18nErrText(e)}`);
    onFail?.();
    return null;
  }
}

/** Kapitel-IDs der Seiten ausgefallener Chunks (pure). Ein Chunk ist ein Kapitel oder ein
 *  Teil davon; seine Seiten tragen `chapter_id` (Seiten ohne Kapitel zählen nicht). */
function failedChunkChapterIds(chunks) {
  const ids = new Set();
  for (const c of chunks || []) for (const p of c?.pages || []) if (p?.chapter_id != null) ids.add(p.chapter_id);
  return [...ids];
}

/** Was in Phase 1 ausfiel. `runPhase1` gibt es als Ergebnis zurück, der Job hängt es als
 *  `ctx.ausfall` an (job-komplett.js) — gesetzt wird es nur dort.
 *  - teilweise:  irgendein Teilpass fehlt → kein Checkpoint, Textstand rückt nicht vor
 *  - faktenGanz: der Fakten-Pass des ganzen Buchs fehlt → bestehende Welt-Fakten bleiben
 *  - kapitelIds: Kapitel ohne Extraktion → ihr Bestand bleibt beim Speichern stehen */
const KEIN_AUSFALL = Object.freeze({ teilweise: false, faktenGanz: false, kapitelIds: Object.freeze([]) });

/** Kapitel-IDs, deren Phase-1-Extraktion in diesem Lauf ausgefallen ist. Was dort im Katalog
 *  steht, bleibt beim Speichern stehen: ein ausgefallenes Kapitel ist keine Aussage «hier
 *  gibt es nichts». IDs, nicht Namen: gleichnamige Kapitel fehlen in chNameToId
 *  (chapterNameMap verwirft mehrdeutige Namen), ihr Bestand ginge sonst verloren. */
function skippedChapterIds(ctx) {
  return new Set((ctx?.ausfall?.kapitelIds || []).filter(id => id != null));
}

module.exports = {
  runNonCritical, warnDegraded, failedChunkChapterIds, skippedChapterIds, KEIN_AUSFALL,
};
