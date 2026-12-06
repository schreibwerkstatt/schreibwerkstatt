// Save-Ausfall eines Abschnitts, gemeldet an /telemetry/js-error (kind 'save').
//
// Ein Ausfall, der nie beim Server ankommt (hängende Verbindung, WLAN-Wechsel,
// Proxy), hinterlässt dort keine Spur: kein Log, keine Revision, kein 409. Was
// geschah, weiss nur der Client. Melden kann er es aber erst, wenn die
// Verbindung zurück ist — eine Meldung mitten im Ausfall hinge in derselben
// Leitung. Darum sammelt jeder gescheiterte Save in einen Ausfall-Datensatz pro
// Abschnitt, und der erste gelungene Save meldet ihn als EINE Zeile: wie lange,
// wie viele Fehlversuche welcher Art, ob dazwischen neu geladen wurde.
//
// sessionStorage, weil genau der Reload mitten im Ausfall der Fall ist, den die
// Meldung erklären soll; pro Tab, weil der Ausfall einer Edit-Session gehört.
//
// GEWOLLT OFFLINE: war der Browser bei JEDEM Fehlversuch offline
// (`navigator.onLine === false`), ist das kein Speicherfehler, sondern Schreiben
// ohne Netz — der Entwurf lag die ganze Zeit lokal (draft-storage.js). Dann geht
// statt der js_errors-Zeile das Nutzungs-Event `edit.offline` (Dauer, Versuche,
// Zeichen-Zuwachs, Reloads). **Why:** auf Prod schrieb eine Autorin mit
// angeheftetem Buch stundenlang offline; drei «Save-Ausfälle» mit
// online=false/false überdeckten in der Diagnose die echten Ausfälle.
import { isServerUnreachable } from '../../app/boot/reachability.js';
import { trackUsageEvent } from '../../usage-event.js';
import { htmlToText } from '../../utils/html.js';

const KEY_PREFIX = 'notebook_save_outage:';
// Ein Datensatz, dessen letzter Fehlversuch so lange her ist, gehört nicht mehr
// zum jetzt gelungenen Save — er wird verworfen statt gemeldet.
const STALE_MS = 6 * 60 * 60 * 1000;

function read(pageId) {
  try {
    const raw = sessionStorage.getItem(KEY_PREFIX + pageId);
    const rec = raw ? JSON.parse(raw) : null;
    return rec && typeof rec.since === 'number' ? rec : null;
  } catch { return null; }
}

function write(pageId, rec) {
  try { sessionStorage.setItem(KEY_PREFIX + pageId, JSON.stringify(rec)); } catch { /* gesperrt/voll: keine Meldung, Save unberührt */ }
}

function clear(pageId) {
  try { sessionStorage.removeItem(KEY_PREFIX + pageId); } catch { /* ignore */ }
}

function online() {
  return typeof navigator === 'undefined' ? null : navigator.onLine !== false;
}

// Galt der Server bei diesem Fehlversuch als unerreichbar
// (app/boot/reachability.js)? Zeigt, ob die Erkennung den Ausfall sah.
function serverDown() {
  return isServerUnreachable();
}

// Gescheiterter Save (Netz/Server/Konflikt …). `kind` aus save-errors.js bzw.
// 'conflict'; `status` der HTTP-Status, falls es eine Antwort gab.
// `editor`: notebook/focus (für `edit.offline`); `chars` bzw. `baseHtml`:
// letzter gespeicherter Stand — zählt nur beim ersten Fehlversuch (Basis des
// Zeichen-Zuwachses), `baseHtml` wird nur dann gemessen.
export function noteSaveOutage(pageId, { kind, status = null, reason = null, editor = null, chars = null, baseHtml = null } = {}, now = Date.now()) {
  if (pageId == null || !kind) return;
  const prev = read(pageId);
  if (!prev && chars == null && typeof baseHtml === 'string') chars = textChars(baseHtml);
  const rec = prev || {
    since: now, count: 0, kinds: {}, reloads: 0, onlineAtStart: online(), allOffline: true,
    charsAtStart: Number.isFinite(chars) ? chars : null,
  };
  if (online() !== false) rec.allOffline = false;
  if (editor && !rec.editor) rec.editor = editor;
  if (serverDown()) rec.unreachableSeen = true;
  rec.count++;
  rec.kinds[kind] = (rec.kinds[kind] || 0) + 1;
  rec.last = now;
  rec.lastKind = kind;
  rec.lastStatus = typeof status === 'number' ? status : null;
  if (reason) rec.lastReason = String(reason).slice(0, 32);
  rec.onlineAtLast = online();
  write(pageId, rec);
}

// Edit-Session startet (auch nach einem Reload): ein offener Ausfall dieses
// Tabs bekommt einen Reload vermerkt.
export function noteEditStartDuringOutage(pageId) {
  const rec = read(pageId);
  if (!rec) return;
  rec.reloads++;
  write(pageId, rec);
}

// Reiner Formatierer, getrennt testbar. Eine Zeile, deutsch wie die übrigen
// Admin-Diagnosezeilen.
export function formatOutage(pageId, rec, now = Date.now()) {
  const secs = Math.round((now - rec.since) / 1000);
  const kinds = Object.entries(rec.kinds).map(([k, n]) => `${k}×${n}`).join(', ');
  const parts = [
    `Save-Ausfall Abschnitt ${pageId}: ${rec.count} Fehlversuch(e) über ${secs}s (${kinds})`,
    `letzter ${rec.lastKind}${rec.lastStatus != null ? ' ' + rec.lastStatus : ''}${rec.lastReason ? ' via ' + rec.lastReason : ''}`,
    `online=${rec.onlineAtStart}/${rec.onlineAtLast}`,
  ];
  if (rec.unreachableSeen) parts.push('erkannt=unerreichbar');
  if (rec.reloads) parts.push(`Reloads=${rec.reloads}`);
  return parts.join(' · ');
}

// Textlänge wie die Stats (Tags → Leerzeichen, Whitespace zusammengefasst).
export function textChars(html) {
  return htmlToText(html || '').replace(/\s+/g, ' ').trim().length;
}

// Save gelungen: offenen Ausfall melden und schliessen. `chars` bzw. `html`:
// der jetzt gespeicherte Stand (`html` wird nur bei offenem Ausfall gemessen —
// kein Parse je Autosave).
export function noteSaveRecovered(pageId, now = Date.now(), { chars = null, html = null } = {}) {
  const rec = read(pageId);
  if (!rec) return;
  if (chars == null && typeof html === 'string' && rec.allOffline === true) chars = textChars(html);
  clear(pageId);
  if (now - (rec.last || rec.since) > STALE_MS) return;
  if (rec.allOffline === true) {
    const gained = Number.isFinite(chars) && Number.isFinite(rec.charsAtStart) ? Math.max(0, chars - rec.charsAtStart) : undefined;
    trackUsageEvent('edit.offline', {
      editor: rec.editor || 'notebook',
      durationSec: Math.max(0, Math.round((now - rec.since) / 1000)),
      attempts: rec.count,
      chars: gained,
      reloads: rec.reloads || 0,
    });
    return;
  }
  const report = typeof window !== 'undefined' ? window.__reportClientError : null;
  if (typeof report !== 'function') return;
  report({
    kind: 'save',
    message: formatOutage(pageId, rec, now),
    stack: null,
    source: 'notebook-save',
    line: null,
    col: null,
    pageUrl: typeof location !== 'undefined' ? location.href : null,
  });
}

// Nur für Tests: der Datensatz, wie er liegt.
export function _readOutage(pageId) { return read(pageId); }
