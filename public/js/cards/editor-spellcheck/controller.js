// Spellcheck-Controller — editor-agnostisch. Eine Instanz pro aktivem Editor.
//
// Mounting durch Editor-Modul:
//   const ctl = createSpellcheckController({ root, scrollContainer, getHtml,
//     onApplyReplacement, editorKind, getBookLocale, isEnabled });
//   ctl.attach();   // bei Edit-Mode-Enter / Focus-Enter / Block-Activate
//   ctl.detach();   // bei Exit / Block-Deactivate
//
// Pipeline pro attach: input/MutationObserver -> debounce (getDebounceMs(),
// Default 1500ms) -> _runCheck() -> fetch /languagetool/check -> _renderMatches()
// registriert DOM-Ranges in CSS.highlights (typo/grammar/style). Browser rendert
// die wavy-Underline nativ via ::highlight() — keine DOM-Spans pro Match, kein
// JS-Reposition bei Scroll. Ranges aktualisieren sich beim Editieren via
// DOM-Mutation; bei strukturellen Aenderungen invalidiert der naechste Check.
//
// Hier liegt die Pipeline; die Bestandteile daneben:
//   categories.js       Klassifikation eines Matches + die drei Highlight-Toepfe
//   badge.js            Status-Plakette am Editor-Eck
//   popover.js          Befund-Popover samt Mount/Position/Dismiss
//   extension-guard.js  Erkennung der LanguageTool-Browser-Erweiterung
//   mapping.js          Text-Offsets <-> DOM-Ranges, Schutzzonen
//   ../../word-popover/ Rahmen, Host-Wahl, Geometrie und Schliessen des Popovers

import { buildOffsetTable, rangeFromOffset, filterProtectedMatches } from './mapping.js';
import { createTypingBlock } from './typing-block.js';
import { createRetry } from './retry.js';
import { findScrollParent } from '../../word-popover/position.js';
import {
  categoryKey, createHighlightBuckets, matchId, supportsHighlightApi,
  ignoreKey, ignoreAllKey, isIgnored,
} from './categories.js';
import { createBadge } from './badge.js';
import { createPopover } from './popover.js';
import { WORD_POPOVER_CLASS, WORD_POPOVER_SEL } from '../../word-popover/word-popover.js';
import { createExtensionGuard } from './extension-guard.js';
import { checkTextRequest, addWordRequest, disableRuleRequest, dictLang } from './requests.js';
import { EVT } from '../../events.js';

const DEFAULT_DEBOUNCE_MS = 1500;

export function createSpellcheckController({
  root,
  scrollContainer,
  getHtml,
  onApplyReplacement,
  editorKind = 'notebook',
  getBookLocale,
  getBookId,
  getPageId,
  isEnabled = () => true,
  getDebounceMs = () => DEFAULT_DEBOUNCE_MS,
  i18n = (key) => key,
  // Ignorier-Liste der Sitzung. Der Dispatcher reicht eine geteilte Menge
  // herein: er baut bei jedem Edit-Modus-Eintritt bzw. Blockwechsel einen
  // neuen Controller, und ein ignorierter Befund soll dabei nicht zurueckkommen.
  ignored = new Set(),
  checkText = checkTextRequest,
  addWord = addWordRequest,
  disableRule = disableRuleRequest,
}) {
  if (!root) throw new Error('spellcheck: root required');

  const highlights = createHighlightBuckets();
  const squiggles = new Map(); // matchId -> { match, range, category, text }

  const badge = createBadge({ root, editorKind, i18n });

  const popover = createPopover({
    editorKind,
    i18n,
    // Beim Oeffnen aufgeloest, nicht beim Attach: der Bucheditor kann zwischen
    // Attach und Klick ins Vollbild wechseln (dort scrollt die Karte, nicht
    // das Window).
    getScrollEl: () => scrollContainer || findScrollParent(root),
    addWord,
    getLang: () => dictLang(getBookLocale ? getBookLocale() : '*'),
    getBookId,
    disableRule,
  });

  const extensionGuard = createExtensionGuard({
    onDetected: () => {
      highlights.clear();
      squiggles.clear();
      popover.close();
      badge.update('extension');
      window.dispatchEvent(new CustomEvent(EVT.LANGUAGETOOL_EXTENSION_DETECTED));
    },
    onCleared: () => {
      window.dispatchEvent(new CustomEvent(EVT.LANGUAGETOOL_EXTENSION_CLEARED));
      // Highlights wurden bei Detect geleert -> Re-Check erzwingen, auch wenn
      // der Text seit dem letzten Render unveraendert ist.
      _scheduleCheck({ force: true });
    },
  });

  let mutationObs = null;
  let resizeObs = null;
  let attached = false;

  let debounceTimer = null;
  let abortCtrl = null;
  let seq = 0;
  let lastHtmlSnapshot = '';
  // Plain-Text-Stream des zuletzt erfolgreich gerenderten Checks. Ein
  // `input`-Event, das keinen Text-Node aendert (z.B. Todo-Checkbox an/aus),
  // wuerde sonst einen Re-Check ausloesen, der die Highlights neu registriert
  // -> sichtbares Flackern. Bei identischem Text wird der Check uebersprungen;
  // explizite Rechecks (force) umgehen den Vergleich.
  let lastCheckedText = null;
  // Endgueltige Antworten des Servers, die bei unveraendertem Zustand wieder
  // kaemen: 404 = Dienst aus (bis zum naechsten Attach keine Anfragen mehr),
  // 413 = Text zu gross (keine Anfrage, solange der Text nicht kuerzer ist als
  // der abgelehnte). Sonst schickte jede Tipp-Pause den ganzen Text erneut.
  let serverDisabled = false;
  let tooLargeLen = null;
  // Verborgene Treffer im Tipp-Absatz (typing-block.js) und die zuletzt
  // gerenderten Treffer samt Text: verlaesst der Cursor den Absatz, erscheinen
  // sie ohne neue Anfrage.
  let deferredCount = 0;
  let lastRender = null;
  const retry = createRetry(() => _runCheck({ force: true }));
  const typing = createTypingBlock({ root, onLeave: _revealDeferred });

  // Bei Notebook/Focus haengt der Popover als contenteditable="false"-Insel IM
  // Editier-Root (Scroll-Layer == Schreibflaeche). Jede Operation, die den
  // Root-Inhalt aus HTML neu aufbaut oder Bloecke teilt (Enter-Split, Undo,
  // `content.innerHTML = …`, Laden von HTML, in dem Popover-Markup mit-
  // gespeichert wurde), kann eine Kopie erzeugen, die die Popover-Closure nicht
  // kennt: ein Knoten ohne jeden Handler, den `close()` nie abtraegt —
  // unschliessbar bis zum Reload. Darum wird nie nur die eigene Referenz
  // entfernt, sondern jedes Popover-/Badge-Markup im Root. Das echte Badge ist
  // Sibling von root (siehe badge.js) und damit nicht betroffen.
  function _purgeStrayUi() {
    if (!root.querySelectorAll) return;
    root.querySelectorAll(`${WORD_POPOVER_SEL}, .lt-popover, .lt-badge`).forEach((n) => n.remove());
  }

  // ─── Pruef-Pipeline ──────────────────────────────────────────────────────

  function _scheduleCheck(opts) {
    if (!attached) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    const force = opts === true || !!(opts && opts.force === true);
    const ms = Number(getDebounceMs?.()) || DEFAULT_DEBOUNCE_MS;
    debounceTimer = setTimeout(() => _runCheck({ force }), ms);
  }

  async function _runCheck(opts) {
    if (!attached || extensionGuard.blocked) return;
    if (!isEnabled()) return;

    retry.cancel();
    const force = opts === true || !!(opts && opts.force === true);
    const table = buildOffsetTable(root);
    // Text unveraendert seit letztem gerenderten Check -> kein Netz-Roundtrip,
    // kein Highlight-Re-Register (Flacker-Quelle). Bestehende Squiggles bleiben
    // gueltig (keine Text-Node-Mutation). Force-Pfade (Wörterbuch, Quote-Norm,
    // Extension-cleared, manuelles refresh) pruefen trotzdem.
    if (!force && lastCheckedText !== null && table.text === lastCheckedText) return;
    if (serverDisabled && !force) return;
    if (tooLargeLen !== null && table.text.length >= tooLargeLen) {
      badge.update('too_large');
      return;
    }

    if (abortCtrl) abortCtrl.abort();
    abortCtrl = new AbortController();

    const myReq = ++seq;
    if (!table.text.trim()) {
      _renderMatches([]);
      badge.update('clean');
      lastCheckedText = table.text;
      return;
    }
    lastHtmlSnapshot = getHtml ? getHtml() : root.innerHTML;
    const language = getBookLocale ? getBookLocale() : 'auto';
    const bookId = getBookId ? getBookId() : null;
    const pageId = getPageId ? getPageId() : null;

    badge.update('loading');

    let result;
    try {
      result = await checkText({
        text: table.text, language, bookId, pageId, signal: abortCtrl.signal,
      });
    } catch (err) {
      if (myReq !== seq || (err && err.name === 'AbortError')) return;
      // Markierungen, unter denen sich der Text geaendert hat, sind ohne
      // frische Antwort nicht mehr belegt; unveraenderte bleiben stehen.
      for (const [sid, e] of Array.from(squiggles)) {
        if (e.range.collapsed || e.range.toString() !== e.text) _dropSquiggle(sid);
      }
      badge.update('error');
      retry.schedule(err);
      return;
    }
    if (myReq !== seq) return; // stale
    retry.reset();
    if (result && result.disabled) {
      serverDisabled = true;
      _renderMatches([]);
      badge.update('disabled');
      return;
    }
    if (result && result.tooLarge) {
      tooLargeLen = table.text.length;
      _renderMatches([]);
      badge.update('too_large');
      return;
    }
    tooLargeLen = null;
    // DOM hat sich waehrend der Anfrage geaendert. Massgeblich ist der Text,
    // nicht das Markup: ein reiner Attribut-Wechsel (Autosave setzt `data-bid`
    // an neuen Absaetzen) laesst die Offsets gueltig, weckt aber den
    // MutationObserver nicht (er beobachtet keine Attribute). Wuerde die
    // Antwort dann verworfen, liefe kein neuer Check — die Markierungen des
    // vorigen Checks blieben auf dem korrigierten Wort stehen, bis wieder Text
    // geaendert wird. Darum: Text gleich -> mit frischer Tabelle rendern (die
    // Knoten koennen getauscht sein); Text anders -> neu pruefen.
    let renderTable = table;
    const currentSnap = getHtml ? getHtml() : root.innerHTML;
    if (currentSnap !== lastHtmlSnapshot) {
      const fresh = buildOffsetTable(root);
      if (fresh.text !== table.text) { _scheduleCheck(); return; }
      renderTable = fresh;
    }
    const matches = filterProtectedMatches((result && Array.isArray(result.matches)) ? result.matches : [], renderTable.protectedRanges);
    _renderMatches(matches, renderTable);
    lastRender = { matches, text: renderTable.text };
    lastCheckedText = renderTable.text;
    _updateCount();
  }

  // Plakette zaehlt, was markiert ist — nach Ignorieren/Woerterbuch/Regel
  // sofort, nicht erst beim naechsten Check.
  function _updateCount() {
    const n = squiggles.size;
    badge.update(n ? 'matches' : 'clean', { count: n });
  }

  function _renderMatches(matches, table) {
    if (!highlights.ensure()) return;
    highlights.clear();
    squiggles.clear();
    deferredCount = 0;
    if (!table) { lastRender = null; return; }
    for (const m of matches) {
      if (isIgnored(ignored, m)) continue;
      const id = matchId(m);
      const range = rangeFromOffset(table, m.offset, m.length);
      if (!range) continue;
      if (typing.hides(m, range)) {
        deferredCount++;
        continue;
      }
      const cat = categoryKey(m);
      highlights.add(cat, range);
      // `text`: der beanstandete Text zum Zeitpunkt des Checks. Die Range lebt
      // mit dem DOM mit; tippt der User hinein, darf ein Vorschlag nicht mehr
      // blind ueber den veraenderten Text geschrieben werden.
      squiggles.set(id, { match: m, range, category: cat, text: range.toString() });
    }
  }

  // Squiggle aus Anzeige + Register nehmen (Ignorieren, Woerterbuch, Ersetzen).
  function _dropSquiggle(id) {
    const entry = squiggles.get(id);
    if (!entry) return;
    highlights.remove(entry.category, entry.range);
    squiggles.delete(id);
  }

  // ─── Click-Hit-Test ──────────────────────────────────────────────────────
  // Geometrischer Treffer-Test: der Klickpunkt wird gegen die ClientRects der
  // gespeicherten Squiggle-Ranges geprueft. Bewusst NICHT ueber
  // caretPositionFromPoint/caretRangeFromPoint — die liefern in einem
  // gescrollten overflow-Container (.page-content-view--editing, max-height
  // 70vh) eine falsche oder leere Caret-Position, sodass der Match beim
  // Scrollen zunehmend daneben liegt. ClientRects sind scroll- und
  // engine-unabhaengig korrekt.

  // `target` (das angeklickte Element) grenzt vor: nur Ranges, die es
  // beruehren, kommen in Frage — getClientRects auf jeder Markierung der Seite
  // kostet bei einem langen Abschnitt mit vielen Befunden jeden Mausklick.
  // intersectsNode braucht kein Layout. Klick auf den Root selbst (Rand) prueft
  // weiter alle.
  function _findMatchAtPoint(x, y, target) {
    const scope = target && target.nodeType === 1 && target !== root && root.contains(target) ? target : null;
    for (const [id, entry] of squiggles) {
      if (scope) {
        try { if (!entry.range.intersectsNode(scope)) continue; } catch { /* ungueltige Range: messen */ }
      }
      const rects = entry.range.getClientRects();
      for (const rc of rects) {
        if (x >= rc.left && x <= rc.right && y >= rc.top && y <= rc.bottom) return id;
      }
    }
    return null;
  }

  // Beide Zeiger-Handler teilen dieselbe Vorprüfung. `ev.detail >= 2`:
  // Doppel-/Dreifachklick gewinnt — die native Wort-/Absatz-Selektion darf nicht
  // weggefangen werden, sonst laesst sich ein Wort unter einem Squiggle nicht
  // mehr per Doppelklick markieren.
  function _hitAt(ev) {
    if (ev.button !== 0) return null;
    if (popover.contains(ev.target)) return null;
    if (ev.detail >= 2) return null;
    if (!squiggles.size) return null;
    return _findMatchAtPoint(ev.clientX, ev.clientY, ev.target);
  }

  // Steht der Cursor schon in diesem Befund? Dann ist der Klick ein Ansteuern
  // einer Stelle im Wort, keine Frage nach Vorschlaegen. Gelesen im
  // Capture-mousedown, also VOR der nativen Caret-Platzierung: die Selection ist
  // noch die vom vorigen Klick bzw. vom Tippen.
  // Befund, dessen Popover zuletzt per Klick aufging. Getippt oder daneben
  // geklickt -> null.
  let lastClickedEntry = null;

  function _caretInSquiggle(id) {
    const entry = squiggles.get(id);
    // Nur ein Folgeklick auf den zuletzt per Klick geoeffneten Befund zaehlt.
    // Sonst sperrte schon der Caret am Wortende nach dem Tippen den ersten
    // Klick auf die frische Markierung (isPointInRange schliesst das Ende ein).
    if (!entry || entry !== lastClickedEntry) return false;
    const sel = root.ownerDocument.getSelection();
    if (!entry || !sel || !sel.rangeCount || !sel.isCollapsed) return false;
    if (!root.contains(sel.anchorNode)) return false;
    try { return entry.range.isPointInRange(sel.anchorNode, sel.anchorOffset); }
    catch { return false; }
  }

  function _onRootMousedown(ev) {
    const id = _hitAt(ev);
    if (!id) { lastClickedEntry = null; return; }
    // Zweiter Klick ins selbe Wort: nur Caret setzen, kein Popover. Sonst
    // oeffnete jeder Klick, mit dem der User eine Stelle im markierten Wort
    // ansteuert, den Popover erneut, und das Wort liesse sich kaum von Hand
    // korrigieren. Der Outside-mousedown-Handler des Popovers (document,
    // Capture) hat einen offenen Popover schon geschlossen.
    if (_caretInSquiggle(id)) { popover.close(); return; }
    // KEIN preventDefault: die native Caret-Platzierung an die Klickposition
    // soll laufen, damit der User gezielt in eine Stelle des Wortes springen
    // kann (statt zwangsweise an den Wort-Anfang). Die Ersetzung laeuft ohnehin
    // ueber entry.range, nicht ueber die Selection — die Caret-Position ist rein
    // kosmetisch. stopPropagation bleibt (Editor-eigene mousedown-Handler sollen
    // nicht zusaetzlich feuern); das blockiert die Default-Aktion nicht.
    // Link-Folgen wird separat auf dem `click`-Event (_onRootClick) unterdrueckt.
    ev.stopPropagation();
    _openPopover(id);
    lastClickedEntry = squiggles.get(id) || null;
  }

  // Native Anker-Navigation (und sonstige Default-Click-Aktion) feuert auf dem
  // `click`-Event, nicht auf mousedown — `_onRootMousedown` verhindert sie also
  // nicht. Sitzt der Squiggle innerhalb eines <a href>, wuerde der Link beim
  // Klick gefolgt statt das Popover geoeffnet. Darum unterdruecken wir den
  // Folge-Click geometrisch am selben Punkt.
  function _onRootClick(ev) {
    if (!_hitAt(ev)) return;
    ev.preventDefault();
    ev.stopPropagation();
  }

  // Tippen im Editor schliesst den Popover: wer selbst korrigiert, will keinen
  // Vorschlag mehr, und nach dem Neuumbruch laege der offene Popover womoeglich
  // ueber der Cursor-Zeile. Popover-Knoepfe feuern kein `input` am Root;
  // `_applyReplacement` schliesst selbst, bevor es `input` ausloest.
  function _onRootInput() {
    lastClickedEntry = null;
    typing.noteInput();
    if (popover.isOpen()) popover.close();
    _scheduleCheck();
  }

  // Cursor hat den Tipp-Absatz verlassen: dessen verborgene Treffer zeigen.
  // Hat sich der Text seit dem letzten Render geaendert, laeuft ohnehin ein
  // Check, der ohne Tipp-Absatz rendert.
  function _revealDeferred() {
    if (!deferredCount || !lastRender) return;
    const table = buildOffsetTable(root);
    if (table.text !== lastRender.text) return;
    _renderMatches(lastRender.matches, table);
    lastRender = { matches: lastRender.matches, text: table.text };
    _updateCount();
  }

  function _sameRange(a, b) {
    try {
      return a.compareBoundaryPoints(Range.START_TO_START, b) === 0
        && a.compareBoundaryPoints(Range.END_TO_END, b) === 0;
    } catch { return false; }
  }

  // Aktuelle ID des Befunds, den der Popover beim Oeffnen festhaelt. Kommt
  // waehrend offenem Popover ein Check zurueck, baut _renderMatches das
  // Register neu auf; hat sich davor Text verschoben, traegt derselbe Befund
  // eine neue ID (der Offset ist Teil davon). Darum ueber die DOM-Position der
  // lebenden Range suchen, nicht ueber die ID vom Oeffnen.
  function _currentId(entry) {
    for (const [sid, e] of squiggles) if (e === entry) return sid;
    const ruleId = entry.match?.rule?.id;
    for (const [sid, e] of squiggles) {
      if (e.match?.rule?.id === ruleId && _sameRange(e.range, entry.range)) return sid;
    }
    return null;
  }

  function _dropEntry(entry) {
    const sid = _currentId(entry);
    if (sid) _dropSquiggle(sid);
  }

  // Alt+Enter mit dem Caret in einer Markierung oeffnet deren Befund — der
  // Weg ohne Maus. Ausserhalb einer Markierung bleibt die Taste dem Editor
  // (Notebook: Alt+Enter neben einer Tabelle oeffnet deren Gitter-Dialog).
  function _onRootKeydown(ev) {
    if (ev.key !== 'Enter' || !ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.isComposing) return;
    if (!squiggles.size) return;
    const sel = root.ownerDocument.getSelection?.();
    if (!sel || !sel.rangeCount) return;
    const node = sel.focusNode;
    const off = sel.focusOffset;
    if (!node || !root.contains(node)) return;
    for (const [sid, e] of squiggles) {
      let hit = false;
      try { hit = !e.range.collapsed && e.range.isPointInRange(node, off); } catch { hit = false; }
      if (!hit) continue;
      ev.preventDefault();
      ev.stopPropagation();
      _openPopover(sid, { keyboard: true });
      return;
    }
  }

  function _openPopover(id, opts = {}) {
    popover.close();
    _purgeStrayUi();
    const entry = squiggles.get(id);
    if (!entry) return;
    // Alle Aktionen arbeiten auf `entry`, nicht auf `id` — siehe _currentId.
    popover.open(entry, {
      onApply: (text) => _applyReplacement(entry, text),
      onIgnore: () => { ignored.add(ignoreKey(entry.match)); _dropEntry(entry); _updateCount(); },
      onIgnoreAll: () => {
        ignored.add(ignoreAllKey(entry.match));
        _dropWhere((m) => isIgnored(ignored, m));
      },
      // Text unveraendert, Woerterbuch/Regeln aber geaendert -> force: der
      // Server filtert neu, Treffer an anderen Stellen fallen mit weg.
      // lastRender verwerfen: ein Aufdecken des Tipp-Absatzes zeigte sonst den
      // erlaubten Treffer wieder, bis der erzwungene Check zurueck ist.
      onDictAdded: () => { lastRender = null; _dropEntry(entry); _updateCount(); _scheduleCheck({ force: true }); },
      onRuleDisabled: (ruleId) => {
        lastRender = null;
        _dropWhere((m) => m.rule?.id === ruleId);
        _scheduleCheck({ force: true });
      },
    }, opts);
  }

  function _dropWhere(pred) {
    for (const [sid, e] of Array.from(squiggles)) if (pred(e.match)) _dropSquiggle(sid);
    _updateCount();
  }

  function _applyReplacement(entry, text) {
    popover.close();
    // Text unter dem Squiggle hat sich seit dem Check geaendert (oder die Range
    // ist kollabiert) -> nicht ersetzen, neu pruefen.
    if (entry.range.collapsed || entry.range.toString() !== entry.text) {
      _dropEntry(entry);
      _updateCount();
      _scheduleCheck({ force: true });
      return;
    }
    // Vor dem Ersetzen aufloesen: danach liegt die Range anders.
    const sid = _currentId(entry);
    if (typeof onApplyReplacement === 'function') {
      try { onApplyReplacement(entry.range, text); }
      catch { /* host-side errors swallowed; next check rebuilds */ }
    }
    if (sid) _dropSquiggle(sid);
    _updateCount();
    _scheduleCheck();
  }

  // MutationObserver-Filter: Mutationen nur an einem Wort-Popover (eigener
  // Befund oder Stilmarkierung, contenteditable="false"-Insel) loesen keinen
  // Re-Check aus, der die Squiggles verwerfen wuerde. Entfernte Knoten zaehlen
  // ueber ihre eigene Klasse oder das Ziel der Mutation.
  function _inWordPopover(n) {
    const el = n && n.nodeType === 1 ? n : n?.parentElement;
    return !!el?.closest?.(WORD_POPOVER_SEL);
  }

  function _isPopoverOnlyMutation(m) {
    if (m.type === 'characterData' || m.type === 'attributes') {
      return _inWordPopover(m.target);
    }
    if (m.type === 'childList') {
      const added = m.addedNodes ? Array.from(m.addedNodes) : [];
      const removed = m.removedNodes ? Array.from(m.removedNodes) : [];
      if (added.length === 0 && removed.length === 0) return false;
      if (_inWordPopover(m.target)) return true;
      const isPopover = (n) => n.nodeType === 1 && !!n.classList?.contains(WORD_POPOVER_CLASS);
      return added.every(isPopover) && removed.every(isPopover);
    }
    return false;
  }

  // ─── Lifecycle ───────────────────────────────────────────────────────────

  function attach() {
    if (attached) return;
    attached = true;

    // Popover-/Badge-Markup, das aus gespeichertem HTML zurueckkam (Altbestand
    // vor dem Save-Filter), ist reiner Waisen-Knoten — beim Mount wegraeumen,
    // bevor der erste Check laeuft.
    _purgeStrayUi();

    if (!supportsHighlightApi) {
      // Stiller Skip — App laeuft, nur ohne LT-Markierungen.
      badge.update('disabled');
      return;
    }

    highlights.ensure();
    badge.ensure();

    mutationObs = new MutationObserver((muts) => {
      for (const m of muts) {
        if (_isPopoverOnlyMutation(m)) continue;
        _scheduleCheck();
        return;
      }
    });
    mutationObs.observe(root, { childList: true, subtree: true, characterData: true });
    root.addEventListener('input', _onRootInput);
    root.addEventListener('mousedown', _onRootMousedown, true);
    root.addEventListener('click', _onRootClick, true);
    root.addEventListener('keydown', _onRootKeydown, true);
    typing.start();

    if (typeof ResizeObserver !== 'undefined') {
      // Resize verschiebt Anker — Popover neu positionieren + Badge an Ecke
      // halten. Squiggles selbst aktualisiert der Browser via Highlight-Range
      // automatisch.
      resizeObs = new ResizeObserver(() => {
        badge.syncPosition();
        popover.remount();
      });
      resizeObs.observe(root);
    }

    extensionGuard.start();

    // Sofort-Check beim Attach (force: lastCheckedText ist noch leer, aber
    // explizit, falls der Controller je wiederverwendet wuerde).
    _runCheck({ force: true });
  }

  function detach() {
    if (!attached) return;
    attached = false;
    if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
    if (abortCtrl) { abortCtrl.abort(); abortCtrl = null; }
    retry.cancel();
    retry.reset();
    if (mutationObs) { mutationObs.disconnect(); mutationObs = null; }
    if (resizeObs) { resizeObs.disconnect(); resizeObs = null; }
    extensionGuard.stop();
    root.removeEventListener('input', _onRootInput);
    root.removeEventListener('mousedown', _onRootMousedown, true);
    root.removeEventListener('click', _onRootClick, true);
    root.removeEventListener('keydown', _onRootKeydown, true);
    typing.stop();
    popover.close();
    _purgeStrayUi();
    highlights.clear();
    squiggles.clear();
    lastCheckedText = null;
    lastRender = null;
    deferredCount = 0;
    serverDisabled = false;
    tooLargeLen = null;
    badge.remove();
  }

  function refresh() {
    _scheduleCheck({ force: true });
  }

  return { attach, detach, refresh, isAttached: () => attached };
}
