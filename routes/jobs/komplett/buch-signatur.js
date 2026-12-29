'use strict';
// Signaturen über den Buchstand: Abschnitte, Bucheinstellungen und Phase-1-Katalog. Rein,
// ohne DB. Was der Call tatsächlich sendet (Modell, Effort, System-Blöcke): ./signatures.js.
const crypto = require('crypto');

/**
 * Settings-Anteil der Cache-Signatur (language/region/buchtyp/buch_kontext).
 * SSoT für Single-Pass (buildBookPagesSig) UND Multi-Pass-Chunk-Keys: beide müssen
 * bei Buchtyp-/Kontext-Wechsel invalidieren, weil diese Settings via
 * getLocalePromptsForBook (Block «VORRANGIGE ANGABEN DES AUTORS») in den
 * Extraktions-Prompt fliessen und das Ergebnis verändern.
 */
function bookSettingsSigPart(bookSettings) {
  const s = bookSettings || {};
  return `${s.language || ''}:${s.region || ''}:${s.buchtyp || ''}:${s.buch_kontext || ''}`;
}

/**
 * Signatur aller Seiten eines Buchs für den Single-Pass-Cache der Phase 1.
 * Berücksichtigt page_id, page-updated_at, chapter_id, chapter-Name sowie
 * buchtyp/buch_kontext/language – ändert sich eins davon, wird der Cache
 * invalidiert, weil die entsprechenden Prompts andere Ergebnisse liefern.
 * `cacheVersion` (model+prompts-Version) hängt zusätzlich an, damit Modell-
 * oder Schema-Änderungen alte Caches automatisch invalidieren.
 */
function buildBookPagesSig(pageContents, bookSettings, cacheVersion) {
  const pagesPart = pageContents
    .map(p => `${p.id}:${p.updated_at || ''}|${p.chapter_id ?? ''}:${p.chapter ?? ''}`)
    .sort()
    .join('|');
  return `${pagesPart}||${bookSettingsSigPart(bookSettings)}||${cacheVersion || ''}`;
}

/** Konsolidierungs-Checkpoint (F5): deterministische Signatur des assemblierten Phase-1-
 *  Katalogs + der konsolidierungs-relevanten Parameter. Ist sie unverändert, kann P2–P6
 *  (die teuren Konsolidierungs-/Urteil-Calls) übersprungen werden — der DB-Katalog ist dann
 *  bereits korrekt. `flags` enthält alles, was das Konsolidierungs-/Kontinuitäts-ERGEBNIS
 *  beeinflusst, aber NICHT in der Extraktion (cacheVersion) steckt (Konsolidierungs-Modell,
 *  Alias-/Attribut-Check-Toggles). JSON.stringify(chapters) ist bei Cache-HITs byte-stabil
 *  (genau der Fall, in dem das Short-Circuit greifen soll). Pure, testbar. */
function buildConsolidationSig(chapters, cacheVersion, flags = {}) {
  return crypto.createHash('sha256')
    .update(String(cacheVersion || ''))
    .update('|flags:' + JSON.stringify(flags))
    .update('|catalog:' + JSON.stringify(chapters || {}))
    .digest('hex');
}

module.exports = {
  bookSettingsSigPart, buildBookPagesSig, buildConsolidationSig,
};
