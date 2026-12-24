'use strict';
// Kleine Helfer, die sich die localdb-Teilmodule teilen (localdb.js,
// localdb-books.js, localdb-delete.js, localdb-split.js).

function _nowIso() { return new Date().toISOString(); }

// Neuer Seiten-Stempel, streng hinter allen übergebenen (gespeicherten)
// Stempeln: max(jetzt, jüngster + 1 ms). Der optimistische Check vergleicht
// `updated_at` auf Gleichheit — zwei Writes in derselben Millisekunde oder
// eine rückwärts gestellte Uhr ergäben sonst zwei Stände mit demselben
// Stempel, und ein veralteter Write käme durch. Unlesbare Werte zählen nicht.
function _nextStampIso(...prev) {
  let t = Date.now();
  for (const p of prev) {
    const ms = p ? Date.parse(p) : NaN;
    if (Number.isFinite(ms) && ms >= t) t = ms + 1;
  }
  return new Date(t).toISOString();
}

function _notFound(kind, id) {
  const e = new Error(`${kind} ${id} not found`);
  e.code = 'NOT_FOUND';
  e.status = 404;
  return e;
}

module.exports = { _nowIso, _nextStampIso, _notFound };
