'use strict';
// Debug-IDs für das Prod-Bündel (scripts/build-bundle.js): verknüpfen eine
// JS-Ausgabe mit ihrer Source Map, damit das Fehler-Tracking (GlitchTip ab 4.2,
// Sentry) Stacks aus dem Bündel auf die Quelldateien zurückrechnet. Dasselbe
// Format wie `sentry-cli sourcemaps inject`, nur ohne das Werkzeug im Build:
//
//   - JS: ein Snippet registriert die ID unter dem Stack seiner eigenen Datei in
//     `globalThis._sentryDebugIds` (liest das Browser-SDK beim Melden), dazu der
//     Kommentar `//# debugId=<id>`. Beides steht AM ENDE vor dem
//     sourceMappingURL-Kommentar, so verschiebt sich keine Zeile und die Map
//     bleibt gültig.
//   - Map: Felder `debug_id` und `debugId`.
//
// Die ID ist ein Hash des Dateiinhalts: gleicher Build, gleiche ID — ein
// Neu-Build desselben Stands ändert nichts, und der Upload (deploy/deploy.sh)
// ist idempotent. Ohne Upload ist das Snippet wirkungslos (ein Objekt-Eintrag).

const fs = require('fs');
const crypto = require('crypto');

/** Inhalts-Hash → UUID-Form (Version-4-Bits gesetzt, wie die Werkzeuge es erwarten). */
function debugIdFor(content) {
  const h = crypto.createHash('sha256').update(content).digest('hex');
  const v = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${v}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function snippet(id) {
  return '!function(){try{var e="undefined"!=typeof globalThis?globalThis:"undefined"!=typeof self?self:{},'
    + 'n=(new e.Error).stack;n&&(e._sentryDebugIds=e._sentryDebugIds||{},e._sentryDebugIds[n]="' + id + '",'
    + 'e._sentryDebugIdIdentifier="sentry-dbid-' + id + '")}catch(e){}}();';
}

const MAP_COMMENT_RE = /\n\/\/# sourceMappingURL=[^\n]*\n?$/;

/** JS-Text + Map-JSON → beides mit Debug-ID (pure, testbar). */
function injectDebugId(js, mapJson) {
  if (/\/\/# debugId=/.test(js)) return null; // schon injiziert
  const id = debugIdFor(js);
  const m = js.match(MAP_COMMENT_RE);
  const body = m ? js.slice(0, m.index) : js.replace(/\n?$/, '');
  const tail = m ? m[0] : '\n';
  const outJs = `${body}\n${snippet(id)}\n//# debugId=${id}${tail.startsWith('\n') ? tail : '\n' + tail}`;
  const map = JSON.parse(mapJson);
  map.debug_id = id;
  map.debugId = id;
  return { id, js: outJs, map: JSON.stringify(map) };
}

/** Injiziert in jede `.js`-Datei der Liste, deren `.js.map` daneben liegt. */
function injectDebugIds(jsPaths) {
  let n = 0;
  for (const p of jsPaths) {
    const mapPath = `${p}.map`;
    if (!fs.existsSync(mapPath)) continue;
    const res = injectDebugId(fs.readFileSync(p, 'utf8'), fs.readFileSync(mapPath, 'utf8'));
    if (!res) continue;
    fs.writeFileSync(p, res.js);
    fs.writeFileSync(mapPath, res.map);
    n++;
  }
  return n;
}

module.exports = { debugIdFor, injectDebugId, injectDebugIds };
