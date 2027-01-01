'use strict';
// Wortschatz-Analyse eines Buchs vom Text bis zur speicherfertigen Zeile — läuft im
// Worker (lib/worker-task/tasks.js#analyzeLexicon). Text lesen und die Referenztabelle
// bauen gehören dazu: ginge beides über die Thread-Grenze, kopierte der Hauptprozess
// einen ganzen Buchtext hin und zwei Wortlisten zurück, jeweils am Stück.

const contentStore = require('../content-store');
const logger = require('../../logger');
const { throwIfAborted } = require('../abort');
const { analyzeBook, LEXICON_VERSION } = require('../lexicon');
const { findDialogRanges, buildFigureNamePatterns } = require('../page-index');
const { loadReferenceCorpus } = require('../../db/lexicon');

// Gespeicherte Referenz-Frequenztabelle (`book_lexicon.freq_json`). Nur für die
// Keyness ANDERER Bücher — nicht für die Anzeige.
//
// Gekappt wird über eine MINDESTHÄUFIGKEIT, nicht über einen Rang. Der Unterschied
// ist nicht kosmetisch: bei einem Rangdeckel liegt die Kappungsgrenze irgendwo im
// zweistelligen Bereich, und ein Wort, das die Referenz deshalb nicht kennt, sieht
// aus wie ein Wort, das es dort nie gibt. Die Keyness entscheidet über die AUSWAHL der
// Wortliste mit — die Auswahl würde bevorzugt Terme greifen, deren Wert allein aus der
// Kappung stammt.
// Bei 3 ist der verbleibende Fehler auf zwei Vorkommen begrenzt. Der Rangdeckel
// bleibt als Notbremse gegen ein absurd langes Buch stehen; greift er, steigt die
// Kappungsgrenze wieder — `loadReferenceCorpus` liest sie pro Buch aus der Tabelle
// selbst (`upper`) und die Auswahl wird von allein vorsichtiger.
const REF_MIN_COUNT = 3;
const REF_TERM_LIMIT = 40000;

// Referenztabelle dieses Buchs: alle Terme ab der Mindesthäufigkeit, absteigend
// sortiert (damit ein greifender Notbremsen-Deckel die seltensten trifft).
function buildFreqJson(freq) {
  const rows = [...freq.entries()]
    .filter(([, count]) => count >= REF_MIN_COUNT)
    .sort((a, b) => b[1] - a[1])
    .slice(0, REF_TERM_LIMIT);
  const obj = {};
  for (const [term, count] of rows) obj[term] = count;
  return JSON.stringify(obj);
}

/** `metas`: [{ id, chapterId }] in Leserichtung. `onLoaded()` nach dem Lesen. */
async function scanBook(metas, { bookId, userEmail, language, nameStopwords, figures }, { signal = null, onLoaded = () => {} } = {}) {
  const loaded = await contentStore.loadPagesBatch(metas.map(m => ({ id: m.id })), { userEmail }, {
    onError: (p, e) => { logger.warn(`Seite ${p.id} nicht ladbar: ${e.message}`); return null; },
  });
  const chapterById = new Map(metas.map(m => [m.id, m.chapterId]));
  const pages = loaded.filter(Boolean)
    .map(pd => ({ page_id: pd.id, chapter_id: chapterById.get(pd.id) ?? null, html: pd.html || '' }));
  onLoaded();

  const reference = loadReferenceCorpus(bookId, LEXICON_VERSION, language);
  const { freq, termFreq, ...result } = await analyzeBook(pages, {
    language, nameStopwords, reference,
    idiolect: { figures, deps: { findDialogRanges, buildFigureNamePatterns } },
    onYield: signal ? async () => throwIfAborted(signal) : undefined,
  });
  // Referenz in der Einheit der Wortlisten (Grundformen bei Deutsch), sonst
  // verglichen die anderen Bücher „gehen" mit „ging".
  result.stats.freq_json = buildFreqJson(termFreq || freq);
  return { ...result, reference: reference && { books: reference.books, absentBound: reference.absentBound } };
}

module.exports = { scanBook };
