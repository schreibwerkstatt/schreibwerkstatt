// Fensteraufteilung des Kontos: Breiten, Höhenteilung, Seitenbaum ausgeblendet
// (Felder: shared/layout-fields.js). Einziger Ort, der sie liest und schreibt.
//
// Jeder Wert liegt doppelt: im localStorage, damit das Fenster beim Start gleich
// richtig steht, und am Konto (app_users.layout_json über pending-prefs.js). Beim
// Boot gewinnt der Server; was hier noch nicht angekommen ist, gewinnt gegen ihn.
import { lsGet, lsSet, lsRemove } from '../safe-storage.js';
import { LAYOUT_FIELDS, layoutValue, mergeLayout } from '../shared/layout-fields.js';
import { pendingPrefs, markPref, flushPendingPrefs } from './pending-prefs.js';

// Feld → Schlüssel im Browser; `cssVar` + `unit`, wo der Wert als Variable auf <html> steht.
const LOCAL = {
  sidebarWidth:    { key: 'sidebar-width', cssVar: '--sidebar-w', unit: 'px' },
  asideWidth:      { key: 'aside-width', cssVar: '--aside-w-user', unit: 'px' },
  asideStackTop:   { key: 'aside-stack-top', cssVar: '--aside-stack-top', unit: '%' },
  motivPanelWidth: { key: 'sw:motiv:panel-width' },
  sidebarHidden:   { key: 'sidebar-hidden' },
};
// Konto, dem die Kopie in diesem Browser gehört.
const OWNER_KEY = 'layout-owner';
// Pfeiltasten am Griff speichern je Druck: gesammelt schicken.
const SEND_DELAY_MS = 800;

let owner = null;
let early = {}; // vor der Antwort von /config verstellt
let sendTimer = null;

/** Gespeicherter Wert oder null (= CSS-Default). */
export function layoutPref(field) {
  const raw = lsGet(LOCAL[field].key);
  if (raw === null) return null;
  return layoutValue(field, LAYOUT_FIELDS[field].flag ? raw === '1' : parseFloat(raw));
}

function writeLocal(field, value) {
  const { key } = LOCAL[field];
  if (value === null) lsRemove(key);
  else lsSet(key, value === true ? '1' : String(value));
}

/** Gespeicherten Wert nach <html> bringen; ohne Wert gilt der CSS-Default. */
export function showLayoutPref(field) {
  const { cssVar, unit } = LOCAL[field];
  if (!cssVar) return;
  const value = layoutPref(field);
  const { style } = document.documentElement;
  if (value === null) style.removeProperty(cssVar);
  else style.setProperty(cssVar, value + unit);
}

/** Verstellt: zeigen, im Browser und am Konto merken. null = zurück auf Default. */
export function setLayoutPref(field, value) {
  const next = layoutValue(field, value);
  writeLocal(field, next);
  // Nicht aus dem Speicher gelesen: er kann gesperrt oder voll sein.
  const { cssVar, unit } = LOCAL[field];
  if (cssVar) {
    const { style } = document.documentElement;
    if (next === null) style.removeProperty(cssVar); else style.setProperty(cssVar, next + unit);
  }
  if (!owner) { early[field] = next; return; }
  markPref(owner, 'layout', { [field]: next });
  clearTimeout(sendTimer);
  const email = owner;
  sendTimer = setTimeout(() => flushPendingPrefs(email), SEND_DELAY_MS);
}

/**
 * Nach /config: Stand des Kontos übernehmen. `server` undefined = die Antwort kennt das
 * Feld nicht (alte Kopie des Service Workers), dann bleibt der Browser-Stand.
 * @returns {boolean} true = Stand übernommen
 */
export function initLayoutPrefs(email, server) {
  if (!email) return false;
  owner = email;
  const moved = early;
  early = {};
  if (Object.keys(moved).length) markPref(email, 'layout', moved);
  if (!server) return false;
  const fields = Object.keys(LOCAL);
  const prevOwner = lsGet(OWNER_KEY);
  // Kopie ohne Besitzer: was hier verstellt ist und das Konto noch nicht kennt, übernehmen.
  if (!prevOwner) {
    const pending = pendingPrefs(email).layout || {};
    const adopt = {};
    for (const f of fields) {
      const value = layoutPref(f);
      if (value !== null && !Object.hasOwn(server, f) && !Object.hasOwn(pending, f)) adopt[f] = value;
    }
    if (Object.keys(adopt).length) markPref(email, 'layout', adopt);
  }
  const want = mergeLayout(server, pendingPrefs(email).layout);
  for (const f of fields) {
    writeLocal(f, want[f] ?? null);
    showLayoutPref(f);
  }
  lsSet(OWNER_KEY, email);
  return true;
}
