'use strict';
// Nachbarseiten-Kontext: letzter Absatz der Vorseite + erster Absatz der
// Folgeseite. Reiner Lesekontext für Übergänge (Tempus/Perspektive/Anschluss)
// und die Stil-/Szenenbewertung — geprüft wird ausschliesslich die Seite selbst
// (Prompt-Pflicht + dropNeighbourFindings als Code-Backstop).
const { MSG_THREAD_MARKS } = require('../../lib/html-text');

const NEIGHBOUR_EXCERPT_CHARS = 600;
const THREAD_LABELS = new Set(Object.values(MSG_THREAD_MARKS).map(m => `[${m.label}]`));
const THREAD_ENDS = new Set(Object.values(MSG_THREAD_MARKS).map(m => `[${m.end}]`));

function _paragraphs(text) {
  return (text || '').trim().split(/\n{2,}|(?<=[.!?…])\s{2,}/).map(p => p.trim()).filter(Boolean);
}

// Steht am Rand ein Nachrichtenverlauf, wäre «der Absatz» nur dessen Marke: der
// Auszug ist dann der Verlauf vom Rand her, so viele ganze Zeilen wie passen, immer
// mit der Startmarke (sie sagt, was die Zeilen sind). `rest` = Absätze ohne den
// Verlauf, `excerpt` null = Verlauf ohne Zeilen. Kein Verlauf am Rand → null.
function _threadExcerpt(paragraphs, fromEnd, maxChars, cutLine) {
  const edge = fromEnd ? paragraphs.length - 1 : 0;
  if (!(fromEnd ? THREAD_ENDS : THREAD_LABELS).has(paragraphs[edge])) return null;
  const stop = fromEnd
    ? paragraphs.findLastIndex(p => THREAD_LABELS.has(p))
    : paragraphs.findIndex(p => THREAD_ENDS.has(p));
  if (stop < 0) return null;
  const [from, to] = fromEnd ? [stop, edge] : [edge, stop];
  const label = paragraphs[from];
  const end = paragraphs[to];
  const rest = fromEnd ? paragraphs.slice(0, from) : paragraphs.slice(to + 1);
  const lines = paragraphs.slice(from + 1, to);
  if (!lines.length) return { rest, excerpt: null };
  const budget = maxChars - label.length - end.length - 4;
  const taken = [];
  let used = 0;
  for (const line of fromEnd ? lines.slice().reverse() : lines) {
    if (used + line.length + 2 > budget) break;
    taken.push(line);
    used += line.length + 2;
  }
  if (!taken.length) taken.push(cutLine(fromEnd ? lines[lines.length - 1] : lines[0], budget));
  if (fromEnd) taken.reverse();
  const whole = taken.length === lines.length;
  return { rest, excerpt: [label, ...taken, ...(fromEnd || whole ? [end] : [])].join('\n\n') };
}

// Letzten Absatz eines Texts extrahieren (max. maxChars Zeichen), vorne an
// einem Satzanfang abgeschnitten.
function lastParagraph(text, maxChars = NEIGHBOUR_EXCERPT_CHARS) {
  const clean = (text || '').trim();
  if (!clean) return null;
  const paragraphs = _paragraphs(clean);
  const thread = _threadExcerpt(paragraphs, true, maxChars, lastParagraph);
  if (thread) return thread.excerpt || lastParagraph(thread.rest.join('\n\n'), maxChars);
  const last = paragraphs.length ? paragraphs[paragraphs.length - 1] : clean;
  if (last.length <= maxChars) return last;
  const tail = last.slice(-maxChars);
  const firstSentenceStart = tail.search(/[A-ZÄÖÜ]/);
  return firstSentenceStart > 0 ? tail.slice(firstSentenceStart) : tail;
}

// Ersten Absatz eines Texts extrahieren (max. maxChars Zeichen), hinten am
// letzten Satzende innerhalb des Limits abgeschnitten. Findet sich im ersten
// Drittel kein Satzende, bleibt der harte Schnitt.
function firstParagraph(text, maxChars = NEIGHBOUR_EXCERPT_CHARS) {
  const clean = (text || '').trim();
  if (!clean) return null;
  const paragraphs = _paragraphs(clean);
  const thread = _threadExcerpt(paragraphs, false, maxChars, firstParagraph);
  if (thread) return thread.excerpt || firstParagraph(thread.rest.join('\n\n'), maxChars);
  const first = paragraphs[0] || clean;
  if (first.length <= maxChars) return first;
  const head = first.slice(0, maxChars);
  let cut = -1;
  for (const m of head.matchAll(/[.!?…][»«"'“”‘’]?(?=\s|$)/g)) cut = m.index + m[0].length;
  return cut > maxChars / 3 ? head.slice(0, cut) : head;
}

// Seiten in Leserichtung neben `currentPageId`: `offset` -1 = davor, +1 = danach,
// nächste zuerst, höchstens `max` Stück. `pages` MUSS in Buchreihenfolge kommen
// (loadOrderedBookContents) — `pages.position` ist kapitel-lokal und taugt nicht
// über Kapitelgrenzen hinweg.
//
// Kapitelgrenzen werden überschritten. Why: wer nur einen Abschnitt pro Kapitel
// schreibt, bekam sonst NIE einen Nachbarn zu sehen, und der Abschnittsanfang
// stand ohne jeden Anschluss da. Ob ein Nachbar aus einem anderen Kapitel stammt,
// sagt `isChapterChange`; der Prompt kennzeichnet ihn als Kapitelwechsel.
// Mehrere Kandidaten, weil leere Abschnitte (angelegt, noch ungeschrieben) keinen
// Text liefern und übersprungen werden.
function neighbourPages(pages, currentPageId, offset, max = 1) {
  if (!Array.isArray(pages) || !pages.length) return [];
  const idx = pages.findIndex(p => String(p.id) === String(currentPageId));
  if (idx === -1) return [];
  const out = [];
  for (let i = idx + offset; i >= 0 && i < pages.length && out.length < max; i += offset) out.push(pages[i]);
  return out;
}
const findPreviousPage = (pages, id) => neighbourPages(pages, id, -1)[0] || null;
const findNextPage     = (pages, id) => neighbourPages(pages, id, +1)[0] || null;

function isChapterChange(page, neighbour) {
  if (!page || !neighbour) return false;
  return String(page.chapter_id || '') !== String(neighbour.chapter_id || '');
}

// Findings verwerfen, deren «original» nicht auf der geprüften Seite steht,
// wohl aber in einem Nachbarseiten-Auszug: das Modell hat den Lesekontext
// trotz Verbot mitgeprüft. Vergleich whitespace-kollabiert wie der Frontend-
// Matcher (public/js/utils/html-find.js#findInHtml). Findings, die in keinem
// der Texte stehen, bleiben unangetastet — die fängt wie bisher die
// Positionierung im Frontend ab.
function dropNeighbourFindings(fehler, pageText, excerpts) {
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const ctx = (excerpts || []).map(norm).filter(Boolean);
  if (!Array.isArray(fehler) || !ctx.length) return fehler;
  const page = norm(pageText);
  return fehler.filter(f => {
    const o = norm(f?.original);
    if (!o || page.includes(o)) return true;
    return !ctx.some(c => c.includes(o));
  });
}

// «Bisher im Buch»: die Einträge des Handlungsverlaufs (lib/handlungsverlauf.js)
// VOR dem geprüften Abschnitt, nur die mit Angabe; `missing` zählt die davor ohne.
// Nur Abschnitte davor: die Bewertung fragt, ob etwas schon eingeführt ist oder
// wiederholt wird — was danach kommt, braucht sie dafür nicht. null = nichts zu zeigen
// (erster Abschnitt, unbekannter Abschnitt, Buch ohne Angaben davor).
function verlaufVorher(verlauf, pageId) {
  const items = verlauf?.items;
  if (!Array.isArray(items)) return null;
  const idx = items.findIndex(it => String(it.page_id) === String(pageId));
  if (idx <= 0) return null;
  const vorher = items.slice(0, idx);
  const mit = vorher.filter(it => it.inhalt);
  if (!mit.length) return null;
  return { items: mit, missing: vorher.length - mit.length };
}

module.exports = {
  NEIGHBOUR_EXCERPT_CHARS, lastParagraph, firstParagraph,
  neighbourPages, findPreviousPage, findNextPage, isChapterChange, dropNeighbourFindings,
  verlaufVorher,
};
