'use strict';
// Mechanik der Figuren-Beleg-Jobs (Alters-Analyse routes/jobs/figur-alter.js,
// Schulweg-Vorschlag routes/jobs/schulweg-vorschlag.js, Berufsweg-/Hobby-Vorschlag
// routes/jobs/stationen-vorschlag.js): Buchtext je Abschnitt, Name → Figur für
// die Modell-Antwort, und die Bündel-Schleife über die KI-Aufrufe. Die Bündel-
// Schleife nutzt zusätzlich die Nähe-Einschätzung (routes/jobs/figuren-naehe.js,
// Bündel aus Beziehungen statt Figuren). Fachlich (welche Stellen, welcher
// Prompt, welche Prüfung) bleibt jeder Job für sich.

const { foldWord } = require('../../../lib/figure-age');
const { updateJob } = require('./jobs');
const { loadOrderedBookContents, loadPageContents } = require('./loader');
const { htmlToTextForPrompt } = require('./ai');
const { bookTextOpts } = require('./section-reader');

/** Prompt-Text je Abschnitt des Buchs (Lesereihenfolge), einzeilig. */
async function loadFigurePageTexts(bookId, userEmail, signal) {
  const { chMap, pages } = await loadOrderedBookContents(bookId);
  const textOpts = bookTextOpts(bookId, userEmail);
  const contents = await loadPageContents(pages, chMap, 1, null, signal, { keepHtml: true, ...textOpts });
  return contents.filter(p => p.html || p.text)
    .map(p => ({ page_id: p.id, text: htmlToTextForPrompt(String(p.html || p.text || '').replace(/\s+/g, ' '), textOpts) }));
}

/**
 * Name aus der Modell-Antwort → Figur (Schlüssel: foldWord). Ein Kurzname wird nur
 * eingetragen, wenn er EINDEUTIG ist: haben zwei Figuren dieselbe «Anna», ist die
 * Zuordnung geraten — und ein falsch zugeordneter Befund ist schlimmer als ein
 * fehlender (er steht mit Beleg da und sieht dadurch besonders glaubwürdig aus).
 * Dasselbe gilt für zwei Figuren mit gleichem Vollnamen: deren Funde fallen weg
 * (der Job zählt sie als `verworfen.figur`), statt still der ersten zuzufallen.
 */
function figureNameLookup(figuren) {
  const fullCount = new Map();
  const shortCount = new Map();
  for (const f of figuren) {
    const full = foldWord(f.name);
    if (full) fullCount.set(full, (fullCount.get(full) || 0) + 1);
    const k = foldWord(f.kurzname);
    if (k) shortCount.set(k, (shortCount.get(k) || 0) + 1);
  }
  const lookup = new Map();
  for (const f of figuren) {
    const full = foldWord(f.name);
    if (full && fullCount.get(full) === 1) lookup.set(full, f);
  }
  for (const f of figuren) {
    const k = foldWord(f.kurzname);
    if (k && shortCount.get(k) === 1 && !fullCount.has(k)) lookup.set(k, f);
  }
  return lookup;
}

/**
 * Bündel nacheinander ans Modell geben. Arbeitsliste statt fester Schleife: reisst
 * ein Bündel am Output-Cap (viele Funde in einem Bündel), wird es halbiert und beide
 * Hälften laufen einzeln — statt den ganzen Lauf mit `aiTruncated` zu verwerfen.
 * Ein einzelner Eintrag (Figur, Beziehung), der allein nicht passt, bleibt ein
 * Fehler (dann ist das Cap schlicht zu klein).
 *
 * @param {object[][]} queue  Bündel (werden verbraucht)
 * @param {object} o
 * @param {string} o.jobId
 * @param {string} o.statusText   i18n-Key der Phase (Parameter done/total)
 * @param {string} o.logLabel     Präfix der Warnung beim Teilen
 * @param {object} o.logger
 * @param {() => void} o.throwIfAborted
 * @param {number} o.aiFrom, o.aiTo  Fortschrittsbereich der KI-Phase
 * @param {(bundle: object[], from: number, to: number) => Promise<object>} o.ask
 * @param {(result: object, bundle: object[]) => void} o.consume
 */
async function askInBundles(queue, { jobId, statusText, logLabel, logger, throwIfAborted, aiFrom, aiTo, ask, consume }) {
  let done = 0;
  while (queue.length) {
    throwIfAborted();
    const bundle = queue.shift();
    const total = done + queue.length + 1;
    const from = aiFrom + Math.floor((done / total) * (aiTo - aiFrom));
    const to = aiFrom + Math.floor(((done + 1) / total) * (aiTo - aiFrom));
    updateJob(jobId, { statusText, statusParams: { done: done + 1, total }, progress: from });
    let result;
    try {
      result = await ask(bundle, from, to);
    } catch (e) {
      if (e?.message === 'job.error.aiTruncated' && bundle.length > 1) {
        const mid = Math.ceil(bundle.length / 2);
        queue.unshift(bundle.slice(0, mid), bundle.slice(mid));
        logger.warn(`${logLabel}: Bündel mit ${bundle.length} Einträgen am Output-Cap abgeschnitten – wird geteilt.`);
        continue;
      }
      throw e;
    }
    consume(result, bundle);
    done++;
  }
}

module.exports = { loadFigurePageTexts, figureNameLookup, askInBundles };
