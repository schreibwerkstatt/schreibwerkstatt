// Quellen-Karte und ungespeicherte Eingaben (public/js/unsaved.js): das
// Ergebnis einer PDF-Erkennung und eingefügter Import-Text gehen nicht verloren,
// wenn gerade etwas anderes offen ist.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const nav = { selectedBookId: 1 };
let answer = null; // null = Esc/Bleiben, false = Verwerfen, true = Bestätigen
let asked = 0;
globalThis.window = globalThis.window || {};
window.__app = { t: (k, p) => (p ? `${k}|${JSON.stringify(p)}` : k), appConfirm: async () => { asked++; return answer; } };
window.Alpine = globalThis.Alpine = { store: () => nav };
globalThis.File = globalThis.File || class {};

const { registerUnsaved } = await import('../../public/js/unsaved.js');
const { sourcesPdfDraftMethods } = await import('../../public/js/sources/pdf-draft.js');
const { sourcesDetectMethods } = await import('../../public/js/sources/detect.js');
const { sourcesImportMethods } = await import('../../public/js/sources/import-panel.js');

const tick = () => new Promise(r => setTimeout(r, 0));
const FILE = { name: 'werk.pdf' };
const RESULT = { doc_name: 'werk.pdf', draft: { title: 'Das Werk' }, method: 'doi', verified: true };

function pdfCard() {
  return {
    ...sourcesPdfDraftMethods,
    srcPdfBusy: true, srcPdfReadyName: '', srcPdfPendingName: '', srcPdfInfo: null, srcEditingId: null, srcDraft: null,
    startCreateSource() { this.srcEditingId = 'new'; },
  };
}

test('PDF-Erkennung fertig, nichts offen: der Entwurf geht sofort auf', async () => {
  const card = pdfCard();
  await card._offerPdfDraft(RESULT, FILE, 1);
  assert.equal(card.srcDraft.title, 'Das Werk');
  assert.equal(card.srcPdfPendingName, 'werk.pdf');
  assert.equal(card.srcPdfReadyName, '');
});

test('PDF-Erkennung fertig, User bleibt im offenen Formular: Ergebnis wartet und lässt sich öffnen', async () => {
  const card = pdfCard();
  let dirty = true;
  const off = registerUnsaved({ dirty: () => dirty, cancel: () => { dirty = false; } });
  try {
    answer = null;
    await card._offerPdfDraft(RESULT, FILE, 1);
    assert.equal(card.srcEditingId, null, 'das offene Formular bleibt');
    assert.equal(card.srcPdfReadyName, 'werk.pdf');
    dirty = false;
    await card.openReadyPdfDraft();
    assert.equal(card.srcDraft.title, 'Das Werk');
    assert.equal(card.srcPdfPendingName, 'werk.pdf');
    assert.equal(card.srcPdfReadyName, '');
  } finally { off(); }
});

test('Buchwechsel während der Rückfrage: das Ergebnis des alten Buchs wartet nicht im neuen', async () => {
  const card = pdfCard();
  const off = registerUnsaved({ dirty: () => true, cancel() {} });
  try {
    answer = null;
    const run = card._offerPdfDraft(RESULT, FILE, 1);
    nav.selectedBookId = 2;
    await run;
    assert.equal(card.srcPdfReadyName, '');
  } finally { off(); nav.selectedBookId = 1; }
});

function detectCard(text) {
  return {
    ...sourcesImportMethods, ...sourcesDetectMethods,
    srcDetectOpen: false, srcImportOpen: true, srcImportText: text, runs: 0,
    closeSourcePicker() {}, closeSourceExport() {}, loadDetectRuns() { this.runs++; },
  };
}

test('Quellen-Erkennung öffnen: eingefügter Import-Text wird erst nach Rückfrage verworfen', async () => {
  const card = detectCard('@book{a}');
  const off = registerUnsaved({ dirty: () => !!card.srcImportText.trim(), cancel: () => { card.srcImportText = ''; } });
  try {
    asked = 0; answer = null;
    await card.toggleSourceDetect();
    await tick();
    assert.equal(asked, 1);
    assert.equal(card.srcImportText, '@book{a}');
    assert.equal(card.srcImportOpen, true);
    assert.equal(card.srcDetectOpen, false);
    answer = true;
    await card.toggleSourceDetect();
    assert.equal(card.srcDetectOpen, true);
    assert.equal(card.srcImportOpen, false);
  } finally { off(); }
});

test('Quellen-Erkennung öffnen ohne Import-Text: keine Rückfrage, ein offenes Formular bleibt', () => {
  const card = detectCard('');
  const off = registerUnsaved({ dirty: () => true, cancel() {} });
  try {
    asked = 0;
    card.toggleSourceDetect();
    assert.equal(asked, 0);
    assert.equal(card.srcDetectOpen, true);
    card.toggleSourceDetect();
    assert.equal(card.srcDetectOpen, false);
  } finally { off(); }
});
