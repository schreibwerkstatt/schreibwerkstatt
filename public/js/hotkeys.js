// SSoT der Tastenkürzel-Hinweise an einer Aktion: im TOOLTIP ("Fett (⌘B)",
// `withHotkey`) und als kurzer Hinweis nach dem Mausklick (`data-hotkey`,
// shortcut-hint.js).
//
// Das Kürzel-Overlay ([partials/shortcuts.html](../partials/shortcuts.html) + shortcuts-more.html, `?`)
// dokumentiert alle Kürzel vollständig; hier stehen nur die, die zusätzlich an
// einem Icon hängen — der Hinweis soll neben der Aktion stehen, statt im Overlay
// gesucht werden zu müssen. Kürzel ohne Icon (F9-Chef-Taste, Tab-Einrückung im
// Organizer, `?`/`/`) gehören deshalb bewusst NICHT in diese Tabelle. Zweiter
// Anzeigeort neben Icons: Einträge des Slash-Menüs (`hotkey` in
// editor/notebook/toolbar/_shared.js#SLASH_ITEMS).
//
// Die Bindings selbst leben weiterhin dort, wo sie gebraucht werden (index.html,
// editor/notebook/toolbar/keydown.js, cards/*-card.js). Diese Tabelle ist reine
// ANZEIGE — sie bindet nichts. Drift zwischen ihr und dem Overlay ist durch
// tests/unit/hotkey-tips.test.mjs gegated.
import { tRaw } from './i18n.js';
import { formatCombo } from './kbd-format.js';

// `mod` = ⌘ auf dem Mac, Strg sonst. `ctrl` = ausdrücklich Strg/⌃ auf beiden
// Plattformen (Ctrl+Enter für das Lektorat ist nur an ctrlKey gebunden).
// Named Keys (`enter`, `esc`) werden über `shortcuts.key.*` übersetzt.
export const HOTKEYS = {
  palette:       { mod: true, key: 'K' },
  treeSearch:    { mod: true, key: 'P' },
  // Leseansicht → Edit-Modus: die nackte Taste E ist das Hauptkürzel, ⌘/Strg+E
  // die Alternative. Browser-Erweiterungen (Claude in Chrome u.a.) belegen
  // ⌘/Strg+E über chrome.commands und bekommen den Chord vor der Seite — eine
  // Taste ohne Modifier können sie gar nicht registrieren.
  edit:          { key: 'E', also: [{ mod: true, key: 'E' }] },
  save:          { mod: true, key: 'S' },
  runCheck:      { ctrl: true, key: 'enter' },
  // Nächster/voriger Abschnitt (editor/section-nav.js): nackte Taste nur in der
  // Leseansicht, Alt+Bild↓/↑ auch beim Bearbeiten.
  sectionNext:   { key: 'J', also: [{ alt: true, key: 'pgdn' }] },
  sectionPrev:   { key: 'K', also: [{ alt: true, key: 'pgup' }] },
  // Zurück zum vorher geöffneten Abschnitt (editor/section-nav.js).
  sectionBack:   { key: 'B', also: [{ alt: true, key: 'end' }] },
  focusToggle:   { mod: true, shift: true, key: 'E' },
  focusExit:     { key: 'esc' },
  bold:          { mod: true, key: 'B' },
  italic:        { mod: true, key: 'I' },
  hr:            { mod: true, shift: true, key: 'H' },
  // Datumsstempel (keydown.js#_kbDateStamp, an `e.code === 'Semicolon'`):
  // angezeigt nur im Slash-Menü neben «Datum» / «Datum + Zeit».
  dateStamp:     { mod: true, key: 'semicolon' },
  dateTimeStamp: { mod: true, shift: true, key: 'semicolon' },
  // Bubble-Link-Knopf: die Bubble steht nur über einer Markierung, und dort ist
  // Cmd/Ctrl+K «Link» (sonst Palette). Cmd/Ctrl+Shift+K steht im Overlay.
  link:          { mod: true, key: 'K' },
  synonym:       { mod: true, shift: true, key: 'S' },
  // Chat der offenen Karte, alle fünf Chats (editor/aside-hotkeys.js, chat/chat-open-hotkey.js).
  chatOpen:      { mod: true, shift: true, key: '1' },
  pageAblage:    { mod: true, shift: true, key: '8' },
  pageReference: { mod: true, shift: true, key: '9' },
  // Leser-Kommentare in beiden Editoren (editor/lektorat-tuck.js).
  comments:      { mod: true, shift: true, key: 'L' },
  // Leiste kurz gross: hängt am Spaltengriff neben dem Editor (aside-resize.js).
  asideZoom:     { mod: true, shift: true, key: '.' },
  // Höhe zweier Leisten übereinander, drei Stufen reihum (app/pane-hotkeys.js).
  asideSplit:    { mod: true, key: 'F6' },
  // Seitenbaum aus-/einblenden (app/pane-hotkeys.js).
  sidebarToggle: { mod: true, shift: true, key: ',' },
  // «Abschnitt daneben»; Blättern und Tauschen gelten mit dem Fokus auf dem Text der Leiste.
  pagePeek:      { mod: true, shift: true, key: '0' },
  peekPrev:      { key: 'K' },
  peekNext:      { key: 'J' },
  peekSwap:      { key: 'enter' },
  // Zeilenleiste des Nachrichtenverlaufs: Eingang ↔ Ausgang (toolbar/msg-thread.js).
  msgSide:       { key: 'tab' },
  undo:          { mod: true, key: 'Z' },
  redo:          { mod: true, shift: true, key: 'Z' },
  find:          { mod: true, key: 'F' },
  // Suchfeld der offenen Karte (filter-search-hotkey.js).
  filterSearch:  { mod: true, key: 'F' },
  findNext:      { key: 'enter' },
  findPrev:      { shift: true, key: 'enter' },
  // Ersetzen-Feld beider Finder (Notebook, Bucheditor).
  replace:       { key: 'enter' },
  replaceAll:    { mod: true, key: 'enter' },
  // Speichern/Verwerfen in Formularen und Dialogen ($editKeys, Esc): `save` gilt
  // dort ebenso, `cancel` ist der Abbrechen-/Schliessen-Knopf.
  cancel:        { key: 'esc' },
  shortcuts:     { key: '?' },
  pageIdeen:     { mod: true, shift: true, key: '2' },
  dictate:       { mod: true, shift: true, key: 'space' },
  chatSend:      { key: 'enter' },
  // Neues Gespräch in jedem der fünf Chats (chat/chat-new-hotkey.js).
  chatNew:       { mod: true, shift: true, key: 'O' },
  // Vorlesen (Satz vor/zurück, Pause) und Versionsansicht (blättern, wiederherstellen).
  ttsToggle:     { key: 'space' },
  arrowPrev:     { key: 'left' },
  arrowNext:     { key: 'right' },
  viewerRestore: { mod: true, key: 'enter' },
  // Mindmap der Figuren-Werkstatt, Kontextmenü.
  nodeRename:    { key: 'f2' },
  nodeAddChild:  { key: 'tab' },
  nodeAddSibling: { key: 'enter' },
  nodeDelete:    { key: 'del' },
};

// Token-Signatur eines Specs (ohne seine `also`-Kürzel — die prüft der
// Drift-Test einzeln) — dieselben Namen, die das Overlay in seinen
// `<kbd x-text="kbdKey('…')">` benutzt. Grundlage des Drift-Tests.
export function hotkeyTokens(spec) {
  const out = [];
  if (spec.ctrl) out.push('ctrl');
  if (spec.mod) out.push('cmdCtrl');
  if (spec.alt) out.push('alt');
  if (spec.shift) out.push('shift');
  out.push(spec.key);
  return out;
}

/**
 * Anzeigetext eines Kürzels je Plattform (`⇧⌘E` bzw. `Strg+Shift+E`),
 * Formatierung: kbd-format.js#formatCombo.
 */
export function hotkeyText(id, isMac, opts) {
  const spec = HOTKEYS[id];
  if (!spec) return '';
  // `also` = gleichwertige Alternativ-Kürzel, im Tooltip mit ` / ` angehängt.
  // `opts.short`: knappe Tastennamen (kbd-format.js#formatCombo) für enge Orte.
  return [spec, ...(spec.also || [])].map(s => formatCombo(s, isMac, tRaw, opts)).join(' / ');
}

/** `label` + Kürzel in Klammern. Unbekannte ID oder Kürzel schon im Label → unverändert. */
export function hotkeyTip(label, id, isMac) {
  const keys = hotkeyText(id, isMac);
  if (!keys || String(label).includes(keys)) return label;
  return `${label} (${keys})`;
}
