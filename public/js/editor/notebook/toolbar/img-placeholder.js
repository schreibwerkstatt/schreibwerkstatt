// Bildplatzhalter im Notebook-Editor (Markup-SSoT figure/img-placeholder-html.js,
// Doku docs/notebook-editor/toolbar.md#bildplatzhalter-nur-journalismusblog). Nur Buchtyp journalismus/blog:
// der Platzhalter ist ein Hinweis fuer den Blog-Entwurf, wo das echte Bild erst
// eingesetzt wird (z.B. ein SVG, das die App nicht hochladen kann).
//
// Ein Feld (die Beschreibung) — darum `appPrompt` statt eines eigenen Dialogs.
// Der Block ist atomar (`contenteditable="false"`); Einfuegen ueber das
// Slash-Menue, Aendern per Klick, eine leere Beschreibung entfernt ihn.
// Nach dem `await` wird wie beim Bild-Upload geprueft, dass noch derselbe
// Abschnitt im Notebook-Edit-Modus offen ist.

import { getEditEl, caretRangeIn } from '../../utils.js';
import { replaceBlockOutsideList, ensureSlotAfter, historyStep, placeCaretIn } from './_shared.js';
import { htmlToElement, liveEditTarget, placeBlockNode, restoreEditorRange } from './caret-panel.js';
import {
  buildImgPlaceholderHtml, imgPlaceholderText, normalizeImgPlaceholderText, IMG_PLACEHOLDER_MAX_CHARS,
} from '../../../figure/img-placeholder-html.js';

async function _askText(app, { defaultValue = '', edit = false } = {}) {
  const raw = await app.appPrompt({
    message: app.t(edit ? 'editor.imgPlaceholder.promptEdit' : 'editor.imgPlaceholder.promptInsert', { max: IMG_PLACEHOLDER_MAX_CHARS }),
    placeholder: app.t('editor.imgPlaceholder.placeholder'),
    defaultValue,
    confirmLabel: app.t(edit ? 'editor.imgPlaceholder.save' : 'editor.imgPlaceholder.insert'),
    allowEmpty: edit,
  });
  if (raw == null) return null;
  return normalizeImgPlaceholderText(raw);
}

function _stillEditing(app, pageId) {
  return !!app?.editMode && !app.focusActive && app.currentPage?.id === pageId;
}

export const imgPlaceholderMethods = {
  /** Einfuegen: `block` ist der leere Trigger-Block des Slash-Menues. */
  async insertImgPlaceholder(block) {
    const app = window.__app;
    const pageId = app?.currentPage?.id;
    if (!app || !pageId) return;
    const range = caretRangeIn(getEditEl())?.cloneRange() || null;
    const text = await _askText(app);
    if (!text && _stillEditing(app, pageId)) restoreEditorRange(range, { force: true });
    if (!text || !_stillEditing(app, pageId)) return;
    const editEl = getEditEl();
    if (!editEl) return;
    const node = htmlToElement(buildImgPlaceholderHtml(text));
    if (!node) return;
    node.setAttribute('contenteditable', 'false');
    placeBlockNode(editEl, node, this._liveInsertTarget({ replace: block }));
    const slot = ensureSlotAfter(node) || node.nextElementSibling;
    editEl.focus({ preventScroll: true });
    if (slot) placeCaretIn(slot);
    app._markEditDirty?.();
  },

  /** Aendern per Klick; leere Beschreibung entfernt den Platzhalter. */
  async editImgPlaceholder(el) {
    const app = window.__app;
    const pageId = app?.currentPage?.id;
    if (!app || !pageId || !el) return;
    const range = caretRangeIn(getEditEl())?.cloneRange() || this._lastEditRange;
    const text = await _askText(app, { defaultValue: imgPlaceholderText(el), edit: true });
    if (text == null && _stillEditing(app, pageId)) restoreEditorRange(range, { force: true });
    if (text == null || !_stillEditing(app, pageId)) return;
    const editEl = getEditEl();
    if (!editEl) return;
    const target = liveEditTarget(el, editEl);
    if (!target) { this._staleTargetToast('imgPlaceholder'); return; }
    if (text === imgPlaceholderText(target)) return;
    historyStep();
    if (!text) {
      const next = target.nextElementSibling;
      target.remove();
      editEl.focus({ preventScroll: true });
      if (next) placeCaretIn(next);
    } else {
      const node = htmlToElement(buildImgPlaceholderHtml(text));
      if (!node) return;
      node.setAttribute('contenteditable', 'false');
      // Block-ID mitnehmen (wie diagram.js#applyDiagram): sonst sähe der
      // Block-Merge «gelöscht + neu» statt «geändert».
      const bid = target.getAttribute('data-bid');
      if (bid) node.setAttribute('data-bid', bid);
      replaceBlockOutsideList(editEl, target, node);
    }
    app._markEditDirty?.();
  },
};
