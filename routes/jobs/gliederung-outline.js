'use strict';
// Gliederung des Buchs für den Vorspann der Vorschlags-Chats (Ideen-Chat, Plot-Chat):
// Kapitel und Abschnitte mit Kennung, Bearbeitungsstand und — wenn Platz ist — der
// Inhaltsangabe je Abschnitt. Ein Ort für beide, damit dieselben Kennungen
// (`chapter#id`, `page#id`) und dieselbe Kürzung gelten.

const { listBookStatus } = require('../../db/redaktion');
const { summaryMap } = require('../../db/page-summaries');
const { oneLine } = require('./proposal-chat-shared');

// Länge der Inhaltsangabe je Kürzungsstufe; danach fallen sie ganz weg.
const SUMMARY_LEVELS = [400, 160];

/** Datenstand der Gliederung. `tree` = loadOrderedBookContents (Content-Store-Facade). */
function gliederungState(bookId, tree = {}) {
  const chaptersFlat = tree.chaptersFlat || [];
  const chapterDepth = new Map();
  for (const c of chaptersFlat) chapterDepth.set(c.id, c.parent_id ? (chapterDepth.get(c.parent_id) || 0) + 1 : 0);
  return {
    chaptersFlat,
    chapterDepth,
    pages: (tree.pages || []).map(p => ({ id: p.id, name: p.name || p.page_name || '', chapter_id: p.chapter_id ?? null })),
    // Bearbeitungsstand je Abschnitt (docs/bearbeitungsstand.md): «final + offene
    // Pendenz» bzw. «neuer Beat in einem fertigen Kapitel» fällt so auf.
    editStatus: listBookStatus(bookId),
    // Inhaltsangabe je Abschnitt (docs/inhaltsangaben.md): was wo geschieht.
    summaries: summaryMap(bookId),
  };
}

/** « — Stand: final (seither geändert)» oder leer. */
function standSuffix(state, pageId) {
  const e = state.editStatus?.[String(pageId)];
  if (!e?.status) return '';
  return ` — Stand: ${e.status}${e.stale ? ' (seither geändert)' : ''}`;
}

// « — Inhalt: …» (Inhaltsangabe des Abschnitts) oder leer.
function _summarySuffix(state, pageId, max) {
  const s = max ? state.summaries?.get(pageId) : null;
  return s?.inhalt ? ` — Inhalt: ${s.stale ? '(veraltet) ' : ''}${oneLine(s.inhalt, max)}` : '';
}

function _full(state, summaryMax = 0) {
  const out = [];
  const pagesByChapter = new Map();
  for (const p of state.pages) {
    const k = p.chapter_id ?? null;
    if (!pagesByChapter.has(k)) pagesByChapter.set(k, []);
    pagesByChapter.get(k).push(p);
  }
  const suffix = (p) => standSuffix(state, p.id) + _summarySuffix(state, p.id, summaryMax);
  for (const c of state.chaptersFlat) {
    const indent = '  '.repeat(state.chapterDepth.get(c.id) || 0);
    out.push(`${indent}- Kapitel [chapter#${c.id}] «${c.name}»`);
    for (const p of pagesByChapter.get(c.id) || []) out.push(`${indent}  - Abschnitt [page#${p.id}] «${p.name}»${suffix(p)}`);
  }
  for (const p of pagesByChapter.get(null) || []) out.push(`- Abschnitt [page#${p.id}] «${p.name}» (ohne Kapitel)${suffix(p)}`);
  return out.join('\n');
}

/**
 * Kapitel + Abschnitte mit ids, aufs Zeichenbudget. Stufen: volle Inhaltsangaben →
 * kurze → ohne → nur Kapitel mit Abschnittszahl → Schnitt an einer Zeile. Ein Buch mit
 * über tausend Abschnitten sprengte sonst auf einem kleinen Modell schon mit dem
 * Vorspann das Fenster.
 */
function gliederungOutline(state, { budgetChars = Infinity } = {}) {
  if (state.summaries?.size) {
    for (const max of SUMMARY_LEVELS) {
      const text = _full(state, max);
      if (text.length <= budgetChars) return text;
    }
  }
  const full = _full(state);
  if (full.length <= budgetChars) return full;
  const counts = new Map();
  for (const p of state.pages) counts.set(p.chapter_id ?? null, (counts.get(p.chapter_id ?? null) || 0) + 1);
  const lines = state.chaptersFlat.map((c) => {
    const n = counts.get(c.id) || 0;
    return `${'  '.repeat(state.chapterDepth.get(c.id) || 0)}- Kapitel [chapter#${c.id}] «${c.name}»${n ? ` (${n} Abschnitte)` : ''}`;
  });
  if (counts.get(null)) lines.push(`- ${counts.get(null)} Abschnitte ohne Kapitel`);
  const note = '… (Gliederung gekürzt — Abschnitte nicht einzeln aufgeführt; ihre ids liefern die Werkzeuge zur Gliederung bzw. zum Kapiteltext)';
  let text = lines.join('\n');
  if (text.length + note.length + 1 > budgetChars) {
    const cut = text.slice(0, Math.max(0, budgetChars - note.length - 1));
    text = cut.slice(0, Math.max(0, cut.lastIndexOf('\n')));
  }
  return `${text}\n${note}`;
}

module.exports = { gliederungState, gliederungOutline, standSuffix };
