// Side-by-Side Block-Diff fuer Revisions-Viewer.
// Pure-Function: keine DOM-/Alpine-Abhaengigkeit, damit testbar via node:test.
// Konsument lazy-loaded jsdiff (window.Diff) und reicht es als `diffLib` rein.
//
// Pipeline: parseBlocks(HTML) -> diffLib.diffArrays(blockTexts) -> Pair-Changes
// (geloeschte und neue Bloecke einer Aenderungsstrecke nach Aehnlichkeit
// paaren) -> Formatierung (gleicher Text, anderes Markup; opt-in) ->
// collapseContext (1 Block vor/nach jeder Change, Rest als Skip, opt-in
// aufklappbar) -> renderSideBySide (zwei Spalten, Word-Diff inline pro Seite).
//
// Text-Extraktion (diff/html-blocks.js), Wort-Diff und Markierung
// (diff/diff-parts.js) sind dieselben wie im Konflikt-Modal und in den
// Chat-Vorschlaegen; jsdiff ordnet hier nur die Bloecke einander zu und
// springt beim Wort-Diff ein, wenn ein Absatz fuer die LCS-Tabelle zu gross ist.

import { escHtml } from './utils.js';
import { htmlToPlainText } from './html-text.js';
import { parseBlocks } from './diff/html-blocks.js';
import { markParts, partsToHtml, wordParts } from './diff/diff-parts.js';
import { readableParts } from './diff/sentence-diff.js';

export { htmlToPlainText, parseBlocks };

// Fallback-Vergleich ohne Whitespace: htmlToPlainText macht aus jeder Tag-
// Grenze ein Leerzeichen (`<strong>Absatz</strong>.` → «Absatz .»). Ohne diese
// Toleranz meldete eine reine Formatierungs-Aenderung den ganzen Text als
// geaendert, obwohl die Blockdiffs gleich sind.
function _sameIgnoringSpace(a, b) {
  return a.replace(/\s+/g, '') === b.replace(/\s+/g, '');
}

function attachBlocks(parts, oldBlocks, newBlocks) {
  const entries = [];
  let oldIdx = 0;
  let newIdx = 0;
  for (const part of parts) {
    const items = part.value || [];
    if (part.added) {
      for (let k = 0; k < items.length; k++) entries.push({ kind: 'add', block: newBlocks[newIdx++] });
    } else if (part.removed) {
      for (let k = 0; k < items.length; k++) entries.push({ kind: 'del', block: oldBlocks[oldIdx++] });
    } else {
      for (let k = 0; k < items.length; k++) {
        entries.push({ kind: 'eq', oldBlock: oldBlocks[oldIdx++], newBlock: newBlocks[newIdx++] });
      }
    }
  }
  return entries;
}

// Paarung einer Aenderungsstrecke: geloeschte und neue Bloecke, die zwischen
// zwei gleichen Bloecken liegen. Gepaart wird nach Inhalt, nicht nach Position
// — sonst zeigte «Absatz 1 geloescht, Absatz 2 bearbeitet» Absatz 1 als
// Wortaenderung zum neuen Absatz 2. Aehnlich = Dice-Koeffizient der Woerter ab
// PAIR_MIN; unter den reihenfolgetreuen Paarungen gewinnt die mit der groessten
// Aehnlichkeitssumme (LCS mit Gewicht). Genau ein Block auf jeder Seite bleibt
// immer ein Paar (umformulierter Absatz, neuer Titel).
const PAIR_MIN = 0.4;
// Groesste Strecke fuer die Paarungs-Tabelle; darueber (der ganze Abschnitt
// neu geschrieben) bleibt es bei der Paarung nach Position.
const PAIR_MAX_CELLS = 40000;

function _wordBag(text) {
  const bag = new Map();
  for (const w of String(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []) bag.set(w, (bag.get(w) || 0) + 1);
  let n = 0;
  for (const c of bag.values()) n += c;
  return { bag, n };
}

function _similarity(a, b) {
  if (!a.n || !b.n) return 0;
  let common = 0;
  for (const [w, c] of a.bag) common += Math.min(c, b.bag.get(w) || 0);
  return (2 * common) / (a.n + b.n);
}

function _pairByPosition(dels, adds) {
  const out = [];
  const pair = Math.min(dels.length, adds.length);
  for (let k = 0; k < pair; k++) out.push({ kind: 'change', from: dels[k].block, to: adds[k].block });
  for (let k = pair; k < dels.length; k++) out.push(dels[k]);
  for (let k = pair; k < adds.length; k++) out.push(adds[k]);
  return out;
}

function _pairRun(dels, adds) {
  const n = dels.length;
  const m = adds.length;
  if (!n || !m) return [...dels, ...adds];
  if ((n === 1 && m === 1) || n * m > PAIR_MAX_CELLS) return _pairByPosition(dels, adds);
  const bd = dels.map(d => _wordBag(d.block.text));
  const ba = adds.map(a => _wordBag(a.block.text));
  const sim = Array.from({ length: n }, (_, i) => ba.map(b => {
    const s = _similarity(bd[i], b);
    return s >= PAIR_MIN ? s : 0;
  }));
  const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const skip = Math.max(best[i + 1][j], best[i][j + 1]);
      best[i][j] = sim[i][j] > 0 ? Math.max(sim[i][j] + best[i + 1][j + 1], skip) : skip;
    }
  }
  const out = [];
  let pendDel = [];
  let pendAdd = [];
  const flush = () => { out.push(...pendDel, ...pendAdd); pendDel = []; pendAdd = []; };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (sim[i][j] > 0 && best[i][j] === sim[i][j] + best[i + 1][j + 1]) {
      flush();
      out.push({ kind: 'change', from: dels[i].block, to: adds[j].block });
      i++; j++;
    } else if (best[i + 1][j] >= best[i][j + 1]) pendDel.push(dels[i++]);
    else pendAdd.push(adds[j++]);
  }
  while (i < n) pendDel.push(dels[i++]);
  while (j < m) pendAdd.push(adds[j++]);
  flush();
  return out;
}

function pairChanges(raw) {
  const out = [];
  let i = 0;
  while (i < raw.length) {
    if (raw[i].kind === 'del' || raw[i].kind === 'add') {
      const dels = [];
      const adds = [];
      while (i < raw.length && (raw[i].kind === 'del' || raw[i].kind === 'add')) {
        (raw[i].kind === 'del' ? dels : adds).push(raw[i]);
        i++;
      }
      out.push(..._pairRun(dels, adds));
    } else {
      out.push(raw[i]);
      i++;
    }
  }
  return out;
}

// Gleicher Text, anderes Markup (Ueberschriften-Ebene, Fett, Link-Ziel,
// Todo-Haken, Bildquelle): eigene Zeile «Formatierung», statt dass die
// Revision «kein Textunterschied» meldet — der Server-Dedup legt fuer genau
// solche Aenderungen eine Revision an (db/page-revisions.js#canonicalHtml).
function markFormatChanges(entries) {
  return entries.map(e => (e.kind === 'eq' && e.oldBlock && e.newBlock
    && (e.oldBlock.tag !== e.newBlock.tag || e.oldBlock.markup !== e.newBlock.markup)
    ? { kind: 'format', oldBlock: e.oldBlock, newBlock: e.newBlock }
    : e));
}

function collapseContext(entries, context = 1) {
  const isChange = entries.map(e => e.kind !== 'eq');
  const keep = entries.map((_, i) => {
    if (isChange[i]) return true;
    const from = Math.max(0, i - context);
    const to = Math.min(entries.length - 1, i + context);
    for (let j = from; j <= to; j++) if (isChange[j]) return true;
    return false;
  });
  const out = [];
  let hidden = [];
  const flush = () => {
    if (hidden.length) out.push({ kind: 'skip', count: hidden.length, items: hidden });
    hidden = [];
  };
  for (let i = 0; i < entries.length; i++) {
    if (keep[i]) {
      flush();
      out.push(entries[i]);
    } else {
      hidden.push(entries[i]);
    }
  }
  flush();
  return out;
}

// Bei Heading-Tags semantische Tags rendern, sonst <div>.
function cellTag(tag) {
  return /^h[1-6]$/.test(tag) ? tag : 'div';
}

function cellOpen(tag, modClasses, attrs = '') {
  const t = cellTag(tag);
  return `<${t} class="diff-cell diff-cell--${tag} ${modClasses}"${attrs}>`;
}
function cellClose(tag) {
  return `</${cellTag(tag)}>`;
}

// Alt-Spalte: Gleichtext + Geloeschtes; Neu-Spalte: Gleichtext + Neues.
function renderWords(oldText, newText, diffLib, side) {
  return partsToHtml(markParts(wordParts(oldText, newText, diffLib), side), 'diff-eq');
}

function emptyCell(tag, side) {
  return `${cellOpen(tag, `diff-cell--empty diff-cell--${side}`)}<span class="diff-empty-mark" aria-hidden="true">·</span>${cellClose(tag)}`;
}

function defaultSkipLabel(n) {
  return `… ${n} ${n === 1 ? 'block' : 'blocks'} unchanged …`;
}

function eqCells(e, attrs = '') {
  const tag = e.newBlock?.tag || e.oldBlock?.tag || 'p';
  const safe = escHtml(e.newBlock?.text ?? e.oldBlock?.text ?? '');
  return cellOpen(tag, 'diff-cell--eq diff-cell--left', attrs) + safe + cellClose(tag)
    + cellOpen(tag, 'diff-cell--eq diff-cell--right', attrs) + safe + cellClose(tag);
}

// `opts.skipLabel(n)`, `opts.formatLabel` (Marke der Formatierungs-Zeile),
// `opts.expandSkips`: die Luecke als Knopf, die ausgelassenen Bloecke versteckt
// dahinter (aufgeklappt ueber diff/diff-skip.js#toggleDiffSkip).
function renderEntries(view, diffLib, opts = {}) {
  const { skipLabel, formatLabel, expandSkips } = opts;
  let html = '';
  let skipNo = 0;
  for (const e of view) {
    if (e.kind === 'eq') {
      html += eqCells(e);
    } else if (e.kind === 'format') {
      const mark = formatLabel ? `<span class="diff-format-mark">${escHtml(formatLabel)}</span>` : '';
      html += cellOpen(e.oldBlock.tag, 'diff-cell--format diff-cell--left') + escHtml(e.oldBlock.text) + cellClose(e.oldBlock.tag);
      html += cellOpen(e.newBlock.tag, 'diff-cell--format diff-cell--right') + escHtml(e.newBlock.text) + mark + cellClose(e.newBlock.tag);
    } else if (e.kind === 'add') {
      html += emptyCell(e.block.tag, 'left');
      html += cellOpen(e.block.tag, 'diff-cell--added diff-cell--right')
        + `<ins class="diff-add">${escHtml(e.block.text)}</ins>`
        + cellClose(e.block.tag);
    } else if (e.kind === 'del') {
      html += cellOpen(e.block.tag, 'diff-cell--removed diff-cell--left')
        + `<del class="diff-del">${escHtml(e.block.text)}</del>`
        + cellClose(e.block.tag);
      html += emptyCell(e.block.tag, 'right');
    } else if (e.kind === 'change') {
      html += cellOpen(e.from.tag, 'diff-cell--changed diff-cell--left')
        + renderWords(e.from.text, e.to.text, diffLib, 'old')
        + cellClose(e.from.tag);
      html += cellOpen(e.to.tag, 'diff-cell--changed diff-cell--right')
        + renderWords(e.from.text, e.to.text, diffLib, 'new')
        + cellClose(e.to.tag);
    } else if (e.kind === 'skip') {
      const label = escHtml(typeof skipLabel === 'function' ? skipLabel(e.count) : defaultSkipLabel(e.count));
      if (expandSkips && e.items?.length) {
        const k = skipNo++;
        html += `<button type="button" class="diff-cell diff-cell--skip" data-diff-skip="${k}" aria-expanded="false">${label}</button>`;
        for (const item of e.items) html += eqCells(item, ` data-diff-skip-cell="${k}" hidden`);
      } else {
        html += `<div class="diff-cell diff-cell--skip">${label}</div>`;
      }
    }
  }
  return html;
}

// Public API. Vergleicht oldHtml (linke Spalte, ältere Revision) gegen newHtml
// (rechte Spalte, jüngere Revision). `diffLib` ist das vom jsdiff-UMD-Bundle
// exportierte Modul (window.Diff). `opts.skipLabel(n)` rendert das i18n-Label
// fuer kollabierte Stretches; fehlt es, greift ein englischer Default.
// `opts.imageLabel(name)` nimmt Bilder als Bloecke auf (siehe parseBlocks).
// `opts.formatLabel`: reine Formatierungs-Aenderungen als eigene Zeile mit
// dieser Marke (ohne: gleicher Text gilt als unveraendert).
// `opts.expandSkips`: ausgelassene Bloecke aufklappbar (diff/diff-skip.js).
export function renderSideBySide(oldHtml, newHtml, diffLib, opts = {}) {
  if (!diffLib || typeof diffLib.diffWords !== 'function' || typeof diffLib.diffArrays !== 'function') {
    throw new Error('renderSideBySide: diffLib.diffWords/diffArrays missing');
  }
  const parseOpts = { ...opts, markup: !!opts.formatLabel };
  const oldBlocks = parseBlocks(oldHtml, parseOpts);
  const newBlocks = parseBlocks(newHtml, parseOpts);
  const parts = diffLib.diffArrays(oldBlocks.map(b => b.text), newBlocks.map(b => b.text));
  const attached = attachBlocks(parts, oldBlocks, newBlocks);
  const entries = opts.formatLabel ? markFormatChanges(attached) : attached;
  if (!entries.length || !entries.some(e => e.kind !== 'eq')) {
    // Fallback: parseBlocks kennt nur Bloecke (p, h1-h6, li, blockquote,
    // pre, Tabellenzellen, caption/figcaption, dt/dd) und Bilder
    // (diff/html-blocks.js#BLOCK_TAGS). Text direkt in <div>/<section>/etc.
    // rutscht durch und liefert „unchanged", obwohl `chars` (htmlToPlainText)
    // sehr wohl differiert. Plain-Text-
    // Word-Diff als Sicherheitsnetz, damit Phantom-Revs trotzdem sichtbar
    // werden — single-cell, ein gepaarter Change.
    const oldText = htmlToPlainText(oldHtml);
    const newText = htmlToPlainText(newHtml);
    if (_sameIgnoringSpace(oldText, newText)) return { html: '', unchanged: true };
    const fallbackHtml = renderEntries(
      [{ kind: 'change', from: { tag: 'p', text: oldText }, to: { tag: 'p', text: newText } }],
      diffLib,
      opts,
    );
    return { html: fallbackHtml, unchanged: false };
  }
  const paired = pairChanges(entries);
  const view = collapseContext(paired, 1);
  const html = renderEntries(view, diffLib, opts);
  return { html, unchanged: false };
}

// Rendert kombinierten Wort-Diff einer Zeile: entfernt → <del>, neu → <ins>,
// gleich → plain. Lesefluss-Variante (eine Spalte) statt links/rechts getrennt;
// umgeschriebene Sätze stehen als Ganzes alt → neu (diff/sentence-diff.js).
function renderWordsBoth(oldText, newText, diffLib) {
  return partsToHtml(markParts(readableParts(wordParts(oldText, newText, diffLib)), 'both'));
}

// Public API. Einspaltiger Inline-Diff für den Lesefluss (Manuskript-Stream):
// oldHtml (ältere Fassung) gegen newHtml (aktueller Stand). Gleiche Block-/Wort-
// Diff-Pipeline wie renderSideBySide, aber alle Blöcke (kein collapse/skip) und
// del+ins inline im selben Absatz. Liefert { html, unchanged }.
export function renderInline(oldHtml, newHtml, diffLib) {
  if (!diffLib || typeof diffLib.diffWords !== 'function' || typeof diffLib.diffArrays !== 'function') {
    throw new Error('renderInline: diffLib.diffWords/diffArrays missing');
  }
  const oldBlocks = parseBlocks(oldHtml);
  const newBlocks = parseBlocks(newHtml);
  const parts = diffLib.diffArrays(oldBlocks.map(b => b.text), newBlocks.map(b => b.text));
  const entries = pairChanges(attachBlocks(parts, oldBlocks, newBlocks));

  if (!entries.some(e => e.kind !== 'eq')) {
    // parseBlocks deckt nur die Block-Tags ab — Aenderungen in
    // exotischen Tags rutschen durch. Plain-Text-Word-Diff als Sicherheitsnetz.
    const oldText = htmlToPlainText(oldHtml);
    const newText = htmlToPlainText(newHtml);
    if (_sameIgnoringSpace(oldText, newText)) return { html: '', unchanged: true };
    return { html: `<p class="diff-line diff-line--change">${renderWordsBoth(oldText, newText, diffLib)}</p>`, unchanged: false };
  }

  let html = '';
  for (const e of entries) {
    if (e.kind === 'eq') {
      const tag = cellTag(e.newBlock?.tag || e.oldBlock?.tag || 'p');
      html += `<${tag} class="diff-line diff-line--eq">${escHtml(e.newBlock?.text ?? e.oldBlock?.text ?? '')}</${tag}>`;
    } else if (e.kind === 'add') {
      const tag = cellTag(e.block.tag);
      html += `<${tag} class="diff-line diff-line--add"><ins class="diff-add">${escHtml(e.block.text)}</ins></${tag}>`;
    } else if (e.kind === 'del') {
      const tag = cellTag(e.block.tag);
      html += `<${tag} class="diff-line diff-line--del"><del class="diff-del">${escHtml(e.block.text)}</del></${tag}>`;
    } else if (e.kind === 'change') {
      const tag = cellTag(e.to?.tag || e.from?.tag || 'p');
      html += `<${tag} class="diff-line diff-line--change">${renderWordsBoth(e.from.text, e.to.text, diffLib)}</${tag}>`;
    }
  }
  return { html, unchanged: false };
}
