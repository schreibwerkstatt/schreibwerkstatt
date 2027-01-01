// Teil von bookEditorCard (Facade cards/book-editor-card.js): Render-Sync der
// Block-Container und Klick-aktiviert-Block (Aktivieren, Verlassen, Caret,
// Eingabe, Clipboard). Methoden in den Card-Scope gespreadet (gemeinsames
// `this`).
//
// Default: alle Blöcke contenteditable=false. Klick setzt die aktive pageId,
// Caret aus der Mousedown-Position. Verlassen (anderer Block, Fokus raus,
// Karte zu) speichert bei dirty. Invarianten 2/3/15/16 in docs/book-editor.md.

import { handleEditorPaste, handleEditorCopy, handleEditorCut } from '../../editor/shared/paste.js';
import { renderDiagramsIn, clearRenderedDiagrams } from '../../diagram/mermaid-view.js';
import { collectDiagrams } from '../../diagram/mermaid-html.js';
import { stampCaptionNumbers, clearCaptionNumbers } from '../../xrefs/caption-preview.js';
import { isImeComposing } from '../../utils/keys.js';
import { caretRangeAt } from '../../utils/caret-point.js';

const CLIPBOARD_HANDLERS = { paste: handleEditorPaste, cut: handleEditorCut };

// Liegt der erste (dir < 0) bzw. letzte (dir > 0) Kindblock `edge` ganz
// zwischen Blockrand und Caret? Der Caret steht dann in einem anderen
// Kindknoten des Blocks; vor dem ersten bzw. hinter dem letzten Element
// können nur Text-/Kommentar-Knoten stehen, die dann nicht dahinter liegen.
function edgeBeforeCaret(el, edge, node, dir) {
  let top = node;
  while (top && top.parentNode !== el) top = top.parentNode;
  if (!edge || !top || top === edge) return false;
  for (let n = dir < 0 ? edge.previousSibling : edge.nextSibling; n; n = dir < 0 ? n.previousSibling : n.nextSibling) {
    if (n === top) return false;
  }
  return true;
}

// Beim Tippen und mit den Pfeiltasten holt der Browser die Cursorzeile nur bis an
// die Fensterkante — dort steht der Kapitelkopf (book-editor-structure.css) und
// verdeckte sie. Solange im Text getippt wird, hält das Fenster dessen Höhe frei;
// im Vollbild scrollt die Karte, sie tut es per CSS.
function setCaretScrollRoom(on) {
  const root = globalThis.document?.documentElement;
  if (root?.style) root.style.scrollPaddingTop = on ? 'var(--book-editor-bar-h)' : '';
}

// Steht der (eingeklappte) Caret in der ersten (dir < 0) bzw. letzten (dir > 0)
// Zeile des Blocks? Dann führt Pfeil hoch/runter in den Nachbarabschnitt.
// Geprüft über den Text vor/nach dem Caret: leer → Rand; sonst liegt alles
// davor bzw. danach auf derselben Zeile wie der Caret (Zeilenrechtecke).
//
// Abkürzung vor den Zeilenrechtecken: die des ganzen Rests sind in einem
// langen Abschnitt tausende, und das bei jedem Pfeil-Tastendruck. Liegt der
// Caret nicht im ersten (bzw. letzten) Kindblock, gehört dieser ganz zum Rest
// und seine Box zu dessen Rechtecken — ragt sie über die Caret-Zeile hinaus,
// steht das Ergebnis (false) ohne die übrigen fest.
export function caretAtLineEdge(el, dir) {
  const sel = window.getSelection?.();
  if (!sel?.rangeCount || !sel.isCollapsed) return false;
  const r = sel.getRangeAt(0);
  if (!el.contains(r.startContainer)) return false;
  const rest = document.createRange();
  rest.selectNodeContents(el);
  if (dir < 0) rest.setEnd(r.startContainer, r.startOffset);
  else rest.setStart(r.startContainer, r.startOffset);
  if (!rest.toString().trim()) return true;
  const caret = r.getClientRects()[0] || r.getBoundingClientRect();
  if (!caret || !caret.height) return false;
  const tol = caret.height / 2;
  const edge = dir < 0 ? el.firstElementChild : el.lastElementChild;
  if (edgeBeforeCaret(el, edge, r.startContainer, dir)) {
    const box = edge.getBoundingClientRect();
    if (box.height > 0 && (dir < 0 ? box.top < caret.top - tol : box.bottom > caret.bottom + tol)) return false;
  }
  const lines = Array.from(rest.getClientRects()).filter((x) => x.height > 0);
  if (!lines.length) return false;
  return dir < 0
    ? Math.min(...lines.map((x) => x.top)) >= caret.top - tol
    : Math.max(...lines.map((x) => x.bottom)) <= caret.bottom + tol;
}

const plainKey = (e) => !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && !isImeComposing(e);

// Diagramme rendern erst, wenn ihr Block so nah am sichtbaren Bereich ist —
// beim Laden eines grossen Buchs liefen sonst alle Mermaid-Renderings auf
// einmal. Der Vorlauf ist gross genug, dass beim normalen Scrollen das Bild
// schon steht, wenn der Block ins Bild kommt.
const DIAGRAM_PRELOAD_MARGIN = '1500px 0px';

export const bookEditorActivationMethods = {
  // ── Rendering-Sync ────────────────────────────────────────────────────
  // Initialer Mount-Hook (x-init). Setzt rev-Marker + Initial-Body imperativ.
  _mountBlockEl(el, block) {
    if (!el) return;
    el.innerHTML = block.html;
    el.dataset.rev = String(block._rev || 0);
    this._syncBlockDiagrams(el, block);
    this._syncBlockCaptionNumbers(el, block);
  },

  // Diagramme im Stream: inaktive Blöcke zeigen das Bild, der aktive den
  // Quelltext.
  //
  // Warum der aktive Block das SVG NICHT behalten darf: `_onBlockInput` liest
  // `el.innerHTML` in `block.html` — ein gerenderter Fremdknoten im aktiven
  // Block landete beim ersten Tastendruck im Manuskript. Der Quelltext ist die
  // Wahrheit, das Bild ein Artefakt (siehe public/js/diagram/mermaid-html.js).
  //
  // Bearbeitet wird der Code hier nur als Text — die geführte Eingabe mit
  // Vorschau ist notebook-only (harte Regel „Editor-Spezifikation").
  _syncBlockDiagrams(el, block) {
    if (!el) return;
    if (this.activePageId === block.pageId) {
      this._diagramObserver?.unobserve(el);
      clearRenderedDiagrams(el);
      return;
    }
    if (!collectDiagrams(el).length) return;
    const io = this._ensureDiagramObserver();
    if (!io) { this._renderBlockDiagrams(el); return; }
    // Neu beobachten: `observe` meldet einen schon sichtbaren Block sofort.
    io.unobserve(el);
    io.observe(el);
  },

  _renderBlockDiagrams(el) {
    renderDiagramsIn(el, { errorLabel: window.__app?.t?.('editor.diagram.invalid') })
      .catch(() => {});
  },

  _ensureDiagramObserver() {
    if (this._diagramObserver) return this._diagramObserver;
    if (typeof IntersectionObserver === 'undefined') return null;
    this._diagramObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        this._diagramObserver?.unobserve(entry.target);
        // Inzwischen aktiviert: der aktive Block zeigt den Quelltext.
        if (parseInt(entry.target.dataset.bookEditorPage, 10) === this.activePageId) continue;
        this._renderBlockDiagrams(entry.target);
      }
    }, { rootMargin: DIAGRAM_PRELOAD_MARGIN });
    return this._diagramObserver;
  },

  _teardownDiagramObserver() {
    this._diagramObserver?.disconnect();
    this._diagramObserver = null;
  },

  // Nummern in Abbildungslegenden und Tabellenbeschriftungen („Abb. 3.2: ").
  // Dieselbe Mechanik wie beim Diagramm und aus demselben Grund: das Badge ist
  // ein Fremdknoten im Block-DOM, und sobald der Block aktiv wird, gehört
  // dieses DOM dem User und läuft durch den Save-Pfad. Der aktive Block
  // bekommt deshalb seinen nackten Legendentext zurück, alle übrigen zeigen
  // die Nummer.
  //
  // Dass ein Badge auch bei einem Fehlgriff nicht in `pages.content` landen
  // kann, sichern zwei Bereinigungsschichten (editor/shared/html-clean.js für
  // den Dirty-Vergleich, lib/html-clean.js am Schreib-Chokepoint) — hier geht
  // es darum, dass der User im aktiven Block keinen Text vor sich hat, den er
  // nicht geschrieben hat.
  _syncBlockCaptionNumbers(el, block) {
    if (!el) return;
    if (this.activePageId === block.pageId) {
      clearCaptionNumbers(el);
      return;
    }
    stampCaptionNumbers(el, window.Alpine?.store('nav')?.selectedBookId).catch(() => {});
  },

  // Schreibt block.html in DOM-Container; läuft NICHT auf dem aktiven Block
  // (DOM gehört dort dem User). Per-Block-_rev triggert Re-Hydrate bei
  // externen Mutationen (Find/Replace, Reload).
  _maybeRehydrate(el, block) {
    if (!el) return;
    if (this.activePageId === block.pageId) return;
    const seen = parseInt(el.dataset.rev || '-1', 10);
    if (seen === block._rev) return;
    // Trusted Source: HTML kommt vom Content-Store (server-cleant).
    el.innerHTML = block.html;
    el.dataset.rev = String(block._rev);
    this._syncBlockDiagrams(el, block);
    this._syncBlockCaptionNumbers(el, block);
    // Neue Knoten: Suchtreffer in diesem Block zeigen ins Leere. Ausserhalb des
    // x-effect gelesen — sonst würden Such-State-Felder Abhängigkeiten JEDES
    // Block-Effekts, und jeder Tastendruck in der Suchleiste weckte alle.
    queueMicrotask(() => this._scheduleFindRefresh?.());
  },

  // ── Klick-aktiviert-Block ─────────────────────────────────────────────
  // Alle Block-Handler hängen im Template unter x-if="block.kind === 'page'"
  // — kein kind-Guard nötig (Invariante 2 in docs/book-editor.md).
  _onBlockMousedown(block, event) {
    if (this.activePageId === block.pageId) return;
    this._pendingMousedown = { x: event.clientX, y: event.clientY, pageId: block.pageId };
  },

  // Schreibrecht am Buch (editor/owner; unbekannte Rolle = Legacy-Fallback
  // erlaubt). Lektor und Viewer lesen und suchen im Stream, aktivieren aber
  // keinen Block — sonst tippen sie in einen Block, dessen Save der Server mit
  // 403 abweist. Nur UX: der PUT-Pfad prüft selbst.
  // Während eines Buch-/Ansichtswechsels (_resetSession) ist nichts bearbeitbar.
  _canEdit() {
    return !this._switching && window.__app?.canEdit?.() !== false;
  },

  // Aktiven Block verlassen, ohne einen neuen zu aktivieren: Undo-Debounce
  // einlösen, Ungespeichertes in die Queue, Bild und Nummern zurück.
  _deactivateBlock() {
    const prevId = this.activePageId;
    if (prevId == null) return;
    setCaretScrollRoom(false);
    this._historyOnDeactivate(prevId);
    const prev = this._blockById(prevId);
    if (prev?.dirty) this._enqueueSave(prevId);
    this.activePageId = null;
    this.$nextTick(() => {
      const el = this._blockEl(prevId);
      if (el && prev) {
        this._syncBlockDiagrams(el, prev);
        this._syncBlockCaptionNumbers(el, prev);
      }
    });
  },

  // Alle ungespeicherten Blöcke jetzt in die Queue (Karte geschlossen).
  _saveDirtyNow() {
    for (const b of this.blocks) {
      if (b.kind === 'page' && b.dirty) this._enqueueSave(b.pageId);
    }
  },

  // Fokus verlässt den aktiven Block (Klick in Gliederung, Leiste, Suchleiste,
  // anderes Fenster): speichern, ohne das Autosave-Fenster abzuwarten. Der
  // Block bleibt aktiv — wer zurückklickt, schreibt an derselben Stelle weiter.
  // Ein Wechsel innerhalb des Blocks (Kind-Element) ist kein Verlassen.
  onBlockFocusout(block, event) {
    const to = event.relatedTarget;
    if (to && event.currentTarget.contains(to)) return;
    // Vor der Aktiv-Prüfung: der Freiraum hängt am <html> und bliebe sonst in
    // jeder anderen Ansicht stehen.
    setCaretScrollRoom(false);
    if (this.activePageId !== block.pageId) return;
    this._historyPushNow(block.pageId);
    if (block.dirty) this._enqueueSave(block.pageId);
  },

  // `caret`: 'start'/'end' — Aktivierung per Tastatur (Enter am fokussierten
  // Abschnitt, Pfeil über die Abschnittsgrenze); ohne: aus dem Mausklick.
  async activateBlock(block, { caret = null } = {}) {
    if (this.activePageId === block.pageId) return;
    // Anderswo gelöscht (structure.js#_onPageGone): nur noch lesen und
    // verwerfen — Getipptes käme nie mehr auf den Server.
    if (!this._canEdit() || block.deleted) return;
    const prevId = this.activePageId;
    if (prevId != null) {
      this._historyOnDeactivate(prevId);
      const prev = this._blockById(prevId);
      if (prev?.dirty) this._enqueueSave(prevId);
    }
    this.activePageId = block.pageId;
    this.$nextTick(() => {
      // Verlassener Block bekommt sein Bild zurück, der neue seinen Quelltext.
      // Reihenfolge: erst räumen, dann Caret setzen — das Entfernen des SVG
      // verschiebt die Höhe.
      if (prevId != null) {
        const prevEl = this.$root.querySelector(`[data-book-editor-page="${prevId}"]`);
        const prevBlock = this._blockById(prevId);
        if (prevEl && prevBlock) {
          this._syncBlockDiagrams(prevEl, prevBlock);
          this._syncBlockCaptionNumbers(prevEl, prevBlock);
        }
      }
      // $root, nicht $el: in einer aus @click gerufenen Methode zeigt $el auf
      // das auslösende Element (den Block-Body), $root auf die Karten-Wurzel.
      const el = this.$root.querySelector(`[data-book-editor-page="${block.pageId}"]`);
      if (!el) return;
      clearRenderedDiagrams(el);
      clearCaptionNumbers(el);
      this._historyOnActivate(block.pageId, el);
      el.focus({ preventScroll: true });
      if (caret) {
        this._pendingMousedown = null;
        this._placeCaretAt(el, caret);
        // Tastatur: der neue Abschnitt kommt ins Bild (Maus: er ist es schon).
        el.scrollIntoView?.({ block: 'nearest' });
        return;
      }
      const md = this._pendingMousedown?.pageId === block.pageId ? this._pendingMousedown : null;
      this._pendingMousedown = null;
      this._placeCaret(el, md);
    });
  },

  // Caret nach der Aktivierung setzen. Beim Mousedown war der Block noch
  // nicht editierbar — der Browser platziert also weder Fokus noch Caret
  // selbst, beides muss hier nachgeholt werden.
  //
  // Fallback ist Pflicht, nicht Kür: ohne Caret ist der Block zwar fokussiert,
  // aber Tastatureingaben laufen ins Leere (der User klickt, tippt, nichts
  // passiert). Das trifft jeden Klick, der kein Textnode erwischt — Padding,
  // Zeilenabstand, Rand — und Browser ohne caretRangeFromPoint.
  _placeCaret(el, md) {
    const sel = window.getSelection();
    if (!sel) return;
    // Beide Browser-APIs (utils/caret-point.js) — Firefox kennt nur die
    // Standard-Variante.
    const range = md ? caretRangeAt(md.x, md.y) : null;
    if (range && el.contains(range.startContainer)) {
      sel.removeAllRanges();
      sel.addRange(range);
      return;
    }
    // Kein Treffer → Caret an den Anfang des ersten Kindblocks.
    try {
      const fallback = document.createRange();
      fallback.selectNodeContents(el.firstElementChild || el);
      fallback.collapse(true);
      sel.removeAllRanges();
      sel.addRange(fallback);
    } catch { /* noop */ }
  },

  // Caret an Anfang bzw. Ende des Blocks (Tastatur-Aktivierung).
  _placeCaretAt(el, at) {
    const sel = window.getSelection();
    if (!sel) return;
    try {
      const target = at === 'end' ? (el.lastElementChild || el) : (el.firstElementChild || el);
      const range = document.createRange();
      range.selectNodeContents(target);
      range.collapse(at !== 'end');
      sel.removeAllRanges();
      sel.addRange(range);
    } catch { /* noop */ }
  },

  // Nachbarabschnitt im Stream (dir -1/+1) oder null. Gelöschte Abschnitte
  // sind nicht aktivierbar — die Pfeiltaste springt über sie hinweg, ebenso
  // über Abschnitte ausserhalb der Kapitelwahl (review.js).
  _neighborBlock(block, dir) {
    const pages = this.blocks.filter((b) => b.kind === 'page' && (b === block || (!b.deleted && this.pageInScope?.(b.pageId) !== false)));
    const i = pages.indexOf(block);
    return i < 0 ? null : pages[i + dir] || null;
  },

  // Tastatur am INAKTIVEN, per Tab fokussierten Abschnitt: Enter aktiviert ihn.
  // true = konsumiert.
  _inactiveBlockKeydown(block, event) {
    if (event.key !== 'Enter' || !plainKey(event) || !this._canEdit()) return false;
    event.preventDefault();
    this.activateBlock(block, { caret: 'start' });
    return true;
  },

  // Tastatur am AKTIVEN Abschnitt: Pfeil hoch/runter in der ersten/letzten
  // Zeile wechselt in den Nachbarabschnitt (Caret an dessen Ende/Anfang), Esc
  // verlässt den Abschnitt und lässt den Fokus auf ihm (Tab geht von dort
  // weiter). true = konsumiert.
  _activeBlockKeydown(block, event) {
    if (event.key === 'Escape' && plainKey(event)) {
      event.preventDefault();
      const id = block.pageId;
      this._deactivateBlock();
      this.$nextTick(() => this._blockEl(id)?.focus({ preventScroll: true }));
      return true;
    }
    if ((event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || !plainKey(event)) return false;
    const dir = event.key === 'ArrowUp' ? -1 : 1;
    const next = this._neighborBlock(block, dir);
    if (!next || !caretAtLineEdge(event.currentTarget, dir)) return false;
    event.preventDefault();
    this.activateBlock(next, { caret: dir < 0 ? 'end' : 'start' });
    return true;
  },

  // Nur der aktive Block: sein DOM gehört dem User. Ein inaktiver trägt
  // Anzeige-Artefakte (Mermaid-SVG, Nummern-Badges) — ein `input` dort (z.B.
  // natives Undo, das Chromium/WebKit auf eine verlassene Seite anwenden)
  // trüge sie sonst ins Manuskript.
  _onBlockInput(block, event) {
    if (this.activePageId !== block.pageId) return;
    // Zeitpunkt der letzten Eingabe: ein Konflikt mitten im Tippen öffnet sein
    // Modal erst nach einer Pause (conflict.js#_mergeStaleBlock).
    this._lastInputAt = Date.now();
    block.html = event.currentTarget.innerHTML;
    this._markBlockDirty(block);
    // Restore-`input` des Verlaufs pusht nicht (Kern-Flag `applying`).
    this._historyPushSoon(block.pageId);
  },

  // Copy/Cut/Paste über einen Pfad — die drei unterscheiden sich nur im
  // Handler und darin, ob sie den Block-Inhalt verändern.
  onBlockClipboard(block, e, kind) {
    if (kind === 'copy') { handleEditorCopy(e); return; }
    if (this.activePageId !== block.pageId) return;
    // Eigener Undo-Schritt: Stand vor dem Einfügen/Ausschneiden sichern.
    this._historyPushNow(block.pageId);
    // execCommand triggert kein input-Event in allen Browsern → manuell.
    if (!CLIPBOARD_HANDLERS[kind](e)) return;
    block.html = e.currentTarget.innerHTML;
    this._markBlockDirty(block);
    this._historyPushNow(block.pageId);
  },

  // Shift+Enter = weicher Zeilenumbruch (<br>). Safari/WebKit splittet sonst
  // den Absatz in zwei <p>. execCommand('insertLineBreak') setzt cross-browser
  // konsistent ein <br> — gleicher Pfad wie Notebook-Editor.
  // Während einer IME-Komposition bestätigt Enter die Zeichenwahl — dann nichts
  // abfangen.
  onBlockKeydown(block, event) {
    if (this.activePageId !== block.pageId) { this._inactiveBlockKeydown(block, event); return; }
    setCaretScrollRoom(true);
    if (this._historyKeydown(event)) return;
    if (this._activeBlockKeydown(block, event)) return;
    if (event.key === 'Enter' && event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey && !isImeComposing(event)) {
      event.preventDefault();
      document.execCommand('insertLineBreak');
      // Wie beim Clipboard: nicht jeder Browser feuert danach `input`.
      this._lastInputAt = Date.now();
      block.html = event.currentTarget.innerHTML;
      this._markBlockDirty(block);
      this._historyPushSoon(block.pageId);
    }
  },
};
