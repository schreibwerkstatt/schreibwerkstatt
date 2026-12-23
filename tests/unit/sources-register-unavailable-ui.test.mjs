// Register-Ausfall in der Quellen-Karte: liefern Crossref/OpenLibrary keine
// Antwort, heisst «unbestaetigt» nicht «kein Register kennt das Werk», sondern
// «nicht geprueft». Die Job-Felder register_failed/register_unavailable
// (source-detect, source-pdf-draft) muessen darum bis in den Text durchgehen.

import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis.window || {};
window.__app = { t: (k) => k, tn: (k) => k };
window.Alpine = { store: () => ({ selectedBookId: 1 }) };
globalThis.File = globalThis.File || class {};

const { sourcesPdfDraftMethods, pdfInfoFromResult } = await import('../../public/js/sources/pdf-draft.js');
const { detectMetaFromResult } = await import('../../public/js/sources/detect.js');

test('PDF-Entwurf: Register-Ausfall erreicht die Info und aendert den Hinweis', () => {
  const info = pdfInfoFromResult({ verified: false, register_failed: 2, register_unavailable: false });
  assert.equal(info.register_failed, 2);
  const card = { ...sourcesPdfDraftMethods, srcPdfInfo: info };
  assert.equal(card.srcPdfInfoText(), 'sources.pdfDraft.registerUnavailable');
});

test('PDF-Entwurf: Register erreichbar, kein Treffer → bisheriger Hinweis', () => {
  const card = { ...sourcesPdfDraftMethods, srcPdfInfo: pdfInfoFromResult({ verified: false, register_failed: 0 }) };
  assert.equal(card.srcPdfInfoText(), 'sources.pdfDraft.unverified');
});

test('Erkennung: Register-Felder landen in srcDetectMeta', () => {
  const meta = detectMetaFromResult({ verified: 1, lookupSkipped: 0, register_failed: 4, register_unavailable: true });
  assert.equal(meta.registerFailed, 4);
  assert.equal(meta.registerUnavailable, true);
  assert.equal(meta.verified, 1);
  const ok = detectMetaFromResult({});
  assert.equal(ok.registerFailed, 0);
  assert.equal(ok.registerUnavailable, false);
});
