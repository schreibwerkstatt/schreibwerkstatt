'use strict';
// Sanitizer (lib/html-clean.js) für Requests: dichtes Markup (tausende Tags oder
// Entities) kostet den Parser Hunderte Millisekunden am Stück und läuft darum in
// einem Worker (lib/worker-task.js), der Normalfall direkt.

const { cleanPageHtml, ensureBlockIds } = require('./html-clean');
const { runTask } = require('./worker-task');

// Kostentreiber sind Knoten, nicht Zeichen: jedes Tag, jede Entity (auch das
// geschützte Leerzeichen, das beim Serialisieren eine wird).
const DENSE_NODES = 2500;
const LONG_CHARS = 150_000;
const NODE_CHARS = new Set([0x3c /* < */, 0x26 /* & */, 0xa0 /* NBSP */]);

function isDense(html) {
  const s = String(html || '');
  if (s.length < DENSE_NODES) return false;
  if (s.length > LONG_CHARS) return true;
  let n = 0;
  for (let i = 0; i < s.length; i++) if (NODE_CHARS.has(s.charCodeAt(i)) && ++n > DENSE_NODES) return true;
  return false;
}

/** Bereinigter Abschnitts-Body mit Block-IDs (Speicherform). */
async function cleanPageBody(html) {
  return isDense(html) ? runTask('cleanPageBody', [html]) : ensureBlockIds(cleanPageHtml(html));
}

/** Bereinigtes HTML ohne Block-IDs (Passagen, Zwischenstände). */
async function cleanFragment(html) {
  return isDense(html) ? runTask('cleanFragment', [html]) : cleanPageHtml(html);
}

module.exports = { cleanPageBody, cleanFragment, isDense };
