// Tastatur und Fokus der Aktionsmenüs — der gemeinsame Kern von `menu()`
// (menu.js, am Knopf verankert) und `actionMenu` (action-menu.js, teleportiert).
// Beide Mechaniken öffnen und schliessen verschieden, bedient werden sie gleich:
// Pfeile/Home/End wandern, Esc und Tab schliessen und geben den Fokus zurück,
// nach einem Eintrag steht er wieder dort, wo das Menü aufging.

export const MENU_ITEM_SEL = '.context-menu-item, [role^=menuitem]';

const visible = (el) => el.getClientRects().length > 0;

/** Sichtbare Einträge des Menüs, die den Fokus annehmen. */
export function menuItems(panel) {
  return [...(panel?.querySelectorAll(MENU_ITEM_SEL) || [])].filter((it) => !it.disabled && visible(it));
}

/** Kein einziger sichtbarer Eintrag (gesperrte zählen als Eintrag). */
export function menuIsEmpty(panel) {
  return ![...(panel?.querySelectorAll(MENU_ITEM_SEL) || [])].some(visible);
}

/** Pfeile/Home/End: Fokus wandern lassen. `true` = Taste verbraucht. */
export function moveMenuFocus(e, panel) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return false;
  const items = menuItems(panel);
  if (!items.length) return false;
  e.preventDefault();
  const cur = items.indexOf(document.activeElement);
  let next;
  if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = items.length - 1;
  else if (e.key === 'ArrowDown') next = cur < 0 ? 0 : (cur + 1) % items.length;
  else next = cur < 0 ? items.length - 1 : (cur - 1 + items.length) % items.length;
  items[next].focus({ preventScroll: true });
  return true;
}

/** Vor dem Öffnen aufrufen: wohin der Fokus zurückgeht. Steht er noch im Text
 *  (Knopf mit `@mousedown.prevent`), ist es der Text samt Schreibmarke, sonst
 *  der Auslöser — Safari fokussiert einen geklickten Knopf nicht. */
export function menuFocusOrigin(trigger, panel) {
  const active = document.activeElement;
  const el = active && active !== document.body && !panel?.contains(active) ? active : trigger;
  const sel = el?.isContentEditable ? window.getSelection() : null;
  const range = sel?.rangeCount && el.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
  return { el: el || null, range };
}

/** Fokus zurückgeben — nur, wenn er noch im Menü oder nirgends steht: eine
 *  Folgeaktion (Dialog, Formular, Picker) darf ihn behalten. */
export function restoreMenuFocus(origin, panel) {
  const el = origin?.el;
  if (!el?.isConnected) return;
  const active = document.activeElement;
  if (active && active !== document.body && !panel?.contains(active)) return;
  // Vor dem Fokus fragen: focus() setzt in einem Textfeld ohne Marke selbst eine,
  // an den Anfang.
  const sel = window.getSelection();
  const kept = !!sel?.anchorNode && el.contains(sel.anchorNode);
  el.focus?.({ preventScroll: true });
  if (kept || !origin.range || !el.contains(origin.range.startContainer)) return;
  sel.removeAllRanges();
  sel.addRange(origin.range);
}
