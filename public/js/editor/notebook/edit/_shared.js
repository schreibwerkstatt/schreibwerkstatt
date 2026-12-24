// Geteilte Imports + Modul-Konstanten der notebookEditMethods-Submodule.
import { htmlToText, tzOpts, localeTag, findInHtml } from '../../../utils.js';
import { handleEditorPaste, handleEditorCopy, handleEditorCut } from '../../shared/paste.js';
import { contentRepo } from '../../../repo/content.js';
import { readDraft, writeDraft, clearDraft } from '../../draft-storage.js';
import { stripLektoratMarks } from '../../shared/html-clean.js';
import { isNoChange } from '../../shared/save-pipeline.js';
import { savePage as putPage, isPageConflict, readConflictBody } from '../../shared/page-api.js';
import { checkPageConflict, conflictBannerFrom, remoteAuthorFrom } from '../../shared/page-conflict.js';
import { conflictText } from '../../shared/conflict-text.js';
import { mergeBlocks, mergedToHtml, buildResolvedHtml } from '../../shared/block-merge.js';
import { trackMerge } from '../../shared/merge-telemetry.js';
import { FEATURE_BLOCK_MERGE } from '../../../app/app-state.js';
import { getActiveEditorContainer } from '../../shared/active-editor.js';
import { editorHost } from '../../shared/editor-host.js';
import { installEditCounter } from '../../shared/edit-counter.js';
import { writeNormalSnapshot, clearNormalSnapshot, readEditorPrefs, writeEditorPrefs, ZOOM_MIN, ZOOM_MAX } from '../storage.js';
import { runQuoteNormalize } from '../../shared/quote-normalize.js';
import { mountEditorHtml } from '../../shared/mount-html.js';
import { isEmptyManuscript } from '../../shared/empty-content.js';
import { captureBlockCaret, restoreBlockCaret } from '../../shared/block-caret.js';
import { EVT } from '../../../events.js';
import { recordSentSave, isOwnSentSave } from '../sent-saves.js';
import { isOwnServerSave } from '../../../repo/save-ids.js';
import { PAGE_SAVE_TIMEOUT_MS } from '../save-timing.js';

// Jeder Notebook-PUT läuft hier durch: der Stand wird VOR dem Request als
// abgeschickt vermerkt — geht die Antwort verloren, erkennt der nächste Merge
// den Server-Stand trotzdem als eigenen (../sent-saves.js).
// Zusätzlich trägt jeder PUT die Save-Kennungen des Schreibers `notebook`
// (repo/save-ids.js) — der Server erkennt damit den eigenen Save selbst.
// Kürzerer Write-Timeout (../save-timing.js): ein hängender PUT blockiert sonst
// jeden weiteren Save und einen vorgemerkten Fokus-Exit.
const NOTEBOOK_WRITER = 'notebook';
async function savePage(pageId, body) {
  recordSentSave(pageId, body?.html, body?.expectedUpdatedAt);
  return putPage(pageId, { ...body, writer: NOTEBOOK_WRITER, timeoutMs: PAGE_SAVE_TIMEOUT_MS });
}

// Auto-Save: idle-debounce + max-Cap. Regel und Werte liegen in
// editor/shared/autosave.js — geteilt mit dem Bucheditor, damit die beiden
// Editoren nicht mit unterschiedlichem Rhythmus speichern. Die Timer-Handles
// bleiben hier am Root-Host (siehe autosave.js in diesem Ordner).
export { AUTOSAVE_IDLE_MS, AUTOSAVE_MAX_MS, COEDIT_IDLE_MS, COEDIT_MAX_MS, createAutosaveTimers } from '../../shared/autosave.js';
export { createTimerBag } from '../../shared/timers.js';
export const DRAFT_DEBOUNCE_MS = 500;
// Der Notebook-Editor bearbeitet immer nur EINE Seite — ein fester Key statt
// der pageId. `_stopAutosave` laeuft beim Seitenwechsel und kennt die alte
// Seite dann schon nicht mehr; mit pageId-Key bliebe deren Timer stehen.
export const AUTOSAVE_KEY = 'page';
// stripLektoratMarks / normalizeForCompare / normalizeEditorBlocks /
// ROOT_BLOCK_TAGS leben in public/js/editor/shared/html-clean.js — dieselbe
// Lib wird auch vom Focus-Editor konsumiert. Die Block-Normalisierung erreichen
// die Submodule hier ueber shared/mount-html.js (`mountEditorHtml`), das sie
// zusammen mit dem Caret-Slot anwendet.


// Sub-Methoden der Card `editorNotebookCard`. Alle State-Touches gegen
// `window.__app` (Root). Aufruf von extern: über die Trampoline-Forwarder
// in [trampoline.js] am Root-Spread (`app.startEdit()` → `__notebookCard.startEdit()`).

export { EVT, FEATURE_BLOCK_MERGE, ZOOM_MAX, ZOOM_MIN, buildResolvedHtml, captureBlockCaret, checkPageConflict, clearDraft, clearNormalSnapshot, conflictBannerFrom, conflictText, contentRepo, editorHost, findInHtml, getActiveEditorContainer, handleEditorCopy, handleEditorCut, handleEditorPaste, htmlToText, installEditCounter, isEmptyManuscript, isNoChange, isOwnSentSave, isOwnServerSave, isPageConflict, localeTag, mergeBlocks, mergedToHtml, mountEditorHtml, NOTEBOOK_WRITER, readConflictBody, readDraft, readEditorPrefs, remoteAuthorFrom, restoreBlockCaret, runQuoteNormalize, savePage, stripLektoratMarks, trackMerge, tzOpts, writeDraft, writeEditorPrefs, writeNormalSnapshot };

// Ist Server-Stempel `a` echt jünger als `b`? Über `Date.parse`, nicht per
// String-Vergleich (Formate mit/ohne Millisekunden, `Z` vs. Offset). Nicht
// lesbare Stempel zählen nie als jünger — wer keinen Vergleich hat, übernimmt
// nichts.
export function isNewerStamp(a, b) {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  return Number.isFinite(ta) && Number.isFinite(tb) && ta > tb;
}
