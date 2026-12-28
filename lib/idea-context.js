'use strict';
// Ideen als KI-Kontext — die Pendenzen des Autors an einem planenden Objekt
// (Beat, Motiv, …), verdichtet für Prompts. Nur die DATEN; die Textform im Prompt
// ist SSoT in public/js/prompts/plot/lines.js#_ideenMarker (Facade `ideenMarker`).
//
// Warum ein eigener Griff: Plot-Jobs, Plot-Chat und Kapitelbewertung stellen
// dieselbe Frage („was weiss der Autor hier schon?") und brauchen dieselbe Form.
// Zwei Stufen zählen, eine nicht:
//   · offen / in_arbeit — der Autor kennt das Problem schon; ein Befund, der es
//     nur wiederholt, ist Rauschen.
//   · verworfen — der Autor hat die Idee geprüft und sich dagegen entschieden;
//     sie erneut vorzuschlagen ignoriert seine Entscheidung.
//   · erledigt — umgesetzt, kein Kontext mehr.
//
// User-privat wie jede Ideen-Lesung: db/ideen.js filtert auf `user_email`.

const { ideaLinksByTarget, ideasByChapterTree } = require('../db/ideen');
const { isOpenIdeeStatus, normalizeIdeeStatus } = require('./ideen-status');

const DEFAULT_PER_TARGET = 4;
const DEFAULT_CHARS = 160;

function _trim(s, n) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t;
}

/** Ist eine Idee als Kontext relevant (offen, in Arbeit oder verworfen)? */
function isContextIdea(status) {
  const st = normalizeIdeeStatus(status);
  return isOpenIdeeStatus(st) || st === 'verworfen';
}

// Kontext-Form einer Ideen-Liste: relevante Stufen, offene zuerst, gedeckelt.
function _notes(ideas, max, chars) {
  return ideas.filter(i => isContextIdea(i.status))
    .sort((a, b) => Number(b.status !== 'verworfen') - Number(a.status !== 'verworfen'))
    .slice(0, max)
    .map(i => ({ content: _trim(i.content, chars), status: i.status }));
}

/**
 * Map target_id → [{ content, status }] für EINE Ziel-Art. Offene zuerst, je Ziel
 * gedeckelt. Best-effort: ein Fehler liefert eine leere Map — die Ideen sind eine
 * Beigabe, kein Grund, einen KI-Job zu failen.
 *
 * @param {'beat'|'motif'|'research'|string} kind
 * @param {number} bookId
 * @param {string} userEmail
 * @param {{ perTarget?: number, chars?: number }} [opts]
 * @returns {Map<number, Array<{content:string, status:string}>>}
 */
function ideaNotesByTarget(kind, bookId, userEmail, { perTarget = DEFAULT_PER_TARGET, chars = DEFAULT_CHARS } = {}) {
  const out = new Map();
  let map;
  try { map = ideaLinksByTarget(kind, bookId, userEmail); } catch { return out; }
  for (const [targetId, ideas] of map) {
    const rel = _notes(ideas, perTarget, chars);
    if (rel.length) out.set(targetId, rel);
  }
  return out;
}

/**
 * Map thread_id → Ideen am Kapitel des Strangs (samt Unterkapiteln), ohne die
 * schon am Strang selbst verknüpften — die liefert `ideaNotesByTarget('thread')`.
 * Best-effort wie dort.
 *
 * @param {Array<{id:number, chapter_id:number|null}>} threads
 */
function chapterIdeaNotesByThread(threads, bookId, userEmail, { perTarget = 6, chars = DEFAULT_CHARS } = {}) {
  const out = new Map();
  try {
    const byChapter = ideasByChapterTree((threads || []).map(t => t.chapter_id), bookId, userEmail);
    if (!byChapter.size) return out;
    const linked = ideaLinksByTarget('thread', bookId, userEmail);
    for (const t of threads) {
      const own = new Set((linked.get(t.id) || []).map(i => i.idea_id));
      const rel = _notes((byChapter.get(t.chapter_id) || []).filter(i => !own.has(i.idea_id)), perTarget, chars);
      if (rel.length) out.set(t.id, rel);
    }
  } catch { return new Map(); }
  return out;
}

module.exports = { isContextIdea, ideaNotesByTarget, chapterIdeaNotesByThread };
