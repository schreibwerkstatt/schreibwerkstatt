'use strict';
// Schwebender „Kommentieren"-Button an der Textselektion + Composer-Overlay
// (verankerte UND allgemeine Anmerkungen). Standalone-Widget im share-reader/-
// Muster (dom/identity/menu/theme/toc/diff/layout).
//
// Verankerung: charOffset (share-anchor.js, SSoT mit der Owner-Karte) bestimmt
// Start/Ende des markierten Quotes innerhalb des data-bid-Blocks.

import { charOffset } from '../share-anchor.js';
import { el, makeModal, submitOnModEnter } from './dom.js';
import { errorText } from './api.js';
import { createDraftStore } from './drafts.js';

// Längste markierte Stelle, an der ein Änderungsvorschlag geht (Server:
// BODY_MAX, sonst 400 SUGGESTION_ANCHOR_TOO_LONG). Kommentieren geht immer.
export const SUGGESTION_QUOTE_MAX = 4000;

// deps:
//   t            → i18n-Lookup
//   article      → das Artikel-Element (#share-article)
//   postComment  → (payload) => Promise (POST /comment)
//   onPosted     → () => Promise (Threads neu laden)
//   savedName    → () => string|undefined (globaler Identitäts-Name)
//   ensureIdentity → () => Promise<boolean> (fragt vor dem ersten Beitrag nach
//                  dem Namen; false = Leser hat abgebrochen)
//   token        → Link-Token (Entwürfe je Link in sessionStorage)
//   review       → true: Review-Link — an einer markierten Stelle kann der
//                  Leser statt eines Kommentars eine Aenderung vorschlagen
//                  (Ersatztext + optionale Begruendung, docs/share-link.md)
export function setupComposer({ t, article, postComment, onPosted, savedName, ensureIdentity, token = '', review = false }) {
  // {bid, start, end, quote} aus der aktuellen Selektion oder null.
  function anchorFromSelection() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    const node = range.startContainer;
    const elt = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    const block = elt && elt.closest ? elt.closest('[data-bid]') : null;
    if (!block || !article.contains(block)) return null;
    const start = charOffset(block, range.startContainer, range.startOffset);
    const blockLen = block.textContent.length;
    // Reicht die Markierung über den Block hinaus, wird nur der Teil im ersten
    // Block verankert — der Composer sagt das dem Leser (truncated). Ausnahme:
    // zwischen Blockende und Auswahlende steht kein Text (Dreifachklick in
    // Chrome legt das Ende auf den Anfang des Folgeblocks) — dann ist nichts
    // abgeschnitten.
    let truncated = !block.contains(range.endContainer);
    if (truncated) {
      try {
        const tail = document.createRange();
        tail.setStartAfter(block);
        tail.setEnd(range.endContainer, range.endOffset);
        if (!tail.toString().trim()) truncated = false;
      } catch { /* Ende vor dem Block: bleibt truncated */ }
    }
    let end = block.contains(range.endContainer)
      ? charOffset(block, range.endContainer, range.endOffset)
      : blockLen;
    if (end > blockLen) end = blockLen;
    if (end <= start) return null;
    const quote = block.textContent.slice(start, end);
    if (!quote.trim()) return null;
    return { bid: block.getAttribute('data-bid'), start, end, quote, truncated };
  }

  const selBtn = el('button', 'share-sel-btn', t('anchor_cta'));
  selBtn.type = 'button';
  selBtn.hidden = true;
  document.body.appendChild(selBtn);
  let pendingAnchor = null;

  // Touch: die native Auswahl-Leiste (Kopieren, Nachschlagen …) liegt über der
  // Markierung und verdeckte den Knopf dort — er sitzt darum darunter.
  const coarse = () => !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  const SEL_BTN_GAP = 42;
  const SEL_BTN_GAP_TOUCH = 14;

  function positionSelButton() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) { selBtn.hidden = true; return; }
    const a = anchorFromSelection();
    if (!a) { selBtn.hidden = true; return; }
    pendingAnchor = a;
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    const top = coarse() ? rect.bottom + SEL_BTN_GAP_TOUCH : rect.top - SEL_BTN_GAP;
    selBtn.style.top = (window.scrollY + top) + 'px';
    selBtn.style.left = (window.scrollX + rect.left + rect.width / 2) + 'px';
    selBtn.hidden = false;
  }
  document.addEventListener('selectionchange', () => {
    // Nur reagieren, wenn die Selektion im Artikel liegt.
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) { selBtn.hidden = true; return; }
    const node = sel.anchorNode;
    if (!node || !article.contains(node.nodeType === 1 ? node : node.parentNode)) { selBtn.hidden = true; return; }
    positionSelButton();
  });
  selBtn.addEventListener('mousedown', (e) => e.preventDefault()); // Selektion nicht verlieren
  const openFromSelection = () => {
    if (pendingAnchor) openComposer(pendingAnchor);
    selBtn.hidden = true;
  };
  // Touch/Stift: schon beim Aufsetzen öffnen. Ein Tipp hebt die Auswahl sonst
  // vor dem `click` auf, `selectionchange` versteckt den Knopf und der Klick
  // landet ins Leere.
  selBtn.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    e.preventDefault();
    openFromSelection();
  });
  selBtn.addEventListener('click', openFromSelection);

  let release = null;
  // Entwürfe: Esc, Abbrechen oder Klick daneben verwerfen den getippten Text
  // nicht — derselbe Anker (bzw. die allgemeine Anmerkung) bekommt ihn beim
  // nächsten Öffnen zurück, auch nach einem Reload im selben Tab. Ein Entwurf
  // je Anker (draftKey → { text, sugg }); erfolgreiches Senden löscht ihn.
  const drafts = createDraftStore(token, 'composer');
  let current = null;   // { key, ta, sugg, quote } des offenen Composers
  const draftKey = (anchor) => (anchor ? `${anchor.bid}:${anchor.start}:${anchor.end}` : 'general');
  function openComposer(anchor) {
    closeComposer();
    const key = draftKey(anchor);
    const draft = drafts.get(key) || null;
    const overlay = el('div', 'share-composer');
    overlay.id = 'share-composer';
    const card = el('div', 'share-composer__card');
    const title = el('h3', 'share-composer__title', anchor ? t('composer_title') : t('composer_general_title'));
    card.appendChild(title);
    if (anchor) {
      // Ohne literale Anführungszeichen — der Akzentbalken markiert das Zitat
      // (gleiche Optik wie das Quote-Snippet der Karte, sprachneutral).
      card.appendChild(el('blockquote', 'share-composer__quote', anchor.quote));
      if (anchor.truncated) card.appendChild(el('p', 'share-composer__hint', t('anchor_truncated')));
    }
    // Review-Link: Umschalter Kommentar | Aenderung vorschlagen (nur verankert).
    // Zwei Umschalt-Knöpfe (aria-pressed) in einer Gruppe: jeder ist per Tab
    // erreichbar und mit Enter/Leertaste bedienbar, ohne Radio-Pfeiltasten.
    let suggest = false;
    let sugg = null;
    let setMode = null;
    if (review && anchor) {
      const seg = el('div', 'share-composer__modes');
      seg.setAttribute('role', 'group');
      seg.setAttribute('aria-label', t('suggestion_mode_label'));
      const mk = (label, on) => {
        const b = el('button', 'share-composer__mode', label);
        b.type = 'button';
        b.addEventListener('click', () => setMode(on));
        seg.appendChild(b);
        return b;
      };
      const bComment = mk(t('suggestion_mode_comment'), false);
      const bSuggest = mk(t('suggestion_mode_suggest'), true);
      // Zu lange Stelle: Vorschlag gesperrt, der Grund steht darunter.
      const tooLong = anchor.quote.length > SUGGESTION_QUOTE_MAX;
      sugg = el('textarea', 'share-composer__body share-composer__suggestion');
      sugg.rows = 3;
      sugg.maxLength = 4000;
      sugg.value = draft && draft.sugg != null ? draft.sugg : anchor.quote;
      sugg.setAttribute('aria-label', t('suggestion_text_label'));
      sugg.hidden = true;
      setMode = (on) => {
        suggest = on;
        bComment.setAttribute('aria-pressed', on ? 'false' : 'true');
        bSuggest.setAttribute('aria-pressed', on ? 'true' : 'false');
        bComment.classList.toggle('share-composer__mode--on', !on);
        bSuggest.classList.toggle('share-composer__mode--on', on);
        sugg.hidden = !on;
        ta.placeholder = on ? t('suggestion_reason_placeholder') : t('comment_form_body');
        if (on) setTimeout(() => sugg.focus(), 0);
      };
      card.appendChild(seg);
      if (tooLong) {
        bSuggest.disabled = true;
        const why = el('p', 'share-composer__hint', t('suggestion_quote_too_long'));
        why.id = 'share-composer-sugg-why';
        bSuggest.setAttribute('aria-describedby', why.id);
        card.appendChild(why);
      }
      card.appendChild(sugg);
    }
    const ta = el('textarea', 'share-composer__body');
    ta.rows = 4;
    ta.maxLength = 4000;
    ta.placeholder = t('comment_form_body');
    ta.setAttribute('aria-label', t('comment_form_body'));
    if (draft) ta.value = draft.text || '';
    current = { key, ta, sugg, quote: anchor ? anchor.quote : '' };
    if (sugg) setMode(false);
    // Entwurf schon beim Tippen sichern (Reload, geschlossener Tab-Inhalt).
    const remember = () => keepDraft(current);
    ta.addEventListener('input', remember);
    if (sugg) sugg.addEventListener('input', remember);
    const actions = el('div', 'share-composer__actions');
    const submit = el('button', 'share-composer__submit', t('send'));
    submit.type = 'button';
    const cancel = el('button', 'share-composer__cancel', t('cancel'));
    cancel.type = 'button';
    const status = el('span', 'share-comments__status');
    status.setAttribute('role', 'status');
    actions.appendChild(submit);
    actions.appendChild(cancel);
    actions.appendChild(status);
    card.appendChild(ta);
    card.appendChild(actions);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    release = makeModal(overlay, card, title);
    setTimeout(() => ta.focus(), 30);

    cancel.addEventListener('click', closeComposer);
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) closeComposer(); });
    submitOnModEnter(ta, () => submit.click());
    if (sugg) submitOnModEnter(sugg, () => submit.click());
    submit.addEventListener('click', async () => {
      const body = (ta.value || '').trim();
      const suggestion = suggest && sugg ? (sugg.value || '').trim() : '';
      if (suggest && (!suggestion || suggestion === anchor.quote.trim())) { status.textContent = t('suggestion_unchanged'); return; }
      if (!body && !suggestion) { status.textContent = t('form_empty'); return; }
      submit.disabled = true;
      if (ensureIdentity && !(await ensureIdentity())) { submit.disabled = false; ta.focus(); return; }
      // Name kommt global aus dem Identitäts-Chip (oben rechts) — kein Feld hier.
      const payload = { body, reader_name: savedName() };
      if (suggestion) payload.suggestion = suggestion;
      if (anchor) { payload.anchor_bid = anchor.bid; payload.anchor_quote = anchor.quote; payload.anchor_start = anchor.start; payload.anchor_end = anchor.end; }
      try {
        await postComment(payload);
        drafts.delete(key);
        current = null;
        closeComposer();
        await onPosted();
        // Bewusst KEIN Scroll auf den neuen Kommentar — der Leser bleibt an der
        // markierten Stelle stehen.
      } catch (e) {
        status.textContent = errorText(e, t);
        submit.disabled = false;
      }
    });
  }
  // Stand des offenen Composers als Entwurf seines Ankers (leer → löschen).
  function keepDraft(cur) {
    if (!cur) return;
    const text = cur.ta.value || '';
    // Ein getippter Vorschlag (Ersatztext ≠ markierte Stelle) zählt als Entwurf.
    const sugg = cur.sugg && cur.sugg.value !== cur.quote ? cur.sugg.value : null;
    if (text.trim() || sugg != null) drafts.set(cur.key, { text, sugg });
    else drafts.delete(cur.key);
  }
  function closeComposer() {
    if (current) {
      keepDraft(current);
      current = null;
    }
    const ex = document.getElementById('share-composer');
    if (ex) ex.remove();
    if (release) { release(); release = null; }
  }

  // Leser interagiert gerade (Composer offen oder Text markiert) → Live-Poll pausieren.
  function isBusy() {
    return !!document.getElementById('share-composer') || !selBtn.hidden;
  }

  return { closeComposer, isBusy };
}
