// Ablage: Kopieren/Einfügen und Ziehen zwischen Text und Leiste (docs/ablage.md,
// nur Notebook-Editor, Lese- und Bearbeiten-Ansicht). Beide Richtungen KOPIEREN:
// der Text bleibt stehen, die Passage bleibt in der Ablage.
//
//   Text → Leiste: Copy schreibt die editor-eigene Fassung schon selbst
//     (shared/paste.js), beim Ziehen einer Markierung legt sie der dragstart-
//     Listener hier dazu — sonst käme nur das Browser-HTML mit Inline-`style` an.
//   Leiste → Text: der gezogene Eintrag meldet sich als `stashDrag` an, der
//     Editor fügt ihn an der Ablegestelle über den normalen Einfüge-Weg ein.
//
// Fremdes HTML (Word, Webseite, anderer Tab) geht durch denselben Filter wie
// ein Einfügen im Notebook-Editor.

import { clipboardHtml, EDITOR_CLIP_TYPE } from '../editor/shared/paste.js';
import { NORMAL_SELECTOR } from '../editor/shared/active-editor.js';
import { READ_VIEW_SEL, notebookReadView, withoutTodoLabels } from '../editor/notebook/read-view.js';
import { sanitizePasteHtml } from '../utils/html.js';
import { escHtml } from '../utils/escape.js';
import { copyRich } from '../copy-button.js';
import { passageFromRange } from './ablage-html.js';
import { passageHasContent, stashText } from './ablage-text.js';

const TEXT_SEL = `${NORMAL_SELECTOR}, ${READ_VIEW_SEL}`;

// ── Herkunft ────────────────────────────────────────────────────────────────
// Zuletzt aus dem Text Kopiertes bzw. Gezogenes samt Abschnitt. Gilt nur, solange
// genau diese Fassung ankommt — Fremdes bekommt keinen Herkunftsabschnitt.
const _origin = { clip: null, drag: null };

const _currentPageId = () => {
  const id = window.__app?.currentPage?.id;
  return Number.isInteger(id) ? id : null;
};

const _textHost = (node) => (node?.nodeType === 1 ? node : node?.parentElement)?.closest?.(TEXT_SEL) || null;

/** Herkunftsabschnitt der Daten, oder null. `kind`: 'clip' | 'drag'. */
export function transferOrigin(dt, kind) {
  const own = dt?.getData(EDITOR_CLIP_TYPE);
  return own && _origin[kind]?.html === own ? _origin[kind].pageId : null;
}

// ── Leiste → Text: laufendes Ziehen ─────────────────────────────────────────
// `{ insert }` = Eintrag am Griff, `{ insert: null }` = markierter Text in der
// Leiste. Beides darf nicht auf der Leiste selbst landen.
let _stashDrag = null;
export const stashDrag = () => _stashDrag;
export function setStashDrag(drag) { _stashDrag = drag; }

// Was gezogen wird: die Markierung, wenn der Zug in ihr beginnt, sonst das Bild.
function _draggedRange(target, host) {
  const sel = document.getSelection();
  const range = sel?.rangeCount ? sel.getRangeAt(0) : null;
  if (range && !range.collapsed && host.contains(range.commonAncestorContainer) && range.intersectsNode(target)) return range;
  const img = target?.nodeType === 1 ? target.closest('img') : null;
  if (!img) return null;
  const r = document.createRange();
  r.selectNode(img.closest('figure') || img);
  return r;
}

/** Einmalig beim Registrieren der Leiste. */
export function installPassageTransfer() {
  if (typeof document === 'undefined') return;
  // Läuft nach den Copy-/Cut-Handlern der Ansichten (Bubble am Dokument).
  const onCopy = (e) => {
    if (!_textHost(e.target)) return;
    const html = e.clipboardData?.getData(EDITOR_CLIP_TYPE);
    if (html) _origin.clip = { html, pageId: _currentPageId() };
  };
  document.addEventListener('copy', onCopy);
  document.addEventListener('cut', onCopy);
  // Ein Zug, dessen Element beim Neuladen der Liste verschwand, meldet kein dragend.
  document.addEventListener('dragstart', () => { _stashDrag = null; }, true);
  document.addEventListener('dragstart', (e) => {
    const host = _textHost(e.target);
    const range = host && e.dataTransfer ? _draggedRange(e.target, host) : null;
    if (!range) return;
    const passage = withoutTodoLabels(notebookReadView(), () => passageFromRange(range));
    if (!passage) return;
    e.dataTransfer.setData(EDITOR_CLIP_TYPE, passage.html);
    _origin.drag = { html: passage.html, pageId: _currentPageId() };
  });
}

// ── Text → Leiste ───────────────────────────────────────────────────────────
/** Trägt der Zug Text oder Markup (keine reine Datei)? Im dragover sind nur die
 *  Typen lesbar, nicht die Daten. */
export function carriesPassage(dt) {
  const types = Array.from(dt?.types || []);
  return [EDITOR_CLIP_TYPE, 'text/html', 'text/plain'].some((t) => types.includes(t));
}

/** Klartext → HTML: eine Zeile bleibt Fliesstext, mehrere werden Absätze. */
export function plainToPassage(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return escHtml(lines[0] || '');
  return lines.map((l) => `<p>${escHtml(l)}</p>`).join('');
}

/** Daten aus Zwischenablage oder Zug → Passage-HTML, oder null (nichts drin). */
export function passageFromTransfer(dt) {
  if (!dt) return null;
  const own = dt.getData(EDITOR_CLIP_TYPE);
  const raw = own || dt.getData('text/html');
  const html = raw ? sanitizePasteHtml(raw, { tables: true, structure: !!own }).replace(/<!--[\s\S]*?-->/g, '').trim() : '';
  if (html && passageHasContent(html)) return html;
  return plainToPassage(dt.getData('text/plain')) || null;
}

// ── Leiste → Zwischenablage / Zug ───────────────────────────────────────────
/** Alle Fassungen einer Passage in ein DataTransfer schreiben. */
export function writePassage(dt, html) {
  dt.setData('text/plain', stashText(html) || ' ');
  dt.setData('text/html', clipboardHtml(html));
  dt.setData(EDITOR_CLIP_TYPE, html);
}

/** Passage in die Zwischenablage. Der eigene Typ (Abbildung, Checkbox-Liste) geht
 *  nur über ein copy-Event; ohne es bleiben HTML und Klartext. */
export async function copyPassage(html) {
  let done = false;
  const onCopy = (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    writePassage(e.clipboardData, html);
    done = true;
  };
  window.addEventListener('copy', onCopy, true);
  try {
    if (!document.execCommand('copy')) done = false;
  } catch { done = false; } finally {
    window.removeEventListener('copy', onCopy, true);
  }
  return done || copyRich(stashText(html), clipboardHtml(html));
}
