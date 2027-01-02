'use strict';
// Lesestand am Review-Link (docs/share-link.md → „Lesestand"). Drei Dinge für
// Reviewer, die unterbrechen:
//   1. Die Weiterlesen-Stelle (resume.js) geht je Reviewer an den Server: sie
//      kommt auf ein anderes Gerät mit, und der Autor sieht, wie weit jemand ist.
//   2. Marker «Bis hier geprüft», von Hand an einer markierten Stelle gesetzt.
//   3. Angefangene, nicht gesendete Kommentare stehen oben zum Weiterschreiben:
//      ihr Entwurf hängt an der genauen Markierung und wäre sonst unauffindbar.
// Alles steht im Streifen über dem Text, samt Hinweis, dass der Autor den Stand
// sieht. review.js meldet über setReviewer(), wer gerade liest.

import { el } from './dom.js';
import { errorText, sendJson } from './api.js';
import { readerToken } from './identity.js';
import { headerHeight } from './header-offset.js';
import { glideWindowTo } from '../utils/glide.js';
import { spanDepthPct } from './read-depth.js';
import { resume } from './resume.js';

const SEND_MS = 15_000;   // Abstand zweier Meldungen der laufenden Stelle
const QUOTE_MAX = 60;

let onReviewer = null;
/** Aktueller Reviewer samt `position`/`marker` (GET /review), null = keiner. */
export function setReviewer(me) { if (onReviewer) onReviewer(me || null); }

// Ein anderer Browser hat den Namen übernommen (409 auf Stelle oder Marker):
// review.js lädt den Stand neu und zeigt den Wähler mit der Erklärung.
let onClaimLost = null;
export function setClaimLostHandler(fn) { onClaimLost = fn; }
const claimLost = (e) => e.message === 'REVIEWER_NOT_CLAIMED' && !!onClaimLost;

// deps: t, article, token, chapters ([{ id, anchor }] in Lesereihenfolge),
//   ensureIdentity, drafts: { list() → [{ key, quote }], open(key) }
// Liefert { markBlock(block), render }.
export function setupReviewProgress({ t, article, token, chapters = [], ensureIdentity, drafts }) {
  const base = `/share/${encodeURIComponent(token)}/review`;
  const RT = readerToken();
  let reviewer = null;
  let marker = null;
  let notice = '';

  const findBlock = (bid) => [...article.querySelectorAll('[data-bid]')].find(b => b.getAttribute('data-bid') === bid) || null;
  const docTop = (node) => window.scrollY + node.getBoundingClientRect().top;

  // Anteil am Text und Kapitel: `bottom` = bis wohin gelesen ist, `at` = Punkt,
  // dessen Kapitel zählt (Dokument-Koordinaten).
  function placeAt(bottom, at) {
    const top = docTop(article);
    const pct = spanDepthPct(bottom, top, top + article.getBoundingClientRect().height);
    let chapter = null;
    for (const c of chapters) {
      const head = document.getElementById(c.anchor);
      if (head && (pct >= 100 || docTop(head) <= at)) chapter = c.id;
    }
    return { pct, chapter_id: chapter };
  }

  // ── Laufende Stelle ────────────────────────────────────────────────────────
  let sent = '';
  let sentAt = 0;
  let timer = null;
  const keyOf = (p) => `${p.bid}:${p.off || 0}`;

  function payloadOf(pos) {
    const block = pos.bid && findBlock(pos.bid);
    if (!block) return null;
    const y = docTop(block) + (Number(pos.off) || 0) * block.getBoundingClientRect().height;
    const view = window.innerHeight - headerHeight();
    return { reader_token: RT, bid: pos.bid, off: pos.off || 0, ...placeAt(y + view, y + view / 2) };
  }

  async function sendPos(pos, final) {
    clearTimeout(timer);
    timer = null;
    if (!reviewer || keyOf(pos) === sent) return;
    const payload = payloadOf(pos);
    if (!payload) return;
    const before = sent;
    sent = keyOf(pos);
    sentAt = Date.now();
    // Beim Verlassen bricht der Browser einen fetch ab. Die Serverzeit bleibt
    // dann unbekannt: beim nächsten Öffnen gewinnt der Stand vom Server.
    if (final) {
      try {
        if (navigator.sendBeacon?.(`${base}/position`, new Blob([JSON.stringify(payload)], { type: 'application/json' }))) return;
      } catch { /* unten per fetch */ }
    }
    try {
      const j = await sendJson(`${base}/position`, 'POST', payload);
      if (j.at) resume.setAt(j.at);
    } catch (e) {
      if (sent === keyOf(pos)) sent = before; // nächste Meldung holt es nach
      if (claimLost(e)) await onClaimLost(e);
    }
  }

  resume.onSave = (pos, final) => {
    if (!reviewer) return;
    const wait = SEND_MS - (Date.now() - sentAt);
    if (final || wait <= 0) { sendPos(pos, final); return; }
    clearTimeout(timer);
    timer = setTimeout(() => sendPos(pos, false), wait);
  };

  // Lokale Stelle gegen die vom Server. `at` ist die Serverzeit der letzten
  // bekannten Meldung: weicht sie ab, hat inzwischen ein anderes Gerät (oder das
  // Verlassen der Seite) gemeldet → Server gilt. Sonst ist lokal weitergelesen.
  // Kein Vergleich mit der Geräteuhr.
  function adopt(server) {
    const local = resume.saved();
    if (server && server.at !== local?.at) {
      sent = keyOf(server);
      resume.offer({ bid: server.bid, off: server.off || 0, frac: (server.pct || 0) / 100, at: server.at });
    } else if (local?.bid) {
      sent = server ? keyOf(server) : '';
      sendPos(local, false);
    }
  }

  // ── Marker ─────────────────────────────────────────────────────────────────
  function paintMarker() {
    article.querySelectorAll('[data-review-mark]').forEach(b => b.removeAttribute('data-review-mark'));
    if (marker) findBlock(marker.bid)?.setAttribute('data-review-mark', t('mark_label'));
  }

  // Liefert den Fehlertext, '' = gespeichert.
  async function saveMarker(place) {
    notice = '';
    try {
      const j = await sendJson(`${base}/marker`, 'POST', { reader_token: RT, ...(place || { bid: null }) });
      marker = place ? { bid: place.bid, pct: place.pct, at: j.at } : null;
      paintMarker();
    } catch (e) {
      const text = errorText(e, t);
      if (claimLost(e)) { await onClaimLost(e); return text; }
      notice = text;
    }
    render();
    return notice;
  }

  async function markBlock(block) {
    const bid = block.getAttribute('data-bid');
    if (!(await ensureIdentity())) return;
    const bottom = docTop(block) + block.getBoundingClientRect().height;
    const failed = await saveMarker({ bid, ...placeAt(bottom, bottom) });
    // Der Streifen steht oben und ist beim Setzen meist nicht im Bild.
    if (failed) window.alert(failed);
  }

  function gotoMarker() {
    const block = marker && findBlock(marker.bid);
    if (!block) return;
    glideWindowTo(() => docTop(block) + block.getBoundingClientRect().height - headerHeight() - 120);
  }

  // ── Streifen über dem Text ─────────────────────────────────────────────────
  const btn = (label, onClick) => {
    const b = el('button', 'share-composer__cancel', label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  };

  function render() {
    document.getElementById('share-review-progress')?.remove();
    const open = drafts.list();
    if (!reviewer && !open.length) return;
    const box = el('section', 'share-review-bar share-review-progress');
    box.id = 'share-review-progress';
    box.setAttribute('aria-label', t('review_heading'));
    if (reviewer) {
      const row = el('div', 'share-review-progress__row');
      row.appendChild(el('p', 'share-review-bar__text', marker ? `${t('mark_label')}: ${marker.pct} %` : t('progress_mark_hint')));
      if (marker) {
        if (findBlock(marker.bid)) row.appendChild(btn(t('mark_goto'), gotoMarker));
        row.appendChild(btn(t('mark_remove'), () => saveMarker(null)));
      }
      box.appendChild(row);
    }
    if (open.length) {
      const row = el('div', 'share-review-progress__row');
      row.appendChild(el('p', 'share-review-progress__label', t('progress_drafts')));
      for (const d of open) {
        const q = d.quote.length > QUOTE_MAX ? d.quote.slice(0, QUOTE_MAX).trimEnd() + '…' : d.quote;
        row.appendChild(btn(q, () => drafts.open(d.key)));
      }
      box.appendChild(row);
    }
    if (reviewer) box.appendChild(el('p', 'share-review-progress__hint', t('progress_hint')));
    const status = el('p', 'share-comments__status', notice);
    status.setAttribute('role', 'status');
    box.appendChild(status);
    article.before(box);
  }

  onReviewer = (me) => {
    const changed = (me?.id ?? null) !== (reviewer?.id ?? null);
    reviewer = me;
    marker = me?.marker || null;
    paintMarker();
    render();
    if (changed && me) adopt(me.position || null);
  };
  render();
  return { markBlock, render };
}
