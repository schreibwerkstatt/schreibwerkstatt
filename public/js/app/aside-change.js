// Einziger Ort, der den Zustand der Leisten und der Ablage ändert: `asideSlot`,
// `asideSecond`, `asideRecent`, `asideZoom`, `ablagePanelOpen`, `ablageOnTop` und die
// Chats neben einer Werkstatt (`$store.shell.boardChats`).
// `asideStep` rechnet rein aus Zustand und Aktion den nächsten Zustand, `changeAsides`
// schreibt ihn an die Wurzel, `moveAsides` lässt dazu die Spalten laufen.
// Wo danach etwas steht: window-layout.js. Gegated: aside-split-single-place.test.mjs;
// durchgespielt: aside-states.test.mjs.
//
//   { type: 'open', slot }          zuletzt geöffnet oben, die bisher obere darunter
//   { type: 'close', slot }         nur diese; eine zweite bleibt
//   { type: 'clear' }               beide zu, die Ablage bleibt
//   { type: 'clearColumn' }         die ganze Spalte der Ansicht zu, samt Ablage darin
//   { type: 'place', halves }       beide Hälften bestimmen, oben zuerst; 'ablage' zählt mit
//   { type: 'swap' }                oben und unten tauschen
//   { type: 'front', slot }         hinter der Ablage hervor; die Ablage schliesst
//   { type: 'ablage', open }
//   { type: 'zoom', on }            «kurz gross» für die Spalte der Ansicht, ohne `on` umschalten;
//                                   nur, wo sie daneben steht
//   { type: 'chat', board, open }   Chat neben der Werkstatt `board`; endet «kurz gross»
//   { type: 'shrink' }              kein Platz mehr für zwei
//   { type: 'follow', slots, zoom } Abschnittswechsel: genau diese, oben zuerst
import { asideLayout, layoutInput, shellOf } from './window-layout.js';
import { asideModule } from './aside-modules.js';
import { layoutFits } from './layout-mq.js';
import { moveLayout } from './layout-move.js';

const RECENT_MAX = 3;

// Spalte der Hauptebene (Notebook-Editor, Kapitelbewertung): ihr «kurz gross» ist `asideZoom`.
const hasOwnColumn = (l) => l.column || l.kapitelAside;

/**
 * @param {object} s  wie bei `asideLayout`, dazu `zoom`, `recent`, `chats` (Board →
 *   { open, zoom }) und `ablageAllowed` (die Ablage wäre hier zu sehen, wenn sie offen ist)
 * @param {object} a  Aktion
 * @returns {{slot, second, ablageOpen, ablageOnTop, zoom, recent, chats}}
 */
export function asideStep(s, a) {
  const at = (n) => asideLayout({ ...s, ...n, ablageShown: n.ablageOpen && s.ablageAllowed });
  const now = { slot: s.slot || null, second: s.second || null, ablageOpen: !!s.ablageOpen, ablageOnTop: !!s.ablageOnTop };
  const next = { ...now };
  const was = at(now);
  const open = [now.slot, now.second].filter(Boolean);
  const only = (slot) => { next.slot = slot || null; next.second = null; };
  const other = (slot) => open.find(o => o !== slot) || null;
  let zoom = !!s.zoom;
  let recent = s.recent || [];
  let chats = s.chats || {};
  const setChat = (board, chat) => { chats = { ...chats, [board]: chat }; };
  // Berührt nur das eine Board: es räumt auch auf, während eine andere Ansicht offen ist.
  if (a.type === 'chat') {
    setChat(a.board, { open: !!a.open, zoom: false });
    return { ...now, zoom, recent, chats };
  }
  const board = chats[s.view] ? s.view : null;

  switch (a.type) {
    case 'open': {
      const fresh = !open.includes(a.slot);
      const pairs = fresh && s.pairFits && s.view === 'notebook' && asideModule(a.slot)?.view !== 'kapitel';
      next.slot = a.slot;
      next.second = (pairs && open.find(o => asideModule(o)?.view !== 'kapitel' && o !== was.behind)) || null;
      if (fresh) next.ablageOnTop = false;
      break;
    }
    case 'close': if (open.includes(a.slot)) only(other(a.slot)); break;
    case 'clear': only(null); break;
    case 'clearColumn':
      only(null);
      if (at(next).column || (was.ablage && was.ablage !== 'top')) next.ablageOpen = false;
      if (board) setChat(board, { open: false, zoom: false });
      break;
    case 'place': {
      [next.slot = null, next.second = null] = a.halves.filter(h => h && h !== 'ablage');
      // Oben rechts hängend (schmales Fenster) gehört die Ablage zu keiner Hälfte.
      if (was.ablage === 'notebook' || a.halves.includes('ablage')) next.ablageOpen = a.halves.includes('ablage');
      next.ablageOnTop = a.halves[0] === 'ablage';
      break;
    }
    case 'swap':
      if (was.ablage && was.ablage !== 'top') next.ablageOnTop = !now.ablageOnTop;
      else [next.slot, next.second] = [now.second, now.slot];
      break;
    case 'front': next.slot = a.slot; next.second = other(a.slot); next.ablageOpen = false; break;
    case 'ablage':
      next.ablageOpen = !!a.open;
      if (a.open) next.ablageOnTop = true;
      break;
    case 'zoom':
      // Unter dem Text ist sie schon so breit wie er: der Zustand schlüge erst beim Verbreitern durch.
      if (!was.beside) break;
      if (board) setChat(board, { ...chats[board], zoom: chats[board].open && (a.on ?? !chats[board].zoom) });
      else zoom = a.on ?? !zoom;
      break;
    // Nie die verdeckte behalten: sonst tauschte die sichtbare gegen sie.
    case 'shrink': if (now.second) only(other(was.behind)); break;
    case 'follow': [next.slot = null, next.second = null] = a.slots; break;
    default: throw new Error(`asideStep: ${a.type}`);
  }

  // Die neu gewählte Leiste stünde sonst unsichtbar hinter der Ablage.
  if (['open', 'place'].includes(a.type) && next.slot && at(next).behind === next.slot) next.ablageOpen = false;
  // «Kurz gross» gilt, solange die Spalte steht, auch mit der Ablage allein darin. Beim
  // Abschnittswechsel ist sie zwischendurch weg: dort entscheidet der Plan davor.
  if (a.type === 'follow') zoom = a.zoom ?? zoom;
  else if (!hasOwnColumn(was) || !hasOwnColumn(at(next))) zoom = false;
  if ((['open', 'close', 'place'].includes(a.type) || (a.type === 'shrink' && now.second)) && next.slot) {
    recent = [...new Set([next.slot, now.slot, ...recent])].filter(Boolean).slice(0, RECENT_MAX);
  }
  return { ...next, zoom, recent, chats };
}

/** Zustand sofort ändern, ohne Bewegung. Ein noch ladendes Öffnen gilt danach nicht mehr,
 *  ausser beim Chat eines Boards: er gehört nicht zu den Leisten der Hauptebene. */
export function changeAsides(root, action) {
  const boardChats = shellOf(root)?.boardChats || {};
  if (action.type === 'chat') {
    Object.assign(boardChats[action.board], asideStep({ chats: boardChats }, action).chats[action.board]);
    return;
  }
  root._asideSeq = (root._asideSeq || 0) + 1;
  const n = asideStep({
    ...layoutInput(root),
    // Frisch gemessen: beim Kippen des Fensters zählt die neue Breite.
    pairFits: layoutFits('asidePairFits'), ablageColumnFits: layoutFits('ablageColumnFits'), besideFits: layoutFits('asideBeside'),
    ablageAllowed: root.ablageAllowed?.() ?? true, zoom: root.asideZoom, recent: root.asideRecent, chats: boardChats,
  }, action);
  root.asideSlot = n.slot;
  root.asideSecond = n.second;
  root.asideRecent = n.recent;
  root.ablagePanelOpen = n.ablageOpen;
  root.ablageOnTop = n.ablageOnTop;
  root.asideZoom = n.zoom;
  for (const [board, chat] of Object.entries(n.chats)) if (chat !== boardChats[board]) Object.assign(boardChats[board], chat);
}

/** Dasselbe, und die Spalten laufen in ihre neue Lage. */
export const moveAsides = (root, action) => moveLayout(() => changeAsides(root, action));
