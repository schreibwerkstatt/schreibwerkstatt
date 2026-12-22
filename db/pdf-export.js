'use strict';
// PDF-Export-Profile (pdf_export_profile). Gemeinsamer Speicher mit dem
// Word-Export: db/export-profiles.js (Scope-Regel, Standard-Profil, Rückfall bei
// unlesbarer config_json). Hier nur, was PDF zusätzlich trägt: Rückseiten- und
// Buchrücken-Bild als BLOB direkt im Profil.

const { db } = require('./connection');
const { NOW_ISO_SQL } = require('./now');
const { makeExportProfileStore } = require('./export-profiles');
const { validateConfig, defaultConfig } = require('../lib/pdf-export-defaults');

const store = makeExportProfileStore({
  table: 'pdf_export_profile',
  validateConfig,
  defaultConfig,
  extraCols: `,
       (back_cover_image IS NOT NULL) AS has_back_cover, back_cover_image_mime,
       (spine_image IS NOT NULL) AS has_spine, spine_image_mime`,
  extraRow: (r) => ({
    has_back_cover: !!r.has_back_cover,
    back_cover_mime: r.back_cover_image_mime || null,
    has_spine: !!r.has_spine,
    spine_mime: r.spine_image_mime || null,
  }),
});

// Ein Bild-Slot = BLOB-Spalte + MIME-Spalte (`<col>`, `<col>_mime`).
function _imageSlot(col) {
  const stmtGet = db.prepare(`SELECT ${col} AS image, ${col}_mime AS mime FROM pdf_export_profile WHERE id = ?`);
  const stmtSet = db.prepare(
    `UPDATE pdf_export_profile SET ${col} = ?, ${col}_mime = ?, updated_at = ${NOW_ISO_SQL} WHERE id = ?`
  );
  const stmtClear = db.prepare(
    `UPDATE pdf_export_profile SET ${col} = NULL, ${col}_mime = NULL, updated_at = ${NOW_ISO_SQL} WHERE id = ?`
  );
  return {
    set: (id, buffer, mime) => { stmtSet.run(buffer, mime, parseInt(id)); },
    clear: (id) => { stmtClear.run(parseInt(id)); },
    get: (id) => {
      const r = stmtGet.get(parseInt(id));
      if (!r || !r.image) return null;
      return { image: r.image, mime: r.mime };
    },
  };
}

const _backCover = _imageSlot('back_cover_image');
const _spine = _imageSlot('spine_image');

module.exports = {
  listProfiles:  store.listProfiles,
  getProfile:    store.getProfile,
  createProfile: store.createProfile,
  updateProfile: store.updateProfile,
  deleteProfile: store.deleteProfile,
  setDefault:    store.setDefault,
  setBackCover:    _backCover.set,
  clearBackCover:  _backCover.clear,
  getBackCover:    _backCover.get,
  setSpineImage:   _spine.set,
  clearSpineImage: _spine.clear,
  getSpineImage:   _spine.get,
};
