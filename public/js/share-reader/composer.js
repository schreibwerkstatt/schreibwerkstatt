'use strict';
// Schwebende Knöpfe an der Textselektion (Kommentieren, am Review-Link dazu
// „Änderung vorschlagen") + Composer-Overlay
// (verankerte Anmerkungen; die allgemeinen haben ihre Form am Seitenende,
// general-form.js). Standalone-Widget im share-reader/-Muster.
//
// Verankerung: charOffset (share-anchor.js, SSoT mit der Owner-Karte) bestimmt
// Start/Ende des markierten Quotes innerhalb des data-bid-Blocks.

import { charOffset } from '../share-anchor.js';
import { el, makeModal, submitOnModEnter } from './dom.js';
import { errorText, suggestionPayload } from './api.js';
import { createSuggestionField } from './suggestion-field.js';
import { createDraftStore } from './drafts.js';
import { headerHeight } from './header-offset.js';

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
//   token        → Link-Token (Entwürfe je Link, drafts.js)
//   review       → true: Review-Link — an einer markierten Stelle kann der
//                  Leser statt eines Kommentars eine Aenderung vorschlagen
//                  (Ersatztext + optionale Begruendung, docs/share-link.md)
//                  und «Bis hier geprüft» setzen
//   onMark       → (block) letzter markierter Block (nur Review-Link)
//   onDraftsChange → () nach dem Schliessen des Composers
export function setupComposer({ t, article, postComment, onPosted, savedName, ensureIdentity, token = '', review = false, onMark = null, onDraftsChange = null }) {
  // Erster Block mit wirklich markiertem Text: eine Auswahl, die am Ende des
  // Vorabsatzes oder in einer Überschrift ohne data-bid beginnt, meint den
  // Absatz danach. `skipped` = davor liegt markierter Text ohne Block.
  function firstSelectedBlock(range) {
    const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT, null);
    walker.currentNode = article.contains(range.startContainer) ? range.startContainer : article;
    let skipped = false;
    let n = walker.currentNode.nodeType === Node.TEXT_NODE ? walker.currentNode : walker.nextNode();
    for (; n; n = walker.nextNode()) {
      if (range.comparePoint(n, 0) > 0) break;
      if (!range.intersectsNode(n)) continue;
      const from = n === range.startContainer ? range.startOffset : 0;
      const to = n === range.endContainer ? range.endOffset : n.nodeValue.length;
      if (!n.nodeValue.slice(from, to).trim()) continue;
      const block = n.parentElement.closest('[data-bid]');
      if (block && article.contains(block)) return { block, skipped };
      skipped = true;
    }
    return null;
  }

  // {bid, start, end, quote, truncated} aus der aktuellen Selektion oder null.
  function anchorFromSelection() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    const found = firstSelectedBlock(range);
    if (!found) return null;
    const { block } = found;
    const start = block.contains(range.startContainer)
      ? charOffset(block, range.startContainer, range.startOffset)
      : 0;
    const blockLen = block.textContent.length;
    // Reicht die Markierung über den Block hinaus, wird nur der Teil in diesem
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
    return { bid: block.getAttribute('data-bid'), start, end, quote, truncated: truncated || found.skipped };
  }

  // Letzter Block mit wirklich markiertem Text («bis hier» meint das Ende).
  function lastSelectedBlock() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    const blocks = [...article.querySelectorAll('[data-bid]')].filter(b => range.intersectsNode(b));
    for (const block of blocks.reverse()) {
      const part = document.createRange();
      part.selectNodeContents(block);
      if (block.contains(range.startContainer)) part.setStart(range.startContainer, range.startOffset);
      if (block.contains(range.endContainer)) part.setEnd(range.endContainer, range.endOffset);
      if (part.toString().trim()) return block;
    }
    return null;
  }

  // Leiste mit einem Knopf je Beitragsart; positioniert und versteckt wird sie als Ganzes.
  const selBtn = el('div', 'share-sel');
  selBtn.hidden = true;
  const selButton = (cls, label, run) => {
    const b = el('button', cls, label);
    b.type = 'button';
    // Touch/Stift: schon beim Aufsetzen öffnen. Ein Tipp hebt die Auswahl sonst
    // vor dem `click` auf, `selectionchange` versteckt den Knopf und der Klick
    // landet ins Leere.
    b.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      e.preventDefault();
      run();
    });
    b.addEventListener('click', run);
    selBtn.appendChild(b);
    return b;
  };
  selButton('share-sel-btn', t('anchor_cta'), () => openFromSelection(false));
  const selSuggest = review ? selButton('share-sel-suggest', t('suggestion_mode_suggest'), () => openFromSelection(true)) : null;
  if (review && onMark) selButton('share-sel-mark', t('mark_cta'), markFromSelection);
  document.body.appendChild(selBtn);
  let pendingAnchor = null;

  // Touch: die native Auswahl-Leiste (Kopieren, Nachschlagen …) liegt über der
  // Markierung und verdeckte den Knopf dort — er sitzt darum darunter.
  const coarse = () => !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  const SEL_BTN_GAP = 42;
  const SEL_BTN_GAP_TOUCH = 14;
  const SEL_BTN_EDGE = 8;

  function positionSelButton() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) { selBtn.hidden = true; return; }
    const a = anchorFromSelection();
    if (!a) { selBtn.hidden = true; return; }
    pendingAnchor = a;
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    if (selSuggest) selSuggest.hidden = a.quote.length > SUGGESTION_QUOTE_MAX;
    selBtn.hidden = false;
    let top = coarse() ? rect.bottom + SEL_BTN_GAP_TOUCH : rect.top - SEL_BTN_GAP;
    let center = rect.left + rect.width / 2;
    // Solange ein Teil der Auswahl zu sehen ist, bleibt der Knopf im Fenster:
    // bei einer langen Markierung läge ihr Rand (und er) sonst weit ausserhalb.
    const minTop = headerHeight() + SEL_BTN_EDGE;
    const viewH = window.innerHeight;
    if (rect.bottom > minTop && rect.top < viewH) {
      top = Math.max(minTop, Math.min(top, viewH - selBtn.offsetHeight - SEL_BTN_EDGE));
    }
    const half = selBtn.offsetWidth / 2 + SEL_BTN_EDGE;
    center = Math.max(half, Math.min(center, document.documentElement.clientWidth - half));
    selBtn.style.top = (window.scrollY + top) + 'px';
    selBtn.style.left = (window.scrollX + center) + 'px';
  }
  let posRaf = null;
  window.addEventListener('scroll', () => {
    if (selBtn.hidden || posRaf != null) return;
    posRaf = requestAnimationFrame(() => { posRaf = null; if (!selBtn.hidden) positionSelButton(); });
  }, { passive: true });
  document.addEventListener('selectionchange', () => {
    // Nur reagieren, wenn die Selektion im Artikel liegt.
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) { selBtn.hidden = true; return; }
    const node = sel.anchorNode;
    if (!node || !article.contains(node.nodeType === 1 ? node : node.parentNode)) { selBtn.hidden = true; return; }
    positionSelButton();
  });
  selBtn.addEventListener('mousedown', (e) => e.preventDefault()); // Selektion nicht verlieren
  function openFromSelection(suggest) {
    if (pendingAnchor) openComposer(pendingAnchor, { suggest });
    selBtn.hidden = true;
  }

  function markFromSelection() {
    const block = selBtn.hidden ? null : lastSelectedBlock();
    if (!block) return;
    selBtn.hidden = true;
    window.getSelection()?.removeAllRanges();
    onMark(block);
  }

  let release = null;
  // Entwürfe: Esc, Abbrechen oder Klick daneben verwerfen den getippten Text
  // nicht — derselbe Anker bekommt ihn beim nächsten Öffnen zurück, auch nach
  // einem Reload (am Review-Link auch nach dem Schliessen des Tabs). Ein Entwurf je Anker (draftKey → { text, sugg,
  // suggest }, suggest = Modus «Änderung vorschlagen», am Review-Link dazu der `anchor`, um ihn
  // ohne erneutes Markieren wieder zu öffnen); Senden löscht ihn.
  const drafts = createDraftStore(token, 'composer', { keep: review });
  let current = null;   // { key, ta, sugg, quote, suggest() } des offenen Composers
  // Beitrag unterwegs: Esc, Klick daneben und Abbrechen warten auf die Antwort.
  // Ein geschlossenes Fenster hielte den Text als Entwurf fest, der Leser
  // schickte ihn ein zweites Mal — oder die Antwort schlösse sein nächstes.
  let sending = false;
  const draftKey = (anchor) => `${anchor.bid}:${anchor.start}:${anchor.end}`;
  // suggest: der Leser hat „Änderung vorschlagen" gewählt — der Umschalter steht
  // dann schon dort; sonst entscheidet der Entwurf dieser Stelle.
  function openComposer(anchor, { suggest: wantSuggest = false } = {}) {
    if (!closeComposer()) return;
    const key = draftKey(anchor);
    const draft = drafts.get(key) || null;
    const overlay = el('div', 'share-composer');
    overlay.id = 'share-composer';
    const card = el('div', 'share-composer__card');
    const title = el('h3', 'share-composer__title', t('composer_title'));
    card.appendChild(title);
    // Ohne literale Anführungszeichen — der Akzentbalken markiert das Zitat
    // (gleiche Optik wie das Quote-Snippet der Karte, sprachneutral).
    card.appendChild(el('blockquote', 'share-composer__quote', anchor.quote));
    if (anchor.truncated) card.appendChild(el('p', 'share-composer__hint', t('anchor_truncated')));
    // Review-Link: Umschalter Kommentar | Aenderung vorschlagen.
    // Zwei Umschalt-Knöpfe (aria-pressed) in einer Gruppe: jeder ist per Tab
    // erreichbar und mit Enter/Leertaste bedienbar, ohne Radio-Pfeiltasten.
    let suggest = false;
    let sugg = null;
    let suggRoot = null;
    let setMode = null;
    let tooLong = false;
    if (review) {
      const seg = el('div', 'share-composer__modes');
      seg.setAttribute('role', 'group');
      seg.setAttribute('aria-label', t('suggestion_mode_label'));
      const mk = (label, on) => {
        const b = el('button', 'share-composer__mode', label);
        b.type = 'button';
        b.addEventListener('click', () => { setMode(on); remember(); if (on) sugg.focus(); });
        seg.appendChild(b);
        return b;
      };
      const bComment = mk(t('suggestion_mode_comment'), false);
      const bSuggest = mk(t('suggestion_mode_suggest'), true);
      // Zu lange Stelle: Vorschlag gesperrt, der Grund steht darunter.
      tooLong = anchor.quote.length > SUGGESTION_QUOTE_MAX;
      const field = createSuggestionField({
        t, rows: 3, cls: 'share-composer__body share-composer__suggestion',
        value: draft && draft.sugg != null ? draft.sugg : anchor.quote,
        onErase: () => ta.focus(),
      });
      sugg = field.field;
      suggRoot = field.root;
      suggRoot.hidden = true;
      setMode = (on) => {
        suggest = on;
        bComment.setAttribute('aria-pressed', on ? 'false' : 'true');
        bSuggest.setAttribute('aria-pressed', on ? 'true' : 'false');
        bComment.classList.toggle('share-composer__mode--on', !on);
        bSuggest.classList.toggle('share-composer__mode--on', on);
        suggRoot.hidden = !on;
        ta.placeholder = on ? t('suggestion_reason_placeholder') : t('comment_form_body');
      };
      card.appendChild(seg);
      if (tooLong) {
        bSuggest.disabled = true;
        const why = el('p', 'share-composer__hint', t('suggestion_quote_too_long'));
        why.id = 'share-composer-sugg-why';
        bSuggest.setAttribute('aria-describedby', why.id);
        card.appendChild(why);
      }
      card.appendChild(suggRoot);
    }
    const ta = el('textarea', 'share-composer__body');
    ta.rows = 4;
    ta.maxLength = 4000;
    ta.placeholder = t('comment_form_body');
    ta.setAttribute('aria-label', t('comment_form_body'));
    if (draft) ta.value = draft.text || '';
    current = { key, anchor, ta, sugg, quote: anchor.quote, suggest: () => suggest };
    // Entwurf eines Vorschlags kommt im Vorschlags-Modus zurück, sonst wirkt er verloren.
    const draftSuggests = !!draft && draft.sugg != null && draft.suggest !== false;
    if (sugg) setMode((wantSuggest || draftSuggests) && !tooLong);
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
    setTimeout(() => (suggest ? sugg : ta).focus(), 30);

    const lock = (on) => {
      sending = on;
      submit.disabled = on;
      cancel.disabled = on;
      for (const f of [ta, sugg]) if (f) f.readOnly = on;
    };
    cancel.addEventListener('click', () => closeComposer());
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) closeComposer(); });
    submitOnModEnter(ta, () => submit.click());
    if (sugg) submitOnModEnter(sugg, () => submit.click());
    submit.addEventListener('click', async () => {
      const body = (ta.value || '').trim();
      const suggestion = suggest && sugg ? (sugg.value || '').trim() : null; // '' = streichen
      if (suggestion === anchor.quote.trim()) { status.textContent = t('suggestion_unchanged'); return; }
      if (!body && suggestion == null) { status.textContent = t('form_empty'); return; }
      submit.disabled = true;
      if (ensureIdentity && !(await ensureIdentity())) { submit.disabled = false; ta.focus(); return; }
      // Während der Namensabfrage geschlossen (Link widerrufen): nichts senden.
      if (!overlay.isConnected) return;
      // Name kommt global aus dem Identitäts-Chip (oben rechts) — kein Feld hier.
      const payload = { body, reader_name: savedName(), ...suggestionPayload(suggestion) };
      payload.anchor_bid = anchor.bid;
      payload.anchor_quote = anchor.quote;
      payload.anchor_start = anchor.start;
      payload.anchor_end = anchor.end;
      lock(true);
      try {
        await postComment(payload);
        lock(false);
        drafts.delete(key);
        current = null;
        closeComposer();
        await onPosted();
        // Bewusst KEIN Scroll auf den neuen Kommentar — der Leser bleibt an der
        // markierten Stelle stehen.
      } catch (e) {
        lock(false);
        status.textContent = errorText(e, t);
      }
    });
  }
  // Stand des offenen Composers als Entwurf seines Ankers (leer → löschen).
  function keepDraft(cur) {
    if (!cur) return;
    const text = cur.ta.value || '';
    // Ein getippter Vorschlag (Ersatztext ≠ markierte Stelle) zählt als Entwurf.
    const sugg = cur.sugg && cur.sugg.value !== cur.quote ? cur.sugg.value : null;
    if (text.trim() || sugg != null) drafts.set(cur.key, { text, sugg, suggest: cur.suggest(), ...(review ? { anchor: cur.anchor } : {}) });
    else drafts.delete(cur.key);
  }
  // true = zu (oder war nie offen), false = Beitrag noch unterwegs. `force`
  // schliesst trotzdem (Link widerrufen).
  function closeComposer({ force = false } = {}) {
    if (sending && !force) return false;
    sending = false;
    if (current) {
      keepDraft(current);
      current = null;
    }
    const ex = document.getElementById('share-composer');
    if (ex) ex.remove();
    if (release) { release(); release = null; }
    if (ex && onDraftsChange) onDraftsChange();
    return true;
  }

  // Leser interagiert gerade (Composer offen oder Text markiert) → Live-Poll pausieren.
  function isBusy() {
    return !!document.getElementById('share-composer') || !selBtn.hidden;
  }

  // Offene Entwürfe mit bekannter Stelle (nur Review-Link).
  const listDrafts = () => drafts.keys()
    .map(key => ({ key, quote: drafts.get(key)?.anchor?.quote || '' })).filter(d => d.quote);
  function openDraft(key) {
    const anchor = drafts.get(key)?.anchor;
    if (anchor) openComposer(anchor);
  }

  return { closeComposer, isBusy, listDrafts, openDraft };
}
