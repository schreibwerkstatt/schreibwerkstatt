'use strict';
// Client-IP eines Requests — einziger Ort dafür.
//
// Nur `req.ip`, aufgelöst über den `trust proxy`-Hop (server.js). Ein vom Client
// mitgeschicktes `X-Forwarded-For` ist fälschbar und taugt weder für Rate-Limit-/
// Anti-Abuse-Schlüssel noch für Audit-Spuren. Fällt `req.ip` aus (Tests ohne
// Express-Stack), greift die Socket-Adresse.
//
// Konsumenten: Admin-Routen (Audit), Anmeldung, öffentliche Routen, Share-Reader
// (Rate-Limit-Hash), Token-Nutzung (bearer-/device-auth), Freigaben.

/** @returns {string|null} */
function clientIp(req) {
  return req?.ip || req?.socket?.remoteAddress || null;
}

module.exports = { clientIp };
