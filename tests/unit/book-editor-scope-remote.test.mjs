// Bucheditor: (1) Die Kommentar-Leiste sucht ihren Textbereich in der eigenen
// Karte — `.book-editor-stream` trägt auch der Lese-Modus der Fassungen, dessen
// Container im DOM VOR dem Bucheditor steht. (2) Fremde Saves ziehen nur nach,
// wenn sie neuer sind als der Stand im Block — eine verspätete Antwort darf
// keine neuere Fassung ersetzen.

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

const { window: dom } = parseHTML(`<!doctype html><html><body>
  <div id="partial-snapshots"><div class="snapshot-reader"><div class="book-editor-stream snapshot-reader__stream" id="snap"></div></div></div>
  <div id="partial-book-editor"><div class="card card--bookeditor"><div class="book-editor-layout"><div class="book-editor-stream" id="be"></div></div></div></div>
</body></html>`);
globalThis.window = dom;
globalThis.document = dom.document;
// Das Nachladen vergleicht über die Vergleichs-Normalform (gleicher Text →
// kein DOM-Austausch); linkedoms DOMParser scheitert an Fragmenten.
globalThis.DOMParser = class {
  parseFromString(html) { return parseHTML(`<!doctype html><html><body>${html}</body></html>`).document; }
};

const { bookEditorStreamEl } = await import('../../public/js/editor/book-editor-comments.js');
const { bookEditorRemoteMethods } = await import('../../public/js/cards/book-editor/remote.js');
const { contentRepo } = await import('../../public/js/repo/content.js');

test('Kommentar-Leiste: Textbereich ist der Stream des Bucheditors, nicht der Fassungs-Reader', () => {
  assert.equal(bookEditorStreamEl()?.id, 'be');
});

function remoteCtx(block) {
  const applied = [];
  return {
    ...bookEditorRemoteMethods,
    applied,
    loading: false,
    _blockById: (id) => (id === block.pageId ? block : null),
    _applyBlockHtml: (b, html) => { applied.push(html); b.html = html; },
    _writeBlockDraft: () => {},
    _scheduleCommentRecompute: () => {},
  };
}

const cleanBlock = (updatedAt) => ({
  kind: 'page', pageId: 4, html: '<p>meins</p>', originalHtml: '<p>meins</p>', originalUpdatedAt: updatedAt,
  dirty: false, saving: false, conflict: null, _rev: 0,
});

test('Fremd-Save neuer als der Block → nachgezogen', async () => {
  const block = cleanBlock('2026-11-29T10:00:00.000Z');
  const ctx = remoteCtx(block);
  const orig = contentRepo.loadPage;
  contentRepo.loadPage = async () => ({ html: '<p>fremd</p>', updated_at: '2026-11-29T10:05:00.000Z' });
  try { await ctx._pullRemoteBlock(4); } finally { contentRepo.loadPage = orig; }
  assert.deepEqual(ctx.applied, ['<p>fremd</p>']);
  assert.equal(block.originalUpdatedAt, '2026-11-29T10:05:00.000Z');
});

test('Antwort älter als der Block (eigener Save kam dazwischen) → Block bleibt', async () => {
  const block = cleanBlock('2026-11-29T10:05:00.000Z');
  const ctx = remoteCtx(block);
  const orig = contentRepo.loadPage;
  contentRepo.loadPage = async () => ({ html: '<p>alt</p>', updated_at: '2026-11-29T10:00:00.000Z' });
  try { await ctx._pullRemoteBlock(4); } finally { contentRepo.loadPage = orig; }
  assert.deepEqual(ctx.applied, []);
  assert.equal(block.html, '<p>meins</p>');
  assert.equal(block.originalUpdatedAt, '2026-11-29T10:05:00.000Z');
});
