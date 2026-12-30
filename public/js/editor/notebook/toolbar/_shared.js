// Geteilte Modul-Helfer + Konstanten der editorToolbarCard-Submodule
// (bubble/slash/keydown). Reine Modul-Scope-Funktionen ohne Alpine-`this`; die
// Methoden-Objekte in den Geschwister-Files konsumieren sie.

import { getEditEl, placeCaretIn, WORD_RE, caretRangeIn, rangeAtEnd } from '../../utils.js';
import { tzOpts, localeTag } from '../../../utils.js';
import { CARET_BLOCK_SEL, findBlock, topLevelBlock, caretAtBlockStart, caretAtBlockEnd } from '../../shared/dom-block.js';
import { brLeftOfCaret, softBreakNoop } from '../../shared/soft-break.js';
import { TODO_ITEM_SEL, TODO_LIST_CLASS, TODO_LIST_SEL, TODO_TEXT_SEL } from '../../shared/todo-html.js';
import { deepestLastLine } from '../../shared/block-edge.js';
import { MSG_THREAD_CLASS, MSG_THREAD_SEL, MSG_KIND_CLASS } from '../../../messages/msg-html.js';
import { DIAGRAM_CLASS } from '../../../diagram/mermaid-html.js';

export { getEditEl, placeCaretIn, WORD_RE };
// Caret-Range im Edit-Feld + Ende-Anker leben in editor/utils.js (auch vom
// Diktat konsumiert, das den Toolbar-Modulgraph nicht importiert) — hier nur
// re-exportiert, damit die Toolbar-Submodule ihren Import behalten.
export { caretRangeIn, rangeAtEnd };
// Block-Lookup + Caret-Randlage leben in shared/dom-block.js (auch von
// edit/view.js und shared/soft-break.js konsumiert) — hier nur re-exportiert,
// damit die Toolbar-Submodule ihren Import behalten.
export { CARET_BLOCK_SEL, findBlock, topLevelBlock, caretAtBlockStart, caretAtBlockEnd };
// Soft-Break-Dedup lebt in shared/soft-break.js (auch vom Focus-Editor
// konsumiert, der den Toolbar-Modulgraph nicht importieren darf) — hier unter
// dem eingeführten Unterstrich-Namen re-exportiert.
export { brLeftOfCaret as _brLeftOfCaret, softBreakNoop };

/** Klick-Markierung aller <hr> ausser `keep` aufheben und den Modifier am
 *  Editor nachführen (`hr-clicked` blendet den Caret aus, page-view.css).
 *  Klasse statt `:has(hr.hr-selected)`: das liess Chromium bei jedem
 *  Blockwechsel den Editor mitsamt Absätzen neu stilberechnen. */
export function clearHrSelected(editEl, keep = null) {
  if (!editEl) return;
  editEl.querySelectorAll('hr.hr-selected').forEach((h) => { if (h !== keep) h.classList.remove('hr-selected'); });
  editEl.classList.toggle('hr-clicked', !!keep?.classList.contains('hr-selected'));
}

// Blocktyp-Definitionen für Slash-Transform. `tag` ist das Zielelement;
// `className` optional (aktuell für .poem, .msg-thread + .todo). `innerClass`
// setzt die Klasse des inneren <p> bei `wrapP`. `list: true` wrappt den
// Inhalt in ein <li>. `todoList: true` erzeugt eine Checkbox-Liste.
// `insertText: 'date'|'time'|'datetime'` ersetzt den Block durch einen
// formatierten Datums-/Zeit-Stempel.
// `split: true` teilt den Abschnitt am (leeren) Trigger-Block in zwei
// Abschnitte (edit/split.js#splitSectionHere).
// `xref: true` oeffnet den Querverweis-Picker am Caret (toolbar/xref.js).
// `cite: true` oeffnet den Beleg-Picker am Caret (toolbar/cite.js).
// `imgPlaceholder: true` fragt nach der Bildbeschreibung und setzt einen
// Bildplatzhalter (toolbar/img-placeholder.js). `journalistic: true`: nur in
// Buechern vom Typ journalismus/blog im Menue (feature-registry.js).
// `hotkey`: ID in hotkeys.js#HOTKEYS — das Menü zeigt das Kürzel derselben
// Aktion neben dem Eintrag.
// `diagram: true` oeffnet den Diagramm-Dialog (Quelltext + Live-Vorschau) und
// setzt danach einen `<pre class="mermaid">`. Bewusst kein Tag-Swap wie die
// uebrigen Bloecke: Diagramm-Code ist mehrzeilig, und Enter in einem `<pre>`
// erzeugt in Chromium `<div>`-Zeilen, die den Code zerlegen.
export const SLASH_ITEMS = [
  { key: 'paragraph',  tag: 'p',          group: 'block' },
  { key: 'h2',         tag: 'h2',         group: 'block' },
  { key: 'h3',         tag: 'h3',         group: 'block' },
  { key: 'blockquote', tag: 'blockquote', wrapP: true,                   group: 'block' },
  { key: 'poem',       tag: 'div', className: 'poem', wrapP: true,       group: 'block' },
  { key: 'msgthread',  tag: 'div', className: MSG_THREAD_CLASS, innerClass: MSG_KIND_CLASS.in, wrapP: true, group: 'block' },
  { key: 'list',       tag: 'ul', list: true,                           group: 'block' },
  { key: 'olist',      tag: 'ol', list: true,                           group: 'block' },
  { key: 'todo',       tag: 'ul', className: TODO_LIST_CLASS, todoList: true, group: 'block' },
  { key: 'hr',         tag: 'hr', hotkey: 'hr',            group: 'break' },
  { key: 'pagebreak',  tag: 'hr', className: 'pagebreak',  group: 'break' },
  { key: 'blankpage',  tag: 'hr', className: 'blankpage',  group: 'break' },
  { key: 'bild',       upload: 'image',        group: 'insert' },
  { key: 'bildplatzhalter', imgPlaceholder: true, journalistic: true, group: 'insert' },
  { key: 'diagramm',   diagram: true,          group: 'insert' },
  { key: 'tabelle',    table: true,            group: 'insert' },
  { key: 'querverweis', xref: true,            group: 'insert' },
  { key: 'beleg',      cite: true,             group: 'insert' },
  { key: 'heute',      insertText: 'date',     hotkey: 'dateStamp',     group: 'insert' },
  { key: 'jetzt',      insertText: 'datetime', hotkey: 'dateTimeStamp', group: 'insert' },
  { key: 'zeit',       insertText: 'time',     group: 'insert' },
  { key: 'teilen',     split: true,            group: 'section' },
];

// Datums-/Zeit-Stempel im uiLocale + appTimezone. Kein Locale-Param —
// liest live aus dem Root.
export function _formatStamp(kind) {
  const tag = localeTag(Alpine.store('shell').uiLocale);
  const d = new Date();
  if (kind === 'date') {
    return d.toLocaleDateString(tag, tzOpts({ day: '2-digit', month: '2-digit', year: 'numeric' }));
  }
  if (kind === 'time') {
    return d.toLocaleTimeString(tag, tzOpts({ hour: '2-digit', minute: '2-digit' }));
  }
  // 'datetime'
  const date = d.toLocaleDateString(tag, tzOpts({ day: '2-digit', month: '2-digit', year: 'numeric' }));
  const time = d.toLocaleTimeString(tag, tzOpts({ hour: '2-digit', minute: '2-digit' }));
  return `${date} ${time}`;
}

// Link-URL normalisieren: leerer/whitespace-only String → ''. Bekannte Schemes
// (http/https/mailto/tel) durchreichen. Plain `foo@bar.tld` → mailto:. Sonst
// `https://` voranstellen. Ohne brauchbares Ziel → '' (Pfad, Anker, Leerzeichen
// im Host, einzelnes Wort ohne Punkt; mit getipptem `http(s)://` genügt ein
// Hostname, z.B. im Heimnetz).
export function _normalizeLinkUrl(raw) {
  const s = (raw || '').trim();
  if (!s) return '';
  if (/^(mailto|tel):/i.test(s)) return /^(mailto|tel):\S/i.test(s) ? s : '';
  if (/^[^\s@/:]+@[^\s@]+\.[^\s@]+$/.test(s)) return 'mailto:' + s;
  const typed = /^https?:/i.test(s);
  if (typed ? !/^https?:\/\/[^/?#\s]/i.test(s) : /^[/?#.]/.test(s)) return '';
  const url = typed ? s : 'https://' + s;
  let host;
  try { host = new URL(url).hostname; } catch { return ''; }
  if (!host || (!typed && host !== 'localhost' && !/[^.]\.[^.]/.test(host))) return '';
  return url.replace(/\s/g, '%20');
}

// Range zu <a href> machen. Bei nicht-collapsed Range: execCommand('createLink')
// (behält Inline-Formate, splittet Tags sauber). Bei Caret (collapsed): URL als
// Linktext einfügen. Caller hat Selection bereits auf range gesetzt + Editor
// fokussiert.
export function _applyLinkAtRange(range, url) {
  if (range.collapsed) {
    const a = document.createElement('a');
    a.href = url;
    a.textContent = url;
    range.insertNode(a);
    const after = document.createRange();
    after.setStartAfter(a);
    after.collapse(true);
    const sel = document.getSelection();
    if (sel) { sel.removeAllRanges(); sel.addRange(after); }
  } else {
    document.execCommand('createLink', false, url);
  }
}

// Eine Struktur- oder Toolbar-Aktion als eigener Undo-Schritt: den Vorher-
// Stand jetzt einfrieren (offene Tipp-Serie inklusive), den Nachher-Stand nach
// der synchronen DOM-Änderung (Microtask, nach dem laufenden Handler). Ohne den
// zweiten Push hinge der Nachher-Stand am Tipp-Debounce, und was gleich danach
// getippt wird, fiele mit der Aktion in einen Schritt. Im Fokusmodus nicht —
// dort hängt die Historie an dessen `input`-Pfad.
export function historyStep(app = window.__app) {
  if (!app || app.focusActive) return;
  app._historyPushNow?.();
  queueMicrotask(() => app._historyPushNow?.());
}

// Kollabierter Caret im Edit-Feld → seine Range, sonst null (keine Auswahl,
// kein Caret, Caret ausserhalb). Rahmen der Caret-Handler in keydown-*.js.
export function collapsedRangeIn(editEl) {
  const range = caretRangeIn(editEl);
  return range?.collapsed ? range : null;
}

// Zeile ohne Inhalt: nur Caret-Platzhalter bzw. Leerraum, kein Bild, keine
// Checkbox. (Für „darf ein Block an diese Stelle?" gilt das strengere
// `isEmptySlot` aus caret-panel.js.)
export const isBlankLine = (el) => !(el?.textContent || '').trim() && !el?.querySelector?.('img, input');

// Leerer Absatz mit Caret-Slot (`<p><br></p>`) — ohne `<br>` setzte Chromium
// das nächste Zeichen vor den kindlosen Absatz.
export function emptyParagraph(doc = document) {
  const p = doc.createElement('p');
  p.appendChild(doc.createElement('br'));
  return p;
}

// Caret ans Ende von `el` (hinter den letzten Knoten).
export function placeCaretAtEnd(el, sel = document.getSelection()) {
  if (!sel) return;
  const r = document.createRange();
  r.selectNodeContents(el);
  r.collapse(false);
  sel.removeAllRanges();
  sel.addRange(r);
}

// Nächstliegender Vorfahr ab `node` (Textknoten erlaubt), der `selector`
// matcht — begrenzt auf echte Nachfahren von `root`. `root` selbst zählt
// bewusst NICHT mit: sonst könnte der Editor-Container als Treffer durchgehen
// und die Aufrufer würden ihn wie einen Block behandeln. Basis der find*-Familie
// darunter; `closest` löst dabei auch Kind-Kombinatoren auf, sodass „li in einer
// Todo-Liste" bzw. „p in einem Gedicht" ein Selektor statt einer Handschleife ist.
export function findAncestor(node, root, selector) {
  const el = node && node.nodeType === 3 ? node.parentNode : node;
  const hit = el?.closest?.(selector);
  return hit && hit !== root && root?.contains(hit) ? hit : null;
}

// Nächstliegendes <a>-Element ab node aufwärts, innerhalb von root. null wenn
// node nicht in einem Link sitzt.
export function findAnchor(node, root) {
  return findAncestor(node, root, 'a');
}

// Merge- und Atom-Blöcke: SSoT im geteilten Grenzschutz (auch der Standalone-
// Focus-Editor der nativen Clients nutzt ihn), hier für die Toolbar re-exportiert.
export { MERGE_BLOCK_TAGS, ATOMIC_BLOCK_TAGS } from '../../shared/block-edge.js';

// Wrapper-Blöcke mit eigener Formatierung. Chromium bäckt beim Merge über deren
// Grenze die BERECHNETEN CSS-Werte des Quellblocks als Inline-`style` ein („um
// das Aussehen zu erhalten") — das verstösst gegen die Regel „Styles nur in
// public/css", brennt Light-Mode-Farben fest und wird mitgespeichert, weil
// `cleanPageHtml` `style`-Attribute nicht strippt. Darum bedient der Editor
// diese Grenzen selbst. `ul.todo` ist ausgenommen: dafür ist der spezifischere
// `_kbTodoDelete` zuständig (Checkbox als Struktur).
// Muss mit den Wrapper-erzeugenden Einträgen aus SLASH_ITEMS synchron bleiben —
// ein neuer Wrapper-Blocktyp im Slash-Menü, der hier fehlt, verliert lautlos
// seine Grenz-Behandlung. Gegated durch tests/unit/notebook-toolbar.test.mjs.
// `pre` steht vorsorglich drin, obwohl kein Slash-Item einen Code-Block
// erzeugt — er entsteht über Paste/Import. Ein Diagramm (`pre.mermaid`) ist
// ausgenommen: es ist im Editor `contenteditable="false"`, also nie
// Merge-Partner, sondern geschützter Nachbar wie die Tabelle
// (shared/block-edge.js#protectNeighbour).
export const BOUNDARY_WRAPPER_SEL = `blockquote, div.poem, ${MSG_THREAD_SEL}, pre:not(.${DIAGRAM_CLASS}), ul:not(.${TODO_LIST_CLASS}), ol`;

// Die Kind-Elemente eines Wrapper-Blocks in Dokumentordnung — jedes zählt,
// auch Listen, Checkbox-Listen, Abbildungen und Tabellen, damit ein Grenz-
// Handler den Wrapper nie für leer hält, solange etwas darin steht. `<pre>`
// trägt seinen Text direkt und ist damit sein eigenes einziges Kind —
// dadurch behandeln die Grenz-Handler es wie die übrigen Wrapper, ohne
// Sonderzweig.
export function wrapperKids(wrapper) {
  if (!wrapper) return [];
  if (wrapper.tagName === 'PRE') return [wrapper];
  return Array.from(wrapper.children);
}

// Randzeile eines Wrapper-Kinds in Leserichtung (`last`: die letzte, sonst die
// erste) — die Zeile, an die ein Merge über dieses Kind hinweg anhängt bzw. die
// er hereinzieht. Ein Text-Block ist seine eigene Zeile; eine Liste liefert
// ihre erste Zeile bzw. die tiefste letzte (`deepestLastLine`, ebenso eine
// Listenzeile als Kind der Liste selbst), eine Checkbox-
// Liste das `.todo-text` ihrer Randzeile. Alles andere (Abbildung, Tabelle,
// Verlauf, Gedicht, inneres Zitat) hat keine Zeile: null — der Aufrufer merged dann nicht hinüber.
export function kidEdgeLine(kid, last) {
  if (!kid) return null;
  if (kid.tagName === 'UL' || kid.tagName === 'OL') {
    const li = last ? kid.lastElementChild : kid.firstElementChild;
    if (li?.tagName !== 'LI') return null;
    if (kid.matches(TODO_LIST_SEL)) return li.querySelector(TODO_TEXT_SEL);
    return last ? deepestLastLine(li) : li;
  }
  if (kid.tagName === 'LI') return last ? deepestLastLine(kid) : kid;
  return /^(P|H[1-6]|PRE)$/.test(kid.tagName) ? kid : null;
}

// Nächstliegende `<figcaption>` ab `node` aufwärts, innerhalb von `root`.
// `figcaption` steht bewusst NICHT in CARET_BLOCK_SEL (sonst würde `findBlock` sie
// als Absatz-artigen Block behandeln und die Merge-Pfade würden greifen).
export function findFigcaption(node, root) {
  return findAncestor(node, root, 'figcaption');
}

// Liefert die umschliessende Zeile einer Checkbox-Liste, falls die
// Caret-Position darin liegt. Sonst null. Struktur-Selektor aus der
// Markup-SSoT `editor/shared/todo-html.js`.
export function findTodoLi(node, root) {
  return findAncestor(node, root, TODO_ITEM_SEL);
}

// Liefert das <p> innerhalb eines <div class="poem">, falls die Caret-Position
// in einem Gedicht liegt. Sonst null.
export function findPoemP(node, root) {
  return findAncestor(node, root, 'div.poem > p');
}

// Listen-Hüllen, aus denen ein neu erzeugter Block herauswandern muss.
const LIST_ESCAPE_TAGS = new Set(['UL', 'OL', 'LI']);

// Setzt `node` an die Stelle von `block` — und, wenn `block` in einer Liste
// sass, AUSSERHALB davon. Der Caret-Block ist in einer Liste das `<li>`
// (`CARET_BLOCK_SEL`); ein an dessen Stelle gesetzter Block landete damit als
// Kind der `<ul>`/`<ol>`. Das ist ungültiges Markup, es passiert `cleanPageHtml`
// unverändert, und Chromium hängt jeden per Enter erzeugten Folgeblock ebenfalls
// in die Liste — der Weg aus einer Liste heraus ist damit zu.
// Die Liste wird an der Stelle aufgetrennt: was danach kam, bleibt als zweite
// Liste hinter `node` stehen (bei `<ol>` mit fortgesetzter Nummerierung),
// verschachtelte Listen Ebene für Ebene, bis `node` Kind von `editEl` ist. Eine
// leer gewordene Hülle verschwindet. Andere Wrapper (`blockquote`, `div.poem`)
// bleiben unangetastet — dort ist ein Block IM Wrapper gewollt.
export function replaceBlockOutsideList(editEl, block, node) {
  block.parentNode.replaceChild(node, block);
  // Tiefe gedeckelt: eine Fehlform im DOM darf die Schleife nicht offen lassen.
  let guard = 16;
  while (guard-- > 0) {
    const parent = node.parentNode;
    if (!parent || parent === editEl || !editEl.contains(parent)) break;
    if (!LIST_ESCAPE_TAGS.has(parent.tagName)) break;
    const grand = parent.parentNode;
    if (!grand) break;
    const tail = parent.cloneNode(false);
    let sib = node.nextSibling;
    while (sib) {
      const next = sib.nextSibling;
      tail.appendChild(sib);
      sib = next;
    }
    grand.insertBefore(node, parent.nextSibling);
    if (tail.childNodes.length) {
      // Nummerierte Liste: der zweite Teil zählt weiter, statt bei 1 neu zu
      // beginnen. `start` ist 1, wenn das Attribut fehlt.
      if (parent.tagName === 'OL') {
        tail.setAttribute('start', String((parent.start || 1) + parent.querySelectorAll(':scope > li').length));
      }
      grand.insertBefore(tail, node.nextSibling);
    }
    if (!parent.childNodes.length) parent.remove();
  }
  return node;
}

// Leerer Absatz mit Caret-Slot (`<p><br></p>`) hinter `node`, falls dort kein
// Block mehr folgt. Ein nicht beschreibbarer Block am Dokumentende (Abbildung,
// Diagramm, Tabelle) liesse sonst keinen Ort, um darunter weiterzuschreiben.
export function ensureSlotAfter(node) {
  if (!node || node.nextElementSibling) return null;
  const p = emptyParagraph();
  node.insertAdjacentElement('afterend', p);
  return p;
}

// Fett/Kursiv ohne Inline-`style`: SSoT in shared/inline-format.js (auch der
// Fokusmodus bindet sie, shared/shortcuts.js) — hier für bubble.js re-exportiert.
export { applyInlineCommand } from '../../shared/inline-format.js';
