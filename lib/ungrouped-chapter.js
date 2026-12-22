'use strict';
// Ersatz-Kapitelname für Abschnitte ohne Kapitel. Er geht als Kapitelname in
// die KI-Prompts (groupByChapter) und kommt in `kapitel`/`seite`-Feldern der
// Antworten zurück; dort ist er ein Marker, kein echter Abschnittstitel.
// Ältere Analyse-Daten tragen noch den früheren Namen «Sonstige Seiten» —
// `isUngroupedChapterName` erkennt beide.

const UNGROUPED_CHAPTER_NAME = 'Sonstige Abschnitte';
const LEGACY_UNGROUPED_NAMES = new Set([UNGROUPED_CHAPTER_NAME, 'Sonstige Seiten']);

function isUngroupedChapterName(name) {
  return LEGACY_UNGROUPED_NAMES.has(name);
}

// Abschnittsname aus einer KI-Antwort (`seite`), bevor er auf eine page_id aufgelöst
// wird: der Ersatzname für Abschnitte ohne Kapitel ist nie ein Abschnitt. Der Name
// eines der genannten Kapitel ist eine Feld-Verwechslung der KI — ausser eines dieser
// Kapitel hat einen Abschnitt genau dieses Namens (Buch mit einem Abschnitt je
// Kapitel, gleich benannt). Name und Abschnitt typografisch tolerant verglichen
// (db/write-helpers.js#normPageRef). Liefert den verwendbaren Namen oder null.
// `kapitelNamen`/`chapterIds`: ein Wert oder eine Liste; `pageNameToIdByChapter` aus
// routes/jobs/shared/loader.js#idMapsFromContents (Schlüssel 0 = ohne Kapitel).
function usablePageRef(seite, kapitelNamen, chapterIds, pageNameToIdByChapter) {
  if (!seite || isUngroupedChapterName(seite)) return null;
  const { normPageRef, pageIdInChapter } = require('../db/write-helpers');
  const namen = (Array.isArray(kapitelNamen) ? kapitelNamen : [kapitelNamen]).filter(Boolean).map(normPageRef);
  if (!namen.includes(normPageRef(seite))) return seite;
  const ids = Array.isArray(chapterIds) ? chapterIds : [chapterIds];
  for (const id of ids) {
    if (pageIdInChapter(pageNameToIdByChapter, id, seite) != null) return seite;
  }
  return null;
}

module.exports = { UNGROUPED_CHAPTER_NAME, isUngroupedChapterName, usablePageRef };
