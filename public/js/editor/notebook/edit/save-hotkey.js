// Teil von notebookEditMethods (siehe Facade edit.js): Cmd/Strg+S im Edit-Modus.
// Einmal: still speichern, der Editor bleibt offen (`quickSave`). Zweimal
// schnell: speichern und schliessen — derselbe Weg wie ✓ (`saveEdit`), also mit
// Konflikt-Modal und Kürzungs-Rückfrage; scheitert der Save, bleibt der Editor
// offen. Im Fokus-Editor speichert jeder Druck nur.
import { editorHost } from './_shared.js';
import { isSaveShortcut } from '../../../utils/keys.js';

export const DOUBLE_SAVE_MS = 600;
// So lange wartet das Schliessen auf den Save des ersten Drucks (oder einen
// Autosave); danach bleibt der Editor offen.
const SAVE_WAIT_MS = 15000;
const SAVE_POLL_MS = 50;

export const saveHotkeyMethods = {
  async handleSaveHotkey(event) {
    const app = editorHost();
    if (!app?.editMode || !app.currentPage) return;
    // Auto-Repeat der gehaltenen Taste ist kein zweiter Druck.
    if (event.repeat) return;
    // Strg+Shift+S (Synonyme) erreicht die Bindung ebenfalls, zählt aber nicht.
    const counts = isSaveShortcut(event) && !app.focusActive;
    const pageId = app.currentPage.id;
    const session = app._editSession || 0;
    const prev = this._lastSaveKey;
    const isDouble = counts && prev?.pageId === pageId && prev.session === session
      && event.timeStamp > prev.at && event.timeStamp - prev.at <= DOUBLE_SAVE_MS;
    this._lastSaveKey = counts && !isDouble ? { at: event.timeStamp, pageId, session } : null;
    if (!isDouble) {
      // Der Titel-Kopf speichert sonst erst beim Verlassen des Feldes; wer
      // Strg+S drückt, meint ihn mit. Eigener Weg, eigene Fehlermeldung.
      if (!app.focusActive) window.__editorPageHeadCard?.headFlush();
      await this.quickSave();
      return;
    }

    const deadline = Date.now() + SAVE_WAIT_MS;
    while (app.editSaving) {
      if (Date.now() >= deadline) return;
      await new Promise(r => setTimeout(r, SAVE_POLL_MS));
    }
    // Inzwischen Abschnitt gewechselt oder in den Fokus-Editor: nicht schliessen.
    if (!this._stillEditing(pageId, session) || app.focusActive) return;
    await this.saveEdit();
  },
};
