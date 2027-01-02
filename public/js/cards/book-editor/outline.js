// Teil von bookEditorCard (Facade cards/book-editor-card.js): Outline/TOC —
// abgeleitete Gliederung + IntersectionObserver für die aktive Markierung.
// Methoden in den Card-Scope gespreadet (gemeinsames `this`).

import { scrollParent } from '../../utils/scroll-parent.js';
import { glideToSection } from './jump.js';

// Höchstens so viele Frames auf das Layout des Streams warten (_restoreScrollAnchor).
const RESTORE_SCROLL_MAX_FRAMES = 30;

// Liste der Outline-Items, abgeleitet aus blocks: pro Kapitel ein Knoten mit
// seinen Pages, Pages vor dem ersten Kapitel in einem `solos`-Bucket. Beide
// Knoten-Typen tragen dieselbe `pages`-Liste, damit das Template EINEN Zweig
// hat. `single`: Kapitel aus genau einem Abschnitt — die Outline zeigt es als
// EINE Zeile (Kapitelname, Klick springt zum Abschnitt) statt Kapitelzeile +
// gleichlautender Abschnittszeile darunter.
// Unterkapitel tragen `depth` (0 = Top) und `ancestors` (Kapitel-IDs darüber):
// ein eingeklappter Vorfahr blendet sie mit aus, `count` zählt die Abschnitte
// des ganzen Teilbaums (ein «Teil» ohne eigenen Abschnitt zeigt sonst 0).
export function buildOutlineNodes(blocks) {
  const out = [];
  let currentChapter = null;
  let solos = [];
  const stack = [];   // offene Kapitel-Knoten, Index = depth
  for (const b of blocks) {
    if (b.kind === 'chapter') {
      if (solos.length) { out.push({ kind: 'solos', chapterId: null, pages: solos, depth: 0, ancestors: [], count: solos.length }); solos = []; }
      const depth = b.depth || 0;
      stack.length = depth;
      currentChapter = {
        kind: 'chapter', chapterId: b.chapterId, name: b.name, pages: [], depth,
        ancestors: stack.filter(Boolean).map(n => n.chapterId), count: 0,
      };
      stack[depth] = currentChapter;
      out.push(currentChapter);
    } else {
      const item = { kind: 'page', pageId: b.pageId, name: b.name, block: b };
      if (currentChapter) {
        currentChapter.pages.push(item);
        for (const n of stack) if (n) n.count++;
      } else solos.push(item);
    }
  }
  if (solos.length) out.push({ kind: 'solos', chapterId: null, pages: solos, depth: 0, ancestors: [], count: solos.length });
  for (const n of out) n.single = n.kind === 'chapter' && n.pages.length === 1 && n.count === 1;
  return out;
}

export const bookEditorOutlineMethods = {
    _initOutlineObserver() {
      this._teardownOutlineObserver();
      if (typeof IntersectionObserver === 'undefined') return;
      const targets = this.$root.querySelectorAll('.book-editor-page-card');
      if (targets.length === 0) return;
      const visible = new Map();
      let rafScheduled = false;
      const flush = () => {
        rafScheduled = false;
        // Topmost sichtbaren Block wählen: kleinster top-offset > 0.
        let bestId = null, bestTop = Infinity;
        for (const [id, top] of visible) {
          if (top < bestTop) { bestTop = top; bestId = id; }
        }
        // Angesprungener Abschnitt gewinnt bis zur nächsten eigenen Eingabe
        // (s. outlinePinnedPageId) — auch während des sanften Scrollens dorthin,
        // und auch wenn er als kurzer letzter Abschnitt das Band nie erreicht.
        if (this.outlinePinnedPageId != null) bestId = String(this.outlinePinnedPageId);
        if (bestId != null) {
          const next = parseInt(bestId, 10);
          if (next !== this.visiblePageId) {
            this.visiblePageId = next;
            // Im selben Bild nachführen, nicht per $nextTick: der käme erst nach
            // dem Malen, die Markierung rutschte bei jedem Abschnitt eine Zeile
            // weiter und im Bild darauf zurück — beim Fast-Scroll ein Flackern.
            this._scrollOutlineToPage(next);
          }
        }
      };
      const io = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const id = entry.target.dataset.outlinePageId;
          if (!id) continue;
          if (entry.isIntersecting) {
            // Top-Position relativ zum Viewport — stabiler als intersectionRatio
            // bei langen Blöcken, die den ganzen Viewport füllen (Ratio nahe 1
            // für mehrere Pages → Wechsel zwischen ihnen wackelt).
            visible.set(id, entry.boundingClientRect.top);
          } else {
            visible.delete(id);
          }
        }
        // rAF-Throttle: viele IO-Entries pro Scroll-Tick zu EINEM Update bündeln.
        // Verhindert Reactivity-Sturm + Outline-Active-Glitches beim Fast-Scroll.
        if (!rafScheduled) {
          rafScheduled = true;
          requestAnimationFrame(flush);
        }
      }, {
        // Top-Margin schiebt den Schwellenwert unter den Sticky-Header.
        // Threshold [0] reicht — wir wählen nach boundingClientRect.top, nicht
        // nach Ratio; weniger Trigger-Events.
        rootMargin: '-100px 0px -60% 0px',
        threshold: 0,
      });
      for (const t of targets) io.observe(t);
      this._outlineObserver = io;
      this._observeChapterHeads();
    },

    // Höhe jedes Kapitelkopfs als `--head-h` an seine Zeile: ein umbrochener
    // Titel klebt dadurch mit seiner letzten Zeile (book-editor-structure.css).
    _observeChapterHeads() {
      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver((entries) => {
        for (const { target } of entries) {
          if (target.offsetHeight) target.style.setProperty('--head-h', target.offsetHeight + 'px');
        }
      });
      for (const row of this.$root.querySelectorAll('.book-editor-row--chapter')) ro.observe(row);
      this._headObserver = ro;
    },

    _teardownOutlineObserver() {
      this._outlineUnpinCtrl?.abort();
      this._outlineUnpinCtrl = null;
      // Ohne die Lösch-Listener bliebe der angesprungene Abschnitt für immer markiert.
      this.outlinePinnedPageId = null;
      this._headObserver?.disconnect();
      this._headObserver = null;
      if (this._outlineObserver) {
        this._outlineObserver.disconnect();
        this._outlineObserver = null;
      }
    },

    scrollToBlock(pageId) {
      const el = this.$root.querySelector(`[data-outline-page-id="${pageId}"]`);
      if (!el) return;
      glideToSection(el);
      this.visiblePageId = pageId;
      this.outlinePinnedPageId = pageId;
      // Eigene Eingabe des Users (Rad, Touch, Taste, Klick — auch auf die
      // Scrollleiste) löst die Markierung wieder; ab da zählt die Lage im Band.
      // Ein Controller für alle vier: die erste Eingabe räumt die übrigen mit,
      // und ein neuer Sprung die des vorigen — `once` allein liesse je Sprung
      // drei Listener stehen.
      this._outlineUnpinCtrl?.abort();
      const ctrl = new AbortController();
      this._outlineUnpinCtrl = ctrl;
      const unpin = () => {
        ctrl.abort();
        if (this._outlineUnpinCtrl === ctrl) this._outlineUnpinCtrl = null;
        if (this.outlinePinnedPageId === pageId) this.outlinePinnedPageId = null;
      };
      for (const type of ['wheel', 'touchmove', 'keydown', 'mousedown']) {
        window.addEventListener(type, unpin, { passive: true, signal: ctrl.signal });
      }
    },

    // Hält den Outline-Eintrag eines Abschnitts im sichtbaren Bereich des sticky, höhen-
    // gedeckelten Inhaltsverzeichnisses — scrollt ausschliesslich den Outline-
    // Container (nie das Fenster), sonst springt das Manuskript. `block: 'nearest'`-
    // Äquivalent: nur scrollen, wenn der Eintrag oben/unten aus dem Viewport ragt.
    // Sucht die Zeile per ID: die `--active`-Klasse setzt Alpine erst danach.
    _scrollOutlineToPage(pageId) {
      const outline = this.$root?.querySelector?.('.book-editor-outline');
      if (!outline) return;
      const row = outline.querySelector(`[data-outline-row="${pageId}"]`);
      // Ohne Box (eingeklappter Vorfahr) läge die Zeile rechnerisch bei 0/0.
      if (!row?.getClientRects().length) return;
      const cRect = outline.getBoundingClientRect();
      const aRect = row.getBoundingClientRect();
      const pad = 24; // etwas Kontext über/unter dem aktiven Eintrag halten
      if (aRect.top < cRect.top + pad) {
        outline.scrollTop -= (cRect.top + pad) - aRect.top;
      } else if (aRect.bottom > cRect.bottom - pad) {
        outline.scrollTop += aRect.bottom - (cRect.bottom - pad);
      }
    },

    // Scrollposition über einen Neuaufbau desselben Buchs («Neu laden», Server
    // wieder da): gemerkt wird der Abschnitt oben im Bild und sein Abstand zur
    // Fensterkante, nicht die Pixel-Position — beim Leeren des Streams klemmt
    // der Browser den Scroll ohnehin auf 0. null, wenn nichts zu merken ist.
    _captureScrollAnchor() {
      const id = this.visiblePageId ?? this.activePageId;
      if (id == null) return null;
      const el = this.$root?.querySelector?.(`[data-outline-page-id="${id}"]`);
      if (!el) return null;
      return { pageId: id, top: el.getBoundingClientRect().top };
    },

    // Nach dem Rendern: denselben Abschnitt wieder auf denselben Abstand zur
    // Fensterkante bringen — im eigenen Scroll-Container der Karte (Vollbild)
    // oder im Fenster. Im `$nextTick` nach dem Laden ist das Layout oft noch
    // ausgeblendet (`x-show` auf `!loading` greift einen Durchlauf später):
    // der Abschnitt hat dann keine Box, und das Dokument ist noch zu kurz für
    // die alte Lage. Darum framesweise warten, bis er gelayoutet ist.
    _restoreScrollAnchor(anchor, tries = 0) {
      if (!anchor) return;
      const el = this.$root?.querySelector?.(`[data-outline-page-id="${anchor.pageId}"]`);
      if (!el?.getClientRects?.().length) {
        if (tries < RESTORE_SCROLL_MAX_FRAMES && typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => this._restoreScrollAnchor(anchor, tries + 1));
        }
        return;
      }
      const delta = el.getBoundingClientRect().top - anchor.top;
      this.visiblePageId = anchor.pageId;
      if (Math.abs(delta) < 1) return;
      const box = scrollParent(el);
      if (box) box.scrollTop += delta;
      else window.scrollBy(0, delta);
    },

    // Outline-Zeile eines Abschnitts: aktive Markierung + Status-Punkt in
    // EINEM Objekt — die Statusableitung läuft je Zeile einmal statt zweimal.
    outlinePageClasses(pg) {
      const status = this.outlinePageStatus(pg.block);
      const cls = { 'book-editor-outline-page--active': this.visiblePageId === pg.pageId };
      if (status) cls['book-editor-outline-page--' + status] = true;
      return cls;
    },

    toggleChapterCollapse(chapterId) {
      const next = { ...this.collapsedChapters };
      if (next[chapterId]) delete next[chapterId];
      else next[chapterId] = true;
      this.collapsedChapters = next;
    },

    // Mini-Status-Punkt pro Outline-Eintrag. Leitet sich aus derselben
    // Zustandsmaschine ab wie der Block-Status (`blockStatus` in der Card) —
    // die Outline kennt nur einen Fehler-Zustand, darum faltet sie
    // conflict → error (und offline → dirty: ungespeichert, lokal gesichert). Keine zweite Ableitung, die auseinanderlaufen kann.
    outlinePageStatus(block) {
      const status = this.blockStatus(block);
      if (status === 'offline') return 'dirty';
      return status === 'conflict' || status === 'deleted' ? 'error' : status;
    },
};
