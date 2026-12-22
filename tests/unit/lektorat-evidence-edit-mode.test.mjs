// Belegvorschlag (public/js/editor/lektorat-evidence.js) nur in der
// Leseansicht: er schreibt per Server-Save in den Abschnitt. Im Edit-Modus
// (Befundliste neben dem contenteditable) überschriebe der nächste Autosave
// den eingefügten Quellen-Chip still — dort gibt es den Vorschlag nicht.

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

globalThis.window = { dispatchEvent() {}, addEventListener() {}, matchMedia() { return { matches: false, addEventListener() {} }; }, location: {} };
globalThis.Alpine = { store: () => ({}) };
globalThis.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
globalThis.document = parseHTML('<!doctype html><html><body></body></html>').document;

const { lektoratEvidenceMethods } = await import('../../public/js/editor/lektorat-evidence.js');

function app(editMode) {
  return {
    editMode,
    canEdit: () => true,
    $store: { config: { semanticSearchEnabled: true }, nav: { selectedBookId: 3 } },
    currentPage: { id: 1 },
    lektoratFindings: [{ typ: 'unbelegt', original: 'Die Erde ist rund.' }],
  };
}

test('Leseansicht: Vorschlag bedienbar', () => {
  window.__app = app(false);
  assert.equal(lektoratEvidenceMethods.evidenceReady(), true);
});

test('Edit-Modus: kein Vorschlag', () => {
  window.__app = app(true);
  assert.equal(lektoratEvidenceMethods.evidenceReady(), false);
});

test('Edit-Modus: Einfügen schreibt nichts, auch bei schon offenem Panel', async () => {
  window.__app = app(true);
  let writes = 0;
  globalThis.fetch = async () => { writes++; return { ok: true, json: async () => ({}) }; };
  const card = { ...lektoratEvidenceMethods, evidenceBusyId: null, evidenceOpenIdx: 0, evidenceClaim: 'Die Erde ist rund.', evidenceHits: [] };
  const hit = { source_id: 5, source: { id: 5 }, linked: true };
  card.evidenceHits = [hit];
  await card.applyEvidence(0, hit);
  assert.equal(writes, 0);
});
