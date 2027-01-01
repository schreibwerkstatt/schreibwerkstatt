// Merkt je Abschnitt, wie seine Ansicht beim Verlassen stand: Leiste neben dem
// Notebook-Editor (welche, mit Reiter/Gespräch/Scroll) und Textstelle. Zurück/
// Vorwärts und Neuladen stellen das wieder her (`selectPage({ restoreView })`,
// app-view/page.js); ein Klick im Baum ist ein neuer Einstieg und tut es nicht.
//
// Lebt im sessionStorage: gilt für diesen Tab und übersteht ein Neuladen.
//
// Was in der Leiste zu merken ist, weiss nur ihre Karte. Sie meldet sich mit
// `registerAsideMemory(slot, { read, restore })` an und holt den gemerkten Stand
// in ihrem onShow über `takeAsideRestore(slot)` ab. Sieht sie kein Einblenden
// (die Leiste blieb über den Wechsel hinweg dieselbe), ruft `flushAsideRestore`
// ihr `restore`.

const KEY = 'page_view_memory';
const MAX_PAGES = 100;
const ASIDE_SLOTS = ['chat', 'ideen', 'reference', 'ablage', 'kontinuitaet', 'peek'];

/** Partial einer Leiste. Gleichnamig bis auf zwei. */
export const asidePartial = (slot) => ({ kontinuitaet: 'kontinuitaet-aside', peek: 'section-peek' }[slot] || slot);

const SCROLL_RETRY_MS = 60;
const SCROLL_LIMIT_MS = 3000;

const _cards = new Map();
let _pending = null; // { slot, pageId, detail }

function _readAll() {
  try {
    const list = JSON.parse(sessionStorage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list.filter(Array.isArray) : [];
  } catch { return []; }
}

/** Karte einer Leiste anmelden; Rückgabe meldet sie wieder ab. */
export function registerAsideMemory(slot, card) {
  _cards.set(slot, card);
  return () => { if (_cards.get(slot) === card) _cards.delete(slot); };
}

// ── Textstelle ──────────────────────────────────────────────────────────────
// Als Block statt in Pixeln: gelesen wird auch im Bearbeitungsmodus, zurück geht
// es immer in die Leseansicht.

const READ_VIEW = '#editor-card .page-view-wrap > .page-content-view';
const EDIT_VIEW = '#editor-card .page-content-view--editing';

export function readTextAnchor(view) {
  if (!view) return null;
  const box = view.getBoundingClientRect();
  if (!box.height) return null;
  const top = Math.max(box.top, 0);
  // Ganz oben ist der Ausgangsstand, kein Merkposten.
  if (view.scrollTop < 2 && box.top >= 0) return null;
  const blocks = [...view.children];
  const index = blocks.findIndex(b => b.getBoundingClientRect().bottom > top + 1);
  if (index < 0) return null;
  return {
    bid: blocks[index].getAttribute('data-bid') || null,
    index,
    offset: Math.round(top - blocks[index].getBoundingClientRect().top),
  };
}

function _anchorTop(view, anchor) {
  const block = (anchor.bid && [...view.children].find(b => b.getAttribute('data-bid') === anchor.bid))
    || view.children[anchor.index];
  if (!block) return null;
  return view.scrollTop + block.getBoundingClientRect().top - view.getBoundingClientRect().top + (anchor.offset || 0);
}

/** Scrollt `el()` auf `top(el)`, sobald der Inhalt dafür lang genug ist. Endet am
 *  Ziel, nach SCROLL_LIMIT_MS, wenn `valid()` kippt oder der User selbst etwas tut.
 *  `holdMs`: so lange am Ziel festhalten (ein noch laufendes Tasten-Scrollen läuft sonst darüber hinweg). */
export function settleScroll({ el, top, valid = () => true, holdMs = 0 }) {
  const abort = new AbortController();
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    window.addEventListener(type, () => abort.abort(), { capture: true, passive: true, signal: abort.signal });
  }
  const until = Date.now() + SCROLL_LIMIT_MS;
  const holdUntil = Date.now() + holdMs;
  const step = () => {
    if (abort.signal.aborted) return;
    if (!valid() || Date.now() > until) { abort.abort(); return; }
    const node = el();
    const target = node ? top(node) : null;
    if (target != null) {
      node.scrollTop = target;
      const now = top(node);
      if (now != null && Math.abs(node.scrollTop - now) < 2 && Date.now() >= holdUntil) { abort.abort(); return; }
    }
    setTimeout(step, SCROLL_RETRY_MS);
  };
  step();
}

// ── Merken ──────────────────────────────────────────────────────────────────

/** Vor dem Abräumen des Abschnitts rufen (`resetPage`, `pagehide`). */
export function rememberPageView(root) {
  const id = root.currentPage?.id;
  // Ohne geladenen Text steht die Ansicht noch nicht: ein überholter Sprung
  // überschriebe sonst den guten Stand mit einem halben.
  if (id == null || !root.showEditorCard || root.originalHtml == null) return;
  const slot = ASIDE_SLOTS.includes(root.asideSlot) ? root.asideSlot : null;
  try {
    const memo = {
      slot,
      detail: (slot && _cards.get(slot)?.read?.()) || null,
      text: readTextAnchor(document.querySelector(root.editMode ? EDIT_VIEW : READ_VIEW)),
    };
    const rest = _readAll().filter(([key]) => key !== String(id));
    sessionStorage.setItem(KEY, JSON.stringify([[String(id), memo], ...rest].slice(0, MAX_PAGES)));
  } catch (e) {
    // Speicher voll oder gesperrt, DOM im Umbau: Komfort, der Wechsel läuft weiter.
    console.warn('[page-view-memory]', e);
  }
}

/** Gemerkter Stand eines Abschnitts oder null. */
export function recallPageView(pageId) {
  const memo = _readAll().find(([key]) => key === String(pageId))?.[1];
  if (!memo || typeof memo !== 'object') return null;
  return { ...memo, slot: ASIDE_SLOTS.includes(memo.slot) ? memo.slot : null };
}

// ── Wiederherstellen ────────────────────────────────────────────────────────

/** Stand einer offenen Leiste, wie `offerAsideRestore` ihn zurücknimmt. */
export const readAside = (slot) => ({ slot, detail: _cards.get(slot)?.read?.() || null });

/** Bereitlegen, bevor die Leiste erscheint. Ohne `memo` wird Altes verworfen. */
export function offerAsideRestore(pageId, memo) {
  _pending = memo?.slot ? { slot: memo.slot, pageId: String(pageId), detail: memo.detail || {} } : null;
}

/** Von der Karte beim Einblenden: ihr Stand, oder null = gewöhnlich geöffnet. */
export function takeAsideRestore(slot) {
  if (_pending?.slot !== slot || _pending.pageId !== String(window.__app?.currentPage?.id)) return null;
  const { detail } = _pending;
  _pending = null;
  return detail;
}

/** Nach dem Einblenden: was keine Karte abgeholt hat, zustellen oder verwerfen. */
export function flushAsideRestore() {
  const slot = _pending?.slot;
  const detail = slot && takeAsideRestore(slot);
  _pending = null;
  if (detail) _cards.get(slot)?.restore?.(detail);
}

/** Textstelle in der Leseansicht wieder anfahren. */
export function restoreTextAnchor(root, pageId, anchor) {
  if (!anchor) return;
  settleScroll({
    el: () => document.querySelector(READ_VIEW),
    top: (view) => _anchorTop(view, anchor),
    valid: () => root.currentPage?.id === pageId && !root.editMode && !root.focusActive,
  });
}
