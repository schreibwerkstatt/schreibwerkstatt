'use strict';
// Thread-Karten des Readers (verankerte Leiste, allgemeine Sektion, Mobile-
// Sheet). Optik aus der geteilten Karte (.comment-rail__*,
// components/comment-rail.css); `share-thread` bleibt Hook für die
// Margin-Note-Positionierung (layout.js) + setActive.
//
// Die Antwort-Box steht nicht dauerhaft an jeder Karte (Google-Docs-Muster): ein
// „Antworten"-Knopf klappt sie auf. Offene Boxen + Entwürfe überleben das
// Re-Render (Live-Poll, eigene Aktion), weil sie hier statt im DOM leben.

import { resolveCurrentQuote } from '../share-anchor.js';
import { avatarHue, avatarInitials } from '../avatar.js';
import { el, timeEl, submitOnModEnter, singleFlight } from './dom.js';
import { errorText } from './api.js';
import { suggestionDiffParts } from '../diff/suggestion-diff.js';
import { createDraftStore } from './drafts.js';

// deps:
//   t, article, api, savedName
//   token                    → Link-Token (Antwort-Entwürfe je Link in sessionStorage)
//   ensureIdentity()         → Promise<boolean>, vor dem ersten Beitrag (Name)
//   reload()                 → Threads neu laden + rendern
//   setActive(id)            → Thread auswählen (Highlight + Pin)
//   scrollToAnchor(id)       → zur Textstelle springen
//   isAnchorLocated(c)       → hat der Root eine lokalisierte Textstelle?
//   unseenReplies(node), markThreadSeen(node)
//   onResize()               → Kartenhöhe geändert (Layout neu rechnen)
export function createThreadRenderer(deps) {
  const { t, article, api, savedName, reload, setActive, scrollToAnchor,
    isAnchorLocated, unseenReplies, markThreadSeen, onResize } = deps;
  const ensureIdentity = deps.ensureIdentity || (() => Promise.resolve(true));
  // Antwort-Entwürfe überleben auch einen Reload im selben Tab; eine Karte mit
  // Entwurf kommt mit offener Antwort-Box zurück.
  const drafts = createDraftStore(deps.token || '', 'reply');
  const openReplies = new Set(drafts.keys().map(Number).filter(Boolean));
  // Offene Inline-Bearbeitungen (id → { body, sugg }): überleben das Re-Render
  // wie offene Antwort-Boxen — eine Aktion an einer anderen Karte lädt neu.
  const editing = new Map();

  function authorName(c) {
    if (c.is_author) return t('author_badge');
    if (c.mine) return c.name ? `${c.name} (${t('you_badge')})` : t('you_badge');
    return c.name || t('anon');
  }

  // Avatar-Daten aus den geteilten pure Primitiven (public/js/avatar.js, SSoT mit
  // der SPA-Leiste). Leser haben keine Email → Seed/Initialen aus dem Anzeigenamen;
  // der Autor bekommt einen festen Seed (gleich im SSR, lib/share-comments-ssr.js).
  // Initialen aus dem Namen, nicht aus der Anzeige-Zeile: die trägt bei eigenen
  // Beiträgen den Zusatz „(Du)", und der würde sonst zum zweiten Buchstaben.
  function renderMeta(c) {
    const meta = el('div', 'comment-rail__meta');
    const label = authorName(c);
    const initialsOf = c.is_author ? t('author_badge') : (c.name || t('anon'));
    const avatar = el('span', 'comment-rail__avatar', avatarInitials(initialsOf));
    avatar.setAttribute('aria-hidden', 'true');
    avatar.style.setProperty('--avatar-hue', avatarHue(c.is_author ? 'author' : (c.name || 'anon')));
    meta.appendChild(avatar);
    meta.appendChild(el('span', 'comment-rail__author', label));
    meta.appendChild(timeEl(c.created_at, 'comment-rail__time'));
    if (c.edited_at) meta.appendChild(el('span', 'comment-rail__edited', t('edited_badge')));
    if (c.resolved) meta.appendChild(el('span', 'comment-rail__resolved', t('resolved_badge')));
    return meta;
  }

  // Aenderungsvorschlag (Review-Modus): Wort-Diff der markierten Stelle zum
  // Ersatztext, gekuerzt auf die geaenderten Saetze (diff/suggestion-diff.js),
  // + Entscheid des Autors. Optik geteilt mit den Owner-Leisten
  // (.comment-suggestion in components/comment-rail.css, Marken diff-marks.css).
  function renderSuggestion(root) {
    const s = root.suggestion;
    const box = el('div', 'comment-suggestion');
    box.appendChild(el('span', 'comment-suggestion__label', t('suggestion_label')));
    const diff = el('div', 'comment-suggestion__diff');
    const parts = suggestionDiffParts(root.anchor?.quote || '', s.text || '')
      || [{ t: 'add', v: s.text || '', c: 'diff-add' }];
    for (const p of parts) {
      if (p.t === 'eq') diff.appendChild(document.createTextNode(p.v));
      else diff.appendChild(el(p.t === 'del' ? 'del' : 'ins', p.c, p.v));
    }
    box.appendChild(diff);
    if (s.state === 'accepted' || s.state === 'rejected') {
      box.appendChild(el('span', `comment-suggestion__state comment-suggestion__state--${s.state}`,
        t(s.state === 'accepted' ? 'suggestion_accepted' : 'suggestion_rejected')));
    }
    return box;
  }

  function statusEl() {
    const s = el('span', 'share-comments__status');
    s.setAttribute('role', 'status');
    return s;
  }

  function ghostButton(label) {
    const b = el('button', 'share-composer__cancel', label);
    b.type = 'button';
    return b;
  }

  // Fuss der Karte: zugeklappt ein „Antworten"-Knopf, aufgeklappt die Box.
  function fillFoot(foot, root) {
    foot.innerHTML = '';
    if (!openReplies.has(root.id)) {
      const toggle = el('button', 'share-thread__action share-thread__reply-toggle', t('reply'));
      toggle.type = 'button';
      toggle.dataset.role = 'reply';
      toggle.addEventListener('click', () => {
        openReplies.add(root.id);
        if (isAnchorLocated(root)) setActive(root.id);
        fillFoot(foot, root);
        const ta = foot.querySelector('textarea');
        if (ta) ta.focus();
        onResize();
      });
      foot.appendChild(toggle);
      return;
    }
    foot.appendChild(renderReplyForm(foot, root));
  }

  function renderReplyForm(foot, root) {
    const form = el('form', 'comment-rail__reply');
    const ta = el('textarea', 'comment-rail__textarea');
    ta.rows = 2;
    ta.required = true;
    ta.maxLength = 4000;
    ta.placeholder = t('reply_placeholder');
    ta.setAttribute('aria-label', t('reply_placeholder'));
    ta.dataset.role = 'reply-text';
    ta.value = drafts.get(root.id) || '';
    ta.addEventListener('input', () => {
      if (ta.value) drafts.set(root.id, ta.value); else drafts.delete(root.id);
    });
    const actions = el('div', 'share-thread__reply-actions');
    const btn = el('button', null, t('send'));
    btn.type = 'submit';
    const cancel = ghostButton(t('cancel'));
    const status = statusEl();
    actions.appendChild(btn);
    actions.appendChild(cancel);
    actions.appendChild(status);
    form.appendChild(ta);
    form.appendChild(actions);
    cancel.addEventListener('click', () => {
      openReplies.delete(root.id);
      drafts.delete(root.id);
      fillFoot(foot, root);
      onResize();
    });
    submitOnModEnter(ta, () => form.requestSubmit());
    const send = singleFlight(async () => {
      const body = (ta.value || '').trim();
      if (!body) { status.textContent = t('form_empty'); return; }
      btn.disabled = true;
      if (!(await ensureIdentity())) { btn.disabled = false; ta.focus(); return; }
      try {
        await api.postComment({ parent_id: root.id, body, reader_name: savedName() });
        openReplies.delete(root.id);
        drafts.delete(root.id);
        ta.value = '';
        await reload();
      } catch (e) {
        status.textContent = errorText(e, t);
        btn.disabled = false;
      }
    });
    form.addEventListener('submit', (ev) => { ev.preventDefault(); send(); });
    return form;
  }

  // Body-Element durch einen Inline-Editor ersetzen. Bei Speichern lädt reload()
  // die Liste neu (rebaut die Karte); bei Abbruch wird der Body wiederhergestellt.
  function startEditInline(c, bodyEl, status, { restore = null } = {}) {
    const editor = el('div', 'share-thread__edit');
    // Eigener offener Vorschlag: Ersatztext mit bearbeiten; die Begründung darf
    // dann leer sein. Entschiedene Vorschläge bleiben fest (Server: 409).
    const editSugg = c.suggestion?.state === 'open';
    let sta = null;
    if (editSugg) {
      sta = el('textarea', 'comment-rail__textarea share-thread__suggestion-edit');
      sta.rows = 2;
      sta.maxLength = 4000;
      sta.value = restore && restore.sugg != null ? restore.sugg : (c.suggestion.text || '');
      sta.setAttribute('aria-label', t('suggestion_text_label'));
      editor.appendChild(sta);
    }
    const ta = el('textarea', 'comment-rail__textarea');
    ta.rows = 3;
    ta.maxLength = 4000;
    ta.value = restore ? restore.body : (c.body || '');
    ta.setAttribute('aria-label', t('edit'));
    if (editSugg) ta.placeholder = t('suggestion_reason_placeholder');
    const acts = el('div', 'share-thread__reply-actions');
    const save = el('button', null, t('edit_save'));
    save.type = 'button';
    const cancel = ghostButton(t('cancel'));
    acts.appendChild(save);
    acts.appendChild(cancel);
    editor.appendChild(ta);
    editor.appendChild(acts);
    bodyEl.replaceWith(editor);
    // Wiederhergestellt (Re-Render): den Fokus setzt die Facade zurück, nicht hier.
    if (!restore) setTimeout(() => (sta || ta).focus(), 20);
    onResize();
    const remember = () => editing.set(c.id, { body: ta.value, sugg: sta ? sta.value : null });
    remember();
    ta.addEventListener('input', remember);
    if (sta) sta.addEventListener('input', remember);
    cancel.addEventListener('click', () => { editing.delete(c.id); editor.replaceWith(bodyEl); onResize(); });
    const doSave = singleFlight(async () => {
      const val = (ta.value || '').trim();
      const sval = sta ? (sta.value || '').trim() : null;
      if (sta && !sval) { status.textContent = t('form_empty'); return; }
      if (!val && !sta) { status.textContent = t('form_empty'); return; }
      save.disabled = true;
      try { await api.editOwnComment(c.id, val, sval); editing.delete(c.id); await reload(); }
      catch (e) { status.textContent = errorText(e, t); save.disabled = false; }
    });
    save.addEventListener('click', doSave);
    submitOnModEnter(ta, doSave);
    if (sta) submitOnModEnter(sta, doSave);
  }

  // Self-Service-Aktionen für eigene Kommentare (mine). Root: Erledigt-Toggle +
  // Bearbeiten + Löschen (nur ohne Antworten); Antwort-Beiträge: Bearbeiten +
  // Löschen. Auf Hover-Geräten erst bei Hover/Auswahl/Fokus sichtbar (CSS).
  function renderOwnActions(c, { isRoot, hasReplies, bodyEl }) {
    const actions = el('div', 'share-thread__actions hover-reveal');
    const status = statusEl();

    // Über einen offenen Vorschlag entscheidet der Autor — kein «Erledigt» (Server: 409).
    if (isRoot && !(c.suggestion?.state === 'open' && !c.resolved)) {
      const toggle = el('button', 'share-thread__action', c.resolved ? t('reopen') : t('mark_done'));
      toggle.type = 'button';
      // Stabile Rolle: die Beschriftung kippt beim Erledigen, der Fokus soll bleiben.
      toggle.dataset.role = 'resolve';
      // Nicht `disabled` während des Requests: ein deaktivierter Knopf verliert
      // den Fokus, und der Neuaufbau fände nichts mehr zum Zurücksetzen.
      toggle.addEventListener('click', singleFlight(async () => {
        toggle.setAttribute('aria-disabled', 'true');
        try { await api.resolveOwnComment(c.id, !c.resolved); await reload(); }
        catch (e) { status.textContent = errorText(e, t); toggle.removeAttribute('aria-disabled'); }
      }));
      actions.appendChild(toggle);
    }

    const edit = el('button', 'share-thread__action', t('edit'));
    edit.type = 'button';
    edit.dataset.role = 'edit';
    edit.addEventListener('click', () => startEditInline(c, bodyEl, status));
    actions.appendChild(edit);

    // Antworten sind Blätter → immer löschbar. Root nur ohne Antworten (sonst
    // risse CASCADE die Autor-Antwort mit — serverseitig geblockt).
    if (!isRoot || !hasReplies) {
      const del = el('button', 'share-thread__action share-thread__action--danger', t('delete'));
      del.type = 'button';
      del.dataset.role = 'delete';
      del.addEventListener('click', async () => {
        if (!window.confirm(t('delete_confirm'))) return;
        del.disabled = true;
        try { await api.deleteOwnComment(c.id); await reload(); }
        catch (e) {
          status.textContent = errorText(e, t);
          del.disabled = false;
        }
      });
      actions.appendChild(del);
    }

    actions.appendChild(status);
    // Offene Bearbeitung aus dem letzten Render wieder aufnehmen.
    if (editing.has(c.id)) {
      queueMicrotask(() => { if (bodyEl.parentNode) startEditInline(c, bodyEl, status, { restore: editing.get(c.id) }); });
    }
    return actions;
  }

  // Anker-Zeile: getönter Quote-Snippet + Sprung bzw. Stale-Hinweis.
  // resolveCurrentQuote trennt „Block weg" (gone) von „Text geändert" (changed).
  // Bewusst KEIN Wort-Diff im öffentlichen Reader — der Drift-Diff bleibt
  // owner-only (Notebook-/Bucheditor-Leiste).
  function renderAnchorRow(root) {
    const row = el('div', 'comment-rail__anchor');
    const res = resolveCurrentQuote(article, root.anchor);
    const gone = !isAnchorLocated(root) || res.status === 'gone';
    const changed = !gone && res.status === 'changed';
    row.appendChild(el('span', 'comment-rail__quote' + (gone || changed ? ' comment-rail__quote--stale' : ''), root.anchor.quote || ''));
    if (gone || changed) row.appendChild(el('span', 'share-thread__stale', t(gone ? 'anchor_stale' : 'anchor_changed')));
    if (!gone) {
      row.setAttribute('role', 'button');
      row.tabIndex = 0;
      row.title = t('jump_to_text');
      const jump = (e) => { e.stopPropagation(); scrollToAnchor(root.id); };
      row.addEventListener('click', jump);
      row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); jump(e); } });
    }
    return row;
  }

  function renderThread(node, { activeId } = {}) {
    const { root, replies } = node;
    const li = el('li', 'comment-rail__thread share-thread hover-reveal-host');
    li.dataset.commentId = root.id;
    if (root.resolved) li.classList.add('comment-rail__thread--resolved');
    if (root.id === activeId) li.classList.add('comment-rail__thread--selected');

    // Klick auf die Karte wählt sie aus (Highlight der Textstelle + Pin) — nur
    // bei verankerten Threads mit auffindbarer Stelle; Bedienelemente nicht.
    const selectable = !!root.anchor && isAnchorLocated(root);
    if (selectable) {
      li.classList.add('share-thread--selectable');
      li.addEventListener('click', (e) => {
        if (e.target.closest('button, textarea, input, a, form, [role="button"]')) return;
        setActive(root.id);
      });
    }

    // Ungelesen-Badge: fremde Antworten, die dieser Browser noch nicht gesehen
    // hat. Erste Interaktion mit der Karte markiert sie als gesehen.
    const unseen = unseenReplies(node);
    if (unseen.length) {
      const label = unseen.length > 1 ? `${t('new_reply_badge')} (${unseen.length})` : t('new_reply_badge');
      const badge = el('span', 'share-thread__unread', label);
      li.appendChild(badge);
      li.addEventListener('click', () => { if (markThreadSeen(node)) badge.remove(); }, { once: true });
    }

    if (root.anchor) li.appendChild(renderAnchorRow(root));

    const rootComment = el('div', 'comment-rail__comment');
    rootComment.appendChild(renderMeta(root));
    if (root.suggestion) rootComment.appendChild(renderSuggestion(root));
    const rootBody = el('div', 'comment-rail__body', root.body);
    // Ein Vorschlag ohne Begruendung hat keinen Text — die Zeile entfaellt, das
    // Bearbeiten (eigene Beitraege) blendet sie wieder ein.
    if (root.suggestion && !root.body) rootBody.hidden = true;
    rootComment.appendChild(rootBody);
    if (root.mine) rootComment.appendChild(renderOwnActions(root, { isRoot: true, hasReplies: replies.length > 0, bodyEl: rootBody }));
    li.appendChild(rootComment);

    // Antworten (abgesetzt; Autor-Antworten mit Akzentbalken).
    for (const r of replies) {
      const rEl = el('div', 'comment-rail__comment comment-rail__comment--reply');
      if (r.is_author) rEl.classList.add('comment-rail__comment--author');
      rEl.appendChild(renderMeta(r));
      const rBody = el('div', 'comment-rail__body', r.body);
      rEl.appendChild(rBody);
      if (r.mine) rEl.appendChild(renderOwnActions(r, { isRoot: false, hasReplies: false, bodyEl: rBody }));
      li.appendChild(rEl);
    }

    // Antworten nur in offenen Threads.
    if (!root.resolved) {
      const foot = el('div', 'comment-rail__foot');
      fillFoot(foot, root);
      li.appendChild(foot);
    } else {
      openReplies.delete(root.id);
    }
    return li;
  }

  return { renderThread };
}
