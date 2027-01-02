'use strict';
// Public-Endpunkte des Readers (Threads laden, Kommentar posten/bearbeiten/
// löschen/erledigen, Identität nachziehen). Self-Identität ausschliesslich über
// das reader_token `rt` — kein Login.

import { EVT } from '../events.js';

// Ein Schreib-Call bekam 410: der Link ist seither widerrufen/abgelaufen. Die
// Facade (share-reader.js#markLinkGone) reagiert sofort, statt auf den nächsten
// Poll zu warten. Ein Event statt Rückruf, weil review.js eigenständig lädt.
export function signalLinkGone() {
  document.dispatchEvent(new CustomEvent(EVT.SHARE_LINK_GONE));
}

// JSON-Schreib-Call; wirft Error(error_code) mit `status` (429: `retryAfter` in s). 410 meldet den
// verschwundenen Link zusätzlich über signalLinkGone().
export async function sendJson(url, method, payload) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(j.error_code || 'ERR');
    err.status = res.status;
    if (j.retry_after > 0) err.retryAfter = Number(j.retry_after);
    if (res.status === 410) signalLinkGone();
    throw err;
  }
  return j;
}
const send = sendJson;

// Fehler eines Schreib-Calls → Text für den Leser. Eine Stelle für alle
// Formulare (Composer, Antwort, Bearbeiten, allgemeine Form), damit z.B. ein
// widerrufener Link überall gleich erklärt wird statt als „Fehler".
export function errorText(err, t) {
  const code = err && err.message;
  if (err && err.status === 429) {
    const min = Math.ceil((err.retryAfter || 0) / 60);
    // Ersetzt hier: die `t` der Reader-Module kennen keine Parameter.
    if (min > 1) return t('comment_rate_limited_min').replace('{min}', () => String(min));
    return t(min === 1 ? 'comment_rate_limited_minOne' : 'comment_rate_limited');
  }
  if (code === 'INVALID_EMAIL') return t('email_invalid');
  if (code === 'HAS_REPLIES') return t('delete_has_replies');
  if (code === 'INVALID_PARENT') return t('reply_parent_gone');
  if (code === 'BODY_REQUIRED') return t('form_empty');
  if (code === 'SUGGESTION_OPEN') return t('suggestion_open');
  if (code === 'SUGGESTION_DECIDED') return t('suggestion_decided');
  if (code === 'SUGGESTION_UNCHANGED') return t('suggestion_unchanged');
  if (code === 'REVIEWERS_FULL') return t('review_full');
  if (code === 'REVIEWER_NOT_CLAIMED') return t('review_not_claimed');
  if (code === 'NOT_REVIEW_LINK') return t('review_ended');
  if (code === 'SUGGESTION_ANCHOR_TOO_LONG') return t('suggestion_quote_too_long');
  if (err && (err.status === 410 || code === 'GONE')) return t('link_gone');
  return t('form_error');
}

// Ersatztext eines Vorschlags → Felder des Requests. Leer heisst streichen und
// geht nur ausdrücklich an den Server (suggestion_delete); null = kein Vorschlag.
export function suggestionPayload(suggestion) {
  if (suggestion == null) return {};
  return suggestion ? { suggestion } : { suggestion_delete: true };
}

export function createApi({ token, rt, savedEmail }) {
  const base = `/share/${encodeURIComponent(token)}`;
  return {
    // null = kein verwertbares Ergebnis (Netz/Server); { gone: true } = der Link
    // ist widerrufen, abgelaufen (410) oder geloescht (404) — der Aufrufer stellt
    // das Pollen ein.
    async fetchThreads() {
      const res = await fetch(`${base}/threads?rt=${encodeURIComponent(rt)}`, {
        headers: { 'Accept': 'application/json' },
      });
      if (res.status === 410 || res.status === 404) return { gone: true };
      if (!res.ok) return null;
      const j = await res.json();
      return Array.isArray(j.comments) ? j.comments : [];
    },
    // reader_email aus dem Identitäts-Chip mitschicken → Reply-Benachrichtigung.
    async postComment(payload) {
      const j = await send(`${base}/comment`, 'POST', { reader_email: savedEmail(), ...payload, reader_token: rt });
      // Für eigenständige Widgets (share-reader/promo.js: Hinweis nach dem ersten Kommentar).
      document.dispatchEvent(new CustomEvent(EVT.SHARE_COMMENT_POSTED));
      return j.comment;
    },
    // `suggestion` (optional): neuer Ersatztext eines eigenen offenen Vorschlags,
    // '' = Stelle streichen.
    editOwnComment: (id, body, suggestion) => send(`${base}/comment/${id}`, 'PATCH',
      { reader_token: rt, body, ...suggestionPayload(suggestion) }),
    // 409 HAS_REPLIES = der Autor hat geantwortet → die UI zeigt für solche
    // Threads keinen Lösch-Button (Schutz vor Cascade), der Status fängt Races ab.
    deleteOwnComment: (id) => send(`${base}/comment/${id}`, 'DELETE', { reader_token: rt }),
    resolveOwnComment: (id, resolved) => send(`${base}/comment/${id}/resolve`, 'PATCH', { reader_token: rt, resolved }),
    // true = übernommen; false = Netz-/Serverfehler (der Aufrufer sagt es dem Leser).
    async syncIdentity(name, email) {
      try { await send(`${base}/reader-name`, 'POST', { reader_token: rt, reader_name: name, reader_email: email }); return true; }
      catch { return false; }
    },
  };
}
