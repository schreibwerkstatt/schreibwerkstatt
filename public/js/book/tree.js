// Buch-/Seiten-Tree-Methoden — Facade über book/tree/. Werden in die Alpine-Root-
// Komponente gespreadet (app.js); `this` bezieht sich dort auf die Komponente.
//
// Interne Aufteilung (Submodule):
//   tree/load.js        — Seitenbaum eines Buchs laden, Kapitel-Anlage. Buchliste
//                         und Buchwahl liegen in book/book-list.js.
//   tree/mutate.js      — der einzige Ort, der nav.tree/nav.pages umbaut (Bauplan
//                         der Eintraege, Einfuegen, Entfernen, Umbenennen).
//   tree/token-estimates.js — Umfang-Schaetzwerte: Server-Backfill + Nachreichen
//                         fuer sichtbare Zeilen.
//   tree/build.js       — Tree-Aufbau aus der bookTree-Antwort (nav.pages/nav.tree +
//                         Sortier-Indexe, Baum-Revision, Filter-Praedikat),
//                         Seite entfernen + Nachladen der Seitenbaum-Plaketten.
//   tree/catchup.js     — leiser Nachzug des Baums (SW-Revalidierung, Collab-Feed,
//                         Drift-Probe) — die zweite Haelfte von Stale-While-Revalidate.
//   tree/permissions.js — ACL-Rolle + Entity-Flag pro Buch, canEdit/canReview/isViewer, Buchtyp.
//   tree/open-state.js  — Persistenter Collapse-State + Chapter-Header-Aktivierung.
//   tree/stats.js       — Seiten-Status/Tooltips, Page-Stats-Sync, Kapitel-Aggregation.
//   tree/edit-status.js — Bearbeitungsstand: laden, setzen, Kapitelstand ableiten.
//   tree/ui.js          — Seitenbaum-Tooltip-Helper (Token-Badge + Page-Status).
//   tree/keyboard.js    — Tastatur-/Fokus-Fuehrung (ARIA-Tree, ein Tab-Stopp,
//                         Typeahead) + Aufdecken der geoeffneten Seite.
//   tree/structure.js   — Abschnitt einhaengen, ersten Abschnitt anlegen,
//                         Kapitel umbenennen, aus-/einschliessen, entfernen.
//   tree/merge.js       — zwei benachbarte Abschnitte zusammenfuehren.
//   tree/search.js      — Seitenbaum-Suche (Treffer-Kopien, akzent-tolerant).
//   tree/summaries.js   — Inhaltsangaben je Abschnitt: Tooltip + Unterzeile (auch
//                         Bucheditor-Gliederung, Buchorganizer).

import { treeLoadMethods } from './tree/load.js';
import { treeTokenEstimateMethods } from './tree/token-estimates.js';
import { treeBuildMethods } from './tree/build.js';
import { treeCatchUpMethods } from './tree/catchup.js';
import { treePermissionsMethods } from './tree/permissions.js';
import { treeOpenStateMethods } from './tree/open-state.js';
import { treeStatsMethods } from './tree/stats.js';
import { treeEditStatusMethods } from './tree/edit-status.js';
import { treeUiMethods } from './tree/ui.js';
import { treeKeyboardMethods } from './tree/keyboard.js';
import { treeStructureMethods } from './tree/structure.js';
import { treeMergeMethods } from './tree/merge.js';
import { treeSearchMethods } from './tree/search.js';
import { treeSummariesMethods } from './tree/summaries.js';


export const treeMethods = {
  ...treeLoadMethods,
  ...treeTokenEstimateMethods,
  ...treeBuildMethods,
  ...treeCatchUpMethods,
  ...treePermissionsMethods,
  ...treeOpenStateMethods,
  ...treeStatsMethods,
  ...treeEditStatusMethods,
  ...treeUiMethods,
  ...treeKeyboardMethods,
  ...treeStructureMethods,
  ...treeMergeMethods,
  ...treeSearchMethods,
  ...treeSummariesMethods,
};
