// Facade: Methoden der Plot-Werkstatt (Beat-Board), kombiniert nach Domäne.
// Planendes Welt-/Plot-Werkzeug: Akte (Spalten) + Beats (Karten) pro Buch + User,
// optionale Handlungsstränge als Swimlanes. CRUD, 2D-Drag-&-Drop-Reordering und
// zwei KI-Jobs (Brainstorm + Consistency) — die KI plant/prüft nur die Struktur,
// schreibt nie Fliesstext ins Manuskript.
//
// Sub-Module (gemeinsamer this._memos-Speicher pro Card-Instanz, _memo aus
// lifecycle.js):
//   - constants.js — STATUSES, ACT_PALETTE, Beat-Klassifikation (geteilt)
//   - lifecycle.js — Board laden/reset + Memo-Helper
//   - mutation.js  — Mutations-Guard (_beginMutation/_mutationScope), stiller Reload, Fehlertext aus error_code
//   - derived.js   — abgeleitete Reads: Beats/Stats, Stränge, Grid, Filter
//   - acts.js      — Akt-CRUD, Reihenfolge, Farbe, scoped Anlegen, Hybrid-Fork
//   - threads.js   — Strang-CRUD (Swimlanes)
//   - beats.js     — Beat-CRUD (flach + grid-zellen) + Drop-Mechanik (_dropBeat)
//   - dnd.js       — SortableJS-Anbindung (Init/Reattach/Revert → _dropBeat)
//   - history.js   — Undo/Redo-Records (Kern cards/board-history.js) über alle reversiblen Mutationen
//   - relations.js — Beat-Beziehungen schreiben + ihre Undo-Applier
//   - links.js     — Reiter «Verknüpfungen» (Pfeile: links-geometry.js, rein; Suche/Neuanlage: links-pick.js; Kette: links-chain.js)
//   - beat-restore.js — Beat-Löschen rückgängig: Snapshot, Neuanlage, ID-Remap
//   - menu.js      — Aktionsmenü für Beat, Akt und Strang (action-menu.js)
//   - ai.js        — KI-Jobs (Brainstorm/Consistency), Lauf-Historie, Fullscreen
//   - abgleich.js  — «Plan gegen Text»: Lauf, Befundliste, «so gewollt»
//   - candidates.js — «Wahrscheinlichste Stellen» im Popover des roten Badges
//   - strang.js    — «Strang entwickeln»: Lücken je Strang + vorbereitete Frage an den Plot-Chat
//   - time-check.js — Zeit-Messung (deterministisch, GET /plot/time-check)
//   - checks.js   — Reiter «Prüfen»: Kopf je Prüfung (Name, Stand, Startknopf), Zähler
//   - zeit.js      — erzählte Zeit am Beat: verstanden als, Befund-Marker, Vorschläge aus dem Text
//   - beat-move.js — Beat verschieben ohne Drag (Akt/Strang/oben-unten → _dropBeat)
//   - board-ui.js  — Dichte-Modus, Akte einklappen, Menü-Tastatur, Leer-Zustand
//   - konflikt-actions.js — Befund-Typen, Typ-Filter, Ein-Klick-Aktionen
//   - utils/befund-severity.js — Schwere → Plaketten-Klasse (Befund-Skala)

import { lifecycleMethods } from './plot/lifecycle.js';
import { mutationMethods } from './plot/mutation.js';
import { derivedMethods } from './plot/derived.js';
import { actsMethods } from './plot/acts.js';
import { threadsMethods } from './plot/threads.js';
import { beatsMethods } from './plot/beats.js';
import { dndMethods } from './plot/dnd.js';
import { historyMethods } from './plot/history.js';
import { beatRestoreMethods } from './plot/beat-restore.js';
import { relationMethods } from './plot/relations.js';
import { linksMethods } from './plot/links.js';
import { plotMenuMethods } from './plot/menu.js';
import { aiMethods } from './plot/ai.js';
import { strangMethods } from './plot/strang.js';
import { abgleichMethods } from './plot/abgleich.js';
import { candidatesMethods } from './plot/candidates.js';
import { timeCheckMethods } from './plot/time-check.js';
import { checksMethods } from './plot/checks.js';
import { zeitMethods } from './plot/zeit.js';
import { beatMoveMethods } from './plot/beat-move.js';
import { boardUiMethods } from './plot/board-ui.js';
import { konfliktActionMethods } from './plot/konflikt-actions.js';
import { befundSeverityMethods } from '../utils/befund-severity.js';

export const plotMethods = {
  ...lifecycleMethods,
  ...mutationMethods,
  ...derivedMethods,
  ...actsMethods,
  ...threadsMethods,
  ...beatsMethods,
  ...dndMethods,
  ...historyMethods,
  ...beatRestoreMethods,
  ...relationMethods,
  ...linksMethods,
  ...plotMenuMethods,
  ...aiMethods,
  ...strangMethods,
  ...abgleichMethods,
  ...candidatesMethods,
  ...timeCheckMethods,
  ...checksMethods,
  ...zeitMethods,
  ...beatMoveMethods,
  ...boardUiMethods,
  ...konfliktActionMethods,
  ...befundSeverityMethods,
};
