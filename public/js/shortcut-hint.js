// Kürzel-Hinweis nach dem Mausklick: wer eine Aktion anklickt, die auch ein
// Tastenkürzel hat, sieht am unteren Rand kurz «Speichern: ⌘S». Der Tooltip
// nennt das Kürzel vor dem Klick, dieser Hinweis im Moment danach — dann, wenn
// man es sich merken kann.
//
// Verdrahtung: `data-hotkey="<id>"` am angeklickten Element, ID aus
// hotkeys.js#HOTKEYS (auch gebunden, `null` = gerade kein Kürzel). Die Pflicht
// (jeder `withHotkey`-Knopf, jeder Speichern-/Abbrechen-Knopf eines
// `$editKeys`-Formulars) prüft tests/unit/hotkey-tips.test.mjs.
//
// Kein Hinweis: bei Tastatur-Auslösung (Enter/Leertaste auf dem Knopf →
// `detail === 0`), bei Touch/Stift, im Fokus-Editor (ablenkungsfrei) und wenn
// der User ihn in den Einstellungen abgeschaltet hat.
import { HOTKEYS, hotkeyText } from './hotkeys.js';
import { mountInTopLayer } from './fullscreen.js';
import { getUserPref, setUserPref } from './local-prefs.js';
import { tRaw } from './i18n.js';

export const SHORTCUT_HINT_MS = 4000;
// Erst nach dem Klick-Handler anzeigen: ein Dialog, den der Klick öffnet oder
// schliesst, entscheidet, in welcher Ebene der Hinweis sichtbar ist.
const SHOW_DELAY_MS = 120;
const PREF_KEY = 'shortcutHints';

const userEmail = () => window.Alpine?.store('session')?.currentUser?.email;

export function shortcutHintsEnabled() {
  return getUserPref(userEmail(), PREF_KEY, true) !== false;
}
export function setShortcutHintsEnabled(on) {
  setUserPref(userEmail(), PREF_KEY, !!on);
  if (!on) hideShortcutHint();
}

/** Kürzel-ID eines Klicks oder `null`, wenn er keinen Hinweis auslöst. */
export function hintIdForClick(event, pointerType) {
  if (!event.detail) return null;
  if (pointerType === 'touch' || pointerType === 'pen') return null;
  const id = event.target?.closest?.('[data-hotkey]')?.getAttribute('data-hotkey');
  return id && Object.hasOwn(HOTKEYS, id) ? id : null;
}

/** Name der Aktion ohne das Kürzel, das manche Beschriftungen selbst nennen. */
export function stripKeys(label, keys) {
  return String(label || '').replace(` (${keys})`, '').trim();
}

// `data-hotkey-label` (das Kürzel heisst anders als der Knopf), aria-label, sonst der erste sichtbare Text (Zähler-Badges dahinter bleiben weg).
function actionLabel(el) {
  const aria = el.getAttribute('data-hotkey-label') || el.getAttribute('aria-label');
  if (aria) return aria;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.data.trim() && n.parentElement.getClientRects().length) return n.data.trim();
  }
  return '';
}

let _el = null;
let _showTimer = null;
let _hideTimer = null;

function mount() {
  const dialogs = document.querySelectorAll('dialog[open]');
  mountInTopLayer(_el, dialogs[dialogs.length - 1]);
}

export function hideShortcutHint() {
  clearTimeout(_showTimer);
  clearTimeout(_hideTimer);
  _el?.remove();
}

function show(label, keys) {
  if (!_el) {
    _el = document.createElement('div');
    _el.className = 'shortcut-hint';
    // Reine Maus-Lernhilfe: Screenreader-Nutzer lösen Aktionen ohnehin per
    // Tastatur aus und bekämen sonst bei jedem Klick eine Zusatzansage.
    _el.setAttribute('aria-hidden', 'true');
    _el.append(document.createElement('span'), document.createElement('kbd'));
    _el.firstChild.className = 'shortcut-hint-label';
  }
  _el.firstChild.textContent = label ? `${label}:` : tRaw('shortcutHint.fallback');
  _el.lastChild.textContent = keys;
  mount();
  _hideTimer = setTimeout(hideShortcutHint, SHORTCUT_HINT_MS);
}

let _installed = false;
export function installShortcutHints() {
  if (_installed || typeof document === 'undefined') return;
  _installed = true;
  let pointerType = 'mouse';
  window.addEventListener('pointerdown', (e) => { pointerType = e.pointerType; }, { capture: true, passive: true });
  // Capture: der Klick-Handler darf Beschriftung und Knopf danach austauschen.
  window.addEventListener('click', (e) => {
    const id = hintIdForClick(e, pointerType);
    if (!id || window.__app?.focusActive || !shortcutHintsEnabled()) return;
    const keys = hotkeyText(id, !!window.Alpine?.store('shell')?.isMac);
    const label = stripKeys(actionLabel(e.target.closest('[data-hotkey]')), keys);
    hideShortcutHint();
    _showTimer = setTimeout(() => show(label, keys), SHOW_DELAY_MS);
  }, true);
  // Schliesst der Dialog, in dem der Hinweis hängt (Speichern nach Server-
  // Antwort), zieht er in die Ebene darunter um. `close` steigt nicht auf.
  document.addEventListener('close', () => { if (_el?.isConnected) mount(); }, true);
}
