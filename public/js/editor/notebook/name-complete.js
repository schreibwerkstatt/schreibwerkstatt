// Namens-Autovervollständigung im Notebook-Editor: DOM-Teil.
// Pure Präfix-Logik: name-complete-index.js. Doku: docs/notebook-editor.md
// «Namens-Autovervollständigung».
//
// NUR Notebook-Editor (Edit-Modus, nicht Focus-Modus, nicht Bucheditor); an
// nur, wenn der persönliche Schalter `$store.shell.nameAutocomplete` gesetzt ist.
//
// Invarianten:
//   1. Der Vorschlag ist ein Overlay ausserhalb des contenteditable: Geister-Text
//      am Caret (`.name-complete-ghost`), solange rechts davon frei ist, sonst
//      ein Schild mit dem ganzen Namen am Wort (`.name-complete-chip`) — der
//      Geister-Text läge dort über dem Folgetext oder liefe über den Rand. Bis zur Übernahme wird das Edit-DOM nicht berührt —
//      kein Leck in Abschnitts-HTML, Save/Draft/Autosave, Undo-Stack,
//      LanguageTool, Zähler oder Highlights.
//   2. Übernahme (Tab) ist EIN Undo-Schritt (`historyStep` vor der Ersetzung,
//      wie jede Toolbar-Einfügung) und läuft über `insertText`, damit die
//      normale `input`-Kette (Dirty, Draft, Autosave, LanguageTool) greift.
//   3. Tab wird nur abgefangen, solange ein Vorschlag sichtbar ist — sonst
//      bekommt die Keydown-Kette (Listen-Einzug, Nachrichtenverlauf) die Taste
//      unverändert. Capture-Listener am Dokument, damit er vor dem delegierten
//      Dispatcher der Toolbar läuft. Esc blendet aus (bis sich das Wort ändert).
//   4. Eine laufende IME-Komposition zeigt keinen Vorschlag und Tab/Esc
//      wirken während ihr nicht. Ausnahme Touch (unten).
//   5. Aufwand je Tastendruck: nur der Text-Knoten am Caret, Binärsuche im
//      Index; der Index wird je Katalog-Stand einmal gebaut.

import { NORMAL_SELECTOR } from '../shared/active-editor.js';
import { isImeComposing } from '../../utils/keys.js';
import { visibleBand } from '../../viewport-band.js';
import { mountInTopLayer } from '../../fullscreen.js';
import { composeBlockSel } from '../shared/dom-block.js';
import { positionPopupNearRect } from '../shared/popup-position.js';
import { historyStep } from './toolbar/_shared.js';
import { nameCompleteIndexFor, suggestCompletion, wordBeforeCaret } from './name-complete-index.js';

// Inseln, in denen kein Name ergänzt wird: atomare Chips/Blöcke, Code.
const SKIP_HOST_SEL = '[contenteditable="false"], pre, code';
// Block, in dem die Zeile am Caret läuft: Grenze für Folgetext und Breite.
const LINE_BLOCK_SEL = composeBlockSel('pre', 'div', 'td', 'th', 'dt', 'dd', 'figcaption');
// Ab hier beginnt hinter dem Caret eine neue Zeile.
const LINE_END_SEL = `br, ul, ol, table, figure, hr, ${LINE_BLOCK_SEL}`;
// Abstand des Schilds zum Wort in px.
const CHIP_GAP = 4;
// Touch-Gerät: keine Tab-Taste, darum immer das Schild, und Antippen übernimmt.
// Android-Tastaturen halten auch gewöhnliche Wörter als Komposition offen — dort
// gilt der Vorschlag deshalb auch während ihr. Gleiche Abfrage in name-complete.css.
const TOUCH_QUERY = '(hover: none) and (pointer: coarse)';
const isTouch = () => !!window.matchMedia?.(TOUCH_QUERY)?.matches;
const VISIBLE_CHAR = /[^\s\u200B]/;
// Schrift-Eigenschaften, die der Geister-Text vom Absatz übernimmt.
const FONT_PROPS = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontStretch', 'letterSpacing', 'fontVariantLigatures'];

function rawList(list) {
  const A = typeof window !== 'undefined' ? window.Alpine : null;
  return A?.raw ? A.raw(list) : list;
}

/** Steht hinter `offset` in `node` noch Inhalt, bevor `block` endet oder ein
 *  Umbruch kommt? Dann ist rechts vom Caret kein Platz für Geister-Text. */
function contentFollows(node, offset, block) {
  if (VISIBLE_CHAR.test(node.data.slice(offset))) return true;
  const walker = node.ownerDocument.createTreeWalker(block, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  walker.currentNode = node;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === 3) {
      if (VISIBLE_CHAR.test(n.data)) return true;
    } else if (n.matches(LINE_END_SEL)) {
      return false;
    } else if (n.matches('img, input')) {
      return true;
    }
  }
  return false;
}

/** Controller an das Dokument hängen; alle Listener hängen an `signal`. */
export function createNameComplete({ signal, doc = document }) {
  let ghost = null;
  let chip = null;
  let chipName = null;
  let chipKey = null;
  let live = null;
  // Sichtbarer Vorschlag: { node, start, end, word, text, suffix, host, editEl,
  // block, follows } | null.
  let current = null;
  // Mit Esc verworfen: { node, start, word } — gilt, bis sich das Wort ändert.
  let dismissed = null;
  let raf = 0;
  let lastAnnounced = '';
  let orteRequestedFor = null;

  function enabled() {
    const app = window.__app;
    return !!(app?.editMode && !app.focusActive && window.Alpine?.store('shell')?.nameAutocomplete);
  }

  function ensureNodes() {
    if (ghost) return;
    ghost = doc.createElement('span');
    ghost.className = 'name-complete-ghost';
    ghost.setAttribute('aria-hidden', 'true');
    ghost.hidden = true;
    chip = doc.createElement('div');
    chip.className = 'name-complete-chip';
    chip.setAttribute('aria-hidden', 'true');
    chip.hidden = true;
    chipName = doc.createElement('span');
    chipName.className = 'name-complete-chip-name';
    chipKey = doc.createElement('kbd');
    chip.append(chipName, chipKey);
    // Der Editor behält Fokus und Caret (sonst schlösse die Tastatur).
    chip.addEventListener('mousedown', (e) => e.preventDefault());
    chip.addEventListener('click', () => accept());
    live = doc.createElement('span');
    live.className = 'name-complete-live';
    live.setAttribute('role', 'status');
    live.setAttribute('aria-live', 'polite');
    doc.body.append(ghost, chip, live);
  }

  // Schauplätze lädt die App nicht mit dem Baum (Figuren schon): einmal je Buch
  // nachziehen, sobald ein Vorschlag gebraucht wird.
  function ensureOrte() {
    const A = window.Alpine;
    const bookId = A?.store('nav')?.selectedBookId;
    if (!bookId || A.store('catalog').orte?.length || orteRequestedFor === bookId) return;
    orteRequestedFor = bookId;
    window.__app?.loadOrte?.(bookId);
  }

  function hide() {
    current = null;
    if (ghost) { ghost.hidden = true; chip.hidden = true; }
    if (live && lastAnnounced) { live.textContent = ''; lastAnnounced = ''; }
  }

  function place() {
    if (!current || !ghost) return;
    const { node, start, end, host, editEl, block, follows } = current;
    if (!node.isConnected) return hide();
    const r = doc.createRange();
    r.setStart(node, start);
    r.setEnd(node, end);
    // Letztes Rect = der Wortteil auf der Zeile des Carets.
    const rects = r.getClientRects();
    const rect = rects[rects.length - 1];
    if (!rect) return hide();
    // Zeile am Editorrand angeschnitten oder ganz hinausgescrollt: der Vorschlag
    // ragte sonst über Toolbar oder Fuss (1 px Toleranz für Subpixel).
    const box = editEl.getBoundingClientRect();
    if (rect.top < box.top - 1 || rect.bottom > box.bottom + 1) return hide();
    if (!follows && !isTouch() && placeGhost(rect, host, block)) { chip.hidden = true; return; }
    ghost.hidden = true;
    chip.hidden = false;
    // Über das Wort, damit der Folgetext lesbar bleibt; darunter nur, wenn oben
    // im sichtbaren Teil des Editors kein Platz ist.
    const pos = positionPopupNearRect(rect, chip, { gap: CHIP_GAP });
    const above = Math.round(rect.top - CHIP_GAP - chip.offsetHeight);
    chip.style.left = pos.x + 'px';
    chip.style.top = (above >= Math.max(visibleBand().top, box.top) ? above : pos.y) + 'px';
  }

  // Geister-Text hinter das Wort setzen; false, wenn er nicht in die Zeile passt.
  function placeGhost(rect, host, block) {
    ghost.hidden = false;
    const cs = getComputedStyle(host);
    for (const p of FONT_PROPS) ghost.style[p] = cs[p];
    ghost.style.lineHeight = rect.height + 'px';
    ghost.style.left = rect.right + 'px';
    ghost.style.top = rect.top + 'px';
    return rect.right + ghost.getBoundingClientRect().width <= block.getBoundingClientRect().right + 1;
  }

  function show(sug) {
    ensureNodes();
    current = sug;
    mountInTopLayer(ghost);
    mountInTopLayer(chip);
    ghost.textContent = sug.suffix;
    chipName.textContent = sug.text;
    // Antippbar heisst auch für Screenreader bedienbar; sonst nur die Ansage.
    const touch = isTouch();
    if (touch) { chip.removeAttribute('aria-hidden'); chip.setAttribute('role', 'button'); }
    else { chip.setAttribute('aria-hidden', 'true'); chip.removeAttribute('role'); }
    chipKey.textContent = window.__app?.kbdKey?.('tab') || '';
    place();
    if (current && sug.text !== lastAnnounced) {
      lastAnnounced = sug.text;
      live.textContent = window.__app?.t?.(touch ? 'editor.nameComplete.announceTouch' : 'editor.nameComplete.announce', { name: sug.text }) || '';
    }
  }

  function compute() {
    raf = 0;
    if (!enabled()) return hide();
    const editEl = doc.querySelector(NORMAL_SELECTOR);
    const sel = doc.getSelection();
    if (!editEl || !sel?.rangeCount || !sel.isCollapsed) return hide();
    const node = sel.anchorNode;
    const offset = sel.anchorOffset;
    if (node?.nodeType !== 3 || !editEl.contains(node)) return hide();
    const host = node.parentElement;
    if (!host || host.closest(SKIP_HOST_SEL)) return hide();
    const w = wordBeforeCaret(node.data, offset);
    if (!w) return hide();
    // Filtertext des Slash-Menüs ist kein Name.
    if (node.data[w.start - 1] === '/') return hide();
    if (dismissed && dismissed.node === node && dismissed.start === w.start && dismissed.word === w.word) return hide();
    dismissed = null;
    ensureOrte();
    const cat = window.Alpine.store('catalog');
    const sug = suggestCompletion(nameCompleteIndexFor(rawList(cat.figuren), rawList(cat.orte)), w.word);
    if (!sug) return hide();
    const block = host.closest(LINE_BLOCK_SEL) || editEl;
    show({ node, start: w.start, end: offset, word: w.word, host, editEl, block, follows: contentFollows(node, offset, block), ...sug });
  }

  function schedule() {
    if (!raf) raf = requestAnimationFrame(compute);
  }

  function caretStillAt(c) {
    const sel = doc.getSelection();
    return !!(sel?.isCollapsed && sel.anchorNode === c.node && sel.anchorOffset === c.end
      && c.node.isConnected && c.node.data.slice(c.start, c.end) === c.word);
  }

  function accept() {
    const c = current;
    if (!c || !enabled() || !caretStillAt(c)) { hide(); return false; }
    hide();
    const app = window.__app;
    historyStep(app);
    const sel = doc.getSelection();
    const r = doc.createRange();
    r.setStart(c.node, c.start);
    r.setEnd(c.node, c.end);
    sel.removeAllRanges();
    sel.addRange(r);
    if (!doc.execCommand('insertText', false, c.text)) {
      // Rückfall ohne execCommand: selbst ersetzen und die input-Kette anstossen.
      c.node.replaceData(c.start, c.end - c.start, c.text);
      const after = doc.createRange();
      after.setStart(c.node, c.start + c.text.length);
      after.collapse(true);
      sel.removeAllRanges();
      sel.addRange(after);
      c.node.parentElement?.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: c.text }));
    }
    return true;
  }

  const inEditor = (t) => !!t?.closest?.(NORMAL_SELECTOR);

  doc.addEventListener('keydown', (e) => {
    if (!current || isImeComposing(e) || !inEditor(e.target)) return;
    if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (accept()) { e.preventDefault(); e.stopImmediatePropagation(); }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      dismissed = { node: current.node, start: current.start, word: current.word };
      hide();
    }
  }, { capture: true, signal });

  doc.addEventListener('input', (e) => {
    if (!inEditor(e.target)) return;
    if (e.isComposing && !isTouch()) { hide(); return; }
    schedule();
  }, { signal });
  doc.addEventListener('compositionstart', (e) => { if (inEditor(e.target) && !isTouch()) hide(); }, { signal });
  doc.addEventListener('compositionend', (e) => { if (inEditor(e.target)) schedule(); }, { signal });

  // Caret woanders hin (Klick, Pfeil, Auswahl): Vorschlag weg. Neu gerechnet
  // wird nur beim Tippen — ein Vorschlag erscheint nie beim blossen Navigieren.
  doc.addEventListener('selectionchange', () => {
    if (current && !caretStillAt(current)) hide();
  }, { signal });
  doc.addEventListener('focusout', (e) => { if (current && inEditor(e.target)) hide(); }, { signal });

  const reposition = () => { if (current) requestAnimationFrame(place); };
  window.addEventListener('scroll', reposition, { capture: true, passive: true, signal });
  window.addEventListener('resize', reposition, { signal });
  window.visualViewport?.addEventListener('resize', reposition, { signal });

  signal.addEventListener('abort', () => {
    if (raf) cancelAnimationFrame(raf);
    ghost?.remove();
    chip?.remove();
    live?.remove();
    ghost = chip = chipName = chipKey = live = current = null;
  });

  return {
    hide,
    /** Buchwechsel: Orte des neuen Buchs wieder nachladen dürfen. */
    resetBook() { orteRequestedFor = null; hide(); },
    get visible() { return !!current; },
  };
}
