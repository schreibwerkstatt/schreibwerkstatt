'use strict';
// Word-Export-Profile (CRUD). Render-Trigger läuft via /jobs/docx-export
// (Job-Queue). Diese Routen verwalten nur Konfiguration. Pendant zu
// routes/pdf-export.js, aber ohne Cover-/Font-Fetch-Endpunkte — DOCX nutzt
// System-Fonts aus einer festen Whitelist; die Titelei-Texte leben buch-weit
// in book_publication (routes/publication.js).

const express = require('express');
const {
  listProfiles, getProfile, createProfile, updateProfile, deleteProfile, setDefault,
} = require('../db/docx-export');
const { defaultConfig, validateConfig, FONT_FAMILIES } = require('../lib/docx-export-defaults');
const { mountProfileRoutes } = require('./export-profiles');

const router = express.Router();

mountProfileRoutes(router, {
  store: {
    list: listProfiles, get: getProfile, create: createProfile,
    update: updateProfile, remove: deleteProfile, setDefault,
  },
  defaultConfig, validateConfig,
  jsonBody: express.json({ limit: '256kb' }),
  logLabel: 'Word-Export-Profil',
});

// Font-Whitelist für den Picker.
router.get('/fonts', (_req, res) => {
  res.json({ fonts: FONT_FAMILIES });
});

module.exports = router;
