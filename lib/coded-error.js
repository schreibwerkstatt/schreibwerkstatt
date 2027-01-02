'use strict';
// Fehler mit `code` — der Aufrufer (Route, Job) entscheidet am Code, nicht am Text.
//
// `extra.message` ersetzt den Code als Meldung, alles andere (z.B. `status`) landet
// als Feld auf dem Fehler.
//
// Konsumenten: Blog-/HubSpot-Sync (lib/sync/request.js), HTTP-Bausteine
// (lib/http-util.js), URL-Abruf, Buch-Bundle, Fassungen, Abschnitte teilen und
// zusammenlegen (lib/content-store/backends/), Plot-Module (db/plot/shared.js).

function codedError(code, { message, ...extra } = {}) {
  return Object.assign(new Error(message || code), { code }, extra);
}

module.exports = { codedError };
