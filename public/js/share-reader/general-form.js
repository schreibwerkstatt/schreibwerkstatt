'use strict';
// Allgemeine Kommentar-Form (SSR) an den JSON-Pfad koppeln. Ohne JS bleibt sie
// ein normales Formular; mit JS kommen Entwurf, Namensabfrage und Senden ohne
// Seitenwechsel dazu.

import { submitOnModEnter, singleFlight } from './dom.js';
import { errorText } from './api.js';
import { savedName } from './identity.js';
import { createDraftStore } from './drafts.js';

const DRAFT = 'body';

// deps: t, api, ensureIdentity, onPosted() → Threads neu laden, token, review
export function setupGeneralForm({ t, api, ensureIdentity, onPosted, token, review = false }) {
  const form = document.getElementById('share-comment-form');
  if (!form) return;
  const status = document.getElementById('share-comment-status');
  const ta = form.elements['body'];
  const submit = form.querySelector('button[type="submit"]');
  // Der Name kommt global aus dem Identitäts-Chip (oben rechts) — das
  // beschriftete Server-Feld entfällt.
  const nameField = form.elements['reader_name'];
  const nameLabel = nameField ? nameField.closest('.share-comments__label') : null;
  if (nameLabel) nameLabel.remove();

  const drafts = createDraftStore(token, 'general', { keep: review });
  if (!ta.value && drafts.has(DRAFT)) ta.value = drafts.get(DRAFT);
  ta.addEventListener('input', () => {
    if (ta.value.trim()) drafts.set(DRAFT, ta.value); else drafts.delete(DRAFT);
  });

  submitOnModEnter(ta, () => form.requestSubmit());
  const send = singleFlight(async () => {
    status.textContent = '';
    const body = (ta.value || '').trim();
    if (!body) { status.textContent = form.dataset.emptyMsg; return; }
    submit.disabled = true;
    try {
      if (!(await ensureIdentity())) { ta.focus(); return; }
      // Bis zur Antwort nicht weitertippen: das Feld wird danach geleert.
      ta.readOnly = true;
      await api.postComment({ body, reader_name: savedName(), _hp: (form.elements['_hp'].value || '').trim() });
      ta.value = '';
      drafts.delete(DRAFT);
      status.textContent = form.dataset.successMsg;
      await onPosted();
    } catch (err) {
      status.textContent = errorText(err, t);
    } finally {
      ta.readOnly = false;
      submit.disabled = false;
    }
  });
  form.addEventListener('submit', (e) => { e.preventDefault(); send(); });
}
