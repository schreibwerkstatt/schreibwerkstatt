// «Entfernen» aus dem Stilmarkierungs-Popover (Notebook-Editor): löscht ein
// markiertes Wort so, dass Leerzeichen, Kommas und Grossschreibung stimmen. Die
// Rechnung ist pur (`removalEdit`), die DOM-Seite läuft über execCommand.
// Gerechnet wird auf dem Text des ganzen Blocks, nicht des Text-Knotens: ein
// fettes oder kursives Wort steht in einem eigenen Knoten.

import { BLOCK_SEL, SKIP_SEL, collectStyleRuns } from './style-marks.js';
import { locateOffsets } from '../../shared/dom-text.js';

const SPACE = /[ \u00a0]/;
const LOWER_START = /^\p{Ll}/u;
const QUOTE = /["'«»‹›„“”‚‘’()[\]]/;
const DASH = /[–—]/;
const END_PUNCT = /[.!?…:;]/;

// Was links vom Wort steht: nichts Satzeigenes ('open'), ein Komma oder ein Wort.
// Ein Anführungszeichen direkt am Wort öffnet immer, gleich welche Glyphe.
function _left(text, start, sentenceStart) {
  if (sentenceStart || QUOTE.test(text[start - 1] || '')) return { kind: 'open' };
  let i = start - 1;
  while (i >= 0 && SPACE.test(text[i])) i--;
  if (i < 0 || text[i] === '\n' || END_PUNCT.test(text[i]) || DASH.test(text[i])) return { kind: 'open' };
  return text[i] === ',' ? { kind: 'comma', at: i } : { kind: 'word' };
}

// Was rechts steht: Satz(teil)-Ende ('close'), ein Komma oder ein Wort.
function _right(text, end) {
  if (QUOTE.test(text[end] || '')) return 'close';
  let i = end;
  while (i < text.length && SPACE.test(text[i])) i++;
  if (i >= text.length || text[i] === '\n' || END_PUNCT.test(text[i]) || DASH.test(text[i])) return 'close';
  return text[i] === ',' ? 'comma' : 'word';
}

const _skipSpaces = (text, i) => { while (SPACE.test(text[i] || '')) i++; return i; };

/** Besteht der Satzteil vor dem Komma an `comma` aus einem Wort («Yes, …»)? */
function _singleWordBefore(text, comma) {
  const before = text.slice(0, comma).split(/[.!?…:;\n]/).pop();
  return (before.match(/\p{L}+/gu) || []).length <= 1;
}

/**
 * Welcher Ausschnitt fällt, wenn das Wort [start, end) entfernt wird, und was
 * an seine Stelle tritt.
 *
 * - Ein Leerzeichen fällt mit (das folgende, sonst das davor).
 * - Kommas: ohne Satzteil davor («Natürlich, er kam») fällt das folgende, am
 *   Satzende («einsam, natürlich.») das davor, zwischen zwei Kommas bleibt eines
 *   (englischer Einschub «was, actually, good»: keines).
 * - Am Satzanfang (`sentenceStart`) übernimmt das Folgewort die
 *   Grossschreibung: dessen erster Buchstabe fällt mit und kommt gross wieder
 *   herein.
 *
 * @returns {{ start:number, end:number, insert:string }|null}  null: das Wort
 *   steht allein («Vielleicht.») oder in einer Bindestrich-Verbindung — ohne es
 *   bliebe nur kaputte Zeichensetzung.
 */
export function removalEdit(text, start, end, { sentenceStart = false, language = 'de' } = {}) {
  if (/[-/]/.test(text[start - 1] || '') || /[-/]/.test(text[end] || '')) return null;
  const left = _left(text, start, sentenceStart);
  const right = _right(text, end);
  if (left.kind === 'open' && right === 'close') return null;

  let s = start, e = end;
  if (right === 'comma' && left.kind !== 'word') {
    const comma = _skipSpaces(text, end);
    if (left.kind === 'open') e = _skipSpaces(text, comma + 1);
    else {
      s = left.at;
      if (language === 'en' && !_singleWordBefore(text, left.at)) e = comma + 1;
    }
  } else if (left.kind === 'comma' && right === 'close') {
    s = left.at;
  } else {
    // «sehr, sehr müde»: mit dem ersten Glied fällt auch das Komma.
    const next = right === 'comma' ? _skipSpaces(text, _skipSpaces(text, end) + 1) : -1;
    const word = text.slice(start, end).toLowerCase();
    const doubled = next > 0 && text.slice(next, next + word.length).toLowerCase() === word
      && !/[\p{L}\p{N}]/u.test(text[next + word.length] || '');
    if (doubled) e = next;
    else if (SPACE.test(text[e] || '')) e += 1;
    else if (s > 0 && SPACE.test(text[s - 1])) s -= 1;
  }
  let insert = '';
  if (sentenceStart && e > end && LOWER_START.test(text.slice(e))) {
    const ch = String.fromCodePoint(text.codePointAt(e));
    insert = ch.toUpperCase();
    e += ch.length;
  }
  return { start: s, end: e, insert };
}

/** Text des Blocks um `range` + Ausschnitt, der fiele; null, wenn nichts geht. */
function _plan(range, opts) {
  const block = range?.startContainer?.parentElement?.closest(BLOCK_SEL);
  if (!block) return null;
  const runs = collectStyleRuns([block]);
  const at = (node, off) => { const i = runs.nodes.indexOf(node); return i < 0 ? -1 : runs.starts[i] + off; };
  const start = at(range.startContainer, range.startOffset);
  const end = at(range.endContainer, range.endOffset);
  if (start < 0 || end <= start) return null;
  const edit = removalEdit(runs.text, start, end, opts);
  return edit && { runs, start, end, edit };
}

function _select(runs, start, end) {
  const [p] = locateOffsets(runs.nodes, runs.starts, [{ start, end }]);
  const sel = window.getSelection();
  if (!p || !sel) return null;
  sel.setBaseAndExtent(p.startNode, p.startOffset, p.endNode, p.endOffset);
  return sel.getRangeAt(0);
}

/** Lässt sich das Wort der Marke entfernen (Knopf im Popover)? */
export function canRemoveStyleMarkWord(range, opts = {}) {
  return !!_plan(range, opts);
}

/** Entfernt das Wort der Range im contenteditable; false, wenn nichts fiel. */
export function removeStyleMarkWord(range, opts = {}) {
  const plan = _plan(range, opts);
  if (!plan) return false;
  const { runs, edit } = plan;
  let { start, end } = edit;
  const sel = _select(runs, start, end);
  if (!sel) return false;
  // Ein Beleg-/Querverweis-Chip steht nicht im Text der Läufe: liegt einer im
  // Ausschnitt, fällt nur das Wort.
  if (sel.cloneContents().querySelector(SKIP_SEL)) {
    return !!_select(runs, plan.start, plan.end) && document.execCommand('delete', false);
  }
  if (!edit.insert) return document.execCommand('delete', false);
  if (sel.startContainer === sel.endContainer) return document.execCommand('insertText', false, edit.insert);
  // Über eine Formatgrenze: erst den Buchstaben in seinem Knoten ersetzen, sonst
  // übernähme er das Format des gelöschten Worts («<b>W</b>ollte»).
  const letter = end - edit.insert.length;
  const block = range.startContainer.parentElement.closest(BLOCK_SEL);
  if (!_select(runs, letter, end) || !document.execCommand('insertText', false, edit.insert)) return false;
  end = letter;
  return !!_select(collectStyleRuns([block]), start, end) && document.execCommand('delete', false);
}
