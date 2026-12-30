'use strict';
// Geteilte DOM-Mini-Helfer für die Reader-Module (Standalone, kein Alpine).

export function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

// DB-Zeitstempel → Date (SSoT: utils/date.js#parseServerTs).
import { parseServerTs as parseTs } from '../utils/date.js';
export { parseTs };

// Locale der Seite (<html lang>, serverseitig aus Accept-Language), verfeinert um
// die Region des Browsers, wenn die Sprache übereinstimmt (de + de-CH → de-CH).
function readerLocale() {
  const lang = (document.documentElement.lang || '').toLowerCase();
  const nav = (navigator.language || '').toLowerCase();
  if (lang && nav.startsWith(lang)) return navigator.language;
  return lang || undefined;
}

// Reader-lokale Browserzeit (anonymer Leser, keine app.timezone-Setting).
// Kurzform ohne Sekunden für die Meta-Zeile, Langform für den Tooltip.
export function fmtDate(iso, style = 'short') {
  const d = parseTs(iso);
  if (isNaN(d)) return String(iso || '');
  const opts = style === 'full'
    ? { dateStyle: 'full', timeStyle: 'short' }
    : { dateStyle: 'medium', timeStyle: 'short' };
  try { return d.toLocaleString(readerLocale(), opts); } catch { return d.toLocaleString(); }
}

// <time datetime> mit Kurzform als Text und Langform als Tooltip.
export function timeEl(iso, cls) {
  const t = el('time', cls, fmtDate(iso));
  const d = parseTs(iso);
  if (!isNaN(d)) t.dateTime = d.toISOString();
  t.title = fmtDate(iso, 'full');
  return t;
}

// Absende-Schutz: `fn` läuft höchstens einmal gleichzeitig, egal ob Knopf,
// Enter oder Strg+Enter auslöst. Ein deaktivierter Knopf allein reicht nicht —
// `form.requestSubmit()` feuert `submit` auch dann.
export function singleFlight(fn) {
  let running = false;
  return async (...args) => {
    if (running) return undefined;
    running = true;
    try { return await fn(...args); } finally { running = false; }
  };
}

// Strg/Cmd+Enter in einem Textfeld löst `fn` aus (Senden ohne Maus).
export function submitOnModEnter(field, fn) {
  field.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); fn(); }
  });
}

const FOCUSABLE = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type=hidden]), [tabindex]:not([tabindex="-1"])';

// Overlay als modalen Dialog auszeichnen: role/aria-modal/aria-labelledby, Tab
// zirkuliert innerhalb von `card`. Landet der Fokus trotzdem ausserhalb (Klick
// in den Hintergrund, fokussierter Knopf beim Neuaufbau entfernt → <body>),
// holt der Dialog ihn zurück, ans zuletzt fokussierte Element — ausser er liegt
// in einem darüber geöffneten Dialog (Namens-Abfrage über dem Composer). Die
// Karte selbst ist fokussierbar: ein Klick auf Text darin (Zitat markieren,
// Hinweis antippen) landet auf ihr statt auf <body>. Liefert `release()`, das den
// Fokus an das vorher fokussierte Element zurückgibt.
export function makeModal(overlay, card, titleEl) {
  const prev = document.activeElement;
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  if (!card.hasAttribute('tabindex')) card.setAttribute('tabindex', '-1');
  let lastFocus = null;
  if (titleEl) {
    if (!titleEl.id) titleEl.id = 'share-dlg-' + Math.random().toString(36).slice(2, 9);
    card.setAttribute('aria-labelledby', titleEl.id);
  }
  overlay.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const items = [...card.querySelectorAll(FOCUSABLE)].filter(n => n.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === card)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  const reclaim = () => {
    if (!overlay.isConnected) return;
    const items = [...card.querySelectorAll(FOCUSABLE)].filter(n => n.offsetParent !== null);
    const target = lastFocus && items.includes(lastFocus) ? lastFocus : (items[0] || card);
    try { target.focus({ preventScroll: true }); } catch {}
  };
  const inOtherDialog = (n) => {
    const dlg = n && n.closest ? n.closest('[aria-modal="true"]') : null;
    return !!dlg && dlg !== card;
  };
  const onFocusIn = (e) => {
    if (card.contains(e.target)) { if (e.target !== card) lastFocus = e.target; return; }
    if (inOtherDialog(e.target)) return;
    reclaim();
  };
  // Entfernter Fokus-Träger meldet kein focusin — nach focusout prüfen, ob der
  // Fokus auf <body> gefallen ist.
  const onFocusOut = () => {
    setTimeout(() => {
      const ae = document.activeElement;
      if (!ae || ae === document.body) reclaim();
    }, 0);
  };
  document.addEventListener('focusin', onFocusIn);
  card.addEventListener('focusout', onFocusOut);
  return function release() {
    document.removeEventListener('focusin', onFocusIn);
    card.removeEventListener('focusout', onFocusOut);
    if (prev && typeof prev.focus === 'function' && document.contains(prev)) {
      try { prev.focus({ preventScroll: true }); } catch {}
    }
  };
}
