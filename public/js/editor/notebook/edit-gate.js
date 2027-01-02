// Eine Regel «darf jetzt bearbeitet werden» für alle Einstiege in den Edit-Modus
// des Notebook-Editors: Stift, `E`, «Schreiben beginnen», Entwurf-Banner und
// `startEdit` selbst. Templates lesen sie als `canStartEdit()` (trampoline.js).
//
// Nicht während eines Lektorats oder einer laufenden Übernahme (beide schreiben
// gegen den geladenen Stand), nicht ohne geladenen Inhalt, nicht ohne
// Schreibrecht.
export function mayStartEdit(app) {
  return !!app?.currentPage && app.originalHtml !== null
    && !app.checkLoading && app.saveApplying == null && !!app.canEdit?.();
}
