'use strict';
// Eingaben des Wortschatz-Scans und ihre Signatur. Drei Konsumenten, eine Rechnung:
// der Job (Delta-Skip), der Nacht-Cron (legt für ein unverändertes Buch gar keinen
// Job an) und der Lesepfad GET /lexicon/:book_id (`outdated`: der Text hat sich
// seit dem Scan geändert — die Karte frischt dann selbst auf). Läge die Rechnung
// zweimal, meldete die Karte „veraltet", während der Job „unverändert" quittiert.

const crypto = require('crypto');
const { db } = require('../db/connection');
const lexiconDb = require('../db/lexicon');
const contentStore = require('./content-store');
const { buildNameStopwords, LEXICON_VERSION } = require('./lexicon');
const { loadBookProperNames } = require('./proper-names');
const { figureAliasesSql } = require('../db/figures/aliases');

// Text-Signatur des Buchstands: Seiten-IDs, ihr Kapitel und ihre `updated_at` in
// Leserichtung, plus die Analyse-Version. Die Reihenfolge gehört mit hinein — eine
// Umsortierung der Kapitel verschiebt die MATTR-Fenster. Das Kapitel auch: Ziehen
// im Baum (db/book-order.js#materializeTree) ändert `chapter_id`, aber nicht
// `updated_at`; wandert der letzte Abschnitt eines Kapitels an den Anfang des
// nächsten, bleibt die Leserichtung gleich, Kapitel-Band und Streuung nicht.
// Sie geht in die Referenz-Fingerabdrücke der ANDEREN Bücher ein (siehe
// computeInputSig).
function computeContentSig(orderedPages) {
  const h = crypto.createHash('sha1');
  h.update(`v${LEXICON_VERSION}`);
  for (const p of orderedPages) h.update(`|${p.page_id}@${p.chapter_id ?? ''}:${p.updated_at || ''}`);
  return h.digest('hex');
}

// Eingangs-Signatur: ALLES, wovon das Ergebnis abhängt. Neben dem Text sind das
// die Namensliste (eine neue Figur muss aus den Lieblingswörtern verschwinden, auch
// wenn keine Seite geändert wurde) und der Stand der Referenzbücher (Keyness,
// auffällige Wörter, Einmalwort-Reihenfolge). Ohne die Referenz bliebe ein Buch,
// das in einer frischen Installation vor allen anderen gescannt wurde, für immer
// ohne Keyness — jede folgende Nacht hätte es als „unverändert" übersprungen.
function computeInputSig(contentSig, nameWords, figureNames, refFingerprint) {
  const h = crypto.createHash('sha1');
  h.update(contentSig);
  h.update('|names:' + [...nameWords].sort().join(','));
  h.update('|figs:' + [...figureNames].sort().join(','));
  h.update('|ref:' + refFingerprint);
  return h.digest('hex');
}

// Eigennamen (Figuren, Orte) als Zusatz-Stoppwörter. Ohne sie führt die Figur,
// die auf jeder Seite vorkommt, die Lieblingswort-Liste an — kein Stilbefund.
// Welche Einträge Namen sind und welche Beschreibungen, entscheidet
// lib/proper-names.js (dieselbe Quelle wie die Wiederholungs-Metrik); Zerlegung,
// Genitiv und Normalisierung in lib/lexicon/names.js. `figures` (alle, auch beschreibend
// benannte) braucht der Idiolekt — mit allen Namensspalten (weitere Rufnamen,
// Aliasse), die lib/figure-name-patterns.js#buildFigureNamePatterns kennt.
const _stmtFigures = db.prepare(`SELECT f.id, f.name, f.kurzname, f.weitere_namen, f.namenlos, ${figureAliasesSql('f')} AS aliases
  FROM figures f WHERE f.book_id = ? AND COALESCE(f.stale, 0) = 0`);
function loadScanNames(bookId) {
  const figures = _stmtFigures.all(bookId);
  const names = loadBookProperNames(bookId);
  return { figures, stopwords: buildNameStopwords(names) };
}

// Eingaben des Scans und ihre Signatur: Seitenstände, Namens-Stoppwörter,
// Figuren, Sprache, Referenzkorpus. `flat` = contentStore.flattenTree(bookTree).
function scanInputs(bookId, flat) {
  const metas = flat.map(f => ({ id: f.page.id, chapterId: f.chapterId, updated_at: f.page.updated_at }));
  const sig = computeContentSig(metas.map(m => ({ page_id: m.id, chapter_id: m.chapterId, updated_at: m.updated_at })));
  const names = loadScanNames(bookId);
  // Die Sprache wählt Funktionswörter, Referenz und Vergleichs-Mediane — und geht
  // in die Signatur, sonst bliebe ein umgestelltes Buch als „unverändert" stehen.
  const language = lexiconDb.bookLanguage(bookId);
  const inputSig = computeInputSig(
    sig, names.stopwords, names.figures.map(f => `${f.id}:${f.name}:${f.kurzname || ''}:${f.weitere_namen || ''}:${f.aliases || ''}:${f.namenlos ?? ''}`),
    `${language}:${lexiconDb.referenceFingerprint(bookId, LEXICON_VERSION, language)}`,
  );
  return { metas, sig, names, language, inputSig };
}

function isUnchanged(bookId, inputSig) {
  const prev = lexiconDb.getLexiconSignature(bookId);
  return !!prev && prev.input_sig === inputSig && prev.lexicon_version === LEXICON_VERSION;
}

// Hat sich seit dem gespeicherten Scan etwas geändert, wovon das Ergebnis abhängt
// (Text, Namen, Sprache, Referenz, Analyse-Version)? `false` ohne Scan — dann gibt
// es nichts, was veralten könnte; die Karte zeigt den Erst-Scan-Knopf.
async function lexiconOutdated(bookId, ctx) {
  if (!lexiconDb.getLexiconSignature(bookId)) return false;
  const flat = contentStore.flattenTree(await contentStore.bookTree(bookId, ctx));
  if (!flat.length) return false;
  return !isUnchanged(bookId, scanInputs(bookId, flat).inputSig);
}

module.exports = {
  computeContentSig, computeInputSig, loadScanNames, scanInputs, isUnchanged, lexiconOutdated,
};
