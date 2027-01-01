'use strict';
// Mustersuche über Abschnittstexte in einem Worker mit Zeitdeckel — für
// search_passages (passage-scan.js): Muster-Suchen ganz, wörtliche Suchen erst,
// wenn sie mehr Treffer haben als gezeigt werden.

const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { abortError } = require('../../../lib/abort.js');

// Regex-Muster kommen vom Modell und laufen darum in einem Worker mit Zeitdeckel
// (./regex-worker.js): ein katastrophal backtrackendes Muster hielt sonst den
// Server-Prozess an. Länge gedeckelt, damit kein Muster den Worker-Start selbst
// teuer macht.
const REGEX_TIMEOUT_MS = 2000;
const REGEX_MAX_PATTERN = 500;

// Reichweite eines offenen Platzhalters. Der Suchtext eines Abschnitts hat keine
// Zeilenumbrüche: «Werkstatt.*Auto» reichte sonst vom ersten bis zum letzten
// Vorkommen über den halben Abschnitt und verschluckte alle Treffer dazwischen.
const WILDCARD_REACH = 200;
const ANY_CLASSES = new Set(['[^]', '[\\s\\S]', '[\\S\\s]', '[\\w\\W]', '[\\W\\w]', '[\\d\\D]', '[\\D\\d]']);

/** «.*», «.+», «.{n,}» (auch `[\s\S]*`) auf WILDCARD_REACH Zeichen begrenzen.
 *  Maskierte Punkte und Punkte in Zeichenklassen bleiben. Pure. */
function boundWildcards(source) {
  let out = '';
  for (let i = 0; i < source.length;) {
    let atom = source[i];
    let any = atom === '.';
    if (atom === '\\') atom = source.slice(i, i + 2);
    else if (atom === '[') {
      let end = i + 1;
      if (source[end] === '^') end++;
      while (end < source.length && source[end] !== ']') end += source[end] === '\\' ? 2 : 1;
      atom = source.slice(i, end + 1);
      any = ANY_CLASSES.has(atom);
    }
    out += atom;
    i += atom.length;
    if (!any) continue;
    const q = /^(?:([*+])|\{(\d+),\})/.exec(source.slice(i, i + 12));
    if (!q) continue;
    const min = q[1] ? (q[1] === '+' ? 1 : 0) : Number(q[2]);
    out += `{${min},${Math.max(min, WILDCARD_REACH)}}`;
    i += q[0].length;
  }
  return out;
}

/** Durchsucht alle `texts` → `{ hits: [{ t, index, len, tier }], counts: Map<t, { n, inner }>, timeout }`.
 *  `hits` je Abschnitt gedeckelt (siehe Worker), `counts` vollständig. Bei
 *  Zeitüberschreitung fehlen die Abschnitte ab dem hängenden. */
function regexScan(source, texts, keep, signal) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'regex-worker.js'), {
      workerData: { source, texts, keep },
    });
    const hits = [];
    const counts = new Map();
    let settled = false;
    const finish = (fn, v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      worker.terminate();
      fn(v);
    };
    const timer = setTimeout(() => finish(resolve, { hits, counts, timeout: true }), REGEX_TIMEOUT_MS);
    const onAbort = () => finish(reject, abortError());
    signal?.addEventListener?.('abort', onAbort, { once: true });
    worker.on('message', (msg) => {
      if (msg?.done) { finish(resolve, { hits, counts, timeout: false }); return; }
      counts.set(msg.t, { n: msg.n, inner: msg.inner });
      for (const [index, len, tier] of msg.hits) hits.push({ t: msg.t, index, len, tier });
    });
    worker.once('error', (e) => finish(reject, e));
  });
}

module.exports = { regexScan, boundWildcards, REGEX_TIMEOUT_MS, REGEX_MAX_PATTERN, WILDCARD_REACH };
