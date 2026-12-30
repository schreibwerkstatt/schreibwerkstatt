// «Als Pendenz festhalten»: ein Analyse-Befund wird zur Idee an seiner Stelle.
// Ein Kern für alle Befund-Oberflächen (Kapitel-/Buchbewertung, Kontinuität,
// Redundanz, Erzählprofil, Plot-, Motiv- und Figur-Prüfung) — keine Karte baut ihren eigenen Schreibweg.
//
// - Schreiben über denselben Weg wie die Ideen-Karte (repo/ideen-queue.js#createIdee:
//   POST /ideen, offline vorgemerkt, Idempotenz-Schlüssel).
// - Herkunft `source: { kind, ref }` (lib/ideen-status.js#IDEE_SOURCE_KINDS).
//   `ref` ist der Schlüssel des Befunds; ohne eigenen Schlüssel der Hash aus Anker
//   und Text. Der Server legt denselben Befund je Person nur einmal an und
//   antwortet dann mit der vorhandenen Idee (`duplicate: true`).
// - Ein Klick, kein Dialog: der Befundtext wird die Idee, bearbeitet wird sie
//   im Ideen-Board. Rückmeldung über den Toast.
//
// Zwei Einstiege, ein Knopf-Markup (CAPTURE_BTN_CLASS + Icon):
// - Alpine-Templates: `<button x-idee-capture="{ kind, ref?, text, pageId?, chapterId? }"></button>`,
//   Element leer — die Direktive setzt Klasse, Icon, Tooltip und Klick.
// - Per `x-html` gerenderte Befunde (book/review.js): `ideeCaptureButtonHtml()`
//   im String, Klick per Delegation am Container über `captureFromReviewClick`.

import { createIdee } from '../repo/ideen-queue.js';
import { tFetchError, tLive } from '../i18n.js';
import { escHtml } from '../utils.js';
import { IDEE_MAX_LEN } from './ideen-shared.js';
import { bumpIdeenCount, notifyIdeenChanged } from './ideen-notify.js';

export const CAPTURE_BTN_CLASS = 'icon-btn icon-btn--ghost idee-capture-btn';
const DONE_CLASS = 'idee-capture-btn--done';
const ICON = '<svg class="icon" aria-hidden="true"><use href="/icons.svg#lightbulb"/></svg>';


/** FNV-1a (32 bit) als Base36 — kurzer, stabiler Schlüssel für einen Befundtext. */
export function textHash(s) {
  let h = 0x811c9dc5;
  const str = String(s || '');
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/** Text einer Idee aus einem Befund: Teile mit Zeilenumbruch, getrimmt, gedeckelt. */
export function ideeTextFrom(...parts) {
  const text = parts.map(p => String(p ?? '').trim()).filter(Boolean).join('\n');
  return text.length > IDEE_MAX_LEN ? text.slice(0, IDEE_MAX_LEN - 1).trimEnd() + '…' : text;
}

/**
 * Request-Body für POST /ideen. Anker: Abschnitt vor Kapitel, keiner = Buch-Idee.
 * Ohne `ref` zählt der Hash aus Anker und Text als Befund-Schlüssel.
 */
export function ideeCaptureBody({ bookId, kind, ref, text, pageId, chapterId }) {
  const content = ideeTextFrom(text);
  const anchor = pageId != null ? { page_id: pageId } : chapterId != null ? { chapter_id: chapterId } : {};
  const anchorKey = pageId != null ? `p${pageId}` : chapterId != null ? `c${chapterId}` : 'b';
  const sourceRef = String(ref || `h:${anchorKey}:${textHash(content)}`).slice(0, 200);
  return { book_id: bookId, content, ...anchor, source: { kind, ref: sourceRef } };
}

/**
 * Befund als Idee festhalten. Liefert `{ ok, duplicate?, row? }`; Rückmeldung
 * (Erfolg, schon festgehalten, Fehler) zeigt der Toast.
 */
export async function captureFindingAsIdee(spec) {
  const app = window.__app;
  const bookId = parseInt(window.Alpine?.store('nav')?.selectedBookId, 10) || null;
  const toast = (message, severity) => app?._showJobToast?.({ message, severity, jobType: null, bookId });
  if (!bookId || !spec?.kind) return { ok: false };
  const body = ideeCaptureBody({ ...spec, bookId });
  if (!body.content) return { ok: false };
  try {
    const row = await createIdee(body);
    if (row?.duplicate) {
      toast(tLive('ideen.capture.duplicate'), 'ok');
      return { ok: true, duplicate: true, row };
    }
    // Der Server legt sie ggf. an einen anderen Anker (Einabschnitts-Kapitel →
    // Abschnitt, lib/idee-anchor.js) — gezählt wird, wo sie wirklich hängt.
    bumpIdeenCount(row?.page_id != null || row?.chapter_id != null ? row : body);
    notifyIdeenChanged();
    toast(tLive('ideen.capture.done'), 'ok');
    return { ok: true, row };
  } catch (e) {
    console.error('[captureFindingAsIdee]', e);
    toast(tLive('ideen.capture.error', { error: tFetchError(e) }), 'err');
    return { ok: false };
  }
}

// Knopf nach erfolgreichem Festhalten: Haken-Optik + anderer Tooltip. Nur für
// diese Sitzung — nach dem Neuladen sperrt der Server die Dublette.
function _markDone(btn) {
  btn.classList.add(DONE_CLASS);
  const tip = tLive('ideen.capture.doneTip');
  btn.setAttribute('data-tip', tip);
  btn.setAttribute('aria-label', tip);
}

async function _runFromButton(btn, spec) {
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    const r = await captureFindingAsIdee(spec);
    if (r.ok) _markDone(btn);
  } finally {
    btn.disabled = false;
  }
}

/** Knopf-Markup für per `x-html` gerenderte Befunde (Werte escaped). */
export function ideeCaptureButtonHtml(translate = tLive) {
  const tip = escHtml(translate('ideen.capture.action'));
  return `<button type="button" class="${CAPTURE_BTN_CLASS}" data-idee-capture data-tip="${tip}" aria-label="${tip}">${ICON}</button>`;
}

/**
 * Delegierter Klick am Container einer per `x-html` gerenderten Bewertung:
 * greift nur, wenn ein `[data-idee-capture]`-Knopf getroffen ist. Text = der
 * Listenpunkt (bei Empfehlungen ohne Prio-/Kategorie-Plakette).
 */
export function captureFromReviewClick(ev, { kind, chapterId = null } = {}) {
  const btn = ev?.target?.closest?.('[data-idee-capture]');
  if (!btn) return;
  ev.preventDefault();
  ev.stopPropagation();
  const li = btn.closest('li');
  const text = (li?.querySelector('.rec-text') || li)?.textContent || '';
  _runFromButton(btn, { kind, chapterId, text });
}

/** Alpine-Direktive `x-idee-capture="{ kind, ref?, text, pageId?, chapterId? }"`, Element leer. */
export function registerIdeeCapture() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.directive('idee-capture', (el, { expression }, { evaluateLater, effect, cleanup }) => {
    const get = evaluateLater(expression);
    const tip = tLive('ideen.capture.action');
    el.setAttribute('type', 'button');
    el.className = `${el.className ? el.className + ' ' : ''}${CAPTURE_BTN_CLASS}`;
    el.setAttribute('data-tip', tip);
    el.setAttribute('aria-label', tip);
    el.innerHTML = ICON;
    // POST /ideen verlangt Schreibrecht — ohne gäbe es nur einen Fehler-Toast.
    effect(() => { el.hidden = !window.__app?.canEdit(); });
    // Spec erst beim Klick lesen: der Befund kann sich seit dem Rendern geändert haben.
    const onClick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      get((spec) => { _runFromButton(el, spec); });
    };
    el.addEventListener('click', onClick);
    cleanup(() => el.removeEventListener('click', onClick));
  });
}
