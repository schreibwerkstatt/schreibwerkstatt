'use strict';
// Word-Export-Profile (docx_export_profile). Gemeinsamer Speicher mit dem
// PDF-Export: db/export-profiles.js (Scope-Regel, Standard-Profil). DOCX ist
// reflowbar und trägt darum keine Cover-/Druck-BLOBs.

const { makeExportProfileStore } = require('./export-profiles');
const { validateConfig, defaultConfig } = require('../lib/docx-export-defaults');

const store = makeExportProfileStore({ table: 'docx_export_profile', validateConfig, defaultConfig });

module.exports = {
  listProfiles:  store.listProfiles,
  getProfile:    store.getProfile,
  createProfile: store.createProfile,
  updateProfile: store.updateProfile,
  deleteProfile: store.deleteProfile,
  setDefault:    store.setDefault,
};
