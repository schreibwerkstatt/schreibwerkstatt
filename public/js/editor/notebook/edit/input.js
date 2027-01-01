// Teil von notebookEditMethods (siehe Facade edit.js).
import { editorHost, handleEditorCopy, handleEditorCut, handleEditorPaste, stripLektoratMarks } from './_shared.js';
import { countInHtml, replaceInHtmlRich, richSkipReason } from '../../../utils.js';
import { normalizeTypoInHtml } from '../../shared/quote-normalize/api.js';
import { deleteRangeClean } from '../line-merge.js';
import { dropEmptyInline } from '../split-html.js';
import { TABLE_SEL, markTablesAtomic } from '../../../table/table-html.js';
import { DIAGRAM_SEL, markDiagramsAtomic } from '../../../diagram/mermaid-html.js';
import { markFiguresAtomic } from '../../../figure/figure-html.js';
import { markImgPlaceholdersAtomic } from '../../../figure/img-placeholder-html.js';
import { markCitesAtomic } from '../../../sources/cite-html.js';
import { markXrefsAtomic } from '../../../xrefs/xref-html.js';
import { closestMsgLine, createMsgLine, msgKind, setMsgKind, msgLinesIn, isEmptyMsgLine } from '../../../messages/msg-html.js';
import { TODO_TEXT_SEL, createTodoItem } from '../../shared/todo-html.js';
import { ensureSlotAfter, placeCaretAtEnd } from '../toolbar/_shared.js';
import { patchEditorHtml } from './patch-html.js';
import { captureBlockCaret, restoreBlockCaret } from '../../shared/block-caret.js';
import { mapCaretOffset } from '../../shared/edit-history.js';
import { EDITOR_CLIP_TYPE } from '../../shared/paste.js';
import { imageFilesOf, adoptForeignImages, pageImageIdsIn } from '../toolbar/image.js';
import { tableLossToast } from '../toolbar/table.js';
import { blockInsertTarget } from '../toolbar/caret-panel.js';
import { stashDrag } from '../../../ablage/ablage-transfer.js';
import { EVT } from '../../../events.js';

// Blöcke, die ein Ablegen in einen Absatz/Titel hineinsetzen kann.
const DROPPED_BLOCK_SEL = 'p, h1, h2, h3, h4, h5, h6, div';

// Caret-Block zu einem `captureBlockCaret`-Ergebnis (gleiche Suche wie
// `restoreBlockCaret`), oder null.
function caretBlockOf(root, caret) {
  let block = caret.bid ? [...root.children].find((c) => c.getAttribute('data-bid') === caret.bid) || null : root.firstElementChild;
  for (let i = 0; i < caret.steps && block?.nextElementSibling; i++) block = block.nextElementSibling;
  return block;
}

// Trägt die Zwischenablage etwas, das das Einfügen als Text oder Markup setzt?
// Eine Datei allein (Screenshot, PDF) zählt nicht — sonst löschte das Einfügen
// die Auswahl und setzte nichts an ihre Stelle.
function hasPasteText(cd) {
  return !!(cd && (cd.getData('text/plain') || cd.getData('text/html') || cd.getData(EDITOR_CLIP_TYPE)));
}

// Caret an einen Bildschirmpunkt (Ablegen). Chromium/WebKit: caretRangeFromPoint,
// Firefox: caretPositionFromPoint.
function rangeFromPoint(x, y) {
  if (document.caretRangeFromPoint) return document.caretRangeFromPoint(x, y);
  const pos = document.caretPositionFromPoint?.(x, y);
  if (!pos) return null;
  const r = document.createRange();
  r.setStart(pos.offsetNode, pos.offset);
  r.collapse(true);
  return r;
}

// Inhalt von `host` hinter dem Caret herausnehmen (samt Formatierung), oder null,
// wenn dort nichts steht (Caret-Slot, Leerraum, leere Hülle am Schnittrand).
function takeTailAfterCaret(host) {
  const sel = document.getSelection();
  if (!sel?.rangeCount || !host.contains(sel.getRangeAt(0).endContainer)) return null;
  const caret = sel.getRangeAt(0);
  const range = document.createRange();
  range.setStart(caret.endContainer, caret.endOffset);
  range.setEnd(host, host.childNodes.length);
  const tail = document.createElement('div');
  tail.appendChild(range.extractContents());
  dropEmptyInline(host);
  dropEmptyInline(tail);
  if (isEmptyMsgLine(tail)) return null;
  const frag = document.createDocumentFragment();
  frag.append(...tail.childNodes);
  return frag;
}

// Verlaufszeilen aus dem Clipboard (eigene Fassung bevorzugt, sonst text/html).
function copiedMsgLines(cd) {
  const html = cd.getData(EDITOR_CLIP_TYPE) || cd.getData('text/html') || '';
  if (!html) return [];
  return msgLinesIn(new DOMParser().parseFromString(html, 'text/html').body);
}

export const inputMethods = {

  // Ersetzt eine Textstelle im LIVE-Editor der offenen Edit-Session (Seiten-Chat
  // „Übernehmen"/„Rückgängig" im Edit-Modus). Ein Server-Write daneben liesse das
  // contenteditable auf dem alten Stand stehen, und der nächste Autosave
  // überschriebe die Übernahme still — darum landet die Ersetzung hier im DOM
  // und geht den normalen Weg: Dirty → Draft → Autosave, Undo-fähig.
  //
  // Dieselben Guards wie der Server-Pfad (chat.js), gegen die Save-Normalform
  // (`stripLektoratMarks`): 0 Treffer → 'notFound', >1 → 'ambiguous', No-Op von
  // `replaceInHtmlRich` → `richSkipReason` (Ersatz darf *kursiv*/**fett** und eine
  // Absatzteilung tragen). `typoStyle` (optional, Stil des Buchs): danach die
  // Anführungszeichen und Gedankenstriche ziehen wie der Server-Pfad (`_loadApplyAndSave`) — sonst
  // blieben gerade `"` der KI im Text. Eingehängt blockweise über
  // `_mountAcceptedHtml` (Caret, Scroll und Fokus bleiben). Notebook-only: im Fokusmodus
  // löst `_getEditEl` auf den Fokus-Container auf — dort wird nichts angefasst.
  // Liefert { ok: true } oder { ok: false, reason }.
  _applyTextReplacement(original, replacement, { typoStyle = null } = {}) {
    const app = editorHost();
    if (!app?.editMode) return { ok: false, reason: 'notEditing' };
    if (app.focusActive) return { ok: false, reason: 'focus' };
    const el = this._getEditEl();
    if (!el) return { ok: false, reason: 'notEditing' };
    const html = stripLektoratMarks(el.innerHTML);
    const n = countInHtml(html, original);
    if (n === 0) return { ok: false, reason: 'notFound' };
    if (n > 1) return { ok: false, reason: 'ambiguous' };
    let next = replaceInHtmlRich(html, original, replacement);
    if (next === html) return { ok: false, reason: richSkipReason(html, original, replacement) };
    if (typoStyle) next = normalizeTypoInHtml(next, typoStyle);
    // Vorher-Stand als eigenen Undo-Schritt einfrieren (offene Tipp-Serie
    // inklusive), sonst fasste der Debounce Tippen + Übernahme zusammen.
    this._historyPushNow?.();
    this._mountAcceptedHtml(el, html, next);
    this._markEditDirty();
    return { ok: true };
  },

  // Lektorat-Befunde im LIVE-Editor übernehmen (Befundliste im Edit-Modus,
  // editor/lektorat-live.js). Gleicher Ersetzungs-Kern wie «Korrekturen
  // speichern» (`_applyCorrections`: Klartext, sequenziell), aber wie
  // `_applyTextReplacement` im DOM statt per Server-Write — sonst überschriebe
  // der nächste Autosave die Übernahme. Eine Stelle, die im Live-Text mehrfach
  // steht, wird übersprungen ('ambiguous', wie im Abschnitts-Chat): beim
  // Schreiben entsteht so leicht ein zweites Vorkommen vor der gemeinten Stelle.
  // Alle Befunde zusammen sind EIN Undo-Schritt. Notebook-only. Liefert
  // { applied, skipped } oder { applied: [], skipped: [], reason }.
  _applyLektoratInEditor(fehler, { typoStyle = null } = {}) {
    const app = editorHost();
    if (!app?.editMode) return { applied: [], skipped: [], reason: 'notEditing' };
    if (app.focusActive) return { applied: [], skipped: [], reason: 'focus' };
    const el = this._getEditEl();
    if (!el) return { applied: [], skipped: [], reason: 'notEditing' };
    const html = stripLektoratMarks(el.innerHTML);
    const skipped = [];
    let next = app._applyCorrections(html, fehler, skipped, { checkAmbiguous: true });
    if (next === html) return { applied: [], skipped };
    if (typoStyle) next = normalizeTypoInHtml(next, typoStyle);
    this._historyPushNow?.();
    this._mountAcceptedHtml(el, html, next);
    this._markEditDirty();
    // Übernahme sofort speichern, nicht erst nach der Autosave-Tipp-Pause.
    // Läuft schon ein Save, bleibt der eben geplante Autosave-Timer als Netz.
    if (!app.editSaving) this.quickSave('lektorat');
    const skippedSet = new Set(skipped.map(s => s.f));
    return { applied: fehler.filter(f => !skippedSet.has(f)), skipped };
  },

  // Übernommenen Stand einhängen (Abschnitts-Chat, Lektorat): nur die
  // geänderten Blöcke tauschen (edit/patch-html.js), Scroll halten, und der
  // Caret bleibt, wo er war — im selben Block, um die Längenänderung davor
  // verschoben. Stand er im Editor, geht der Fokus dorthin zurück: nach dem
  // Klick auf «Übernehmen» liegt er sonst auf dem Knopf, und Weitertippen
  // bräuchte erst einen Klick in den Text.
  _mountAcceptedHtml(el, oldHtml, nextHtml) {
    const caret = captureBlockCaret(el);
    const oldText = caret ? caretBlockOf(el, caret)?.textContent ?? null : null;
    const scrollTop = el.scrollTop;
    patchEditorHtml(el, oldHtml, nextHtml);
    if (caret) {
      el.focus({ preventScroll: true });
      const block = caretBlockOf(el, caret);
      if (block && oldText != null) caret.offset = mapCaretOffset(oldText, block.textContent || '', caret.offset);
      restoreBlockCaret(el, caret);
    }
    el.scrollTop = scrollTop;
  },

  // Einfügen/Ausschneiden sind eigene Undo-Schritte: Vorher-Stand einfrieren
  // (offene Tipp-Serie inklusive), Nachher-Stand sofort — sonst fasst der
  // Debounce Tippen + Einfügen zu einem Schritt zusammen.
  //
  // Tabellen im Clipboard kommen ausserhalb des Fokusmodus als Tabellen an
  // (sanitizePasteHtml normalisiert sie über table-html.js) und werden danach
  // wie jede Tabelle im Editor atomar (`_adoptPastedBlocks`).
  //
  // Eine Auswahl über eine Blockgrenze (Absatz ↔ Zitat …) wird vor dem
  // Einfügen selbst gelöscht (line-merge.js#deleteRangeClean, wie beim Tippen
  // über eine Auswahl): das native `insertHTML`/`insertText` verschmölze die
  // Randblöcke und büke dabei die berechneten Werte des Zitats als
  // Inline-`style` ein. Gilt im Notebook und im Fokusmodus; innerhalb eines
  // Blocks bleibt es beim nativen Ersetzen.
  //
  // Eine Bilddatei ohne Text daneben (Screenshot, kopiertes Bild) lädt das
  // Notebook hoch und setzt sie als Abbildung (toolbar/image.js#uploadImagesAt);
  // eine Auswahl bleibt dabei stehen. Steht daneben Text (Word legt zu Text
  // gern ein Vorschaubild dazu), gewinnt der Text.
  _onEditPaste(e) {
    this._historyPushNow?.();
    const tables = !editorHost()?.focusActive;
    if (tables && this._insertImageFiles(e.clipboardData, e)) return;
    const imageIds = tables ? pageImageIdsIn(e.clipboardData?.getData(EDITOR_CLIP_TYPE)) : [];
    let done = tables && this._pasteLinesIntoLineBlock(e);
    if (!done) {
      const cd = e.clipboardData;
      // Fokusmodus: unverändert (stabilisiert, docs/stabilisiert.md).
      const hasData = tables ? hasPasteText(cd) : !!cd && (cd.types?.length > 0);
      const cleared = hasData && deleteRangeClean(this._getEditEl());
      done = handleEditorPaste(e, { tables, onTableLoss: tableLossToast }) || cleared;
    }
    if (done) {
      if (tables) {
        this._adoptPastedBlocks();
        // Bilder aus einem anderen Abschnitt: eigene Kopie (toolbar/image.js).
        // Nur die eigene Fassung trägt Bilder herein (utils/html/paste.js).
        adoptForeignImages(imageIds);
      }
      this._markEditDirty();
      this._historyPushNow?.();
    }
  },

  // Bilddateien aus Zwischenablage oder Ablegen an den Caret (bzw. die
  // gesetzte Stelle) geben. true = übernommen (Default unterdrückt).
  _insertImageFiles(dt, e) {
    const files = imageFilesOf(dt);
    if (!files.length || (e.type === 'paste' && hasPasteText(dt))) return false;
    e.preventDefault();
    const editEl = this._getEditEl();
    const sel = document.getSelection();
    const range = editEl && sel?.rangeCount && editEl.contains(sel.getRangeAt(0).startContainer) ? sel.getRangeAt(0) : null;
    const target = editEl ? blockInsertTarget(editEl, range) : {};
    // Die Upload-Methoden leben in editorToolbarCard — gleicher Event-Weg wie die
    // Seiten-Toolbar (toolbar/panel-methods.js#insertFromPageToolbar).
    window.dispatchEvent(new CustomEvent(EVT.EDITOR_INSERT, { detail: { kind: 'image', files, target } }));
    return true;
  },

  // Ablegen von AUSSEN (Datei, Bild/Text aus einer anderen App oder Webseite):
  // eine Bilddatei wird hochgeladen; fremdes Markup geht durch denselben Filter
  // wie das Einfügen, statt roh (mit Inline-`style` und fremd gehosteten Bildern)
  // im Text zu landen. Ein Verschieben im Editor selbst (`_editDragInside`)
  // bleibt beim Browser-Default samt Aufräumen in `_onEditInput`. Notebook-only.
  _onEditDragStart() { this._editDragInside = true; },
  _onEditDragEnd() { this._editDragInside = false; },
  _onEditDrop(e) {
    if (editorHost()?.focusActive || this._editDragInside) return;
    const dt = e.dataTransfer;
    const editEl = this._getEditEl();
    if (!dt || !editEl) return;
    const range = rangeFromPoint(e.clientX, e.clientY);
    const at = range && editEl.contains(range.startContainer) ? range : null;
    // Eintrag aus der Ablage-Leiste: an der Ablegestelle einfügen (edit/stash.js).
    const insertPassage = stashDrag()?.insert;
    if (insertPassage) {
      e.preventDefault();
      this._dropStashPassage(insertPassage, at);
      return;
    }
    const files = imageFilesOf(dt);
    if (!files.length && !hasPasteText(dt)) {
      // Nur Dateien, keine Bilder (PDF, Word-Datei): nichts einsetzen — der
      // Browser öffnete die Datei sonst im Tab und verliesse den Editor.
      if (dt.types?.includes?.('Files')) e.preventDefault();
      return;
    }
    e.preventDefault();
    if (at) {
      const sel = document.getSelection();
      sel.removeAllRanges();
      sel.addRange(at);
    }
    editEl.focus({ preventScroll: true });
    if (files.length && this._insertImageFiles(dt, e)) return;
    this._historyPushNow?.();
    if (handleEditorPaste({ clipboardData: dt, preventDefault() {} }, { tables: true, onTableLoss: tableLossToast })) {
      this._adoptPastedBlocks();
      adoptForeignImages(pageImageIdsIn(dt.getData(EDITOR_CLIP_TYPE)));
      this._markEditDirty();
      this._historyPushNow?.();
    }
  },

  // Mehrere Zeilen in eine Zeile, die keine Absätze tragen darf: Bildunter-
  // schrift, Checkbox-Zeile, Verlaufszeile. `insertHTML` setzte dort `<p>` in die
  // Legende bzw. das `<li>` und bäckt den Stil des Ziels als Inline-`style` ein.
  // Stattdessen je Zielblock: Legende → eine Zeile (mit Leerzeichen verbunden),
  // Checkbox-Liste → je Zeile ein Eintrag, Verlauf → je Zeile eine Zeile
  // derselben Art. Eine einzelne Zeile bleibt beim normalen Einfügen (mit
  // Auszeichnung). Rückgabe true = eingefügt.
  _pasteLinesIntoLineBlock(e) {
    const editEl = this._getEditEl();
    const sel = document.getSelection();
    const cd = e.clipboardData;
    if (!editEl || !cd || !sel || sel.rangeCount === 0) return false;
    const start = sel.getRangeAt(0).startContainer;
    if (!editEl.contains(start)) return false;
    const el = start.nodeType === 3 ? start.parentElement : start;
    const cap = el?.closest('figcaption');
    const todo = el?.closest(TODO_TEXT_SEL);
    const line = closestMsgLine(start, editEl);
    if (!cap && !todo && !line) return false;
    // Kopierte Verlaufszeilen bringen ihre Art mit (Ein-/Ausgang, Absender,
    // Hinweis); sonst schreibt jede Zeile die Art der Zielzeile weiter.
    const copied = line ? copiedMsgLines(cd) : [];
    const lines = copied.length >= 2
      ? copied.map((l) => l.text)
      : (cd.getData('text/plain') || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const kinds = copied.length >= 2 ? copied.map((l) => l.kind) : null;
    if (lines.length < 2) return false;
    e.preventDefault();
    if (!sel.isCollapsed && !deleteRangeClean(editEl)) document.execCommand('delete');
    if (cap) {
      document.execCommand('insertText', false, lines.join(' '));
      return true;
    }
    // Leere Zielzeile: sie wird zur ersten kopierten Zeile, samt Art.
    if (kinds && isEmptyMsgLine(line)) setMsgKind(line, kinds[0]);
    document.execCommand('insertText', false, lines[0]);
    // Was hinter dem Caret stand, gehört hinter die letzte eingefügte Zeile.
    const tail = takeTailAfterCaret(todo || line);
    let prev = todo ? todo.closest('li') : line;
    let last = null;
    for (const [i, text] of lines.slice(1).entries()) {
      const row = todo ? createTodoItem() : createMsgLine(kinds ? kinds[i + 1] : msgKind(line));
      const host = todo ? row.querySelector(TODO_TEXT_SEL) : row;
      host.replaceChildren(document.createTextNode(text));
      prev.insertAdjacentElement('afterend', row);
      prev = row;
      last = host;
    }
    if (last) placeCaretAtEnd(last);
    if (last && tail) last.append(tail);
    return true;
  },

  // Frisch eingefügte Tabellen, Diagramme, Abbildungen, Quellen-Chips und
  // Querverweise tragen noch kein `contenteditable` (der Mount setzt es, nicht
  // das Clipboard). `insertHTML` kann beim Einfügen berechnete Werte als
  // Inline-`style` einbacken — die fliegen hier raus, bevor sie in die
  // Persistenz gelangen. Hinter jedem neuen Block ein Schreib-Absatz, wie nach
  // dem Dialog.
  _adoptPastedBlocks() {
    const editEl = this._getEditEl();
    if (!editEl) return;
    // Neu = Tabelle/Diagramm ohne Laufzeit-Attribut, Abbildung ohne Block-ID.
    const fresh = Array.from(editEl.querySelectorAll(`${TABLE_SEL}, ${DIAGRAM_SEL}, figure`))
      .filter((t) => (t.tagName === 'FIGURE' ? !t.hasAttribute('data-bid') : !t.hasAttribute('contenteditable')));
    for (const t of fresh) {
      t.removeAttribute('style');
      t.querySelectorAll('[style]').forEach((el) => el.removeAttribute('style'));
    }
    markTablesAtomic(editEl);
    markDiagramsAtomic(editEl);
    markFiguresAtomic(editEl);
    markImgPlaceholdersAtomic(editEl);
    markCitesAtomic(editEl);
    markXrefsAtomic(editEl);
    for (const t of fresh) if (t.parentNode === editEl) ensureSlotAfter(t);
  },


  _onEditCopy(e) { handleEditorCopy(e); },


  // Ziehen und Ablegen im Editor (`insertFromDrop`) läuft über den Browser-
  // Default: der verschiebt die Auswahl, bäckt dabei aber die berechneten Werte
  // der Quelle als Inline-`style` ein und setzt aus einer Überschrift gezogenen
  // Text als `<h2>` mitten in den Absatz. Danach hier aufräumen, nur in den
  // Blöcken, die die abgelegte Auswahl berührt: `style` fällt, ein Block im
  // Absatz/Titel wird zu seinem Inhalt. Notebook-only (Fokusmodus: Spec
  // focus-editor.md, nicht angefasst).
  _onEditInput(e) {
    if (e?.inputType !== 'insertFromDrop' || editorHost()?.focusActive) return;
    const editEl = this._getEditEl();
    const sel = document.getSelection();
    if (!editEl || !sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    const top = (n) => {
      let cur = n;
      while (cur && cur.parentNode !== editEl) cur = cur.parentNode;
      return cur;
    };
    const first = top(range.startContainer);
    const last = top(range.endContainer);
    if (!first || !last) return;
    for (let b = first; b; b = b.nextSibling) {
      if (b.nodeType === 1) {
        b.removeAttribute('style');
        b.querySelectorAll('[style]').forEach((el) => el.removeAttribute('style'));
        if (/^(P|H[1-6])$/.test(b.tagName)) {
          b.querySelectorAll(DROPPED_BLOCK_SEL).forEach((inner) => inner.replaceWith(...inner.childNodes));
        }
      }
      if (b === last) break;
    }
  },


  // Notebook (nicht Fokusmodus): eine Auswahl über Blockgrenzen löscht der
  // Editor selbst (line-merge.js#deleteRangeClean) — `execCommand('delete')`
  // bäckt dort Inline-`style` ein.
  _onEditCut(e) {
    this._historyPushNow?.();
    const deleteSelection = editorHost()?.focusActive ? null : () => deleteRangeClean(this._getEditEl());
    if (handleEditorCut(e, { deleteSelection })) { this._markEditDirty(); this._historyPushNow?.(); }
  },


  _markEditDirty() {
    const app = editorHost();
    if (!app?.editMode) return;
    app.editDirty = true;
    this._scheduleDraftSave();
    this._scheduleAutosave();
    this._historyPushSoon?.();
    this._scrollEditCaretIntoView();
    // Steuerzeichen-Overlay neu vermessen: programmatische Mutationen (STT,
    // Paste, Cut, Toolbar) feuern KEIN `input`-Event, an dem die Marks-Schicht
    // sonst hängt — ohne diesen Aufruf bleibt die ↵/¶-Dekoration während des
    // Diktats stehen und entkoppelt sich vom Text. rAF-coalesced/idempotent,
    // daher für den Tipp-Pfad (feuert ohnehin `input`) ein No-op.
    this._scheduleFormatMarks?.();
  },


  // Hält den Caret im sichtbaren Bereich des Edit-Felds. Das contenteditable ist
  // sein eigener Scroll-Container (max-height + overflow-y:auto), darum nicht
  // scrollIntoView (das würde die ganze Seite scrollen), sondern den eigenen
  // scrollTop nachziehen. Nur ein Nudge, wenn der Caret über/unter den
  // sichtbaren Rand rutscht — scrollt der User bewusst weg (ohne zu tippen),
  // bleibt das unberührt (kein Input-Event). Aufrufer: `_markEditDirty`
  // (Tippen/Paste/Toolbar — Sicherheitsnetz) und STT (programmatischer Insert,
  // bei dem der Browser NICHT automatisch nachzieht). `rect` optional: STT
  // misst den eingefügten Knoten direkt, sonst wird der Live-Caret vermessen.
  _scrollEditCaretIntoView(rect) {
    const el = this._getEditEl();
    if (!el) return;
    let r = rect;
    if (!r) {
      const sel = document.getSelection();
      if (!sel || !sel.rangeCount) return;
      const range = sel.getRangeAt(0);
      if (!el.contains(range.commonAncestorContainer) && el !== range.commonAncestorContainer) return;
      r = range.getBoundingClientRect();
      // Kollabierte Range in einem frisch erzeugten leeren `<p><br></p>` liefert
      // in Chromium {top:0, bottom:0, height:0}. Greift dann der Block-Fallback
      // nicht, bricht der Nudge beim Enter ab und der Editor zieht erst beim
      // ersten getippten Zeichen nach -> sichtbarer Scroll-Sprung. Stattdessen
      // den umschliessenden Block vermessen (wie der STT-Pfad mit explizitem
      // Knoten-Rect), damit der neue Absatz schon beim Enter mitscrollt.
      if (!r || (!r.height && !r.top && !r.bottom)) {
        let node = range.commonAncestorContainer;
        if (node && node.nodeType === 3) node = node.parentNode;
        while (node && node.parentNode && node.parentNode !== el) node = node.parentNode;
        if (node && node !== el && node.getBoundingClientRect) r = node.getBoundingClientRect();
      }
    }
    if (!r || (!r.height && !r.top && !r.bottom)) return; // kein verlässliches Rect
    const host = el.getBoundingClientRect();
    const margin = 28;
    if (r.bottom > host.bottom - margin) {
      el.scrollTop += r.bottom - (host.bottom - margin);
    } else if (r.top < host.top + margin) {
      el.scrollTop -= (host.top + margin) - r.top;
    }
  },
};
