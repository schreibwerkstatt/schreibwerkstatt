// Motiv-Werkstatt — Facade der Fachmethoden (Themen & Motive als Konstellation).
// Re-exportiert die nach Domäne aufgeteilten Sub-Module als ein Methods-Objekt,
// das in die Sub-Komponente public/js/cards/motiv-card.js gespreadet wird.

import { lifecycleMethods } from './motiv/lifecycle.js';
import { crudMethods } from './motiv/crud.js';
import { linkMethods } from './motiv/links.js';
import { graphMethods } from './motiv/graph.js';
import { graphEditMethods } from './motiv/graph-edit.js';
import { scanMethods } from './motiv/scan.js';
import { brainstormMethods } from './motiv/brainstorm.js';
import { dndMethods } from './motiv/dnd.js';
import { bandMethods } from './motiv/band.js';
import { consistencyMethods } from './motiv/consistency.js';
import { detailMethods } from './motiv/detail.js';
import { outlineMethods } from './motiv/outline.js';
import { panelResizeMethods } from './motiv/panel-resize.js';
import { motivHistoryMethods } from './motiv/history.js';
import { motivJobMethods } from './motiv/job-run.js';

export const motivMethods = {
  ...lifecycleMethods,
  ...crudMethods,
  ...linkMethods,
  ...graphMethods,
  ...graphEditMethods,
  ...scanMethods,
  ...brainstormMethods,
  ...dndMethods,
  ...bandMethods,
  ...consistencyMethods,
  ...detailMethods,
  ...outlineMethods,
  ...panelResizeMethods,
  ...motivHistoryMethods,
  ...motivJobMethods,
};
