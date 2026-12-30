'use strict';
// Übersetzt Page-HTML in Render-Operationen für lib/pdf-render.js.
// Ausgabe ist ein flacher Array von „Blocks":
//   { kind: 'heading',  level, text, runs? }
//   { kind: 'paragraph', runs: Run[], figCaption?, anchorBid? }
//   { kind: 'blankline' }                        // leerer Absatz = Szenentrenner
//   { kind: 'list', ordered: bool, start?, items: Block[][] }
//   { kind: 'blockquote', blocks: Block[], cited }
//   { kind: 'poem',      lines: Run[][] }       // .poem-Klasse
//   { kind: 'pre',       lines: Run[][], lang } // Codeblock
//   { kind: 'messages',  lines: { kind: 'in'|'out'|'name'|'meta', runs: Run[], side?: 'in'|'out' }[] }
//                                                // div.msg-thread (Nachrichtenverlauf)
//   { kind: 'image',     src, alt, bid? }
//   { kind: 'hr' } | { kind: 'pagebreak' } | { kind: 'blankpage' }
//   { kind: 'table',     bid, caption: Run[], align: string[], header: Run[][]|null,
//                        rows: Run[][][] }
//
// Run = { text: string, bold?, italic?, underline?, strike?, sup?, sub?, code?,
//         noteId?, link? }
//
// Whitelist orientiert sich an dem, was der Editor erzeugt: h1-h6, p, ul/ol/li,
// blockquote, div.poem (eigene Klasse aus editor/toolbar.js), div.msg-thread
// (Markup-SSoT public/js/messages/msg-html.js), pre, img,
// figure/figcaption/p.figure-credit, table, hr, br + inline strong/em/u/s/a/
// sup/sub/code. Container mit gemischtem Inhalt (Text neben Blöcken) geben
// ihren Text als Absatz samt Auszeichnung ab; unbekannte Elemente laufen als
// Container bzw. als Inline-Text — Text geht nie verloren.
//
// Dieses Modul ist der GETEILTE Walker: der PDF-Renderer, der Custom-DOCX-Export
// (lib/export-builders/docx.js), der Markdown-Export und der Substack-Export
// lesen dieselbe Blockliste. Ein neuer Blocktyp hier muss darum in JEDEM dieser
// Konsumenten einen Zweig bekommen — fehlt er, faellt der Block in deren
// `default` und verschwindet lautlos.
//
// Aufteilung (html-walker/):
//   inline.js – Text + Auszeichnung → Runs, Inline-/Block-Einteilung
//   walk.js   – Block-Ebene, gemischter Inhalt, Listen, Abbildung, Einstieg
//   verse.js  – Gedicht, Codeblock, Nachrichtenverlauf (zeilenweise Blöcke)
//   table.js  – Tabelle

const { parseHtmlToBlocks } = require('./html-walker/walk');

module.exports = { parseHtmlToBlocks };
