'use strict';
// Feldgrenzen der Plot-Werkstatt, die mehrere Schreibwege teilen: die Board-Routen
// (routes/plot.js — sie lehnen Überlänge mit *_TOO_LONG ab), die KI-Jobs
// (routes/jobs/plot.js — Brainstorm-Labels werden beim Übernehmen zum Beat-Titel)
// und der Plot-Chat (routes/jobs/plot-chat-tools.js — Vorschläge werden auf die
// Grenze gekürzt). Ein Ort, damit ein Vorschlag nie länger wird, als die Route
// beim Übernehmen annimmt.

const PLOT_LIMITS = Object.freeze({
  beatTitel: 200,
  beschreibung: 4000,
  zeit: 120,
  actName: 120,
  threadName: 120,
});

const MAX_BEAT_TITEL = PLOT_LIMITS.beatTitel;

// Auf die Titel-Grenze kürzen (mit «…», wenn gekürzt wurde).
function clampBeatTitel(s) {
  const t = String(s || '').trim();
  return t.length > MAX_BEAT_TITEL ? `${t.slice(0, MAX_BEAT_TITEL - 1).trimEnd()}…` : t;
}

module.exports = { PLOT_LIMITS, MAX_BEAT_TITEL, clampBeatTitel };
