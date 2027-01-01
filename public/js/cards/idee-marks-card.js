// ideeMarksCard — markiert im Notebook-Editor die Textstellen offener Ideen
// (docs/ideen-board.md «Textstelle»). Reine Anzeige über die CSS Custom Highlight
// API, der Abschnittstext bleibt unberührt.
//
// Quelle ist `currentPageIdeePassages` am Root (gefüllt beim Öffnen des Abschnitts und
// von der Ideen-Karte); zurück geht `lostIdeePassageIds`, die Ideen, deren Wortlaut so
// nicht mehr im Text steht. Nicht im Focus-Editor.
//
// Klick: in der Leseansicht öffnet er die Idee. Im Bearbeiten-Modus gehört er dem
// Cursor: dort leuchtet die Idee nur auf, wenn die Leiste schon offen ist;
// ⌘/Strg+Klick öffnet sie.

import { EVT } from '../events.js';
import { NORMAL_SELECTOR } from '../editor/shared/active-editor.js';
import { READ_VIEW_SEL } from '../editor/notebook/read-view.js';
import { findHighlightAtPoint } from '../editor/notebook/entities.js';
import { registerHighlight } from '../editor/shared/highlights.js';
import { createVisibleMarks } from '../editor/shared/visible-marks.js';
import { shownPageText } from '../book/passage-highlight.js';
import { passageLocator } from '../book/idee-passage.js';
import { CITE_SEL } from '../sources/cite-html.js';
import { XREF_SEL } from '../xrefs/xref-html.js';
import { openCardWith, CARD_REQUEST } from './card-request.js';

const RECOMPUTE_DEBOUNCE_MS = 400;
const HL_NAME = 'idee-passage';
const OWN_CLICK_SEL = ['a', 'button', 'input', '.lektorat-mark', CITE_SEL, XREF_SEL].join(',');

export function registerIdeeMarksCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('ideeMarksCard', () => {
    // Ranges gehören nicht in Alpines Proxy: alles Nicht-Gerenderte liegt hier.
    let marks = [];
    let highlight = null;
    let band = null;
    let timer = null;
    const abort = new AbortController();

    const clear = () => {
      band?.clear();
      band = null;
      highlight?.clear();
      marks = [];
    };

    return {
      init() {
        const { signal } = abort;
        const app = () => window.__app;
        // Abschnitt, Ansicht oder Ideen gewechselt: alte Ranges hängen an fremdem Text.
        const renew = () => { clear(); this._schedule(); };
        this.$watch(() => app().currentPage?.id, renew);
        this.$watch(() => app().editMode, renew);
        this.$watch(() => app().focusActive, renew);
        this.$watch(() => app().renderedPageHtml, () => { if (!app().editMode) renew(); });
        this.$watch(() => JSON.stringify(app().currentPageIdeePassages), () => this._schedule());

        const onText = () => { if (app().currentPageIdeePassages.length) this._schedule(); };
        document.addEventListener('input', (e) => { if (e.target?.closest?.(NORMAL_SELECTOR)) onText(); }, { signal });
        window.addEventListener(EVT.EDITOR_TEXT_INSERTED, onText, { signal });
        // Ein Chat hat eine Idee geändert; die offene Ideen-Karte meldet es selbst.
        window.addEventListener(EVT.IDEEN_CHANGED, () => {
          if (!app().showIdeenCard && app().currentPage?.id) app()._loadPageBadgeCounts(app().currentPage.id);
        }, { signal });
        document.addEventListener('click', (e) => this._onClick(e), { signal });
        this._schedule();
      },

      destroy() {
        abort.abort();
        clearTimeout(timer);
        clear();
      },

      _schedule() {
        clearTimeout(timer);
        timer = setTimeout(() => this._recompute(), RECOMPUTE_DEBOUNCE_MS);
      },

      _recompute() {
        const app = window.__app;
        clear();
        const list = app.currentPageIdeePassages;
        const root = list.length && app.showEditorCard && !app.focusActive ? shownPageText() : null;
        // Noch ohne Text (Abschnitt lädt): nichts als verloren melden.
        if (!root?.textContent.trim()) return;
        const locate = passageLocator(root);
        const lost = [];
        for (const { id, passage } of list) {
          const range = locate(passage);
          if (range) marks.push({ id, range });
          else lost.push(id);
        }
        if (lost.join() !== app.lostIdeePassageIds.join()) app.lostIdeePassageIds = lost;
        // Unter LanguageTool (0) und Figuren/Orten (-10), über den Stilmarken (-20).
        highlight ??= registerHighlight(HL_NAME, { priority: -15 });
        if (!highlight) return;
        if (app.editMode) {
          band = createVisibleMarks(root, {
            add: (_key, range) => highlight.add(range),
            remove: (_key, range) => highlight.delete(range),
          });
          band.addAll(marks.map(m => [HL_NAME, m.range]));
        } else for (const m of marks) highlight.add(m.range);
      },

      _onClick(e) {
        const app = window.__app;
        if (!marks.length || app.focusActive || !e.target?.closest?.(app.editMode ? NORMAL_SELECTOR : READ_VIEW_SEL)) return;
        // Links, Haken, Belege und Lektorat-Marken haben ihren eigenen Klick.
        if (e.target.closest(OWN_CLICK_SEL)) return;
        const hit = findHighlightAtPoint(marks, e.clientX, e.clientY)?.hit;
        if (!hit) return;
        const open = app.ideenCardVisible && app.ideenScope === 'page';
        if (app.editMode ? !(open || e.metaKey || e.ctrlKey) : !window.getSelection().isCollapsed) return;
        // Erst wenn alle Klick-Handler durch sind: ein Figurenname in der Stelle
        // öffnet sein Popover und hat Vorrang (`defaultPrevented`).
        setTimeout(() => {
          if (e.defaultPrevented) return;
          openCardWith(CARD_REQUEST.IDEE_FOCUS, hit.id, open ? null : () => app.openIdeenForPage(app.currentPage.id));
        });
      },
    };
  });
}
