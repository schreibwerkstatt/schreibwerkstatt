// Notebook-Editor: Struktur-Operationen an Aufzählungen (`ul`/`ol`, nicht die
// Checkbox-Liste) — einrücken, ausrücken, eine Zeile teilen, gleichartige
// Nachbarlisten zusammenführen. Framework-frei und ohne Toolbar-`this`:
// Konsumenten sind toolbar/keydown-list.js (Tab, Shift+Tab, Enter, Backspace)
// und toolbar/slash.js. Nicht in shared/: Focus-Editor und Bucheditor lassen
// Listen beim Browser-Default.
//
// Grundform: eine Zeile ist ein `<li>`, ihre Unterlisten stehen als Kinder IN
// ihr (`<li>A<ul><li>A1</li></ul></li>`), nie als Geschwister in der Liste.

import { isListEl, directLists } from './line-merge.js';
import { dropEmptyInline } from './split-html.js';
import { TODO_LIST_SEL } from '../shared/todo-html.js';

// Aufzählungszeile (kein Checkbox-Punkt): `<li>` direkt in `ul`/`ol` ausser
// `ul.todo`.
export function isPlainListLine(el) {
  return el?.tagName === 'LI' && isListEl(el.parentNode) && !el.parentNode.matches(TODO_LIST_SEL);
}

// Hat `li` einen Elternpunkt (steht es in einer Unterliste)?
export function parentListLine(li) {
  const up = li?.parentNode?.parentNode;
  return up?.tagName === 'LI' ? up : null;
}

// Neue Unterliste derselben Art wie `like` (ohne `start`, ohne Block-ID).
function newListLike(like) {
  return document.createElement(like.localName);
}

// Tab: `li` wandert ans Ende der letzten Unterliste des Punkts davor (fehlt
// sie, entsteht eine derselben Art). Der eigene Teilbaum wandert mit. Ohne
// Punkt davor (erste Zeile) false.
export function indentListLine(li) {
  const prev = li.previousElementSibling;
  if (prev?.tagName !== 'LI') return false;
  let sub = directLists(prev).at(-1);
  if (!sub) {
    sub = newListLike(li.parentNode);
    prev.appendChild(sub);
  }
  sub.appendChild(li);
  return true;
}

// Shift+Tab: `li` steht danach direkt hinter seinem Elternpunkt. Die Zeilen,
// die ihm in seiner Liste folgten, werden seine Unterliste (Leserichtung
// bleibt). Eine leer gewordene Liste verschwindet. Auf oberster Ebene false.
export function outdentListLine(li) {
  const list = li.parentNode;
  const parentLi = parentListLine(li);
  if (!parentLi) return false;
  const rest = [];
  for (let n = li.nextSibling; n; n = n.nextSibling) rest.push(n);
  if (rest.some((n) => n.nodeType === 1)) {
    let sub = directLists(li).at(-1);
    if (!sub || sub.tagName !== list.tagName) {
      sub = newListLike(list);
      li.appendChild(sub);
    }
    rest.forEach((n) => sub.appendChild(n));
  }
  parentLi.parentNode.insertBefore(li, parentLi.nextSibling);
  if (!list.children.length && !(list.textContent || '').trim()) list.remove();
  return true;
}

// Range über den eigenen Inhalt einer Zeile (bis vor die erste Unterliste).
export function ownContentRange(li) {
  const r = document.createRange();
  r.selectNodeContents(li);
  const sub = directLists(li)[0];
  if (sub) r.setEndBefore(sub);
  return r;
}

// Hat die Zeile eigenen Inhalt (Text, Bild, Chip) — Unterlisten zählen nicht?
export function lineIsBlank(li) {
  const frag = ownContentRange(li).cloneContents();
  return !(frag.textContent || '').trim() && !frag.querySelector?.('img, [contenteditable="false"]');
}

// Caret-Slot einer leer gewordenen Zeile: ein `<br>` vor einer etwaigen
// Unterliste, sonst setzte Chromium den Caret in die Unterliste.
function ensureLineSlot(li) {
  if (!lineIsBlank(li)) return;
  const sub = directLists(li)[0];
  for (const n of Array.from(li.childNodes)) {
    if (n === sub) break;
    if (!isListEl(n)) n.remove();
  }
  li.insertBefore(document.createElement('br'), directLists(li)[0] || null);
}

// Enter mitten in einer Zeile oder an ihrem Ende: der Inhalt ab `range` wandert
// in eine neue Zeile. Hat `li` Unterlisten, bleiben sie beim oberen Teil und
// die neue Zeile wird die erste der ersten Unterliste — so bleibt die
// Leserichtung (A, neu, A1), und die Unterliste hängt nie unter einer leeren
// Zeile. Liefert die neue Zeile.
export function splitListLine(li, range) {
  const tail = ownContentRange(li);
  tail.setStart(range.startContainer, range.startOffset);
  const frag = tail.extractContents();
  const out = document.createElement('li');
  out.appendChild(frag);
  dropEmptyInline(li);
  dropEmptyInline(out);
  if (!(out.textContent || '').trim() && !out.querySelector('img, [contenteditable="false"]')) {
    out.replaceChildren(document.createElement('br'));
  } else if (out.lastChild?.nodeName === 'BR' && out.lastChild.previousSibling) {
    // Das Platzhalter-`<br>` am Zeilenende reist sonst als sichtbare Leerzeile mit.
    out.lastChild.remove();
  }
  ensureLineSlot(li);
  const sub = directLists(li)[0];
  if (sub) sub.insertBefore(out, sub.firstChild);
  else li.parentNode.insertBefore(out, li.nextSibling);
  return out;
}

// Gleichartig: dasselbe Tag und dieselbe Klasse (Checkbox-Liste nur zu
// Checkbox-Liste).
function sameKind(a, b) {
  return isListEl(a) && isListEl(b) && a.tagName === b.tagName
    && (a.getAttribute('class') || '') === (b.getAttribute('class') || '');
}

// `list` mit einer direkt angrenzenden gleichartigen Liste davor und danach
// zusammenführen (Slash-Umwandlung neben einer Liste) — sonst stünden zwei
// Listen mit Abstand dazwischen, im Export getrennt, und eine `<ol>` zählte
// wieder ab 1. Liefert die verbleibende Liste.
export function mergeAdjacentLists(list) {
  let keep = list;
  const prev = list.previousElementSibling;
  if (sameKind(prev, list)) {
    while (list.firstChild) prev.appendChild(list.firstChild);
    list.remove();
    keep = prev;
  }
  const next = keep.nextElementSibling;
  if (sameKind(keep, next)) {
    while (next.firstChild) keep.appendChild(next.firstChild);
    next.remove();
  }
  return keep;
}
