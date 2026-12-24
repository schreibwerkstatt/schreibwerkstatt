// Gehört der sessionStorage dieses Tabs wirklich diesem Tab? Ein dupliziertes
// Browser-Tab erbt eine Kopie des sessionStorage seines Originals. Darin liegen
// die Vermerke abgeschickter Saves (repo/save-ids.js `own_save_ids:*`,
// editor/notebook/sent-saves.js `notebook_sent_saves:*`) — sie entscheiden, ob
// ein Server-Stand als «eigener verspäteter Save» gilt und ungemergt
// überschrieben werden darf. Die Kopie hielte die In-Flight-Saves des
// Originals für eigene; das Duplikat überschriebe dessen Fortschritt.
//
// Erkennung ohne Warten: der sessionStorage trägt eine Sitzungskennung, und
// jeder lebende Tab meldet seine Kennung als Lebenszeichen in localStorage
// (Heartbeat, beim Verlassen geräumt). Findet ein frisch geladener Tab für die
// geerbte Kennung ein frisches Lebenszeichen, lebt das Original noch — der Tab
// ist ein Duplikat: Vermerke räumen, eigene Kennung ziehen. Ein Neuladen ist
// kein Duplikat: `pagehide` des alten Ladevorgangs hat das Lebenszeichen
// geräumt. Fehlt `pagehide` (Absturz), räumt der neue Tab die Vermerke ebenfalls
// — das kostet nur die Abkürzung, der Block-Merge greift dann wie ohne Vermerk.

import { getTabId } from './tab-id.js';

const SESSION_KEY = 'sw_tab_session';
const ALIVE_PREFIX = 'sw_tab_alive:';
// Vermerke, die nur dem Tab gehören, der die Saves abgeschickt hat.
export const TAB_OWNED_PREFIXES = ['own_save_ids:', 'notebook_sent_saves:'];
const HEARTBEAT_MS = 30 * 1000;
// Weit über dem Heartbeat: versteckte Tabs takten Timer auf einmal pro Minute.
export const TAB_ALIVE_STALE_MS = 5 * 60 * 1000;

let _checked = false;
let _sid = null;
let _timer = null;

function _newSid() { return `${getTabId()}-${Date.now().toString(36)}`; }

function _readAlive(sid) {
  try {
    const raw = localStorage.getItem(ALIVE_PREFIX + sid);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function _writeAlive() {
  try { localStorage.setItem(ALIVE_PREFIX + _sid, JSON.stringify({ tab: getTabId(), at: Date.now() })); } catch { /* voll/gesperrt */ }
}

function _clearAlive() {
  try {
    const cur = _readAlive(_sid);
    if (cur?.tab === getTabId()) localStorage.removeItem(ALIVE_PREFIX + _sid);
  } catch { /* ignore */ }
}

function _resetTabOwned() {
  try {
    const keys = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && TAB_OWNED_PREFIXES.some((p) => k.startsWith(p))) keys.push(k);
    }
    for (const k of keys) sessionStorage.removeItem(k);
  } catch { /* gesperrt */ }
}

// Einmal je Ladevorgang, vor dem ersten Lesen der Vermerke. Liefert true, wenn
// der Tab als Duplikat erkannt und seine Vermerke geräumt wurden.
export function ensureOwnTabSession(now = Date.now()) {
  if (_checked) return false;
  _checked = true;
  let duplicate = false;
  try {
    const inherited = sessionStorage.getItem(SESSION_KEY);
    const alive = inherited ? _readAlive(inherited) : null;
    duplicate = !!(alive && alive.tab !== getTabId() && typeof alive.at === 'number' && now - alive.at < TAB_ALIVE_STALE_MS);
    if (duplicate) _resetTabOwned();
    _sid = duplicate || !inherited ? _newSid() : inherited;
    sessionStorage.setItem(SESSION_KEY, _sid);
  } catch { return false; }
  _writeAlive();
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function' && !_timer) {
    _timer = setInterval(_writeAlive, HEARTBEAT_MS);
    _timer.unref?.();
    // Back-Forward-Cache: beim Parken räumen, beim Zurückkehren neu melden.
    window.addEventListener('pagehide', _clearAlive);
    window.addEventListener('pageshow', _writeAlive);
  }
  return duplicate;
}

// Nur für Tests: Zustand des Moduls zurücksetzen.
export function _resetTabSessionForTest() {
  _checked = false;
  _sid = null;
  if (_timer) { clearInterval(_timer); _timer = null; }
}
