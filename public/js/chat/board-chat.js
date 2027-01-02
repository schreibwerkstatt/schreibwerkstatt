// Chat-Panel neben einer Werkstatt (Plot-, Ideen-, Recherche-Chat): offen oder zu und
// «kurz gross», je Board in `$store.shell.boardChats` — der einzige Ort dafür. Gelesen
// wird er auch von der Fensteraufteilung (app/window-layout.js): neben einem offenen
// Chat steht die Ablage.
//
// `board` = 'plot' | 'ideen' | 'recherche'.
const stateOf = (board) => globalThis.window?.Alpine?.store?.('shell')?.boardChats?.[board];

export const boardChatOpen = (board) => !!stateOf(board)?.open;
export const boardChatZoomed = (board) => !!stateOf(board)?.zoom;

/** Auf oder zu. «Kurz gross» endet damit immer. */
export function setBoardChat(board, open) { Object.assign(stateOf(board), { open: !!open, zoom: false }); }

/** «Kurz gross» setzen; `null` schaltet um. */
export function setBoardChatZoom(board, on = null) { stateOf(board).zoom = on ?? !boardChatZoomed(board); }
