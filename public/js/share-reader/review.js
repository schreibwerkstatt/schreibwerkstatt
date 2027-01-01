'use strict';
// Review-Link im Share-Reader (docs/share-link.md → „Review-Modus"). Eigenständig
// wie feedback.js, liest #share-config selbst und tut nichts, wenn der Link kein
// Review-Link ist (`CFG.review` fehlt).
//
// Drei Aufgaben:
//   1. Wer bin ich? Der Leser wählt seinen Namen aus der Reviewer-Liste, die der
//      Autor beim Anlegen eingetragen hat, oder trägt sich selbst ein — der Link
//      wird oft frei im Team geteilt (POST /review/claim). Der Wähler
//      ersetzt den freien „Dein Name"-Dialog (identity.js#setNameModalOpener),
//      auch vor dem ersten Beitrag — der Server kommentiert dann unter genau
//      diesem Namen, und der Reviewer-Filter der Owner-Leisten trifft.
//   2. «Review abschliessen» am Ende des Texts (Slot #share-feedback, an dem
//      sonst das Sterne-Fazit steht) mit optionaler Schlussnotiz.
//   3. Ein Streifen über dem Text sagt beim ersten Öffnen, worum es geht, und
//      führt zur Namenswahl — die Sektion am Ende sähe der Leser erst dort.

import { el, makeModal } from './dom.js';
import { errorText, sendJson } from './api.js';
import {
  readerToken, rememberName, markNameDismissed, closeNameModal,
  setNameModalOpener, registerNameModal, refreshIdentityChip, forgetName,
  savedEmail, rememberEmail, forgetEmail, isValidEmail, EMAIL_MAX, setIdentitySyncFailed,
} from './identity.js';
import { createDraftStore } from './drafts.js';
import { setReviewer } from './review-progress.js';

(function () {
  const cfgEl = document.getElementById('share-config');
  if (!cfgEl) return;
  let CFG;
  try { CFG = JSON.parse(cfgEl.textContent || '{}'); } catch { return; }
  if (!CFG.token || !CFG.review) return;
  const host = document.getElementById('share-feedback');
  const I18N = CFG.i18n || {};
  const t = (k, p) => {
    let s = I18N[k] || k;
    // Ersetzer als Funktion: `$&`/`$'` in einem Namen bleiben Text.
    if (p) for (const [key, v] of Object.entries(p)) s = s.replace(`{${key}}`, () => String(v));
    return s;
  };
  const base = `/share/${encodeURIComponent(CFG.token)}`;
  const RT = readerToken();

  let reviewers = (CFG.review.reviewers || []).map(r => ({ ...r, done: false, claimed: false, mine: false }));
  let me = null;
  // Schlussnotiz: übersteht Neuladen, Namenswechsel und einen verlorenen
  // Anspruch, solange der Server sie nicht hat.
  const drafts = createDraftStore(CFG.token, 'review', { keep: true });
  const NOTE = 'note';
  // Mail lokal geändert, auf den bisherigen Kommentaren aber noch nicht nachgezogen.
  let mailPending = false;
  let ready = null; // Promise des ersten loadState — ensureIdentity wartet darauf
  let stateSeq = 0;

  // 410 meldet sendJson selbst (share-reader.js blendet dann das Kommentieren aus).
  const send = (path, payload) => sendJson(`${base}${path}`, 'POST', { ...payload, reader_token: RT });

  async function loadState() {
    const seq = ++stateSeq;
    try {
      const res = await fetch(`${base}/review?rt=${encodeURIComponent(RT)}`, { headers: { Accept: 'application/json' } });
      if (!res.ok || seq !== stateSeq) return;
      const j = await res.json();
      if (seq !== stateSeq) return;
      reviewers = Array.isArray(j.reviewers) ? j.reviewers : reviewers;
      me = j.me || null;
      setReviewer(me);
      if (me) { rememberName(me.name); markNameDismissed(); refreshIdentityChip(); }
    } catch { /* offline: Liste aus der Konfiguration */ }
  }

  // r = Eintrag der Liste ({ id }) oder freier Name ({ name }).
  async function claim(r) {
    const j = await send('/review/claim', r.id != null ? { reviewer_id: r.id } : { name: r.name });
    me = j.me;
    rememberName(me.name);
    markNameDismissed();
    refreshIdentityChip();
    await loadState();
    render();
    return me;
  }

  // Namens-Wähler als Dialog (vor dem ersten Beitrag und über „Ändern" im ⋯-Menü).
  function openPicker() {
    closeNameModal(false);
    const overlay = el('div', 'share-composer');
    overlay.id = 'share-name-modal';
    const card = el('div', 'share-composer__card');
    const title = el('h3', 'share-composer__title', t('review_pick_title'));
    card.appendChild(title);
    card.appendChild(el('p', 'share-name-modal__intro', t(reviewers.length ? 'review_pick_intro' : 'review_pick_intro_open')));
    card.appendChild(pickerList(async (r, status) => {
      try { await claim(r); closeNameModal(true); return true; }
      catch (e) { status.textContent = errorText(e, t); return false; }
    }));
    const actions = el('div', 'share-composer__actions');
    const cancel = el('button', 'share-composer__cancel', t('cancel'));
    cancel.type = 'button';
    cancel.addEventListener('click', () => closeNameModal(false));
    actions.appendChild(cancel);
    card.appendChild(actions);
    overlay.appendChild(card);
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) closeNameModal(false); });
    document.body.appendChild(overlay);
    registerNameModal(makeModal(overlay, card, title));
    setTimeout(() => card.querySelector('.share-review__pick, .share-review__name')?.focus(), 30);
  }

  // Optionale Mail für Antwort-Benachrichtigungen. Der Wähler ersetzt den
  // Namens-Dialog samt dessen Mail-Feld — darum steht sie hier. Gespeichert über
  // denselben Weg wie im Namens-Dialog (POST /reader-name); den Namen ändert der
  // Server im Review nicht, er hängt am Anspruch.
  // Lokal vor dem Anspruch merken (ein wartender Beitrag geht gleich danach mit
  // savedEmail() raus), auf die bisherigen Kommentare erst nach dem Anspruch.
  function keepMailLocal(email) {
    if (email === savedEmail()) return;
    if (email) rememberEmail(email); else forgetEmail();
    refreshIdentityChip();
    mailPending = true;
  }
  // Der Wähler, aus dem die Mail kam, ist nach dem Anspruch weg (neu gebaut bzw.
  // Dialog zu): ein Fehler steht in der Abschluss-Sektion und am Chip im Menü.
  // `mailPending` bleibt dann stehen, die nächste Wahl holt es nach.
  async function syncMail(email) {
    let failed = false;
    try { await send('/reader-name', { reader_name: me ? me.name : '', reader_email: email }); mailPending = false; }
    catch { failed = true; }
    setIdentitySyncFailed(failed);
    if (failed) render(t('identity_sync_failed'));
  }

  // Namen der Liste als Knöpfe, darunter das Feld zum Selbst-Eintragen und die
  // optionale Mail. Ein Name, den ein anderer Browser gewählt hat, trägt
  // «vergeben» — wählbar bleibt er (Laptop → Telefon), aber erst nach Rückfrage,
  // damit niemand einen Kollegen aus Versehen übernimmt.
  // onPick(r, status) → Promise<boolean> (true = erledigt). notice: Text, der
  // beim Aufbau schon in der Statuszeile steht.
  const takenName = (r) => (r.claimed && !r.mine ? r.name : null);
  function pickerList(onPick, notice = '') {
    const wrap = el('div', 'share-review__picker');
    const status = el('span', 'share-comments__status');
    status.setAttribute('role', 'status');
    if (notice) status.textContent = notice;
    const emailInput = el('input', 'share-composer__name share-review__email');
    emailInput.type = 'email';
    emailInput.maxLength = EMAIL_MAX;
    emailInput.autocomplete = 'email';
    emailInput.placeholder = t('name_modal_email');
    emailInput.setAttribute('aria-label', t('name_modal_email'));
    emailInput.value = savedEmail();
    const emailError = el('p', 'share-name-modal__error');
    emailError.setAttribute('role', 'alert');
    emailError.hidden = true;
    emailInput.addEventListener('input', () => { emailError.hidden = true; emailInput.removeAttribute('aria-invalid'); });
    const setBusy = (on) => wrap.querySelectorAll('button, input').forEach(x => { x.disabled = on; });
    const pick = async (r) => {
      const email = (emailInput.value || '').trim();
      if (!isValidEmail(email)) {
        emailError.textContent = t('email_invalid');
        emailError.hidden = false;
        emailInput.setAttribute('aria-invalid', 'true');
        emailInput.focus();
        return false;
      }
      if (r.taken && !window.confirm(t('review_take_over_confirm', { name: r.taken }))) return false;
      setBusy(true);
      keepMailLocal(email);
      const ok = await onPick(r.id != null ? { id: r.id } : { name: r.name }, status);
      if (ok && mailPending) await syncMail(email);
      setBusy(false);
      return ok;
    };

    if (reviewers.length) {
      const list = el('div', 'share-review__picks');
      for (const r of reviewers) {
        const b = el('button', 'share-review__pick' + (r.mine ? ' share-review__pick--mine' : ''), r.name);
        b.type = 'button';
        if (r.done) b.appendChild(el('span', 'share-review__pick-done', t('review_done_badge')));
        else if (r.claimed && !r.mine) b.appendChild(el('span', 'share-review__pick-taken', t('review_taken_badge')));
        b.addEventListener('click', () => pick({ id: r.id, taken: takenName(r) }));
        list.appendChild(b);
      }
      wrap.appendChild(list);
      wrap.appendChild(el('p', 'share-review__other', t('review_pick_other')));
    }
    const row = el('form', 'share-review__join');
    const input = el('input', 'share-composer__name share-review__name');
    input.type = 'text';
    input.maxLength = 80;
    input.autocomplete = 'name';
    input.placeholder = t('review_name_placeholder');
    input.setAttribute('aria-label', t('review_name_placeholder'));
    const join = el('button', 'share-composer__submit', t('review_join'));
    join.type = 'submit';
    row.appendChild(input);
    row.appendChild(join);
    row.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) { input.focus(); return; }
      // Gleicher Name wie ein vergebener Eintrag beansprucht diesen (Server) → auch hier nachfragen.
      const same = reviewers.find(x => String(x.name || '').toLowerCase() === name.toLowerCase());
      if (await pick({ name, taken: same ? takenName(same) : null })) input.value = '';
    });
    wrap.appendChild(row);
    wrap.appendChild(emailInput);
    wrap.appendChild(emailError);
    wrap.appendChild(el('p', 'share-name-modal__hint', t('email_optional_hint')));
    wrap.appendChild(status);
    return wrap;
  }

  // Streifen über dem Text, bis ein Name gewählt oder er weggeklickt ist
  // (gemerkt je Link in diesem Tab).
  const BAR_KEY = 'sw_share_review_bar_' + CFG.token;
  function renderBar() {
    document.getElementById('share-review-bar')?.remove();
    let closed = false;
    try { closed = sessionStorage.getItem(BAR_KEY) === '1'; } catch { /* gesperrt: zeigen */ }
    const article = document.getElementById('share-article');
    if (me || closed || !article) return;
    const bar = el('section', 'share-review-bar');
    bar.id = 'share-review-bar';
    bar.setAttribute('aria-label', t('review_heading'));
    bar.appendChild(el('p', 'share-review-bar__text', t('review_bar_text')));
    const pickBtn = el('button', 'share-composer__submit', t('review_bar_pick'));
    pickBtn.type = 'button';
    pickBtn.addEventListener('click', openPicker);
    bar.appendChild(pickBtn);
    const close = el('button', 'share-review-bar__close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', t('close'));
    close.addEventListener('click', () => {
      try { sessionStorage.setItem(BAR_KEY, '1'); } catch { /* nur bis zum Neuladen */ }
      bar.remove();
    });
    bar.appendChild(close);
    article.before(bar);
  }

  function clear() { while (host.firstChild) host.removeChild(host.firstChild); }

  // Der Anspruch gilt nicht mehr (ein anderer Browser hat den Namen gewählt):
  // Stand neu laden und den Wähler mit Erklärung zeigen.
  async function lostClaim(e) {
    me = null;
    forgetName();
    refreshIdentityChip();
    await loadState();
    render(errorText(e, t));
  }

  // Eigene gespeicherte Schlussnotiz (`done_note` am eigenen Eintrag); null, wenn
  // keine da ist oder der Server das Feld nicht liefert.
  function myDoneNote() {
    const row = me && reviewers.find(r => r.id === me.id);
    return row?.done_note ?? me?.done_note ?? null;
  }

  // Der Schreib-Call ist die verbindliche Bestätigung. Seinen Erfolg sofort
  // lokal abbilden: der anschliessende Abgleich ist best effort und darf einen
  // abgeschlossenen bzw. wieder geöffneten Abschluss nicht alt aussehen lassen.
  function applyDone(done, note) {
    if (me) {
      me = { ...me, done };
      if (done) me.done_note = note;
    }
    const row = me && reviewers.find(r => r.id === me.id);
    if (row) {
      row.done = done;
      if (done) row.done_note = note;
    }
  }

  function render(notice = '') {
    renderBar();
    if (!host) return;
    host.hidden = false;
    host.classList.add('share-review');
    clear();
    host.appendChild(el('h2', 'share-feedback__heading', t('review_heading')));
    if (!me) {
      host.appendChild(el('p', 'share-feedback__intro', t(reviewers.length ? 'review_pick_intro' : 'review_pick_intro_open')));
      host.appendChild(pickerList(async (r, status) => {
        try { await claim(r); return true; } catch (e) { status.textContent = errorText(e, t); return false; }
      }, notice));
      return;
    }
    const meRow = reviewers.find(r => r.id === me.id) || me;
    const who = el('p', 'share-feedback__intro', t('review_as', { name: me.name }));
    const change = el('button', 'share-identity-bar__btn', t('change_name'));
    change.type = 'button';
    change.addEventListener('click', openPicker);
    who.appendChild(document.createTextNode(' '));
    who.appendChild(change);
    host.appendChild(who);

    const status = el('span', 'share-comments__status');
    status.setAttribute('role', 'status');
    if (notice) status.textContent = notice;
    if (meRow.done) {
      host.appendChild(el('p', 'share-review__done', t('review_done_msg')));
      const reopen = el('button', 'share-composer__cancel', t('review_reopen'));
      reopen.type = 'button';
      reopen.addEventListener('click', async () => {
        reopen.disabled = true;
        // Die Notiz bleibt zum Weiterschreiben im Feld, auch über ein Neuladen.
        const kept = drafts.has(NOTE) ? null : myDoneNote();
        try {
          await send('/review/done', { done: false });
          applyDone(false);
          if (kept) drafts.set(NOTE, kept);
          await loadState();
          render();
        }
        catch (e) {
          if (e.message === 'REVIEWER_NOT_CLAIMED') { await lostClaim(e); return; }
          status.textContent = errorText(e, t); reopen.disabled = false;
        }
      });
      host.appendChild(reopen);
      host.appendChild(status);
      return;
    }
    host.appendChild(el('p', 'share-feedback__intro', t('review_finish_intro')));
    const note = el('textarea', 'share-feedback__comment');
    note.rows = 3;
    note.maxLength = 4000;
    note.placeholder = t('review_note_placeholder');
    note.setAttribute('aria-label', t('review_note_placeholder'));
    note.value = drafts.has(NOTE) ? drafts.get(NOTE) : (myDoneNote() || '');
    note.addEventListener('input', () => drafts.set(NOTE, note.value));
    host.appendChild(note);
    const actions = el('div', 'share-feedback__actions');
    const finish = el('button', 'share-feedback__submit', t('review_finish'));
    finish.type = 'button';
    finish.addEventListener('click', async () => {
      finish.disabled = true;
      try {
        await send('/review/done', { done: true, note: note.value || '' });
        applyDone(true, (note.value || '').trim() || null);
        await loadState();
        // Der Server liefert die Notiz zurück → der Entwurf hat ausgedient.
        if (myDoneNote() != null) drafts.delete(NOTE);
        render();
      } catch (e) {
        if (e.message === 'REVIEWER_NOT_CLAIMED') { await lostClaim(e); return; }
        status.textContent = errorText(e, t);
        finish.disabled = false;
      }
    });
    actions.appendChild(finish);
    actions.appendChild(status);
    host.appendChild(actions);
  }

  // Wähler statt freiem Namen; „bekannt" ist ein Browser erst mit Anspruch.
  ready = loadState();
  setNameModalOpener(openPicker, async () => { await ready; return !!me; });
  ready.then(render);
})();
