// Fundstelle im Abschnittstext hervorheben (reines Lesen, keine DOM-Mutation):
// nach dem Sprung auf einen Abschnitt wird der Snippet im gerenderten
// `.page-content-view` gesucht und via CSS Custom Highlight API
// (::highlight(passage-hit), Muster wie Find/TTS) markiert + zentriert — damit
// landet ein Sprung in einen langen Abschnitt (ein ganzes Kapitel) an der
// Stelle statt an seinem Anfang. Findet die Passage nicht (semantischer Chunk
// quer über Blockgrenzen), wird auf das längste distinktive Wort
// zurückgefallen; findet auch das nichts, ruft es `onMiss` (der Aufrufer
// scrollt dann an den Abschnittsanfang). Einstieg für Konsumenten:
// app-navigation.js#gotoPageById(pageId, { snippet }).

import { scrollToWhenReady } from '../utils/scroll-when-ready.js';
import { notebookReadView } from '../editor/notebook/read-view.js';
import { NORMAL_SELECTOR } from '../editor/shared/active-editor.js';
import { escapeRegex } from '../utils/escape.js';
import { domTextIndex, rangeAt, RUNTIME_TEXT_SEL } from '../shared/dom-text.js';
import { passageLocator } from './idee-passage.js';
import { locateQuote, quoteIndex } from '../shared/text-search/quotes.js';

const HL_NAME = 'passage-hit';
const MAX_PHRASE_WORDS = 12;
// Lange genug, um nach dem Sprung hinzusehen (auch wenn erst eine Karte
// zugeklappt wird); jeder Klick/Tipp irgendwo räumt die Markierung früher ab.
const HOLD_MS = 10000;

let _timer = null;
function _onPointer() { _clear(); }
function _clear() {
  if (_timer) { clearTimeout(_timer); _timer = null; }
  document.removeEventListener('pointerdown', _onPointer, true);
  try { window.CSS?.highlights?.delete(HL_NAME); } catch (_) { /* API evtl. nicht da */ }
}
function _hold() {
  _timer = setTimeout(_clear, HOLD_MS);
  // Capture: auch Klicks, deren Handler die Propagation stoppen, räumen ab.
  // Der auslösende Sprung-Klick liegt schon zurück — die Markierung entsteht
  // erst Frames später, nachdem der Abschnitt gerendert ist.
  document.addEventListener('pointerdown', _onPointer, true);
}

// Ein Wort des Snippets als Muster. `loose`: die Faltungen des Wortschatz-
// Tokenizers (lib/lexicon/tokenize.js) rückwärts — „ss" steht dort auch für „ß",
// Apostroph und Bindestrich in jeder Variante. Ersetzt wird je Zeichen, damit
// kein Regex-Metazeichen ungeschützt bleibt.
// Ohne `loose` darf zwischen zwei Zeichen ein weiches Trennzeichen (U+00AD)
// stehen: der Volltext-Index und damit sein Snippet tragen es nicht mehr, der
// Abschnittstext im DOM schon.
function _wordPattern(w, loose) {
  if (!loose) return [...w].map(escapeRegex).join('\\u00AD?');
  let out = '';
  for (let i = 0; i < w.length; i++) {
    const ch = w[i];
    if (ch === 's' && w[i + 1] === 's') { out += '(?:ss|ß)'; i++; }
    else if (ch === "'" || ch === '’' || ch === 'ʼ') out += "['’ʼ]";
    else if (ch === '-' || ch === '\u2010' || ch === '\u2011') out += '[-\\u2010\\u2011]';
    else out += escapeRegex(ch);
  }
  return out;
}

/** Suchmuster eines Snippets: `phrase` (die ersten MAX_PHRASE_WORDS Wörter) und
 *  `word` (Rückfall: das längste Wort ab 4 Zeichen, sonst null). Kleingeschrieben,
 *  wie der Heuhaufen in _findRange.
 *  Zwischen den Wörtern steht Leerraum (`\s+`, der DOM-Text bricht anders um als
 *  das Snippet). `loose` erlaubt dort jedes Nicht-Wortzeichen und faltet wie der
 *  Wortschatz-Tokenizer: dessen Wendungen tragen keine Satzzeichen mehr
 *  („nein nein nein" steht als „Nein, nein, nein" im Text). Nur die Wortschatz-
 *  Karte setzt es; alle anderen Snippets sind Textauszüge und suchen genau. */
export function snippetPattern(snippet, { loose = false } = {}) {
  const words = String(snippet || '').trim().toLowerCase().replace(/\s+/g, ' ').split(' ').filter(Boolean);
  if (!words.length) return { phrase: null, word: null };
  const sep = loose ? '[^\\p{L}\\p{N}]+' : '\\s+';
  const phrase = words.slice(0, MAX_PHRASE_WORDS).map(w => _wordPattern(w, loose)).join(sep);
  const longest = words.filter(w => w.length >= 4).sort((a, b) => b.length - a.length)[0];
  return { phrase, word: longest ? _wordPattern(longest, loose) : null };
}

// Range über den zusammengesetzten Text bilden (Muster: snippetPattern).
function _findRange(root, snippet, { loose = false } = {}) {
  const index = domTextIndex(root);
  const hay = index.text.toLowerCase();
  if (!hay.trim()) return null;

  const pat = snippetPattern(snippet, { loose });
  if (!pat.phrase) return null;

  // Flag `u` immer: \p{…} im losen Trenner braucht es, und für die übrigen
  // Muster ändert es nichts (escapeRegex escapt nur Metazeichen).
  const tryRe = (src, flags = 'u') => { try { return new RegExp(src, flags).exec(hay); } catch (_) { return null; } };
  // Erst als ganzes Wort (ein Wortschatz-Term «see» soll nicht in «Seele»
  // landen), dann ohne Grenze (Snippet beginnt mitten im Wort, Flexion).
  const find = (src) => tryRe(`(?<![\\p{L}\\p{N}])${src}(?![\\p{L}\\p{N}])`) || tryRe(src);
  // 1) Phrase (erste MAX_PHRASE_WORDS Wörter), Whitespace-tolerant.
  let m = find(pat.phrase);
  // 2) Fallback: längstes distinktives Wort (>=4 Zeichen).
  if (!m) {
    if (!pat.word) return null;
    m = find(pat.word);
    if (!m) return null;
  }

  return rangeAt(index, m.index, m.index + m[0].length);
}

// Wörtliches Zitat (shared/text-search/quotes.js): alle Wörter oder nichts.
function _findQuoteRange(root, quote) {
  const index = domTextIndex(root, { skip: RUNTIME_TEXT_SEL });
  const hit = locateQuote(quoteIndex(index.text), quote);
  return hit && rangeAt(index, hit.start, hit.end);
}

// Der gerade sichtbare Text des Abschnitts: im Bearbeiten-Modus der
// Schreibbereich, sonst die Leseansicht. Markiert wird nur über die
// Highlight-API, der Text selbst bleibt in beiden unberührt.
export function shownPageText() {
  const app = window.__app;
  return app?.editMode && !app.focusActive ? document.querySelector(NORMAL_SELECTOR) : notebookReadView();
}

// Snippets kommen teils als Markup (Suchtreffer mit <mark>) oder mit
// Auslassungszeichen am Rand — beides steht nicht im Abschnittstext.
function _plainSnippet(snippet) {
  return String(snippet || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'").replace(/&amp;/g, '&')
    // Rand-Auslassung als «…» oder «...» (FTS-Snippet des Servers) — beidseitig.
    .replace(/^(?:[\s…]|\.{3})+|(?:[\s…]|\.{3})+$/g, '');
}

// Öffentlicher Einstieg: nach der Navigation aufgerufen. Wartet per rAF, bis
// der Zielabschnitt gerendert ist (bis ~60 Frames; mit `pageId` erst, wenn
// genau dieser offen ist — sonst suchte der erste Frame noch im vorigen
// Abschnitt), markiert dann + scrollt zentriert. Räumt die Markierung nach
// HOLD_MS oder beim nächsten Klick/Tipp irgendwo wieder ab. `onMiss`: keine
// Markierung möglich (Stelle nicht gefunden, Highlight-API fehlt) — der
// Aufrufer hat dann noch nicht gescrollt. `onHit`: Stelle markiert.
// `exact`: der Snippet ist ein Zitat; ohne Rückfall auf ein einzelnes Wort.
// `passage`: gemerkte Textstelle einer Idee (idee-passage.js) statt eines Snippets.
export function highlightOccurrenceOnPage(snippet, { pageId = null, onMiss = null, onHit = null, loose = false, exact = false, passage = null } = {}) {
  _clear();
  const miss = () => { try { onMiss?.(); } catch (e) { console.error('[passage-highlight onMiss]', e); } };
  const text = passage ? passage.quote : exact ? String(snippet || '').trim() : _plainSnippet(snippet);
  if (!text || !window.CSS?.highlights || typeof window.Highlight === 'undefined') { miss(); return; }
  let tries = 0;
  const attempt = () => {
    const onTarget = pageId == null || String(window.__app?.currentPage?.id) === String(pageId);
    // Nicht das erste `.page-content-view` im Dokument — davor stehen der (im
    // Read-Modus leere) Edit-Container und der Revisions-Viewer.
    const root = onTarget ? shownPageText() : null;
    if (root && root.textContent && root.textContent.trim()) {
      const r = passage ? passageLocator(root)(passage)
        : exact ? _findQuoteRange(root, text) : _findRange(root, text, { loose });
      if (r) {
        try {
          window.CSS.highlights.set(HL_NAME, new window.Highlight(r));
          // Über den gemeinsamen Helfer: wartet eine zufahrende Tastatur ab
          // und verwirft einen noch wartenden älteren Sprung.
          const target = r.startContainer.parentElement || root;
          scrollToWhenReady(() => target);
          _hold();
        } catch (_) { /* Range/Highlight abgelaufen — egal */ }
        try { onHit?.(); } catch (e) { console.error('[passage-highlight onHit]', e); }
        return;
      }
    }
    if (tries++ < 60) requestAnimationFrame(attempt);
    else miss();
  };
  requestAnimationFrame(attempt);
}
