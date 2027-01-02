// Teil von bookEditorCard (Facade cards/book-editor-card.js): Find/Replace
// über den ganzen Manuskript-Stream via CSS Custom Highlights. Methoden in
// den Card-Scope gespreadet (gemeinsames `this`).
//
// Match-Suche, Offset-Rückmapping und Highlight-Registrierung kommen aus
// editor/shared/text-find.js (geteilt mit dem Notebook-Finder). Hier bleibt
// nur die Bucheditor-Eigenheit: N Block-Roots statt einem, Replace über
// Range-Mutation (statt execCommand) und die Anbindung an die Save-Queue.

import { collectMatches, createHighlightPair, rangeOf, matchStillValid, firstMatchFrom, handleFindBarKeydown, handleReplaceKeydown } from '../../editor/shared/text-find.js';
import { filterArtefactMatch } from '../../editor/shared/find-artefacts.js';
import { clearRenderedDiagrams } from '../../diagram/mermaid-view.js';
import { clearCaptionNumbers } from '../../xrefs/caption-preview.js';
import { focusPanelInput } from '../../utils/focus-when-visible.js';
import { glideToMatch } from './jump.js';
import { trackUsageEvent } from '../../usage-event.js';

const highlights = createHighlightPair('book-editor-find-match', 'book-editor-find-current');
export const clearHighlights = highlights.clear;

// Treffer nach einer Änderung von aussen (Fremd-Save, Merge, Abschnitt
// gelöscht, Entwurf wiederhergestellt) nachziehen — gebündelt, weil ein
// Neuladen oder ein Save-All viele Blöcke kurz hintereinander neu schreibt.
const FIND_REFRESH_MS = 150;

// Manuskript-HTML eines Block-Containers ohne Anzeige-Artefakte. Liest aus
// einem Klon, damit das sichtbare Bild stehen bleibt.
export function cleanBlockHtml(container) {
  const clone = container.cloneNode(true);
  clearRenderedDiagrams(clone);
  clearCaptionNumbers(clone);
  return clone.innerHTML;
}

export const bookEditorFindMethods = {
    // ── Find / Replace ────────────────────────────────────────────────────
    openFind() {
      // Caret merken, bevor das Suchfeld den Fokus nimmt: die Suche beginnt
      // dort, nicht am Buchanfang.
      this._captureFindAnchor();
      this.findOpen = true;
      const root = this.$root;
      this.$nextTick(() => {
        focusPanelInput(() => this.findOpen && root.querySelector('.book-editor-find-input'), { select: true });
        this.recomputeFindMatches();
        if (this.findMatches.length > 0) {
          this.findIndex = this._nearestMatchIndex();
          this._refreshFindHighlights();
        }
      });
    },

    closeFind() {
      this.closeReplacePreview();
      this.findOpen = false;
      this.findMatches = [];
      this.findIndex = -1;
      clearHighlights();
      this._clearFindTimers();
    },

    _clearFindTimers() {
      if (this._findRecomputeTimer) { clearTimeout(this._findRecomputeTimer); this._findRecomputeTimer = null; }
      if (this._findRefreshTimer) { clearTimeout(this._findRefreshTimer); this._findRefreshTimer = null; }
    },

    // Ein Block wurde von aussen neu geschrieben oder fiel weg: Treffer neu
    // suchen, ohne den User zu bewegen (kein Scrollen, der aktuelle Treffer
    // bleibt Abschnitt + Ordnungszahl). Nicht bei offener Vorschau — deren
    // Zeilen halten eigene Treffer, die `matchStillValid` beim Übernehmen prüft.
    _scheduleFindRefresh() {
      if (!this.findOpen || !this.findTerm || this.replacePreview) return;
      if (this._findRefreshTimer) clearTimeout(this._findRefreshTimer);
      this._findRefreshTimer = setTimeout(() => {
        this._findRefreshTimer = null;
        this._refreshFindKeepPosition();
      }, FIND_REFRESH_MS);
    },

    _refreshFindKeepPosition() {
      if (!this.findOpen || this.replacePreview) return;
      const pos = this._findPosition();
      this.recomputeFindMatches();
      if (!pos || this.findMatches.length === 0) return;
      this.findIndex = this._indexForPosition(pos);
      this._refreshFindHighlights();
    },

    // Treffer eines Abschnitts sofort verwerfen (Block fällt aus dem Stream) —
    // bis zum Nachziehen soll weder Zähler noch Markierung auf ihn zeigen.
    _dropFindMatchesOf(pageId) {
      if (!this.findMatches.some(m => m.pageId === pageId)) return;
      const cur = this.findMatches[this.findIndex];
      this.findMatches = this.findMatches.filter(m => m.pageId !== pageId);
      const keep = cur ? this.findMatches.indexOf(cur) : -1;
      this.findIndex = keep >= 0 ? keep : (this.findMatches.length ? 0 : -1);
      this._refreshFindHighlights();
    },

    // Aktueller Treffer als Abschnitt + Ordnungszahl darin — übersteht den
    // Neuaufbau der Knoten (Neuladen, Re-Hydrate). null ohne Treffer.
    _findPosition() {
      const m = this.findMatches[this.findIndex];
      if (!m) return null;
      let nth = 0;
      for (let k = 0; k < this.findIndex; k++) if (this.findMatches[k].pageId === m.pageId) nth++;
      return { pageId: m.pageId, nth };
    },

    // Index zu einer gemerkten Position in den neu gesuchten Treffern: derselbe
    // Abschnitt (Ordnungszahl gedeckelt), sonst der nächste Treffer dahinter.
    _indexForPosition(pos) {
      const inPage = [];
      this.findMatches.forEach((m, k) => { if (m.pageId === pos.pageId) inPage.push(k); });
      return inPage.length
        ? inPage[Math.min(pos.nth, inPage.length - 1)]
        : this._matchIndexFrom(pos.pageId, null);
    },

    // Tastatur der Suchleiste (Regel im geteilten Kern, wie im Notebook-Finder).
    onFindKeydown(event) {
      handleFindBarKeydown(event, { next: () => this.findNext(), prev: () => this.findPrev(), close: () => this.closeFind() });
    },

    // Ersetzen-Feld: Enter ersetzt, Cmd/Ctrl+Enter ersetzt alle.
    // Bei offener Vorschau übernehmen Enter und Cmd/Ctrl+Enter deren Auswahl:
    // ein Einzel-Ersetzen daneben verschöbe die Text-Nodes unter den übrigen
    // Vorschau-Treffern.
    onReplaceKeydown(event) {
      if (this.replacePreview) {
        handleReplaceKeydown(event, { replace: () => this.applyReplacePreview(), replaceAll: () => this.applyReplacePreview() });
        return;
      }
      handleReplaceKeydown(event, { replace: () => this.replaceCurrent(), replaceAll: () => this.replaceAll() });
    },

    onFindInput() {
      // Eine offene Vorschau gilt für den alten Suchbegriff.
      this.closeReplacePreview();
      if (this._findRecomputeTimer) clearTimeout(this._findRecomputeTimer);
      this._findRecomputeTimer = setTimeout(() => {
        this._findRecomputeTimer = null;
        this.recomputeFindMatches();
        // Tippen wechselt das gewählte Kapitel nicht: liegt der nächste Treffer
        // ausserhalb, wartet er auf «weiter» (_matchHidden).
        if (this.findMatches.length > 0) this._selectMatch(this._nearestMatchIndex(), { reveal: false });
      }, 120);
    },

    _captureFindAnchor() {
      this._findAnchor = null;
      const el = this.activePageId != null ? this._blockEl(this.activePageId) : null;
      const sel = window.getSelection?.();
      if (el && sel?.rangeCount && el.contains(sel.anchorNode)) {
        this._findAnchor = { pageId: this.activePageId, range: sel.getRangeAt(0).cloneRange() };
      }
    },

    // Erster Treffer ab der Stelle, an der der User steht: Caret im aktiven
    // Block (beim Öffnen gemerkt), sonst der aktive bzw. sichtbare Abschnitt.
    // Dahinter nichts mehr → von vorn (wie findNext am Ende).
    _nearestMatchIndex() {
      const a = this._findAnchor?.range?.startContainer?.isConnected ? this._findAnchor : null;
      return this._matchIndexFrom(a ? a.pageId : (this.activePageId ?? this.visiblePageId), a?.range || null);
    },

    // Erster Treffer ab Abschnitt `pageId` (und dort ab `range`, falls
    // gegeben); nichts mehr dahinter → von vorn.
    _matchIndexFrom(pageId, range) {
      const ms = this.findMatches;
      if (!ms.length) return -1;
      if (pageId == null) return 0;
      const order = new Map();
      let i = 0;
      for (const b of this.blocks) if (b.kind === 'page') order.set(b.pageId, i++);
      const at = order.get(pageId) ?? 0;
      let k = 0;
      while (k < ms.length && (order.get(ms[k].pageId) ?? 0) < at) k++;
      if (k === ms.length) return 0;
      if (!range || ms[k].pageId !== pageId) return k;
      let end = k;
      while (end < ms.length && ms[end].pageId === pageId) end++;
      const hit = firstMatchFrom(ms, range, k, end);
      return hit >= 0 ? hit : (end < ms.length ? end : 0);
    },

    // Neuladen der Karte (erneutes Öffnen, `card:refresh`) verwirft die
    // Treffer, weil sie auf alte Knoten zeigen. Gemerkt wird der aktuelle
    // Treffer als Abschnitt + Ordnungszahl darin — das überlebt den Neuaufbau
    // der Knoten. `_resumeFind` springt danach wieder dorthin statt an den
    // Buchanfang.
    _captureFindResume() {
      if (!this.findOpen) { this._findResume = null; return; }
      // Kein Treffer: ein überholtes `_load` hat die Liste schon geleert —
      // dessen gemerkte Position bleibt stehen.
      const pos = this._findPosition();
      if (pos) this._findResume = pos;
    },

    _resumeFind() {
      const r = this._findResume;
      this._findResume = null;
      this.recomputeFindMatches();
      if (!r || this.findMatches.length === 0) return;
      this._selectMatch(this._indexForPosition(r), { reveal: false });
    },

    _allBlockEls() {
      return Array.from(this.$root.querySelectorAll('[data-book-editor-page]'));
    },

    // Schalter der Suchleiste (Aa, W, Namensformen): eine offene Vorschau
    // gilt für die alten Optionen und schliesst. Der aktuelle Treffer bleibt
    // Abschnitt + Ordnungszahl (wie bei einer Änderung von aussen), ohne
    // Scrollen — sonst stünde der Zähler wieder auf dem ersten Treffer im Buch.
    toggleFindOption(key) {
      this[key] = !this[key];
      this.closeReplacePreview();
      const pos = this._findPosition();
      this.recomputeFindMatches();
      if (!pos || this.findMatches.length === 0) return;
      this.findIndex = this._indexForPosition(pos);
      this._refreshFindHighlights();
    },

    // Treffer aller Blöcke in Stream-Reihenfolge; jeder Match trägt seine
    // Herkunft (pageId + Container) mit, damit Replace den Block wiederfindet.
    // `withContext`: Satzumfeld je Treffer für die Vorschau (replace-preview.js).
    recomputeFindMatches({ withContext = false } = {}) {
      const matches = [];
      if (this.findTerm) {
        for (const el of this._allBlockEls()) matches.push(...this._matchesInBlock(el, { withContext }));
      }
      this.findMatches = matches;
      this.findIndex = matches.length > 0 ? 0 : -1;
      this._refreshFindHighlights();
    },

    // Treffer eines Block-Containers, ohne Artefakt-Treffer.
    _matchesInBlock(el, { withContext = false } = {}) {
      const opts = {
        caseSensitive: this.findCaseSensitive, wholeWord: this.findWholeWord,
        nameForms: this.findNameForms, withContext,
      };
      const pageId = parseInt(el.dataset.bookEditorPage, 10);
      const out = [];
      for (const raw of collectMatches(el, this.findTerm, opts)) {
        const m = filterArtefactMatch(raw, el);
        if (m) out.push({ ...m, pageId, container: el });
      }
      return out;
    },

    // Nur die Treffer EINES Abschnitts neu suchen (nach einem Einzel-Ersetzen)
    // und an seiner Stelle im Stream einsetzen — ein Volldurchlauf ginge bei
    // jedem Klick auf «Ersetzen» über das ganze Buch. Die Treffer der übrigen
    // Abschnitte bleiben dieselben Objekte. Setzt `findIndex` nicht.
    _rescanFindPage(pageId) {
      const el = this._blockEl(pageId);
      const fresh = el && this.findTerm ? this._matchesInBlock(el) : [];
      const ms = this.findMatches.filter(m => m.pageId !== pageId);
      const order = new Map();
      let i = 0;
      for (const b of this.blocks) if (b.kind === 'page') order.set(b.pageId, i++);
      const at = order.get(pageId) ?? Infinity;
      let k = 0;
      while (k < ms.length && (order.get(ms[k].pageId) ?? Infinity) < at) k++;
      ms.splice(k, 0, ...fresh);
      this.findMatches = ms;
      this._refreshFindHighlights();
    },

    _refreshFindHighlights() {
      highlights.paint(this.findMatches, this.findIndex);
    },

    findNext() {
      if (this.findMatches.length === 0) this.recomputeFindMatches();
      if (this.findMatches.length === 0) return;
      this._selectMatch(this._matchHidden() ? this.findIndex : (this.findIndex + 1) % this.findMatches.length);
    },

    findPrev() {
      if (this.findMatches.length === 0) this.recomputeFindMatches();
      if (this.findMatches.length === 0) return;
      this._selectMatch((this.findIndex - 1 + this.findMatches.length) % this.findMatches.length);
    },

    // Aktueller Treffer ausserhalb der Kapitelwahl (review.js) und damit noch
    // nicht gezeigt?
    _matchHidden() {
      const m = this.findMatches[this.findIndex];
      return !!m && this.pageInScope?.(m.pageId) === false;
    },

    // `reveal`: liegt der Treffer ausserhalb der Kapitelwahl, auf sein Kapitel
    // wechseln.
    _selectMatch(i, { reveal = true } = {}) {
      this.findIndex = i;
      this._refreshFindHighlights();
      const m = this.findMatches[i];
      if (!m?.startNode) return;
      const show = () => {
        try {
          glideToMatch(rangeOf(m));
        } catch { /* noop */ }
      };
      // Nach einem Wechsel hat die Stelle erst im nächsten Durchlauf eine Lage.
      if (reveal && this._revealInScope?.(m.pageId)) this.$nextTick(show);
      else show();
    },

    replaceCurrent() {
      if (!this._canEdit() || this.findMatches.length === 0) return;
      // Die Vorschau hält Ranges in den Text-Nodes, die das Einzel-Ersetzen
      // gleich teilt — danach gälten ihre Treffer als veraltet.
      this.closeReplacePreview();
      const m = this.findMatches[this.findIndex];
      if (!m?.startNode || !m?.endNode) return;
      // Anderswo gelöscht: nicht bearbeitbar (structure.js#_onPageGone) —
      // weiter zum nächsten Treffer statt still nichts zu tun.
      if (this._blockById(m.pageId)?.deleted) { this.findNext(); return; }
      // Ausserhalb der Kapitelwahl: erst zeigen, nie ungesehen ersetzen.
      if (this._matchHidden()) { this._selectMatch(this.findIndex); return; }
      // Treffer veraltet (seit der Suche im aktiven Block getippt): die Offsets
      // zeigen dann auf anderen Text, und Ersetzen träfe die falsche Stelle.
      // Neu suchen und den Klick nicht ausführen — der User sieht den
      // aktualisierten Treffer und bestätigt erneut.
      if (!this._matchStillValid(m)) {
        const at = this.findIndex;
        this.recomputeFindMatches();
        if (this.findMatches.length > 0) this._selectMatch(Math.min(at, this.findMatches.length - 1));
        return;
      }
      // Eigener Undo-Schritt: den Stand davor sichern (aktiv: Live-DOM; inaktiv
      // ohne Verlauf: Ausgangsstand aus block.html), der Stand danach kommt aus
      // _commitReplaced.
      this._historyBeforeReplace(m.pageId);
      const at = this.findIndex;
      const done = this._doReplaceAt(m);
      // Weiter beim nächsten Treffer HINTER der Ersetzung — nicht am
      // Buchanfang (recomputeFindMatches setzt den Index auf 0) und nicht im
      // eben eingefügten Text, falls er den Suchbegriff selbst enthält.
      let after = null;
      if (done) {
        trackUsageEvent('find.replace', { editor: 'book', mode: 'one', count: 1 });
        after = document.createRange();
        after.setStartAfter(done.node);
        after.collapse(true);
        this._commitReplaced(new Set([done.container]));
      }
      this.$nextTick(() => {
        this._rescanFindPage(m.pageId);
        if (this.findMatches.length === 0) { this.findIndex = -1; return; }
        const i = after?.startContainer?.isConnected
          ? this._matchIndexFrom(m.pageId, after)
          : Math.min(at, this.findMatches.length - 1);
        this._selectMatch(i);
      });
    },

    _matchStillValid(m) {
      return matchStillValid(m, this.findTerm, this.findCaseSensitive);
    },

    // «Alle ersetzen» (Knopf und Cmd/Ctrl+Enter) öffnet die Vorschau; erst
    // deren Bestätigen schreibt (book-editor/replace-preview.js).
    replaceAll() {
      this.openReplacePreview();
    },

    // Ersetzt `matches` (Stream-Reihenfolge). Von hinten nach vorne: Ersetzungen
    // weiter hinten lassen die Ranges der früheren Treffer intakt (sonst
    // verschieben sich deren Offsets). Ein veralteter Treffer (seit der Suche
    // im aktiven Block getippt, fremder Save nachgezogen) wird übersprungen,
    // nicht an falscher Stelle ersetzt. Liefert `{ count, skipped }`.
    _replaceMatches(matches, textFor = (m) => this._replacementFor(m)) {
      const rev = matches.slice().reverse();
      // EIN Undo-Schritt je Abschnitt, nicht je Treffer: sonst bräuchte das
      // Zurücknehmen so viele Strg+Z wie Treffer, und ein grosses Ersetzen
      // verdrängte den ganzen Verlauf (Deckel im Kern). Der Stand davor je
      // Abschnitt einmal, bevor der erste Treffer dort ersetzt wird.
      const before = new Set();
      let count = 0;
      let skipped = 0;
      const touched = new Set();
      for (const m of rev) {
        // Anderswo gelöscht: nicht mehr bearbeitbar (structure.js#_onPageGone).
        if (this._blockById(m.pageId)?.deleted) { skipped++; continue; }
        if (!this._matchStillValid(m)) { skipped++; continue; }
        if (!before.has(m.pageId)) { before.add(m.pageId); this._historyBeforeReplace(m.pageId); }
        const done = this._doReplaceAt(m, textFor(m));
        if (done) { touched.add(done.container); count++; }
      }
      this._commitReplaced(touched);
      return { count, skipped };
    },

    // Nur die DOM-Ersetzung; liefert `{ container, node }` (Block-Container +
    // eingefügter Text-Node) oder null. Was daraus
    // folgt (block.html, dirty, Undo, Anzeige), erledigt _commitReplaced —
    // einmal je Abschnitt nach ALLEN Ersetzungen.
    _doReplaceAt(m, text = this._replacementFor(m)) {
      if (!m.startNode || !m.endNode) return null;
      const container = m.container || m.startNode.parentElement?.closest('[data-book-editor-page]');
      if (!container) return null;
      try {
        const range = rangeOf(m);
        range.deleteContents();
        const node = document.createTextNode(text);
        range.insertNode(node);
        return { container, node };
      } catch {
        return null;
      }
    },

    // Je betroffenem Abschnitt: `block.html` aus dem DOM (ohne Artefakte),
    // dirty + Autosave, ein Undo-Schritt (aktiv: Stand danach; inaktiv: aus
    // `block.html`, sein Stand davor ist die Spitze seines Verlaufs), dann Bild
    // und Nummern nachziehen — der Quelltext eines Diagramms oder eine
    // Beschriftung kann sich geändert haben. Erst nach allen Ersetzungen: das
    // Neu-Stempeln entfernt Badges und verschöbe die Ranges der übrigen Treffer.
    _commitReplaced(touched) {
      for (const el of touched) {
        const block = this._blockById(parseInt(el.dataset.bookEditorPage, 10));
        if (!block) continue;
        block.html = cleanBlockHtml(el);
        this._markBlockDirty(block);
        if (this.activePageId === block.pageId) this._historyPushNow(block.pageId);
        else this._historyRecordInactive(block);
        this._syncBlockDiagrams(el, block);
        this._syncBlockCaptionNumbers(el, block);
      }
    },
};
