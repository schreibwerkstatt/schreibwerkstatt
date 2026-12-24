'use strict';
// Gemeinsames CRUD der Export-Profile (PDF: routes/pdf-export.js, Word:
// routes/docx-export.js). Profile sind user-scoped (bookId=0 → user_default-Scope);
// ein `?book=X` am Listing wird ignoriert (Frontend darf ihn weiter mitschicken).
//
// mountProfileRoutes(router, opts) hängt GET/POST /profiles, GET/PUT/DELETE
// /profiles/:id und POST /profiles/:id/default an und liefert { loadOwned }.
//   opts.store          { list(bookId, email), get(id), create(bookId, email, name, cfg),
//                         update(id, name, cfg), remove(id), setDefault(bookId, email, id) }
//   opts.defaultConfig / opts.validateConfig   aus lib/<format>-export-defaults.js
//   opts.checkConfig    (res, cfg) → true, wenn eine Ablehnung schon raus ist
//                       (PDF: Schrift gegen die Whitelist) — auf jedem Schreibweg
//   opts.jsonBody       Body-Parser mit dem Format-Limit
//   opts.logLabel       Präfix der Logzeilen
//
// loadOwned(req, res) → Profil oder null (Antwort raus: 400 INVALID_ID bzw. 404
// PROFILE_NOT_FOUND). Ein fremdes Profil antwortet wie ein fehlendes — ein 403
// daneben verriete, dass es die ID gibt (Existenz-Orakel über fortlaufende IDs).

const { toIntId } = require('../lib/validate');
const { sessionEmail } = require('../lib/acl');
const logger = require('../logger');

const NAME_MAX = 80;
const PROFILE_MAX = 20;

// Name-Race zwischen Dup-Check und INSERT/UPDATE (zwei Tabs, Doppelklick).
const isUniqueViolation = (e) => e?.code === 'SQLITE_CONSTRAINT_UNIQUE';

// `config` im Body: fehlend/null = nicht mitgeschickt; sonst muss es ein Objekt
// sein (400 INVALID_CONFIG). validateConfig machte aus `[]` oder `"x"` still die Defaults und
// überschriebe so das ganze Profil.
function isInvalidConfig(config) {
  if (config == null) return false;
  return typeof config !== 'object' || Array.isArray(config);
}

function mountProfileRoutes(router, {
  store, defaultConfig, validateConfig, checkConfig = null, jsonBody, logLabel,
}) {
  const rejected = (res, cfg) => !!checkConfig && checkConfig(res, cfg);

  function loadOwned(req, res) {
    const id = toIntId(req.params.id);
    if (!id) { res.status(400).json({ error_code: 'INVALID_ID' }); return null; }
    const profile = store.get(id);
    if (!profile || profile.user_email !== sessionEmail(req)) {
      res.status(404).json({ error_code: 'PROFILE_NOT_FOUND' });
      return null;
    }
    return profile;
  }

  router.get('/profiles', (req, res) => {
    res.json({ profiles: store.list(0, sessionEmail(req)) });
  });

  router.get('/profiles/:id', (req, res) => {
    const profile = loadOwned(req, res);
    if (profile) res.json(profile);
  });

  router.post('/profiles', jsonBody, (req, res) => {
    const userEmail = sessionEmail(req);
    const { name, config, clone_from } = req.body || {};
    const safeName = String(name || '').trim().slice(0, NAME_MAX);
    if (!safeName) return res.status(400).json({ error_code: 'NAME_REQUIRED' });
    if (!clone_from && isInvalidConfig(config)) {
      return res.status(400).json({ error_code: 'INVALID_CONFIG' });
    }

    const existing = store.list(0, userEmail);
    if (existing.length >= PROFILE_MAX) {
      return res.status(400).json({ error_code: 'PROFILE_LIMIT_REACHED', params: { max: PROFILE_MAX } });
    }
    if (existing.some(p => p.name === safeName)) {
      return res.status(409).json({ error_code: 'PROFILE_NAME_TAKEN' });
    }

    let cfg;
    if (clone_from) {
      const src = store.get(toIntId(clone_from));
      if (!src || src.user_email !== userEmail) return res.status(404).json({ error_code: 'CLONE_SOURCE_NOT_FOUND' });
      cfg = validateConfig(src.config);
    } else {
      cfg = validateConfig(config ?? defaultConfig());
    }
    if (rejected(res, cfg)) return;

    try {
      const profile = store.create(0, userEmail, safeName, cfg);
      logger.info(`${logLabel} erstellt: «${safeName}» (id=${profile.id})`);
      res.status(201).json(profile);
    } catch (e) {
      if (isUniqueViolation(e)) return res.status(409).json({ error_code: 'PROFILE_NAME_TAKEN' });
      logger.error(`${logLabel} anlegen fehlgeschlagen: ${e.message}`);
      res.status(500).json({ error_code: 'PROFILE_CREATE_FAILED' });
    }
  });

  router.put('/profiles/:id', jsonBody, (req, res) => {
    const userEmail = sessionEmail(req);
    const profile = loadOwned(req, res);
    if (!profile) return;

    const { name, config } = req.body || {};
    if (isInvalidConfig(config)) return res.status(400).json({ error_code: 'INVALID_CONFIG' });
    const safeName = name != null ? String(name).trim().slice(0, NAME_MAX) : profile.name;
    if (!safeName) return res.status(400).json({ error_code: 'NAME_REQUIRED' });

    if (safeName !== profile.name
        && store.list(0, userEmail).some(p => p.name === safeName && p.id !== profile.id)) {
      return res.status(409).json({ error_code: 'PROFILE_NAME_TAKEN' });
    }

    const cfg = validateConfig(config ?? profile.config);
    if (rejected(res, cfg)) return;

    let updated;
    try {
      updated = store.update(profile.id, safeName, cfg);
    } catch (e) {
      if (isUniqueViolation(e)) return res.status(409).json({ error_code: 'PROFILE_NAME_TAKEN' });
      throw e;
    }
    res.json(updated);
  });

  router.delete('/profiles/:id', (req, res) => {
    const profile = loadOwned(req, res);
    if (!profile) return;
    store.remove(profile.id);
    res.json({ ok: true });
  });

  router.post('/profiles/:id/default', (req, res) => {
    const profile = loadOwned(req, res);
    if (!profile) return;
    res.json(store.setDefault(0, sessionEmail(req), profile.id));
  });

  return { loadOwned };
}

module.exports = { mountProfileRoutes };
