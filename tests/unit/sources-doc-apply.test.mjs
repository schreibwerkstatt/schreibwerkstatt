// PDF-Anhang der Quellen-Karte (public/js/sources/doc.js): die Server-Antwort
// eines Uploads gehoert zu der Quelle, fuer die er gestartet wurde. Wechselt der
// User waehrend eines langsamen Uploads ins Formular einer anderen Quelle, darf
// deren Formular nicht die Dokument-Felder der ersten bekommen.

import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis.window || { __app: { t: (k) => k } };
const { sourcesDocMethods } = await import('../../public/js/sources/doc.js');

function card(editingId) {
  return {
    ...sourcesDocMethods,
    srcEditingId: editingId,
    srcDraft: { has_doc: false, doc_name: '' },
    sources: [{ id: 1, has_doc: false, doc_name: null }, { id: 2, has_doc: false, doc_name: null }],
  };
}
const reply = { id: 1, has_doc: true, doc_name: 'a.pdf', doc_pages: 3 };

test('Antwort landet in der Zeile ihrer Quelle, nicht im fremden Formular', () => {
  const c = card(2);                 // Formular inzwischen auf Quelle 2
  c._applySourceDoc(reply, 1);
  assert.equal(c.sources[0].has_doc, true);
  assert.equal(c.sources[0].doc_name, 'a.pdf');
  assert.equal(c.sources[1].has_doc, false);
  assert.equal(c.srcDraft.has_doc, false, 'Formular von Quelle 2 bleibt unberuehrt');
});

test('noch dieselbe Quelle offen → Formular wird nachgezogen', () => {
  const c = card(1);
  c._applySourceDoc(reply, 1);
  assert.equal(c.srcDraft.has_doc, true);
  assert.equal(c.srcDraft.doc_name, 'a.pdf');
});

test('Index-Anzeige und Nachladen gehören der Quelle des Uploads', async () => {
  const c = Object.assign(card(1), { srcDocIndexing: false, _srcIndexTimer: null, _srcIndexIds: [] });
  c.srcDraft = { has_doc: true, doc_indexed_at: null };
  c._pollSourceIndexJob('j1', 1);
  assert.equal(c.srcDocIndexLabel(), 'sources.doc.indexRunning');
  c.srcEditingId = 2; // andere Quelle offen
  assert.equal(c.srcDocIndexLabel(), 'sources.doc.indexPending');
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    const body = { ...reply, doc_indexed_at: '2026-12-30' };
    return { ok: true, status: 200, json: async () => body, clone() { return this; } };
  };
  await c._sourceIndexDone();
  assert.deepEqual(urls, ['/sources/1']);
  assert.equal(c.sources[0].doc_indexed_at, '2026-12-30');
  assert.equal(c.srcDraft.doc_indexed_at, null);
  assert.equal(c.srcDocIndexing, false);
});

test('Anhang entfernen beendet nur den eigenen Index-Lauf', () => {
  const c = Object.assign(card(1), { srcDocIndexing: false, _srcIndexTimer: null, _srcIndexIds: [] });
  c._pollSourceIndexJob('j1', 1);
  c._dropSourceIndex(2);
  assert.equal(c.srcDocIndexing, true);
  c._dropSourceIndex(1);
  assert.equal(c.srcDocIndexing, false);
  assert.equal(c._srcIndexTimer, null);
});
