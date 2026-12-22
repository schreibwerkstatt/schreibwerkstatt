'use strict';
// Sync-PDF-Builder fuer den `GET /export/:scope/:id/pdf`-Schnellpfad: Default-
// Profil aus lib/pdf-export-defaults (keine User-Profile, kein Cover, keine
// Custom-Font). Der Custom-PDF-Job (routes/jobs/pdf-export.js) ruft
// renderPdfBuffer direkt mit User-Profil.
//
// Gesetzt wird wie im Job mit der Default-Norm (PDF/A-2B-Subset: eingebettete
// Schriften, sRGB-OutputIntent) — nur die veraPDF-Pruefung entfaellt, die
// gehoert zum Job. Der Satz laeuft im geteilten Satz-Slot (lib/pdf-render-slot.js);
// `signal` (Verbindungsabbruch) bricht Warten und Satz ab.

const { renderPdfBuffer } = require('../pdf-render');
const { defaultConfig } = require('../pdf-export-defaults');
const { withRenderSlot } = require('../pdf-render-slot');

async function buildPdf({ scope, book, chapter, page, groups }, { token, lang, region = null, bibliography = null, signal = null } = {}) {
  const profile = {
    name: 'default',
    config: defaultConfig(),
    has_cover: false,
  };
  // Quellen-Chips + Verzeichnis wie im Job-Pfad — renderPdfBuffer loest die Chips
  // selbst auf (resolveCitesInGroups) und haengt das Verzeichnis an.
  return withRenderSlot(signal, () => renderPdfBuffer({
    book, groups, profile,
    coverBuf: null, token, lang, region,
    scope, chapter, page, bibliography, signal,
  }));
}

module.exports = { buildPdf };
