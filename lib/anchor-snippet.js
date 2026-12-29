'use strict';
// Fundstellen-Snippets der Ist-Index-Jobs (motif-scan, beat-anchor, figur-anchor).
// Die Jobs speichern zu jeder Fundstelle einen kurzen Textauszug, den Karten und
// der Buch-Chat als „hier steht es" zeigen. Für Seiten-Treffer kommt der Auszug
// aus dem LIVE-Seitentext: der Index-Chunk kann hinter dem Seitenstand
// zurückliegen und ist nur Wegweiser, WO auf der Seite zu suchen ist
// (lib/live-passage.js). Steht die Stelle so nicht mehr auf der Seite, liefert
// `snippetFor` null — der Aufrufer verwirft den Treffer, statt einen Satz als
// Fundstelle abzulegen, der im Buch nicht mehr steht. Szenen-Treffer behalten
// ihren Chunk-Text (die Szenen-Zusammenfassung IST dort der Inhalt).
//
// Zwei Schritte: `snippetFor` liefert die ganze Live-Passage (oder null),
// `pickSnippets` kürzt sie auf die Stelle, die zur Anfrage passt. Why: eine Passage
// ist rund viermal so lang wie ein Auszug, und die Bewertung gilt der ganzen. Ihr
// Anfang hat mit der Anfrage meist nichts zu tun — und der Sprung in den Text
// sucht die ersten Wörter des Auszugs, landete also ebenfalls daneben.
//
// Seitentexte werden pro Lauf einmal geladen (Cache im Closure): ein Motiv-Scan
// trifft dieselbe Seite für viele Motive.

const contentStore = require('./content-store');
const { htmlToPlainText } = require('./html-text');
const { bestLivePassage } = require('./live-passage');
const { snippetsForHits } = require('./snippet-rerank');

const SNIPPET_MAX = 400;
// Frist für die Auszüge EINER Anfrage im Hintergrund-Job (bis TOP_K_MAX Orte mal
// rund sechs Fenster, gemessen 6–7 ms je Fenster).
const JOB_DEADLINE_MS = 120_000;

const _TAG = /<\/?[^>]+>/g;
const _ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
function plainSnippet(s, max = SNIPPET_MAX) {
  return String(s || '').replace(_TAG, '').replace(/&(amp|lt|gt|quot|#39);/g, m => _ENT[m] || m).trim().slice(0, max);
}

/**
 * @param {number} bookId Buch des Laufs — Seiten anderer Bücher (verschoben) gelten als weg.
 * @returns {(hit: { kind: string, entity_id: number, text?: string }) => Promise<string|null>}
 */
function makeLiveSnippets(bookId) {
  const pages = new Map();
  async function pageText(pageId) {
    const id = Number(pageId);
    if (!pages.has(id)) {
      // Nur «gibt es nicht» heisst weg. Ein Lesefehler (DB gesperrt o. ä.) wirft
      // weiter: sonst verwürfe der Anker-Lauf jede Fundstelle als «nicht mehr im
      // Text» und schriebe einen leeren Ist-Index.
      const page = await contentStore.loadPage(id).catch((e) => {
        if (e?.code === 'NOT_FOUND' || e?.status === 404) return null;
        throw e;
      });
      const ok = page && (bookId == null || Number(page.book_id) === Number(bookId));
      pages.set(id, ok ? htmlToPlainText(page.html || '') : null);
    }
    return pages.get(id);
  }
  return async function snippetFor(hit) {
    if (hit.kind !== 'page') return plainSnippet(hit.text, Infinity);
    const live = await pageText(hit.entity_id);
    if (!live) return null;
    const chunk = plainSnippet(hit.text, Infinity);
    const p = bestLivePassage(live, chunk, { maxChars: Math.max(SNIPPET_MAX, chunk.length) });
    return p ? p.text.replace(/\s+/g, ' ').trim() : null;
  };
}

/**
 * Passagen auf die zur Anfrage passende Stelle kürzen: der Reranker bewertet alle
 * Fenster der Passage, ohne ihn zählt das Fenster mit den meisten Anfrage-Wörtern.
 * Der Auszug bleibt wörtlich (keine Auslassungspunkte): die Karten suchen ihn im Text.
 * Ein ausgefallener Reranker kostet nur die Wahl der Stelle, nie die Fundstelle.
 * @template {{ snippet: string }} T
 * @param {T[]} rows je Fundstelle die Passage aus `snippetFor`
 * @param {string} query Suchtext der Fundstellen
 * @param {{ signal?: AbortSignal, background?: boolean }} [opts]
 * @returns {Promise<T[]>} dieselbe Reihenfolge, `snippet` höchstens SNIPPET_MAX
 */
async function pickSnippets(rows, query, { signal, background = false } = {}) {
  if (!rows.length) return rows;
  const wins = await snippetsForHits(rows.map(r => ({ text: r.snippet })), query, SNIPPET_MAX, {
    signal, background, wholePassage: true, ...(background ? { deadlineMs: JOB_DEADLINE_MS } : {}),
  });
  return rows.map((r, i) => ({ ...r, snippet: r.snippet.slice(wins[i].start, wins[i].end).trim() }));
}

module.exports = { plainSnippet, makeLiveSnippets, pickSnippets, SNIPPET_MAX };
