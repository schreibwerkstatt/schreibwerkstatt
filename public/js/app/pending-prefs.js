// Theme, UI-Sprache, Werkzeug-Kachel der Buch-Übersicht und Fensteraufteilung (layout-prefs.js): lokal sofort wirksam, auf dem Server per PATCH /me/settings
// gemerkt. Scheitert der PATCH (offline, 5xx, Netz weg), bleibt der Wert als
// «ausstehend» in localStorage stehen — der nächste Boot (und das nächste
// `online`) schickt ihn erneut, und bis dahin gewinnt er beim Boot gegen den
// Serverwert. Sonst sprünge die Wahl beim nächsten Laden still zurück.
// Pro Konto gemerkt: ein anderer User im selben Browser erbt nichts.

import { lsGetJSON, lsSetJSON, lsRemove } from '../safe-storage.js';

const KEY = 'sw:pendingPrefs';
// Feld → erwarteter Typ (Strings nur nicht-leer). 'object' = Teil-Änderung: der Server
// führt sie feldweise zusammen, ausstehende sammeln sich ebenso.
const FIELDS = { theme: 'string', locale: 'string', overview_tools_collapsed: 'boolean', layout: 'object' };
const isPatch = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function read(email) {
  const raw = lsGetJSON(KEY, null);
  if (!raw || typeof raw !== 'object' || !email || raw.user !== email) return {};
  const out = {};
  for (const [f, type] of Object.entries(FIELDS)) {
    if (type === 'object' ? isPatch(raw[f]) : typeof raw[f] === type && (type !== 'string' || raw[f])) out[f] = raw[f];
  }
  return out;
}

function write(email, prefs) {
  if (!email) return;
  if (!Object.keys(prefs).length) { lsRemove(KEY); return; }
  lsSetJSON(KEY, { user: email, ...prefs });
}

/** Ausstehende (noch nicht beim Server angekommene) Werte des Kontos. */
export function pendingPrefs(email) {
  return read(email);
}

/** Nach jedem gespeicherten Benutzer-Wert, den `/config` trägt: der Service
 *  Worker beantwortet den nächsten Start aus seiner Kopie, und die kennt die
 *  Änderung sonst erst beim übernächsten. Ohne Service Worker nichts zu tun.
 *  Aufgelöst, sobald die neue Antwort da ist; wirft nie. */
export function refreshConfigCopy() {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker?.controller) return Promise.resolve();
  return fetch('/config?__fresh=1').catch(() => { /* offline: der nächste Start gleicht ab */ });
}

async function send(email, patch) {
  let ok = false;
  try {
    const r = await fetch('/me/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    ok = r.ok;
  } catch { ok = false; }
  if (!ok) return false;
  // Bis dahin ausstehend: wer vorher neu lädt, startete sonst mit dem alten Wert der Kopie.
  await refreshConfigCopy();
  // Nur räumen, was in der Zwischenzeit nicht erneut geändert wurde.
  const cur = read(email);
  for (const [k, v] of Object.entries(patch)) {
    if (!isPatch(v)) { if (cur[k] === v) delete cur[k]; continue; }
    if (!isPatch(cur[k])) continue;
    for (const [f, sent] of Object.entries(v)) if (cur[k][f] === sent) delete cur[k][f];
    if (!Object.keys(cur[k]).length) delete cur[k];
  }
  write(email, cur);
  return true;
}

/** Wert als ausstehend merken, ohne zu schicken (`flushPendingPrefs` schickt). */
export function markPref(email, field, value) {
  if (!Object.hasOwn(FIELDS, field)) return;
  const cur = read(email);
  write(email, { ...cur, [field]: isPatch(value) ? { ...cur[field], ...value } : value });
}

/** Wert merken + an den Server schicken. true = angekommen. */
export function persistPref(email, field, value) {
  if (!Object.hasOwn(FIELDS, field)) return Promise.resolve(false);
  markPref(email, field, value);
  return send(email, { [field]: value });
}

/** Alles Ausstehende erneut schicken (Boot, `online`). */
export function flushPendingPrefs(email) {
  const cur = read(email);
  if (!Object.keys(cur).length) return Promise.resolve(true);
  return send(email, cur);
}
