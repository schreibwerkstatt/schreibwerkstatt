// Chat-Panel neben einer Werkstatt (Plot-, Ideen-, Recherche-Chat): offen oder zu und
// «kurz gross», je Board in `$store.shell.boardChats`. Geschrieben nur über
// app/aside-change.js (`{ type: 'chat', board, open }`), die Lage leitet
// app/window-layout.js ab.
//
// `board` = 'plot' | 'ideen' | 'recherche'.
const stateOf = (board) => globalThis.window?.Alpine?.store?.('shell')?.boardChats?.[board];

export const boardChatOpen = (board) => !!stateOf(board)?.open;
