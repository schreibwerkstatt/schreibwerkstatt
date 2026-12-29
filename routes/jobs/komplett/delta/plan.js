'use strict';
// Delta-Lauf, Vorbereitung ohne KI-Call: geänderte Abschnitte → Blöcke → fertige Prompts.
// Erkennung: ../textstand.js, Bestand: db/komplett-delta-bestand.js, Wortlaut:
// public/js/prompts/komplett/delta.js, Speichern: ./save.js, Job: ../job.js.
const { groupByChapter } = require('../../shared');
const { formatAbschnitt, wrapKapitel } = require('../../shared/book-text-format');
const { prepareBookText } = require('../book-text');
const { detectTextChanges } = require('../textstand');
const { loadKatalogAnker } = require('../katalog-anker');
const { loadDeltaBestand } = require('../../../../db/komplett-delta-bestand');
const { loadHandlungsverlauf } = require('../../../../lib/handlungsverlauf');

// Zeichen Abschnittstext je Call. Kleiner heisst mehr Calls mit demselben Katalog-Vorspann,
// grösser heisst längere Antworten bis ans Output-Limit.
const DELTA_BLOCK_CHARS = 100000;
// Zusammengefasste Nachbarn vor bzw. nach jedem geänderten Abschnitt.
const UMFELD_RADIUS = 2;

/** Abschnitte in Lesereihenfolge zu Blöcken ≤ `limit`. Ein Abschnitt wird nie geteilt:
 *  das Modell soll sagen, was in ihm NICHT mehr steht, das geht nur am ganzen Text. */
function planDeltaBlocks(pages, limit = DELTA_BLOCK_CHARS) {
  const blocks = [];
  let cur = null, size = 0;
  for (const p of pages) {
    if (!cur || size + p.text.length > limit) { cur = []; blocks.push(cur); size = 0; }
    cur.push(p);
    size += p.text.length;
  }
  return blocks;
}

function formatDeltaText(pages) {
  const { groupOrder, groups } = groupByChapter(pages);
  return groupOrder.map(k => {
    const g = groups.get(k);
    return wrapKapitel(g.name, g.pages.map(p => formatAbschnitt(p, { id: `A${p.id}` })).join('\n\n'));
  }).join('\n\n');
}

/** Inhaltsangaben rund um die Abschnitte eines Blocks. Geänderte Abschnitte fallen weg
 *  (im Block stehen sie im Volltext, sonst wäre die Angabe überholt), veraltete ebenso. */
function pickUmfeld(items, blockIds, changedIds, radius = UMFELD_RADIUS) {
  const near = new Set();
  items.forEach((it, i) => {
    if (!blockIds.has(it.page_id)) return;
    for (let j = Math.max(0, i - radius); j <= Math.min(items.length - 1, i + radius); j++) near.add(j);
  });
  return [...near].sort((a, b) => a - b).map(i => items[i])
    .filter(it => it.inhalt && !it.stale && !changedIds.has(it.page_id))
    .map(it => ({ titel: it.page_name, kapitel: (it.path || []).join(' › '), inhalt: it.inhalt }));
}

/**
 * `blocks`: Abschnitte je Call. `prepare(block)` baut Bestand + Prompt eines Blocks erst
 * unmittelbar vor seinem Call: so stehen die Figuren und Schauplätze, die ein früherer
 * Block angelegt hat, schon in der Liste.
 * @returns {{ changes, blocks: Array<object[]>, prepare: (block) => { pageIds, chars, bestand, prompt } }}
 */
async function buildDeltaPlan({ bookId, userEmail, bookName, prompts, blockChars = DELTA_BLOCK_CHARS, onProgress = null, signal = null }) {
  const changes = await detectTextChanges(bookId, userEmail, { onProgress, signal });
  if (!changes.changed.length) return { changes, blocks: [], prepare: null };
  const { items } = await loadHandlungsverlauf(bookId);
  const changedIds = new Set(changes.changed.map(p => p.id));
  // Kopien: prepareBookText bereinigt in place, `changes.contents` trägt den Text der Erkennung.
  const pages = changes.changed.map(p => ({ ...p }));
  prepareBookText(pages, { cloud: true });
  const prepare = (block) => {
    const pageIds = block.map(p => p.id);
    const bestand = loadDeltaBestand(bookId, userEmail, pageIds);
    const prompt = prompts.buildKomplettDeltaPrompt({
      bookName, katalogBlock: loadKatalogAnker(bookId, userEmail)?.block || null, bestand, text: formatDeltaText(block),
      umfeld: pickUmfeld(items, new Set(pageIds), changedIds),
    });
    return { pageIds, chars: block.reduce((s, p) => s + p.text.length, 0), bestand, prompt };
  };
  return { changes, blocks: planDeltaBlocks(pages, blockChars), prepare };
}

module.exports = { buildDeltaPlan, planDeltaBlocks, formatDeltaText, pickUmfeld, DELTA_BLOCK_CHARS };
