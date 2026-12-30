// Markierter Text einer Chat-Nachricht als Idee festhalten — EINE Instanz für alle
// fünf Chats (partials/chat-idee-selection.html, beim Boot geladen).
//
// Zweiter Eintrag «In Ablage kopieren»: dieselbe Stelle als Passage (docs/ablage.md).
//
// Ablauf: Text in einer Nachricht markieren → Menü «Als Idee festhalten» an der
// Markierung → Stelle im Buch wählen → POST /ideen über den gemeinsamen Schreibweg
// (book/idee-capture.js). Der Chat bleibt offen, die nächste Stelle kann folgen.
//
// Welcher Chat es ist, sagt der Verlauf selbst: `.chat-messages[data-chat-kind]`,
// die Nachricht `[data-msg-id]`. Eine neue Chat-Karte braucht nur das Attribut.

import { passageFromSelectionIn } from '../ablage/ablage-html.js';
import { stashPassage } from '../ablage/ablage-list.js';
import { plainToPassage } from '../ablage/ablage-transfer.js';
import { captureFindingAsIdee, textHash } from '../book/idee-capture.js';
import { LANE_BOOK } from '../book/ideen-shared.js';
import { buildLaneOrder, laneAnchorOptions } from '../book/ideen-board/model.js';
import { attachDismiss, detachDismiss } from '../cards/dismiss.js';
import { mountInTopLayer } from '../fullscreen.js';
import { pickerPopoverMethods, pickerPopoverState } from '../picker-popover.js';
import { computePopoverPos } from '../popover-anchor.js';

// `selectionchange` feuert je gezogenem Zeichen; gerechnet wird, wenn die
// Markierung steht.
const SETTLE_MS = 250;
// Schätzung für den ersten Positions-Pass, danach wird gemessen.
const MENU_W = 220;
const MENU_H = 72;

const elementOf = (node) => (node?.nodeType === 1 ? node : node?.parentElement) || null;
const squash = (s) => String(s || '').replace(/\s+/g, '');

/**
 * Markierung in genau EINER Chat-Nachricht → `{ text, kind, msgId, range, host }`,
 * sonst null. Ein Dreifachklick setzt das Ende in den Block NACH der Nachricht,
 * markiert davon aber nichts — zählt darum als Markierung in dieser Nachricht.
 */
export function chatSelection(sel) {
  if (!sel?.rangeCount || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  const host = elementOf(range.startContainer)?.closest('.chat-msg-text');
  const kind = host?.closest('.chat-messages')?.dataset.chatKind;
  if (!kind) return null;
  const text = sel.toString().trim();
  if (!text) return null;
  if (!host.contains(range.endContainer)) {
    const own = range.cloneRange();
    own.setEnd(host, host.childNodes.length);
    if (squash(own.toString()) !== squash(text)) return null;
  }
  return { text, kind, msgId: host.closest('[data-msg-id]')?.dataset.msgId || '', range, host };
}

/** Bahn-Schlüssel (`book:0`, `chapter:7`, `page:12`) → Anker einer Idee. */
export function anchorOfLane(key) {
  const m = /^(chapter|page):(\d+)$/.exec(key || '');
  if (!m) return {};
  return m[1] === 'page' ? { pageId: Number(m[2]) } : { chapterId: Number(m[2]) };
}

/**
 * Befund für `captureFindingAsIdee`. `sel:` in der Herkunft trennt markierte
 * Stellen von übernommenen Vorschlägen (`msg:<id>:<idx>`); dieselbe Stelle am
 * selben Ort gibt es nur einmal.
 */
export function selectionFinding({ kind, msgId, text }, laneKey) {
  return {
    kind: `chat_${kind}`,
    ref: `msg:${msgId}:sel:${laneKey}:${textHash(text)}`,
    text,
    ...anchorOfLane(laneKey),
  };
}

/** Vorauswahl: im Abschnitts-Chat der offene Abschnitt, sonst die letzte Wahl, sonst das Buch. */
export function presetLane({ kind, pageId, lastKey, options }) {
  const has = (key) => options.some(o => o.value === key);
  const pageKey = `page:${pageId}`;
  if (kind === 'page' && has(pageKey)) return pageKey;
  return lastKey && has(lastKey) ? lastKey : LANE_BOOK;
}

// Teil der Markierung, der im sichtbaren Verlauf liegt — eine lange Markierung
// reicht sonst weit unter den Bildschirmrand, und das Menü hinge dort.
function visibleRect(range, scroller) {
  const r = range.getBoundingClientRect();
  const s = scroller.getBoundingClientRect();
  const top = Math.max(r.top, s.top);
  const bottom = Math.min(r.bottom, s.bottom, window.innerHeight);
  return bottom <= top ? null : { top, bottom, left: r.left, right: r.right };
}

export function registerChatIdeeSelection() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('chatIdeeSelection', () => ({
    menuOpen: false,
    menuPos: { top: 0, left: 0 },
    picked: null,       // { text, kind, msgId } — gesetzt, solange die Stelle gewählt wird
    laneKey: LANE_BOOK,
    busy: false,
    ...pickerPopoverState(),
    _found: null, _last: { bookId: null, key: null }, _pressed: false, _timer: null,
    _menuDismiss: null, _listeners: null,

    init() {
      this._found = null;
      this._last = { bookId: null, key: null };
      this._pressed = false;
      this._timer = null;
      this._menuDismiss = null;
      this._listeners = new AbortController();
      const on = (type, fn) => document.addEventListener(type, fn, { capture: true, signal: this._listeners.signal });
      on('selectionchange', () => this._schedule());
      on('pointerdown', () => { this._pressed = true; });
      const release = () => { this._pressed = false; this._schedule(); };
      on('pointerup', release);
      on('pointercancel', release);
    },

    destroy() {
      clearTimeout(this._timer);
      this._listeners?.abort();
      this.closeMenu();
      this._releasePickerPopover();
    },

    _schedule() {
      clearTimeout(this._timer);
      this._timer = setTimeout(() => { if (!this._pressed) this._sync(); }, SETTLE_MS);
    },

    _sync() {
      const found = this.picked || !window.__app?.canEdit() ? null : chatSelection(window.getSelection());
      const rect = found && visibleRect(found.range, found.host.closest('.chat-messages'));
      if (!rect) { this.closeMenu(); return; }
      // Unveränderte Markierung: Menü nicht neu setzen, es bleibt nach Esc zu.
      if (this._found?.text === found.text && this._found.host === found.host) return;
      this._found = { text: found.text, kind: found.kind, msgId: found.msgId, host: found.host };
      const el = this.$refs.chatIdeeMenu;
      mountInTopLayer(el, found.host);
      this.menuPos = computePopoverPos(rect, MENU_W, MENU_H, { align: 'center' });
      this.menuOpen = true;
      this._menuDismiss ??= attachDismiss(() => this.closeMenu());
      this.$nextTick(() => {
        if (this.menuOpen) this.menuPos = computePopoverPos(rect, el.offsetWidth, el.offsetHeight, { align: 'center' });
      });
    },

    closeMenu() {
      this.menuOpen = false;
      this._found = null;
      detachDismiss(this, '_menuDismiss');
    },

    // Esc: weg, bis neu markiert wird.
    dismissMenu() {
      if (!this.menuOpen) return;
      const found = this._found;
      this.closeMenu();
      this._found = found;
    },

    laneOptions() {
      const t = window.__app.t.bind(window.__app);
      return [
        { value: LANE_BOOK, label: t('ideenBoard.laneBook') },
        ...laneAnchorOptions(buildLaneOrder(window.Alpine.store('nav').tree), t),
      ];
    },

    openPicker(ev) {
      const found = this._found;
      if (!found) return;
      const bookId = window.Alpine.store('nav').selectedBookId;
      this.laneKey = presetLane({
        kind: found.kind,
        pageId: window.__app.currentPage?.id,
        lastKey: this._last.bookId === bookId ? this._last.key : null,
        options: this.laneOptions(),
      });
      this.picked = { text: found.text, kind: found.kind, msgId: found.msgId };
      this._openPickerPopover(ev, 'chatIdeePicker', () => this.cancelPicker());
      this.closeMenu();
    },

    // Mit Auszeichnung aus dem Verlauf; die Markierung steht noch (mousedown.prevent).
    toStash() {
      const found = this._found;
      if (!found) return;
      const html = passageFromSelectionIn(found.host) ?? plainToPassage(found.text);
      this.closeMenu();
      return stashPassage(html);
    },

    cancelPicker() {
      this.picked = null;
      this._releasePickerPopover();
    },

    async save() {
      if (this.busy || !this.picked || !this.laneKey) return;
      this.busy = true;
      const { picked, laneKey } = this;
      const bookId = window.Alpine.store('nav').selectedBookId;
      try {
        const { ok } = await captureFindingAsIdee(selectionFinding(picked, laneKey));
        if (!ok) return;
        this._last = { bookId, key: laneKey };
        window.getSelection()?.removeAllRanges();
        // Inzwischen neu geöffnet (andere Markierung): die bleibt stehen.
        if (this.picked === picked) this.cancelPicker();
      } finally {
        this.busy = false;
      }
    },

    ...pickerPopoverMethods,
  }));
}
