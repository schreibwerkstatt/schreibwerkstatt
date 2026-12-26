// Tasten-Beschriftung je Plattform — der eine Ort, an dem entschieden wird, wie
// eine Taste oder ein Kürzel auf dem Bildschirm heisst.
//
// Mac: Modifier als Glyphen in der dort üblichen Reihenfolge ⌃⌥⇧⌘, direkt an
// den Key geklebt (`⇧⌘Z`). Windows/Linux: lokalisierte Namen mit `+`
// (`Strg+Shift+Z`). `mod` = ⌘ auf dem Mac, Strg sonst; `ctrl` = ausdrücklich
// Control auf beiden Plattformen.
//
// Drei Konsumenten, alle über diese Funktionen:
//   - Icon-Tooltips      `withHotkey(label, id)`   → hotkeys.js
//   - Kürzel-Overlay     `kbdKey('alt')`           → editor/shortcuts.js
//   - Fliesstext in i18n `{kbd:mod+shift+Z}`        → i18n.js (tRaw / t)
//
// Framework-frei und ohne i18n-Import: Übersetzungen kommen als `tr`-Funktion
// herein (i18n.js importiert dieses Modul — ein Rück-Import wäre zirkulär).

// Plattform-Erkennung für Tasten-Hinweise. iPad/iPhone zählen mit: eine
// Hardware-Tastatur dort hat ⌘/⌥.
export function detectMac(nav = typeof navigator !== 'undefined' ? navigator : null) {
  if (!nav) return false;
  return /Mac|iPhone|iPad|iPod/.test(nav.platform || '') || /Mac OS X/.test(nav.userAgent || '');
}

const MAC_GLYPHS = { cmdCtrl: '⌘', mod: '⌘', ctrl: '⌃', alt: '⌥', shift: '⇧', backspace: '⌫', del: '⌦' };
// Tasten, die auf dem Mac anders heissen (Laptop-Tastaturen: fn+Pfeil sendet Home/End).
const MAC_KEYS = { home: 'shortcuts.keyMac.home', end: 'shortcuts.keyMac.end', pgup: 'shortcuts.keyMac.pgup', pgdn: 'shortcuts.keyMac.pgdn' };
// Tasten, die es auf dem Mac nicht gibt.
const MAC_ABSENT = new Set(['ins']);
// Namen im Kürzel, die nicht wörtlich angezeigt werden.
const ARROWS = { up: '↑', down: '↓', left: '←', right: '→' };
const MODIFIERS = ['ctrl', 'mod', 'alt', 'shift'];

/**
 * Beschriftung EINER Taste (`shortcuts.key.<name>`). `null` = die Taste gibt
 * es auf dieser Plattform nicht.
 */
export function keyLabel(name, isMac, tr) {
  if (ARROWS[name]) return ARROWS[name];
  if (isMac) {
    if (MAC_ABSENT.has(name)) return null;
    if (MAC_GLYPHS[name]) return MAC_GLYPHS[name];
    if (MAC_KEYS[name]) return tr(MAC_KEYS[name]);
  } else if (name === 'cmdCtrl' || name === 'mod') {
    name = 'ctrl';
  }
  return tr('shortcuts.key.' + name);
}

/**
 * `'mod+shift+Z'` → `{ mod: true, shift: true, key: 'Z' }`. Modifier in
 * beliebiger Reihenfolge, Gross-/Kleinschreibung egal; der Key ist das eine
 * Nicht-Modifier-Token und darf fehlen (`'mod'` → nur ⌘ bzw. Strg, für
 * «⌘-Klick»-Formulierungen). Ein `+` als Key ist nicht vorgesehen.
 */
export function parseCombo(text) {
  const spec = {};
  for (const raw of String(text).split('+')) {
    const tok = raw.trim();
    if (!tok) continue;
    const low = tok.toLowerCase();
    if (MODIFIERS.includes(low)) spec[low] = true;
    else spec.key = tok;
  }
  return spec;
}

// Key-Token → Anzeige. Ein Buchstabe/Ziffer/Zeichen steht wörtlich; ein
// kleingeschriebener Name (`enter`, `esc`, `space`, `click`, `tab`, `up` …)
// wird übersetzt.
// `short`: knapper Name aus `shortcuts.keyShort.<name>`, falls vorhanden
// (Slash-Menü: «⌘Ö» statt «⌘ö (DE/CH) / ; (US)»), sonst der volle.
function keyText(key, isMac, tr, short) {
  if (!key) return '';
  if (key.length > 1 && key === key.toLowerCase()) {
    if (short) {
      const k = 'shortcuts.keyShort.' + key;
      const v = tr(k);
      if (v && v !== k) return v;
    }
    return keyLabel(key, isMac, tr) ?? key;
  }
  return key;
}

/**
 * Anzeigetext eines Kürzels. Mac: `⇧⌘E`; mehrzeichige Keys mit Leerzeichen
 * (`⌃ Enter`), damit sie nicht als ein Wort gelesen werden. Sonst `Strg+Shift+E`.
 */
export function formatCombo(spec, isMac, tr, { short = false } = {}) {
  const key = keyText(spec.key, isMac, tr, short);
  if (isMac) {
    let mods = '';
    if (spec.ctrl) mods += '⌃';
    if (spec.alt) mods += '⌥';
    if (spec.shift) mods += '⇧';
    if (spec.mod) mods += '⌘';
    if (!mods) return key;
    if (!key) return mods;
    return mods + (key.length > 1 ? ' ' : '') + key;
  }
  const parts = [];
  if (spec.ctrl || spec.mod) parts.push(tr('shortcuts.key.ctrl'));
  if (spec.alt) parts.push(tr('shortcuts.key.alt'));
  if (spec.shift) parts.push(tr('shortcuts.key.shift'));
  if (key) parts.push(key);
  return parts.join('+');
}

// `{kbd:mod+shift+Z}` im Übersetzungstext. Doppelpunkt und `+` halten den
// Platzhalter aus der `{name}`-Parameterersetzung heraus.
const KBD_RE = /\{kbd:([^}]+)\}/g;

/** Alle `{kbd:…}`-Platzhalter eines Texts durch die Plattform-Beschriftung ersetzen. */
export function applyKbd(msg, isMac, tr) {
  if (typeof msg !== 'string' || !msg.includes('{kbd:')) return msg;
  return msg.replace(KBD_RE, (_, combo) => formatCombo(parseCombo(combo), isMac, tr));
}
