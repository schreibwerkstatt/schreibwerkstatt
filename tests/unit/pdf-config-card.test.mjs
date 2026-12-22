// PDF-Export-Karte (pdfExportCard) ohne Browser: eine alte Fehlermeldung
// sperrt keinen neuen Export, Fehlercodes ohne Key fallen auf die allgemeine
// Meldung, abgelaufene Ergebnisse (410) werden sichtbar, und die vom Job
// gezählte Innenteil-Seitenzahl landet in der Buch-Anzeige (coverPub).
import { test } from 'node:test';
import assert from 'node:assert/strict';

let factory = null;
const KEYS = new Set(['pdfExport.error.saveFailed', 'pdfExport.error.startFailed', 'pdfExport.error.generic', 'error.RESULT_EXPIRED', 'pdfExport.error.FONT_NOT_ALLOWED']);
const t = (k) => (KEYS.has(k) ? 'T:' + k : k);
globalThis.window = globalThis.window || {};
window.Alpine = { data: (name, f) => { if (name === 'pdfExportCard') factory = f; }, store: () => ({ selectedBookId: 7, uiLocale: 'de' }) };
window.__app = { t };
globalThis.Alpine = window.Alpine;
let downloads = [];
globalThis.document = { createElement: () => ({ click() { downloads.push(this.href); }, remove() {} }), body: { appendChild() {} } };

const { registerPdfExportCard } = await import('../../public/js/cards/pdf-export-card.js');
const { pdfErrorText } = await import('../../public/js/cards/pdf-export-card/errors.js');
registerPdfExportCard();

function card() {
  const c = factory();
  c.activeProfile = { id: 1, name: 'P', config: { coverSpec: { pageCount: 10 } } };
  c._exportEntity = () => ({ scope: 'book', id: 7 });
  c._exportSnapshotIdForSubmit = () => null;
  c._takeSnapshot = () => {};
  c._flashSaved = () => {};
  return c;
}

test('alte Fehlermeldung sperrt den nächsten Export nicht', async () => {
  const c = card();
  c.exportError = 'alter Fehler';
  let jobBody = null;
  globalThis.fetch = async (url, opts = {}) => {
    if (opts.method === 'PUT') return { ok: true, json: async () => c.activeProfile };
    return { ok: false, json: async () => ({}) };
  };
  c._runExportJob = async (body) => { jobBody = body; };
  await c.exportPdf('interior');
  assert.ok(jobBody, 'Export wurde trotz erfolgreichem Speichern nicht gestartet');
  assert.equal(c.exportError, '');
});

test('fehlgeschlagenes Speichern stoppt den Export weiterhin', async () => {
  const c = card();
  let started = false;
  globalThis.fetch = async () => ({ ok: false, json: async () => ({ error_code: 'NOPE_UNKNOWN' }) });
  c._runExportJob = async () => { started = true; };
  await c.exportPdf('interior');
  assert.equal(started, false);
  assert.equal(c.exportError, 'T:pdfExport.error.saveFailed', 'unbekannter Code → allgemeine Meldung, kein roher Key');
});

test('pdfErrorText: Karten-Key, dann globaler Key, dann Fallback', () => {
  assert.equal(pdfErrorText(t, { error_code: 'FONT_NOT_ALLOWED' }, 'pdfExport.error.generic'), 'T:pdfExport.error.FONT_NOT_ALLOWED');
  assert.equal(pdfErrorText(t, { error_code: 'RESULT_EXPIRED' }, 'pdfExport.error.generic'), 'T:error.RESULT_EXPIRED');
  assert.equal(pdfErrorText(t, { error_code: 'X_UNKNOWN' }, 'pdfExport.error.generic'), 'T:pdfExport.error.generic');
  assert.equal(pdfErrorText(t, {}, 'pdfExport.error.generic'), 'T:pdfExport.error.generic');
});

test('Download: 410 zeigt RESULT_EXPIRED statt still herunterzuladen', async () => {
  const c = card();
  downloads = [];
  globalThis.fetch = async (url, opts) => { assert.equal(opts.method, 'HEAD'); return { ok: false, status: 410 }; };
  await c._triggerDownload('j1', 'x.pdf');
  assert.equal(c.exportError, 'T:error.RESULT_EXPIRED');
  assert.deepEqual(downloads, []);
  globalThis.fetch = async () => ({ ok: true, status: 200 });
  c.exportError = '';
  await c._triggerDownload('j2', 'x.pdf');
  assert.deepEqual(downloads, ['/jobs/pdf-export/j2/file']);
});

test('resolveDone: gezählte Seitenzahl nur bei pagesCounted, für das Buch des Laufs', async () => {
  const c = card();
  c._collectWarnings = () => { c.exportWarnings = []; };
  c._setCoverPub({ interior_page_count: 10, spine_text: '' }, 7);
  c._exportBookId = 7;
  let r = c._resolveDone({ scope: 'book', target: 'interior', interiorPages: 201, interiorPageCount: 200, pagesCounted: true });
  assert.equal(c.coverPub.interior_page_count, 200);
  assert.equal(r.statusKey, 'pdfExport.donePagesCounted');
  assert.equal(r.statusParams.n, 200);
  assert.equal(c.coverPubDirty(), false, 'vom Job gespeichert, nicht ungespeichert');
  // Unverändert (Server meldet pagesCounted:false) → normale Meldung.
  r = c._resolveDone({ scope: 'book', target: 'interior', interiorPageCount: 200, pagesCounted: false });
  assert.equal(r.statusKey, 'pdfExport.done');
  // Lauf eines anderen Buchs: Anzeige bleibt.
  c._exportBookId = 8;
  c._resolveDone({ scope: 'book', target: 'interior', interiorPageCount: 300, pagesCounted: true });
  assert.equal(c.coverPub.interior_page_count, 200);
});
