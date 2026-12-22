// Abbildungen im Notebook-Editor: einfügen (Datei-Dialog, Einfügen, Ziehen) und
// der Bild-Dialog für Ersatztext, Bildnachweis und Darstellung (Grösse,
// Ausrichtung) einer bestehenden Abbildung.
//
// WARUM EIN DIALOG UND KEIN INLINE-FELD: die Angaben sind Felder mit fester
// Rolle, kein Fliesstext. Der Ersatztext hat im Satzspiegel überhaupt keine
// Darstellung (er lebt im `alt`-Attribut) — ohne Dialog gäbe es keinen Weg, ihn
// zu setzen. Der Bildnachweis ist zwar sichtbar, aber als atomarer Block
// (markFiguresAtomic) gegen das Verschmelzen an der Blockgrenze geschützt;
// bearbeitet wird er deshalb hier. Die Bildunterschrift dagegen wird NICHT hier
// gepflegt: sie ist Manuskripttext, wird direkt in der `<figcaption>` getippt
// und trägt Auszeichnung, Quellen-Chips und Querverweise, die ein Textfeld
// plattdrücken würde.
//
// Aufbau wie der Tabellen-Dialog: Karten-Scope (editorToolbarCard), also `x-ref`
// + showModal() statt des `modal()`-Primitivs, und `@close` ist der EINZIGE
// Aufräumpunkt — ESC, Backdrop und Abbrechen laufen alle durch `dlg.close()`.
// Caret merken/zurück, Backdrop- und Esc-Rückfrage: panel-methods.js.
// Öffnen: Klick aufs Bild (cards/editor-toolbar-card.js) oder Alt+Enter in der
// Legende bzw. am Rand daneben (`_kbImageEdit`, wie `_kbTableEdit`).
//
// EINFÜGEN (`uploadImagesAt`) ist ein Weg für drei Auslöser: Seiten-Toolbar und
// Slash-Menü (`insertImageAtCaret`, Datei-Dialog), Einfügen einer Bilddatei aus
// der Zwischenablage und Ziehen einer Bilddatei in den Text (edit/input.js).
// Solange ein Upload läuft, dreht am Bild-Knopf der Seiten-Toolbar ein Spinner
// (`imageUploads` im Root-State). Nach dem Einfügen eines einzelnen Bilds geht
// der Dialog auf — der Ersatztext ist sonst fast immer leer —, danach steht der
// Caret in der Legende.
//
// Ein Bild, das per Kopieren/Einfügen aus einem ANDEREN Abschnitt kommt, gehört
// dort hin (page_images CASCADE): `adoptForeignImages` holt eine eigene Kopie.
//
// EINGABE IST NOTEBOOK-ONLY (wie Tabelle und Diagramm). Focus-Editor und
// Bucheditor stellen Abbildungen nur dar.

import { getEditEl, placeCaretIn } from '../../utils.js';
import { ensureSlotAfter, historyStep, caretRangeIn, topLevelBlock, caretAtBlockStart, caretAtBlockEnd } from './_shared.js';
import { htmlToElement, liveEditTarget, placeBlockNode } from './caret-panel.js';
import {
  applyFigureMeta, buildFigureHtml, figureModel, markFiguresAtomic, wrapImageInFigure,
  isFigureEl, FIGURE_CAPTION_SEL,
} from '../../../figure/figure-html.js';
import { contentRepo } from '../../../repo/content.js';
import { tFetchError } from '../../../i18n.js';
import { sendJson } from '../../../utils/net.js';

// GIF fehlt bewusst: der Upload speichert ein Standbild (PDF/DOCX/EPUB kennen
// keine Animation). Kommt eins per Einfügen/Ziehen, sagt ein Hinweis das.
const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp';
const PAGE_IMG_RE = /^\/content\/page-image\/(\d+)$/;

/** Datei-Dialog für ein Bild. Liefert die Datei oder null (abgebrochen).
 *  Ein abgebrochener Dialog feuert kein `change`, nur `cancel` — ältere Safari
 *  nicht einmal das; dann räumt der Fokus-Rückkehr-Fallback das versteckte
 *  Feld ab. */
export function pickImageFile(doc = document) {
  return new Promise((resolve) => {
    const input = doc.createElement('input');
    input.type = 'file';
    input.accept = IMAGE_ACCEPT;
    input.hidden = true;
    doc.body.appendChild(input);
    let settled = false;
    const done = (file) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(file || null);
    };
    input.addEventListener('cancel', () => done(null), { once: true });
    window.addEventListener('focus', () => {
      setTimeout(() => { if (input.isConnected && !input.files?.length) done(null); }, 1000);
    }, { once: true });
    input.addEventListener('change', () => done(input.files && input.files[0]), { once: true });
    input.click();
  });
}

/** Bilddateien aus einem DataTransfer (Zwischenablage, Ziehen). */
export function imageFilesOf(dt) {
  return Array.from(dt?.files || []).filter((f) => /^image\//i.test(f.type || ''));
}

/** IDs eigener Manuskript-Bilder in einem HTML-String (Zwischenablage). */
export function pageImageIdsIn(html) {
  return [...new Set([...String(html || '').matchAll(/\/content\/page-image\/(\d+)/g)].map((m) => Number(m[1])))];
}

/** Nach dem Einfügen aus der Zwischenablage: Bilder (`ids`), die einem anderen
 *  Abschnitt gehören, als eigene Kopie an den offenen Abschnitt binden und die
 *  `src` im Editor umschreiben. Der Server kopiert nur, was der User lesen
 *  darf; was schon hierher gehört, kommt nicht zurück. Fehler sind still — das
 *  Bild bleibt dann wie eingefügt sichtbar. Direkt statt über repo/content.js:
 *  kein gecachter Inhalt, kein Offline-Weg (stabilisiertes Modul). */
export async function adoptForeignImages(ids) {
  const app = window.__app;
  const pageId = app?.currentPage?.id;
  // Offline angelegter Abschnitt (temporäre ID): noch nichts auf dem Server.
  if (!Number.isInteger(pageId) || !ids?.length) return;
  let map;
  try {
    ({ map } = await sendJson(`/content/pages/${pageId}/images/adopt`, 'POST', { ids: ids.slice(0, 50) }));
  } catch { return; }
  if (!map || !Object.keys(map).length) return;
  if (!app.editMode || app.focusActive || app.currentPage?.id !== pageId) return;
  const editEl = getEditEl();
  if (!editEl) return;
  let changed = false;
  // Im ganzen Text, nicht nur in den eingefügten Knoten: ein stiller Re-Mount
  // während des Requests hätte sie ersetzt.
  for (const img of editEl.querySelectorAll('img')) {
    const id = PAGE_IMG_RE.exec(img.getAttribute('src') || '')?.[1];
    if (id && map[id]) { img.setAttribute('src', `/content/page-image/${map[id]}`); changed = true; }
  }
  if (changed) app._markEditDirty?.();
}

function _toast(key, severity, params) {
  const app = window.__app;
  app?._showJobToast?.({ message: app?.t?.(key, params), severity, jobType: 'image', bookId: null });
}

export const imageMethods = {
  /** Seiten-Toolbar und Slash-Menü: Bild am Caret. `target` aus
   *  caret-panel.js#blockInsertTarget (leerer Caret-Absatz → ersetzt, sonst
   *  dahinter). */
  async insertImageAtCaret(target = {}) {
    if (!window.__app?.currentPage?.id) return;
    const file = await pickImageFile();
    if (!file) return;
    await this.uploadImagesAt([file], target);
  },

  /** Bilddateien hochladen und als Abbildungen an `target` setzen. Eingefügt
   *  wird nur, wenn nach dem Upload noch derselbe Abschnitt im Edit-Modus offen
   *  ist — sonst sagt ein Hinweis, dass das Bild nicht im Text steht. */
  async uploadImagesAt(files, target = {}) {
    const app = window.__app;
    const pageId = app?.currentPage?.id;
    if (!pageId || !files?.length) return;
    app.imageUploads = (app.imageUploads || 0) + 1;
    let results;
    try {
      results = await Promise.allSettled(files.map((f) => contentRepo.uploadPageImage(pageId, f)));
    } finally {
      app.imageUploads = Math.max(0, (app.imageUploads || 1) - 1);
    }
    const ok = results.filter((r) => r.status === 'fulfilled' && r.value?.url).map((r) => r.value);
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) _toast('editor.image.uploadErrorReason', 'err', { reason: tFetchError(failed.reason) });
    if (!ok.length) return;
    if (!app.editMode || app.focusActive || app.currentPage?.id !== pageId) {
      _toast('editor.image.uploadDiscarded', 'warn');
      return;
    }
    const editEl = getEditEl();
    if (!editEl) return;
    // Getippt während des Uploads: placeBlockNode ersetzt dann nicht mehr.
    // Inhalt inzwischen neu gemountet (stiller Block-Merge): Anker über die
    // Block-ID wiederfinden, sonst an der aktuellen Caret-Stelle — nicht ans
    // Abschnittsende (panel-methods.js#_liveInsertTarget).
    let where = this._liveInsertTarget(target);
    let last = null;
    for (const r of ok) {
      const fig = htmlToElement(buildFigureHtml({ src: r.url, width: r.width, height: r.height }));
      if (!fig) continue;
      placeBlockNode(editEl, fig, where);
      ensureSlotAfter(fig);
      // Mehrere Bilder in der Reihenfolge der Dateien untereinander.
      where = { replace: null, after: fig.parentNode === editEl ? fig : null };
      last = fig;
    }
    if (!last) return;
    if (ok.some((r) => r.animated)) _toast('editor.image.animatedStill', 'warn');
    editEl.focus({ preventScroll: true });
    const cap = last.querySelector(FIGURE_CAPTION_SEL);
    if (cap) placeCaretIn(cap);
    app._markEditDirty?.();
    // Einzelnes Bild: gleich beschreiben. Der Dialog merkt sich den Caret in der
    // Legende und setzt ihn beim Schliessen dorthin zurück (`fresh`).
    if (ok.length === 1) this.openImageForEl(last, { fresh: true });
  },

  /** `el` ist eine bestehende `<figure>` im Manuskript oder ein freistehendes
   *  `<img>` (Import ohne `<figure>`). Der Dialog beschreibt nur — die
   *  Abbildung entsteht beim Einfügen. `fresh` = eben eingefügt: Schliessen
   *  lässt den Caret in der Legende statt hinter der Abbildung. */
  openImageForEl(el, { fresh = false } = {}) {
    const m = figureModel(el);
    if (!m) return;
    this._imageEl = el;
    this._imageFresh = fresh;
    this.imageSrc = m.src;
    this.imageAlt = m.alt;
    this.imageCredit = m.credit;
    this.imageSize = m.size;
    this.imageAlign = m.align;
    this.imageBare = m.bare;
    const dlg = this.$refs?.imageDlg;
    if (!dlg) return;
    this._beginDialog('image');
    if (!dlg.open) dlg.showModal();
    queueMicrotask(() => this.$refs?.imageAltInput?.focus());
  },

  closeImageDialog() {
    this.$refs?.imageDlg?.close();
  },

  /** Einziger Aufräumpunkt (siehe Modulkopf). */
  onImageDialogClose() {
    this._imageEl = null;
    this._imageFresh = false;
    this.imageSrc = '';
    this.imageAlt = '';
    this.imageCredit = '';
    this.imageSize = 'full';
    this.imageAlign = 'center';
    this.imageBare = false;
    this._endDialog();
  },

  /** Grösse wählen; volle Breite hat keine Seite, die Ausrichtung fällt dann
   *  auf «mittig» (figure-html.js#normalizeFigureLayout). */
  setImageSize(size) {
    this.imageSize = size;
    if (size === 'full') this.imageAlign = 'center';
  },

  /** Übernehmen. `applyFigureMeta` meldet, ob sich etwas geändert hat — ohne
   *  Änderung bleibt die Seite sauber, statt allein vom Öffnen des Dialogs
   *  dirty zu werden. */
  applyImageMeta() {
    // Die Abbildung im AKTUELLEN Inhalt (Begründung wie table.js#applyTable);
    // nicht mehr auffindbar → Hinweis, nichts geschrieben.
    let el = liveEditTarget(this._imageEl, getEditEl());
    if (!el && this._imageEl) this._staleTargetToast('image');
    if (el) {
      historyStep();
      let changed = false;
      // Ein freistehendes Bild wird erst zur Abbildung, wenn es etwas trägt,
      // das nur eine Abbildung tragen kann (Nachweis, Darstellung).
      const needsFigure = !isFigureEl(el)
        && (this.imageCredit.trim() || this.imageSize !== 'full' || this.imageAlign !== 'center');
      if (needsFigure) {
        el = wrapImageInFigure(el, getEditEl()) || el;
        changed = true;
      }
      if (applyFigureMeta(el, {
        alt: this.imageAlt, credit: this.imageCredit, size: this.imageSize, align: this.imageAlign,
      })) changed = true;
      if (changed) {
        // Ein frisch angelegter Bildnachweis ist noch frei bearbeitbar — das
        // Laufzeit-Attribut setzt sonst erst der nächste Mount.
        markFiguresAtomic(el);
        window.__app?._markEditDirty?.();
      }
      // Caret beim Schliessen in den Absatz hinter der Abbildung — ausser nach
      // dem Einfügen: dann zurück in die Legende (gemerkt beim Öffnen).
      if (!this._imageFresh) this._dialogInserted = el;
    }
    this.closeImageDialog();
  },

  /** Abbildung löschen. Das `<img>` ist ein void-Element und damit kein
   *  Löschziel für Backspace (harte Regel „Löschen an Blockgrenzen") — ohne
   *  diesen Weg bliebe nur, die Legende zu leeren und die Abbildung stehen zu
   *  lassen. Ein freistehendes Bild nimmt seinen dann leeren Absatz mit. */
  removeImage() {
    const editEl = getEditEl();
    const el = liveEditTarget(this._imageEl, editEl);
    if (!el && this._imageEl) this._staleTargetToast('image');
    if (el) {
      historyStep();
      const host = el.tagName === 'IMG' ? el.parentElement : null;
      el.remove();
      if (host && host !== editEl && host.tagName === 'P' && !host.textContent.trim() && !host.querySelector('img')) host.remove();
      window.__app?._markEditDirty?.();
    }
    this.closeImageDialog();
  },

  /** Alt+Enter in der Legende einer Abbildung oder am Rand des Blocks direkt
   *  davor/dahinter → Bild-Dialog. Gegenstück zu `_kbTableEdit` (der Klick aufs
   *  Bild ist ohne Maus nicht erreichbar). */
  _kbImageEdit(e) {
    if (e.key !== 'Enter' || !e.altKey || e.shiftKey || e.ctrlKey || e.metaKey) return false;
    // Caret in einer LanguageTool-Markierung: die Taste öffnet dort den Befund
    // (editor-spellcheck/controller.js#_onRootKeydown), nicht den Dialog.
    if (e.defaultPrevented) return false;
    const editEl = getEditEl();
    const range = editEl ? caretRangeIn(editEl) : null;
    if (!range?.collapsed) return false;
    const node = range.startContainer;
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    let fig = el?.closest?.('figure');
    if (!fig || !editEl.contains(fig)) {
      fig = null;
      const block = topLevelBlock(node, editEl);
      if (!block || block === editEl || block.parentNode !== editEl) return false;
      const prev = block.previousElementSibling;
      const next = block.nextElementSibling;
      if (isFigureEl(prev) && caretAtBlockStart(range, block)) fig = prev;
      else if (isFigureEl(next) && caretAtBlockEnd(range, block)) fig = next;
    }
    if (!fig || !fig.querySelector('img')) return false;
    e.preventDefault();
    this.openImageForEl(fig);
    return true;
  },
};
