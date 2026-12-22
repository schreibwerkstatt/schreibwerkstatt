'use strict';
// Feldgrenzen der Figuren-Werkstatt-Mindmap, die mehrere Schreibwege teilen: die
// Draft-Route (routes/draft-figures.js#_validateMindmap — sie lehnt ein Topic über
// der Grenze mit MINDMAP_INVALID ab) und die KI-Jobs (routes/jobs/figur-werkstatt.js
// — Brainstorm-Labels und Konsistenz-Texte werden beim Übernehmen zum Topic). Ein
// Ort, damit ein Vorschlag nie länger wird, als der Save danach annimmt: sonst
// machte ein übernommener Vorschlag die Figur unspeicherbar.

const MAX_TOPIC_LEN = 2000;

// Auf die Topic-Grenze kürzen (mit «…», wenn gekürzt wurde). Ein angeschnittenes
// Surrogat-Paar am Schnitt fällt mit weg.
function clampTopic(s) {
  const t = String(s ?? '').trim();
  if (t.length <= MAX_TOPIC_LEN) return t;
  let cut = t.slice(0, MAX_TOPIC_LEN - 1);
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

module.exports = { MAX_TOPIC_LEN, clampTopic };
