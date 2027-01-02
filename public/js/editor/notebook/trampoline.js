// Root-Trampoline für den Notebook-Editor. Pendant zu editor/focus/trampoline.js.
//
// Spread in den Root (`notebookTrampoline` in [app.js]). Methoden sind dünne
// Forwarder auf die Sub-Komponente `editorNotebookCard`, die ihren Selbst-Ref
// in `init()` an `window.__notebookCard` legt. Templates (`@click="startEdit()"`)
// und externe Module (`app.quickSave()`, `app._markEditDirty()`) treffen weiter
// die Root-API, die echte Logik lebt aber in [notebook/edit.js].
//
// `this`-Binding: Forwarder rufen die Sub-Methode via `card.X(...args)`, sodass
// `this` innerhalb der Sub korrekt der Sub-Proxy ist (Alpine bindet automatisch).

import { EVT } from '../../events.js';
import { STYLE_KINDS } from '../../shared/style-analysis.js';
import { saveStyleMarkPrefs } from './style-marks-prefs.js';
import { isHiddenInSection, setHiddenInSection } from '../../writing-aids.js';
import { tFetchError } from '../../i18n.js';
import { openBookSettingsTab } from '../../book/book-settings/open-tab.js';
import { mayStartEdit } from './edit-gate.js';
import { conflictChoice } from '../shared/conflict-resolution.js';

const card = () => window.__notebookCard;

export const notebookTrampoline = {
  // Public — Templates & cross-card-Aufrufer
  startEdit() { card()?.startEdit(); },
  canStartEdit() { return mayStartEdit(this); },
  cancelEdit() { return card()?.cancelEdit(); },
  saveEdit() { return card()?.saveEdit(); },
  // `reason` (autosave, retry, lektorat …) geht ins PAGE_SAVE-/PAGE_CONFLICT-Log.
  quickSave(reason) { return card()?.quickSave(reason); },
  // Cmd/Strg+S (index.html): einmal speichern, zweimal schnell auch schliessen.
  handleSaveHotkey(event) { return card()?.handleSaveHotkey(event); },
  insertHorizontalRule() { card()?.insertHorizontalRule(); },
  togglePageEditorFullscreen() { card()?.togglePageEditorFullscreen(); },
  togglePageEditorFitWidth() { card()?.togglePageEditorFitWidth(); },
  togglePageEditorShowMarks() { card()?.togglePageEditorShowMarks(); },
  togglePageEditorShowHead() { card()?.togglePageEditorShowHead(); },
  pageEditorZoomIn() { card()?.pageEditorZoomIn(); },
  pageEditorZoomOut() { card()?.pageEditorZoomOut(); },
  pageEditorZoomReset() { card()?.pageEditorZoomReset(); },
  normalizeQuotes() { return card()?.normalizeQuotes(); },
  // Ablage (edit/stash.js): Markierung verschieben/kopieren (Bubble), Passage einfügen (Leiste).
  moveSelectionToStash() { return card()?.moveSelectionToStash(); },
  copySelectionToStash() { return card()?.copySelectionToStash(); },
  passageStillThere(picked) { return card()?.passageStillThere(picked) ?? false; },
  takePassageOut(picked) { return card()?.takePassageOut(picked) ?? false; },
  insertStashPassage(entry) { return card()?.insertStashPassage(entry) ?? false; },
  // «Abschnitt hier teilen» (edit/split.js). `opts.block` = Schnitt vor diesem
  // Block (Slash-Menü), sonst am Caret (Toolbar).
  splitSectionHere(opts) { return card()?.splitSectionHere(opts); },
  // Beleg-Picker (Quellenverzeichnis) am Caret öffnen. Einziger Forwarder hier,
  // der NICHT auf `editorNotebookCard` zeigt: der Picker liegt in
  // `editorToolbarCard`, die keinen Selbst-Ref auslegt — darum per Event
  // (Muster: editor/focus/trampoline.js).
  openCitePicker() { window.dispatchEvent(new CustomEvent(EVT.EDITOR_CITE_OPEN)); },
  // «Einfügen»-Gruppe der Seiten-Toolbar (Bild, Tabelle, Diagramm, Querverweis,
  // Trennlinie) am Caret — gleicher Event-Weg wie der Beleg-Picker
  // (toolbar/panel-methods.js#insertFromPageToolbar).
  editorInsert(kind) { window.dispatchEvent(new CustomEvent(EVT.EDITOR_INSERT, { detail: { kind } })); },
  // Live-Stilmarkierungen («Stil»-Menü) → editorStyleMarksCard, gleicher
  // Event-Weg. `kind` schaltet eine Kategorie, ohne `kind` die ganze Ebene.
  toggleStyleMarks(kind) { window.dispatchEvent(new CustomEvent(EVT.STYLE_MARKS_TOGGLE, { detail: { kind: kind || null } })); },
  styleMarksTipAtCaret() { window.dispatchEvent(new CustomEvent(EVT.STYLE_MARKS_TIP_AT_CARET)); },
  styleMarkKinds() { return STYLE_KINDS; },
  // Stellen durchgehen (style-walk.js): eingeschaltete Kategorien, Zahlen für den
  // ganzen Abschnitt (samt schwer lesbarer Absätze) und Beginn ab dem Caret.
  styleWalkKinds() {
    const p = window.Alpine?.store('shell')?.styleMarks;
    return p?.enabled ? STYLE_KINDS.filter(k => p.cats?.[k] !== false) : [];
  },
  styleWalkCounts() {
    const detail = {};
    window.dispatchEvent(new CustomEvent(EVT.STYLE_MARKS_COUNT, { detail }));
    return { ...detail.counts, paragraphs: card()?.weakParagraphCount() || 0 };
  },
  styleWalkStart(kind) { window.dispatchEvent(new CustomEvent(EVT.STYLE_MARKS_WALK, { detail: { kind } })); },
  styleWalkParagraph() { card()?.jumpToWeakParagraphFromCaret(); },
  // Lesbarkeit je Absatz (readability-gutter.js): eigener Key im selben Pref.
  toggleReadabilityMarks() {
    return saveStyleMarkPrefs({ readability: !window.Alpine?.store('shell')?.styleMarks?.readability })
      .catch((e) => { this.appAlert?.({ message: this.t('styleMarks.saveFailed', { msg: tFetchError(e) }) }); });
  },
  // Übersteuert das offene Buch den Schalter (Bucheinstellungen → Schreibhilfen),
  // ist er im Menü gesperrt; der Verweis öffnet den Reiter.
  styleMarksBookLocked() { return !!window.Alpine?.store('shell')?.writingAids?.styleMarks; },
  readabilityBookLocked() { return typeof window.Alpine?.store('shell')?.writingAids?.readability === 'boolean'; },
  // Nur in diesem Abschnitt ausblenden (writing-aids.js, Knöpfe an den Zeilen des
  // Durchgangs): `kind` = Kategorie, 'readability' oder 'all'.
  styleHiddenHere(kind) { return isHiddenInSection(kind); },
  async toggleStyleHiddenHere(kind) {
    try {
      await setHiddenInSection(kind, !isHiddenInSection(kind));
    } catch (e) {
      this.appAlert?.({ message: this.t('styleMarks.saveFailed', { msg: tFetchError(e) }) });
    }
  },
  openWritingAidsSettings() { openBookSettingsTab('aids'); },
  notebookUndo() { card()?.notebookUndo(); },
  notebookRedo() { card()?.notebookRedo(); },
  notebookCanUndo() { return !!card()?.notebookCanUndo(); },
  notebookCanRedo() { return !!card()?.notebookCanRedo(); },
  // Banner rendert im Root-Scope, bevor die Sub gemountet ist → '' statt undefined.
  editConflictBannerText() { return card()?.editConflictBannerText() ?? ''; },
  // Konflikt-Auflösungs-Modal (partials/conflict-resolution.html) — Root-Scope.
  // `conflictUi*` ist die Schnittstelle der geteilten Vorlage
  // partials/conflict-blocks.html; Pendant im Bucheditor:
  // cards/book-editor/conflict.js.
  conflictUiText(variant) { return card()?.conflictResolutionText(variant) ?? ''; },
  conflictUiChoice(bid) { return conflictChoice(this.conflictResolution, bid); },
  conflictUiPick(bid, choice) { card()?.resolveBlock(bid, choice); },
  conflictUiPickAll(choice) { card()?.resolveAllConflicts(choice); },
  conflictUiSubmit() { return card()?.submitConflictResolution(); },
  conflictUiCancel() { return card()?.cancelConflictResolution(); },
  conflictUiBusy() { return !!this.editSaving; },

  // Half-public — von Templates/anderen Modulen (synonyme, find, focus, toolbar,
  // app-view, book-editor-card) erwartet.
  _onEditPaste(e) { card()?._onEditPaste(e); },
  _onEditDragStart() { card()?._onEditDragStart(); },
  _onEditDragEnd() { card()?._onEditDragEnd(); },
  _onEditDrop(e) { card()?._onEditDrop(e); },
  _onEditCopy(e) { card()?._onEditCopy(e); },
  _onEditCut(e) { card()?._onEditCut(e); },
  _onEditInput(e) { card()?._onEditInput(e); },
  _markEditDirty() { card()?._markEditDirty(); },
  // Eigener Undo-Schritt für Block-Umbauten aus der Toolbar (msg-convert.js).
  _historyPushNow() { card()?._historyPushNow(); },
  // Seiten-Chat: Ersetzung im Live-Editor statt Server-Write (edit/input.js).
  _applyTextReplacement(original, replacement, opts) {
    return card()?._applyTextReplacement(original, replacement, opts) ?? { ok: false, reason: 'notEditing' };
  },
  // Lektorat-Befunde im Edit-Modus: Übernahme im Live-Editor (edit/input.js).
  _applyLektoratInEditor(fehler, opts) {
    return card()?._applyLektoratInEditor(fehler, opts) ?? { applied: [], skipped: [], reason: 'notEditing' };
  },
  _flushDraftSaveNow() { card()?._flushDraftSaveNow(); },
  // Remote-Stand der offenen Seite in den laufenden Edit holen (Collab-Treffer, Aufwachen).
  _pullRemoteIntoEditor(change) { return card()?._pullRemoteIntoEditor(change); },
  _stopAutosave() { card()?._stopAutosave(); },
  _onCoEditPresenceChanged() { card()?._onCoEditPresenceChanged(); },
  _uninstallOnlineRetry() { card()?._uninstallOnlineRetry(); },
  // Seitenwechsel / Karten-Schliessen (app-view/page.js#resetPage): dieselbe
  // Abbau-Sequenz wie cancelEdit, aber mit Draft-Erhalt — ohne diesen Aufruf
  // liefen Edit-Lock-Heartbeat und Presence-Ping der verlassenen Seite weiter.
  _teardownEditSession(opts) { card()?._teardownEditSession(opts); },
  _filterFindingsAfterSave(html) { card()?._filterFindingsAfterSave(html); },
  // Kein `_checkPageConflict`-Forwarder mehr: der Pre-Save-Conflict-Check ist
  // eine Eigenschaft der Seite und liegt in editor/shared/page-conflict.js.
  // Der Bucheditor importierte ihn früher hier durch — sein Stale-Schutz hing
  // damit daran, dass die Notebook-Karte gemountet ist (fehlte sie, lieferte
  // der Forwarder `null` = „kein Konflikt").
  _getEditEl() { return card()?._getEditEl() ?? null; },
  _scrollEditCaretIntoView(rect) { card()?._scrollEditCaretIntoView(rect); },
};
