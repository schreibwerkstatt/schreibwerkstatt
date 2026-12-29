'use strict';
// Indikation im Start-Modal: wie viel hat sich seit der letzten Komplettanalyse
// geändert, und lohnt sich ein neuer Lauf? Rechenlogik + Schwellen in
// lib/komplett-delta.js, Lesepfade in db/komplett-delta.js. Kein KI-Call — die
// Antwort muss beim Öffnen des Modals sofort da sein und darf nichts kosten.
//
// Gelesen wird derselbe Seitensatz wie im Job (loadOrderedBookContents +
// loadPageContents, ausgeschlossene Kapitel und Stub-Abschnitte fallen weg), damit
// „Anteil am Buch" sich auf den Text bezieht, den die Analyse tatsächlich sieht.
const { loadOrderedBookContents, loadPageContents } = require('../shared/loader');
const { komplettTextOpts } = require('./job-shared');
const { lastKomplettRun, lastKatalogRun, deletionsSince } = require('../../../db/komplett-delta');
const { listKatalogAnker } = require('../../../db/katalog-anker');
const { textDelta, catalogWordSet, novelNames, affectedFigures, komplettVerdict } = require('../../../lib/komplett-delta');
const { loadCheckpoint } = require('../../../db/schema');
const { CONSOLIDATION_CP_TYPE } = require('../../../db/komplett-page-state');
const { MIN_PAGE_CHARS, detectTextChanges, geleseneFassungen } = require('./textstand');
const { timelineOpen } = require('../../../db/komplett-zeitstrahl-stand');
const { forecastExtractCache } = require('./extract-plan');
const { createPacer } = require('../../../lib/yield-loop');
const logger = require('../../../logger');

const CAP_WORD = /[A-ZÄÖÜ][\p{L}\-']*/gu;

/** Was ein Delta-Lauf lesen würde, und wie viel sich seit dem letzten VOLLlauf summiert
 *  hat (`driftRatio`, Zeichen seither gespeicherter Abschnitte am Buch). `zeitstrahlOffen`:
 *  der Zeitstrahl passt nicht zu den Ereignissen. `geloescht`: Abschnitte, die seit dem
 *  letzten Volllauf gelöscht wurden — ihr Bezug im Katalog ist mit ihnen weg, ihre Einträge
 *  findet erst ein Volllauf wieder. null = nie analysiert. */
function _deltaForecast(bookId, userEmail, c) {
  const { contents, totalChars } = c;
  if (c.basis === 'none') return null;
  const full = lastKomplettRun(bookId, userEmail);
  const since = full?.started_at || full?.ended_at || null;
  const drift = since && totalChars
    ? contents.reduce((s, p) => s + (p.updated_at > since ? p.text.length : 0), 0) / totalChars
    : 0;
  return {
    changed: c.changed.length, removed: c.removedIds.length, total: contents.length,
    ratio: c.changedRatio, driftRatio: Math.max(drift, c.changedRatio), sicher: c.sicher,
    zeitstrahlOffen: timelineOpen(bookId, userEmail),
    geloescht: since ? deletionsSince(bookId, since).n : 0,
  };
}

async function computeKomplettDelta(bookId, userEmail) {
  const run = lastKatalogRun(bookId, userEmail);
  const { chMap, pages } = await loadOrderedBookContents(bookId);
  const textOpts = komplettTextOpts(bookId, userEmail);
  const contents = await loadPageContents(pages, chMap, MIN_PAGE_CHARS, null, null, textOpts);
  const changes = await detectTextChanges(bookId, userEmail, { contents });
  const { totalChars } = changes;

  const lastRun = run ? {
    endedAt: run.ended_at,
    tokens: (run.tokens_in || 0) + (run.tokens_out || 0),
    usd: run.usd != null ? run.usd : null,
    delta: run.delta,
  } : null;
  const textstand = _deltaForecast(bookId, userEmail, changes);
  if (!run) {
    return { lastRun, totalChars, textstand, verdict: komplettVerdict({ hasRun: false }) };
  }

  const since = run.started_at || run.ended_at;
  const { changed } = changes;
  const fassungen = await geleseneFassungen(bookId, userEmail, changes, changed.map(p => p.id));
  const pace = createPacer();

  let added = 0, removed = 0, newPages = 0, approx = false;
  const addedSentences = [];
  const oldTexts = [];
  const changedIds = new Set();
  const chapters = new Map(); // chapter_id → geänderte Zeichen
  for (const p of changed) {
    await pace();
    const alt = fassungen.get(p.id);
    let d;
    if (alt.text != null) {
      oldTexts.push(alt.text);
      d = textDelta(alt.text, p.text);
      if (!alt.genau) approx = true;
    } else {
      // Nie gelesen oder keine frühere Fassung mehr da: beides zählt als ganz neu.
      d = textDelta('', p.text);
      if (alt.neu) newPages++;
      else approx = true;
    }
    if (d.added + d.removed === 0) continue;
    changedIds.add(p.id);
    added += d.added;
    removed += d.removed;
    addedSentences.push(...d.addedSentences);
    const key = p.chapter_id ?? 0;
    chapters.set(key, (chapters.get(key) || 0) + d.added + d.removed);
  }

  const del = deletionsSince(bookId, since);
  const deletedPages = del?.n || 0;
  // Gelöschter Text zählt mit — grob über die HTML-Länge, Tags machen ihn etwas grösser.
  removed += Math.round((del?.html_len || 0) * 0.85);

  // Bekannte Wörter: unveränderter Buchtext, der alte Stand geänderter Abschnitte
  // und die Katalog-Namen. Ein Name, der dort schon steht, ist dem letzten Lauf begegnet.
  const katalog = listKatalogAnker(bookId, userEmail);
  const known = catalogWordSet(katalog);
  const addCaps = (text) => { for (const m of text.matchAll(CAP_WORD)) known.add(m[0]); };
  for (const p of contents) { if (!changedIds.has(p.id)) addCaps(p.text); await pace(); }
  for (const t of oldTexts) addCaps(t);
  const names = novelNames(addedSentences, known);
  const figures = affectedFigures(addedSentences, katalog.figuren);

  const changedChars = added + removed;
  const verdict = komplettVerdict({
    hasRun: true, totalChars, changedChars, newPages, deletedPages, novelNameCount: names.length,
  });
  // Ein Delta-Lauf kann Abschnitte ausgelassen haben (Block ausgefallen): seit seinem Start
  // hat sich dann nichts geändert, offen ist trotzdem etwas. Ebenso ein fehlender Zeitstrahl
  // und ein Schritt, der im letzten Volllauf ausfiel (job-komplett.js, Marker `offen`).
  const katalogOffen = !!loadCheckpoint(CONSOLIDATION_CP_TYPE, bookId, userEmail)?.offen?.length;
  if (verdict.level === 'skip' && (katalogOffen || textstand?.changed || textstand?.removed || textstand?.zeitstrahlOffen)) verdict.level = 'optional';
  const topChapters = [...chapters.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([id, chars]) => ({ id: id || null, chars }));

  // Wie viel der Extraktion aus dem Delta-Cache käme (dieselben Keys wie der Job). Ein
  // Volllauf nach einer Prompt- oder Modelländerung soll vor dem Start sichtbar sein,
  // nicht erst an der Laufzeit. Nicht-fatal: ohne Prognose bleibt der Rest der Indikation.
  let extract = null;
  try {
    extract = await forecastExtractCache(bookId, userEmail, contents);
  } catch (e) {
    logger.warn(`Komplett-Prognose (Extraktions-Cache) fehlgeschlagen: ${e.message}`);
  }

  return {
    lastRun,
    totalChars,
    extract,
    textstand,
    changedChars,
    added,
    removed,
    changedPages: changedIds.size,
    newPages,
    deletedPages,
    chapterCount: chapters.size,
    topChapters,
    novelNames: names,
    affectedFigures: figures,
    approx,
    katalogOffen,
    verdict,
  };
}

module.exports = { computeKomplettDelta };
