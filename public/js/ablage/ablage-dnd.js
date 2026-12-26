// Ablage-Leiste: Kopieren, Einfügen und Ziehen (docs/ablage.md). Methoden der
// Komponente `ablageList`, Datenwege in ablage-transfer.js. Ablegen auf der
// Leiste und der Griff gibt es nur neben dem Notebook-Editor; «Kopieren» in beiden.
// Ein Wechsel aus dem Text ist hier immer eine Kopie — entfernt wird nur mit
// «In Ablage verschieben» (editor/notebook/edit/stash.js).

import { tRaw } from '../i18n.js';
import { fetchJson } from '../utils/net.js';
import { selectedBookId as _bookId } from '../cards/book-guard.js';
import { postStash, stashErrorMessage, stashToast } from './ablage-list.js';
import {
  carriesPassage, copyPassage, passageFromTransfer, setStashDrag, stashDrag, transferOrigin, writePassage,
} from './ablage-transfer.js';

// HTML vorab geholter Passagen (id → html): ein Zug muss seine Daten synchron im
// dragstart setzen, die Liste trägt aber nur den Anriss. Passagen ändern sich nie.
const _html = new Map();
const _HTML_MAX = 50;
function _remember(id, html) {
  if (_html.size >= _HTML_MAX) _html.clear();
  _html.set(id, html);
}

const _isField = (el) => !!el?.closest?.('input, textarea, [contenteditable="true"]');

export const ablageDndState = () => ({ ablageDropOver: false });

export const ablageDndMethods = {
  // Zeiger auf Griff/Kopieren bzw. Menü offen: HTML schon holen. Fehler bleiben
  // still, der eigentliche Schritt meldet sie.
  ablagePrefetch(entry) {
    if (!entry || _html.has(entry.id)) return;
    fetchJson(`/stash/${_bookId()}/${entry.id}`)
      .then((row) => { if (typeof row?.html === 'string') _remember(entry.id, row.html); })
      .catch(() => {});
  },

  async ablageCopy(entry) {
    if (!entry) return;
    const html = _html.get(entry.id) ?? await this.ablageHtml(entry, 'ablage.error.copy');
    if (html == null) return;
    const ok = await copyPassage(html);
    stashToast(tRaw(ok ? 'ablage.copied' : 'ablage.error.copy'), ok ? 'ok' : 'err');
  },

  // Zwischenablage oder Zug ablegen. Die Daten sind nur synchron lesbar.
  async ablageAdd(dt, kind) {
    const html = passageFromTransfer(dt);
    const pageId = transferOrigin(dt, kind);
    if (!html) {
      stashToast(tRaw('ablage.addNothing'), 'warn');
      return;
    }
    try {
      await postStash(_bookId(), { html, pageId });
      stashToast(tRaw('ablage.added'), 'ok');
    } catch (e) {
      stashToast(stashErrorMessage(e), 'err');
    }
  },

  // ⌘/Strg+V bei Fokus in der Leiste. Am Fenster (capture), weil das Event je nach
  // Browser an der Markierung feuert — die steht oft noch im Editor.
  _ablageListenPaste(root, signal) {
    window.addEventListener('paste', (e) => {
      const active = document.activeElement;
      if (!this.ablageVisible || !root.contains(active) || _isField(active)) return;
      e.preventDefault();
      e.stopPropagation();
      if (!this.ablageCanEdit()) {
        stashToast(tRaw('ablage.readOnly'), 'warn');
        return;
      }
      this.ablageAdd(e.clipboardData, 'clip');
    }, { capture: true, signal });
  },

  // ── Ablegen auf der Leiste ─────────────────────────────────────────────────
  _ablageAccepts(e) {
    return !stashDrag() && !_isField(e.target) && this.ablageCanEdit() && carriesPassage(e.dataTransfer);
  },
  ablageDragOver(e) {
    const ok = this._ablageAccepts(e);
    if (ok) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }
    if (this.ablageDropOver !== ok) this.ablageDropOver = ok;
  },
  ablageDragLeave(e) {
    if (!e.currentTarget.contains(e.relatedTarget)) this.ablageDropOver = false;
  },
  ablageDrop(e) {
    this.ablageDropOver = false;
    if (!this._ablageAccepts(e)) return;
    e.preventDefault();
    this.ablageAdd(e.dataTransfer, 'drag');
  },

  // ── Aus der Leiste ziehen ──────────────────────────────────────────────────
  ablageGripStart(e, entry) {
    const dt = e.dataTransfer;
    if (!dt) return;
    dt.effectAllowed = 'copy';
    const html = _html.get(entry.id);
    // Noch nicht geholt: der Anriss genügt als Träger, der Editor holt das HTML selbst.
    if (html) writePassage(dt, html);
    else dt.setData('text/plain', entry.preview || ' ');
    const item = e.target.closest('.ablage-item');
    if (item) dt.setDragImage(item, 12, 12);
    setStashDrag({ insert: () => this.ablageInsert(entry) });
  },
  // Markierter Text in der Leiste: kein Eintrag, aber auch nichts zum Ablegen.
  ablageAnyDragStart() {
    if (!stashDrag()) setStashDrag({ insert: null });
  },
  ablageDragEnd() {
    setStashDrag(null);
    this.ablageDropOver = false;
  },
};
