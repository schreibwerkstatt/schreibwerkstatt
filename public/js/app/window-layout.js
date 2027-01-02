// Aufteilung des Fensters, abgeleitet an einem Ort: wo Seitenbaum, Leisten und Ablage
// stehen. Zwei reine Funktionen (`asideLayout`, `treeMode`) und je ein Leser für die
// Wurzel (`layoutOf`, `treeOf`). Kein Aufrufer setzt die Bedingungen selbst zusammen.
// Geändert wird der Zustand nur in aside-change.js.
// Zustand: `asideSlot`/`asideSecond`/`ablagePanelOpen`/`ablageOnTop` (app-state.js),
// `boardChats` und die Fensterbreiten in `$store.shell` (layout-mq.js).
// Regeln: DESIGN.md «Spalten je Ansicht». Durchgespielt: aside-states.test.mjs.
import { ASIDE_YIELDS, CHAPTER_IDEEN } from './aside-modules.js';

// Ansichten mit Leiste → Flag der Karte. Reihenfolge = Vorrang.
const VIEW_FLAGS = [
  ['notebook', 'showEditorCard'], ['kapitel', 'showKapitelReviewCard'],
  ['plot', 'showPlotCard'], ['ideen', 'showIdeenBoardCard'], ['recherche', 'showRechercheCard'],
];

/**
 * @param {object} s
 * @param {string|null} s.view          Ansicht mit Leiste ('notebook' | 'kapitel' | Board) oder null
 * @param {string|null} s.slot          zuletzt geöffnete Leiste
 * @param {string|null} s.second        die zweite
 * @param {boolean} s.chatOpen          Chat neben dem Board `view` offen
 * @param {boolean} s.ablageOpen        Ablage offen
 * @param {boolean} s.ablageShown       … und hier zu sehen (nicht im Focus-Editor)
 * @param {boolean} s.ablageOnTop       … nach der Leiste daneben geöffnet
 * @param {boolean} s.pairFits          Platz für zwei übereinander
 * @param {boolean} s.ablageColumnFits  Platz für die Ablage allein
 * @param {boolean} s.findings          Prüfmodus mit Befundliste offen
 * @param {boolean} s.findingsNeedTree  … und ihr fehlt neben der Spalte nur der Platz des Seitenbaums (editor/lektorat-tuck.js)
 * @param {boolean} s.besideFits        breit genug für eine Spalte neben dem Hauptinhalt
 */
export function asideLayout(s) {
  const { slot, second } = s;
  const notebook = s.view === 'notebook';
  // Die Kapitel-Ideen gehören neben die Kapitelbewertung, jede andere Leiste neben den Editor.
  const notebookAside = notebook && !!slot && slot !== CHAPTER_IDEEN.slot;
  const kapitelAside = s.view === 'kapitel' && slot === CHAPTER_IDEEN.slot;
  const open = notebookAside || kapitelAside || (!notebook && s.view !== 'kapitel' && !!s.view && !!s.chatOpen);

  // Ablage: zweiter Abschnitt einer offenen Spalte, neben dem Notebook-Editor auch
  // allein, sonst oben rechts.
  let ablage = null;
  if (s.ablageShown) {
    if (!s.pairFits) ablage = s.ablageColumnFits && notebook && !notebookAside ? 'notebook' : 'top';
    else ablage = notebook || open ? s.view : 'top';
  }
  const docked = !!ablage && ablage !== 'top';
  // Sind beide Hälften belegt, macht ihr eine Leiste Platz. Die behält ihren Zustand
  // und ist samt Entwurf wieder da, sobald die Ablage oder die andere schliesst.
  const behind = s.ablageOpen && notebookAside && second
    ? ASIDE_YIELDS.find(y => y === slot || y === second) || null : null;

  // Oben steht das zuletzt Geöffnete; neben einem Board-Chat immer die Ablage.
  const top = s.ablageOpen && (s.ablageOnTop || !(notebookAside || kapitelAside)) ? 'ablage'
    : slot && slot === behind ? second : slot || null;
  const column = notebookAside || ablage === 'notebook';
  const bottom = column
    ? [ablage === 'notebook' && 'ablage', slot, second].find(x => x && x !== top && x !== behind) || null : null;

  const solo = ablage === 'notebook' && !s.pairFits;
  const findingsRoom = column && !!s.besideFits && !!s.findings && !!s.findingsNeedTree;

  return {
    notebookAside, kapitelAside,
    side: open || column ? s.view : null,          // Ansicht, die eine Spalte hat, daneben oder darunter
    column,                                        // neben dem Notebook-Editor steht eine Spalte
    ablage, behind, top, bottom,
    stacked: (docked ? open : notebook && !!second) ? s.view : null, // Ansicht, in der zwei übereinander stehen
    solo,                                          // Ablage allein im schmaleren Fenster
    treeAway: solo || findingsRoom,                // der Seitenbaum macht Platz (Schublade)
    beside: (open || column) && (s.besideFits || solo) ? s.view : null, // Ansicht, in der die Spalte daneben steht statt darunter
  };
}

/**
 * Seitenbaum: 'none' (gibt es hier nicht), 'drawer' (aus Platzgründen Schublade),
 * 'hidden' (vom User ausgeblendet) oder 'column'.
 */
export function treeMode({ has, narrow, bookEditor, away, hidden }) {
  if (!has) return 'none';
  if (narrow || bookEditor || away) return 'drawer';
  return hidden ? 'hidden' : 'column';
}

export const shellOf = (root) => root.$store?.shell || globalThis.window?.Alpine?.store?.('shell');

/** Zustand der Wurzel, wie ihn `asideLayout` und `asideStep` (aside-change.js) nehmen. */
export function layoutInput(root) {
  const shell = shellOf(root);
  const view = VIEW_FLAGS.find(([, flag]) => root[flag])?.[0] || null;
  return {
    view, slot: root.asideSlot, second: root.asideSecond,
    chatOpen: !!shell?.boardChats?.[view]?.open,
    ablageOpen: !!root.ablagePanelOpen, ablageShown: !!root.ablagePanelShown?.(), ablageOnTop: !!root.ablageOnTop,
    pairFits: !!shell?.asidePairFits, ablageColumnFits: !!shell?.ablageColumnFits,
    besideFits: !!shell?.asideBeside,
    findings: !!root.checkDone, findingsNeedTree: !!root.findingsNeedTree,
  };
}

export const layoutOf = (root) => asideLayout(layoutInput(root));

/** Ist die Leiste zu sehen? Belegt ist sie auch, während die Ablage vor ihr steht. */
export const asideShownIn = (root, slot) => !!slot && (root.asideSlot === slot || root.asideSecond === slot)
  && layoutOf(root).behind !== slot;

/** Steht die Spalte der Ansicht `view` «kurz gross»? */
export const zoomedIn = (root, view) => (['notebook', 'kapitel'].includes(view)
  ? !!root.asideZoom : !!shellOf(root)?.boardChats?.[view]?.zoom);

/** Klassen am `.aside-split` der Ansicht `view`. `open`: Spalte einer Ansicht, die ihre
 *  Leiste selbst führt und nie teilt (Tagebuch-Rückblick). */
export function splitClassOf(root, view, open = null) {
  const shell = shellOf(root);
  const l = layoutOf(root);
  const notebook = view === 'notebook';
  return {
    'aside-split--beside': open === null ? l.beside === view : open && !!shell.asideBeside,
    'aside-split--solo': notebook && l.solo,
    'aside-split--zoom': zoomedIn(root, view),
  };
}

export function treeOf(root) {
  const shell = shellOf(root);
  return treeMode({
    has: root.hasSidebar, narrow: shell.narrowLayout, bookEditor: root.showBookEditorCard,
    away: layoutOf(root).treeAway, hidden: shell.sidebarHidden,
  });
}

/** Gemeinsame Oberkante der Spalten (layout/twocolumn.css): überall, wo der Baum Spalte
 *  ist oder nur gerade gewichen. */
export const topEdgeOf = (root) => ['column', 'hidden'].includes(treeMode({
  has: root.hasSidebar, narrow: shellOf(root).narrowLayout, bookEditor: root.showBookEditorCard,
}));
