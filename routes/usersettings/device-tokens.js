'use strict';
// Device-Tokens (native Clients, Browser-Erweiterung): GET/POST /me/device-tokens,
// POST /me/device-tokens/:id/revoke, DELETE /me/device-tokens/:id.
// Per-User-Bearer-Token. Klartext verlaesst den Server NUR einmal in der
// Create-Response; danach existiert in der DB ausschliesslich der Hash.
// Rechteumfang je Art: lib/device-scopes.js, Doku: docs/clients.md.
const express = require('express');
const deviceTokens = require('../../db/device-tokens');
const { TOKEN_KINDS, DEFAULT_KIND, scopesForKind } = require('../../lib/device-scopes');
const { sessionEmail } = require('../../lib/acl');
const logger = require('../../logger');
const { toIntId } = require('../../lib/validate');

// Obergrenze nicht widerrufener Tokens je Konto. Ein Mensch hat eine Handvoll
// Geraete; ohne Deckel waechst die Tabelle mit jedem Skript, das POST wiederholt.
const MAX_ACTIVE_TOKENS = 50;

function register(router) {
  /** Liste der Device-Tokens des eingeloggten Users (ohne Klartext). */
  router.get('/device-tokens', (req, res) => {
    const email = sessionEmail(req);
    const tokens = deviceTokens.listDeviceTokens(email);
    // Geteiltes Demo-Konto: die Liste zeigte jedem Besucher die IP der anderen.
    if (require('../../lib/demo-user').isDemoAccount(email)) for (const t of tokens) t.last_used_ip = null;
    res.json({ tokens });
  });

  /** Neuen Device-Token ausstellen. Body: { device_name, platform?, kind? }.
   *  `kind` waehlt den Rechteumfang (siehe lib/device-scopes.js):
   *    'device'  — native Clients, volle Rechte des Users (Default)
   *    'capture' — Browser-Erweiterung, darf nur erfassen (Recherche + Quellen)
   *  Antwort enthaelt `plain_token` — wird nie wieder ausgegeben. */
  router.post('/device-tokens', express.json(), (req, res) => {
    const email = sessionEmail(req);
    // Device-Tokens duerfen nicht selbst ueber ein Device-Token ausgestellt werden
    // (kein Self-Minting offline): nur echte interaktive Sessions.
    if (req.session.user.via === 'device_token') {
      return res.status(403).json({ error_code: 'DEVICE_TOKEN_SELF_MINT_FORBIDDEN' });
    }
    const deviceName = String(req.body?.device_name || '').trim();
    if (!deviceName) return res.status(400).json({ error_code: 'DEVICE_NAME_REQUIRED' });
    const platform = req.body?.platform ? String(req.body.platform).trim() : null;
    // Unbekannte Art waere ein stiller Rechte-Unfall in beide Richtungen —
    // 400 statt Default-Fallback.
    const kind = req.body?.kind === undefined || req.body.kind === null
      ? DEFAULT_KIND
      : String(req.body.kind).trim();
    if (!Object.prototype.hasOwnProperty.call(TOKEN_KINDS, kind)) {
      return res.status(400).json({
        error_code: 'INVALID_VALUE',
        params: { field: 'kind', allowed: Object.keys(TOKEN_KINDS).join(', ') },
      });
    }
    const active = deviceTokens.listDeviceTokens(email).filter(t => !t.revoked_at).length;
    if (active >= MAX_ACTIVE_TOKENS) {
      return res.status(409).json({ error_code: 'DEVICE_TOKEN_LIMIT', params: { max: MAX_ACTIVE_TOKENS } });
    }
    try {
      const tok = deviceTokens.createDeviceToken({
        userEmail: email, deviceName, platform, scopes: scopesForKind(kind),
      });
      logger.info(`Device-Token ausgestellt: "${tok.device_name}" (${kind})`, { user: email });
      res.json({ token: tok });
    } catch (e) {
      logger.error(`Device-Token create: ${e.message}`, { user: email });
      res.status(500).json({ error_code: 'DEVICE_TOKEN_CREATE_FAILED' });
    }
  });

  /** Device-Token widerrufen (Soft-Revoke, sofort ungueltig). */
  router.post('/device-tokens/:id/revoke', (req, res) => {
    const email = sessionEmail(req);
    const id = toIntId(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error_code: 'INVALID_ID' });
    // Fixe Demo-Tokens aus ENV sind nicht ueber die UI entziehbar (siehe
    // lib/demo-user.js#isFixedDemoToken) — sonst schaltet ein Klick im
    // Demo-Profil den nativen Zugang bis zum naechsten Serverstart ab.
    if (require('../../lib/demo-user').isFixedDemoToken(id)) {
      return res.status(403).json({ error_code: 'DEMO_TOKEN_FIXED' });
    }
    const ok = deviceTokens.revokeDeviceToken(id, email);
    if (!ok) return res.status(404).json({ error_code: 'TOKEN_NOT_FOUND' });
    logger.info(`Device-Token widerrufen (id=${id})`, { user: email });
    res.json({ ok: true });
  });

  /** Device-Token endgueltig loeschen. */
  router.delete('/device-tokens/:id', (req, res) => {
    const email = sessionEmail(req);
    const id = toIntId(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error_code: 'INVALID_ID' });
    if (require('../../lib/demo-user').isFixedDemoToken(id)) {
      return res.status(403).json({ error_code: 'DEMO_TOKEN_FIXED' });
    }
    const ok = deviceTokens.deleteDeviceToken(id, email);
    if (!ok) return res.status(404).json({ error_code: 'TOKEN_NOT_FOUND' });
    logger.info(`Device-Token geloescht (id=${id})`, { user: email });
    res.json({ ok: true });
  });
}

module.exports = { register, MAX_ACTIVE_TOKENS };
