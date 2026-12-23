// Quelle aus PDF (public/js/sources/pdf-draft.js): wechselt der User waehrend
// des Uploads das Buch, darf der Entwurf nicht im neuen Buch aufgehen — der
// Lauf gehoert zum alten Buch (Dubletten-Abgleich `existing_linked`).

import { test } from 'node:test';
import assert from 'node:assert/strict';

const nav = { selectedBookId: 1 };
globalThis.window = globalThis.window || {};
window.__app = { t: (k) => k };
window.Alpine = { store: () => nav };
globalThis.File = globalThis.File || class {};

const { sourcesPdfDraftMethods } = await import('../../public/js/sources/pdf-draft.js');

test('Buchwechsel waehrend des Uploads: kein Poll, Karte wieder frei', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  globalThis.fetch = async () => {
    await gate;
    return { ok: true, status: 200, json: async () => ({ jobId: 'j1' }) };
  };
  const polled = [];
  const card = {
    ...sourcesPdfDraftMethods,
    srcPdfBusy: false, srcPdfError: '', srcPdfStatus: '', srcPdfProgress: 0,
    closeSourcePicker() {}, closeSourceDetect() {}, closeSourceExport() {}, closeSourceImport() {},
    cancelSourceEdit() {},
    _pollSourcePdf(jobId) { polled.push(jobId); },
  };
  const file = { name: 'a.pdf', size: 10, type: 'application/pdf', arrayBuffer: async () => new ArrayBuffer(4) };
  const run = card.startSourceFromPdf({ target: { files: [file], value: 'a.pdf' } });
  nav.selectedBookId = 2;          // Buch gewechselt, Upload noch unterwegs
  release();
  await run;
  assert.deepEqual(polled, [], 'kein Poll fuer den Lauf des alten Buchs');
  assert.equal(card.srcPdfBusy, false);
});
