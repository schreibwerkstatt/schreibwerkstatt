// Facade: toolbarCardMethods aus thematischen Submodulen in toolbar/.
// Bubble-Toolbar (bubble.js), Link-Bar (link-bar.js), Slash-Menü (slash.js), Quellen-Picker
// (cite.js), Querverweis-Picker (xref.js), Diagramm-Dialog (diagram.js),
// Tabellen-Dialog (table.js, Gitter in table-grid.js samt Aktionsmenü an
// Zeilen-/Spaltenkopf aus action-menu.js), Bild-Dialog (image.js), Bildplatzhalter (img-placeholder.js), Nachrichtenverlauf
// (msg-thread.js), Absätze → Verlauf (msg-convert.js), Panel-Position +
// Dialog-Choreografie + Seiten-Toolbar-Einfügen (panel-methods.js) und der
// zentrale Keydown-Dispatcher (keydown.js; Enter-Handler in keydown-enter.js,
// Lösch-Handler in keydown-delete.js, Tab/Enter/Backspace in Aufzählungen in
// keydown-list.js, Löschen/Überschreiben ohne deutbare Taste
// in beforeinput.js) teilen sich zur Laufzeit ein `this` (in das
// Card-Objekt gespreadet). Geteilte Modul-Helfer + Konstanten in
// toolbar/_shared.js. Extern importiert nur editor-toolbar-card.js
// { toolbarCardMethods } — die Aufteilung ist internes Implementierungsdetail.
//
// Tabu im Fokus-Modus: Bubble + Slash sind über `!$app.focusActive` (Template)
// bzw. Guards gegated; Keydown-Handler bis zum Focus-Hard-Stop laufen in beiden
// Modi.

import { bubbleMethods } from './toolbar/bubble.js';
import { linkBarMethods } from './toolbar/link-bar.js';
import { slashMethods } from './toolbar/slash.js';
import { keydownMethods } from './toolbar/keydown.js';
import { keydownEnterMethods } from './toolbar/keydown-enter.js';
import { keydownListMethods } from './toolbar/keydown-list.js';
import { keydownDeleteMethods } from './toolbar/keydown-delete.js';
import { beforeInputMethods } from './toolbar/beforeinput.js';
import { blockEdgeMethods } from './toolbar/block-edge.js';
import { citeMethods } from './toolbar/cite.js';
import { xrefMethods } from './toolbar/xref.js';
import { diagramMethods } from './toolbar/diagram.js';
import { tableMethods } from './toolbar/table.js';
import { tableGridMethods } from './toolbar/table-grid.js';
import { tableHistoryMethods } from './toolbar/table-history.js';
import { actionMenuMethods } from '../../action-menu.js';
import { imageMethods } from './toolbar/image.js';
import { imgPlaceholderMethods } from './toolbar/img-placeholder.js';
import { msgThreadMethods } from './toolbar/msg-thread.js';
import { msgConvertMethods } from './toolbar/msg-convert.js';
import { toSectionMethods } from './toolbar/to-section.js';
import { panelMethods } from './toolbar/panel-methods.js';

export const toolbarCardMethods = {
  ...bubbleMethods,
  ...linkBarMethods,
  ...slashMethods,
  ...keydownMethods,
  ...keydownEnterMethods,
  ...keydownListMethods,
  ...keydownDeleteMethods,
  ...beforeInputMethods,
  ...blockEdgeMethods,
  ...citeMethods,
  ...xrefMethods,
  ...diagramMethods,
  ...tableMethods,
  ...tableGridMethods,
  ...tableHistoryMethods,
  ...actionMenuMethods,
  ...imageMethods,
  ...imgPlaceholderMethods,
  ...msgThreadMethods,
  ...msgConvertMethods,
  ...toSectionMethods,
  ...panelMethods,
};
