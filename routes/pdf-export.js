'use strict';
// PDF-Export-Profile (CRUD) + Umschlag-Rückseitenbild + Font-Liste.
// Render-Trigger läuft via /jobs/pdf-export (Job-Queue). Diese Routen
// verwalten nur Konfiguration, das profil-gebundene Rückseitenbild und
// die Font-Auswahl. Front-Cover + Autorfoto leben buch-weit in
// book_publication (routes/publication.js).

const express = require('express');
const {
  listPdfExportProfiles, getPdfExportProfile, createPdfExportProfile,
  updatePdfExportProfile, deletePdfExportProfile,
  setPdfExportProfileBackCover, clearPdfExportProfileBackCover, getPdfExportProfileBackCover,
  setPdfExportProfileSpineImage, clearPdfExportProfileSpineImage, getPdfExportProfileSpineImage,
  setPdfExportProfileDefault,
} = require('../db/schema');
const { defaultConfig, validateConfig } = require('../lib/pdf-export-defaults');
const { preparePrintCover, MAX_INPUT_BYTES, MAX_INPUT_PIXELS } = require('../lib/cover-prepare');
const { listFonts, isAllowed: isFontAllowed, fetchFont, findDisallowedFont } = require('../lib/font-fetch');
const logger = require('../logger');
const { mountProfileRoutes } = require('./export-profiles');

const router = express.Router();
const jsonBody = express.json({ limit: '1mb' });
const rawCoverBody = express.raw({ type: ['image/*', 'application/octet-stream'], limit: MAX_INPUT_BYTES + 1 });

// Font-Auswahl gegen die Whitelist (lib/font-fetch.js#FONT_LIST) pruefen —
// auf JEDEM Weg, der eine Konfiguration persistiert (Anlegen, Klonen,
// Vorlage, Import, Speichern), damit ein Profil nicht erst beim Render oder
// beim naechsten PUT scheitert. Antwortet selbst; true = Antwort ist raus.
function _rejectDisallowedFont(res, cfg) {
  const bad = findDisallowedFont(cfg.font);
  if (!bad) return false;
  res.status(400).json({ error_code: 'FONT_NOT_ALLOWED', params: bad });
  return true;
}

// Bild-Fehler aus lib/cover-prepare.js → i18n-Key fuer den User. Der rohe
// Fehlertext (libvips-Meldung) geht nur ins Log.
const _IMAGE_ERROR_KEYS = {
  'cover-too-large':          'pdfExport.imageError.tooLarge',
  'cover-too-many-pixels':    'pdfExport.imageError.tooManyPixels',
  'cover-unsupported-format': 'pdfExport.imageError.unsupportedFormat',
};
function _imageErrorResponse(res, errorCode, e) {
  const reasonKey = _IMAGE_ERROR_KEYS[e?.message] || 'pdfExport.imageError.invalid';
  if (!_IMAGE_ERROR_KEYS[e?.message]) logger.warn(`pdf-export Bild-Upload abgelehnt: ${e?.message}`);
  return res.status(400).json({
    error_code: errorCode,
    message_key: reasonKey,
    params: { maxMb: Math.round(MAX_INPUT_BYTES / (1024 * 1024)), maxMp: Math.round(MAX_INPUT_PIXELS / 1e6) },
  });
}

const { loadOwned } = mountProfileRoutes(router, {
  store: {
    list: listPdfExportProfiles, get: getPdfExportProfile, create: createPdfExportProfile,
    update: updatePdfExportProfile, remove: deletePdfExportProfile, setDefault: setPdfExportProfileDefault,
  },
  defaultConfig, validateConfig,
  checkConfig: _rejectDisallowedFont,
  jsonBody,
  logLabel: 'PDF-Export-Profil',
});

// Front-Cover + Autorfoto leben buch-weit in `book_publication` (siehe
// routes/publication.js); hier nur noch das profil-gebundene Rückseitenbild
// für das separate Umschlag-PDF (Phase 4).

// ── Umschlag-Rückseiten- und Buchrückenbild (separates Cover-PDF) ────────────
// Identische sharp-Härtung wie Cover (preparePrintCover). Das Buchrückenbild erlaubt
// ein durchgehendes Motiv als Front/Rücken/Rückseite-Panels.
function mountProfileImage(path, { set, clear, get, emptyCode, invalidCode, missingCode }) {
  router.post(`/profiles/:id/${path}`, rawCoverBody, async (req, res) => {
    const profile = loadOwned(req, res);
    if (!profile) return;
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      return res.status(400).json({ error_code: emptyCode });
    }
    let prepared;
    try {
      prepared = await preparePrintCover(req.body);
    } catch (e) {
      return _imageErrorResponse(res, invalidCode, e);
    }
    set(profile.id, prepared.buffer, prepared.mime);
    res.json({ ok: true, mime: prepared.mime, width: prepared.width, height: prepared.height, bytes: prepared.buffer.length });
  });

  router.delete(`/profiles/:id/${path}`, (req, res) => {
    const profile = loadOwned(req, res);
    if (!profile) return;
    clear(profile.id);
    res.json({ ok: true });
  });

  router.get(`/profiles/:id/${path}`, (req, res) => {
    const profile = loadOwned(req, res);
    if (!profile) return;
    const img = get(profile.id);
    if (!img) return res.status(404).json({ error_code: missingCode });
    res.setHeader('Content-Type', img.mime);
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(img.image);
  });
}

mountProfileImage('back-cover', {
  set: setPdfExportProfileBackCover, clear: clearPdfExportProfileBackCover, get: getPdfExportProfileBackCover,
  emptyCode: 'BACK_COVER_EMPTY', invalidCode: 'BACK_COVER_INVALID', missingCode: 'NO_BACK_COVER',
});
mountProfileImage('spine-image', {
  set: setPdfExportProfileSpineImage, clear: clearPdfExportProfileSpineImage, get: getPdfExportProfileSpineImage,
  emptyCode: 'SPINE_IMAGE_EMPTY', invalidCode: 'SPINE_IMAGE_INVALID', missingCode: 'NO_SPINE_IMAGE',
});

// ── Font-Liste (für Picker) ─────────────────────────────────────────────────
router.get('/fonts', (_req, res) => {
  res.json({ fonts: listFonts() });
});

// ── Font-Preview (self-hosted, CSP-konform) ─────────────────────────────────
// Live-Preview im Picker: liefert @font-face-CSS und TTF aus eigenem Origin,
// damit CSP `style-src 'self'` und `font-src 'self'` greifen. Backend nutzt
// denselben Cache wie der Render-Pfad (lib/font-fetch.js).
router.get('/fonts/:family/:weight/preview.css', (req, res) => {
  const family = String(req.params.family || '');
  const weight = parseInt(req.params.weight, 10);
  if (!isFontAllowed(family, weight, 'normal')) {
    return res.status(400).json({ error_code: 'FONT_NOT_ALLOWED' });
  }
  const ttfUrl = `/pdf-export/fonts/${encodeURIComponent(family)}/${weight}/font.ttf`;
  const css = `@font-face{font-family:${JSON.stringify(family)};font-style:normal;font-weight:${weight};font-display:swap;src:url(${JSON.stringify(ttfUrl)}) format("truetype");}`;
  res.setHeader('Content-Type', 'text/css; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
  res.end(css);
});

router.get('/fonts/:family/:weight/font.ttf', async (req, res) => {
  const family = String(req.params.family || '');
  const weight = parseInt(req.params.weight, 10);
  if (!isFontAllowed(family, weight, 'normal')) {
    return res.status(400).json({ error_code: 'FONT_NOT_ALLOWED' });
  }
  try {
    const buf = await fetchFont(family, weight, 'normal');
    res.setHeader('Content-Type', 'font/ttf');
    res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
    res.end(buf);
  } catch (e) {
    logger.warn(`font-preview ${family} ${weight}: ${e.message}`);
    res.status(502).json({ error_code: 'FONT_FETCH_FAILED' });
  }
});

module.exports = router;
