// Lehnt der Server einen Upload ab, zeigen die Karten den Grund als Satz —
// nie den Rohcode (Word-Ruecklauf) und nicht bloss «hat nicht geklappt»
// (Interview-Aufnahme). Am Beispiel der Grenzen des Demo-Kontos (lib/demo-guard.js).

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const de = JSON.parse(readFileSync(new URL('../../public/js/i18n/de.json', import.meta.url), 'utf8'));
let reply;
globalThis.fetch = async (url) => (String(url).includes('/i18n/')
  ? { ok: true, json: async () => de }
  : { ok: false, status: reply.status, json: async () => reply.body, clone() { return this; }, headers: { get: () => null } });
const i18n = await import('../../public/js/i18n.js');
await i18n.configureI18n('de');
globalThis.window = { __app: { t: i18n.tRaw } };
globalThis.Alpine = { store: () => ({ selectedBookId: 1 }) };

const { docxReviewSlice } = await import('../../public/js/cards/docx-review-slice.js');
const { rechercheInterviewMethods } = await import('../../public/js/book/recherche/interview.js');

const TOO_LARGE = { status: 413, body: { error_code: 'DEMO_UPLOAD_TOO_LARGE', params: { mb: 32 } } };
const file = { name: 'a.docx', type: 'audio/mpeg', arrayBuffer: async () => new ArrayBuffer(1) };

async function preview() {
  const s = docxReviewSlice();
  s._t = i18n.tRaw;
  await s.pickReviewFile(file);
  return s.reviewError;
}

test('Word-Ruecklauf: abgelehnte Datei nennt den Grund samt Grenze', async () => {
  reply = TOO_LARGE;
  const text = await preview();
  assert.match(text, /höchstens 32 MB/);
  assert.doesNotMatch(text, /DEMO_/);

  const s = docxReviewSlice();
  s._t = i18n.tRaw;
  s.reviewFile = file;
  s.reviewPreview = {};
  await s.importReview();
  assert.match(s.reviewError, /höchstens 32 MB/);
  assert.equal(s.reviewBusy, false);
});

test('Word-Ruecklauf: eigene Meldungen und Antworten ohne Code bleiben, wie sie sind', async () => {
  reply = { status: 429, body: { error_code: 'IMPORT_CAPACITY' } };
  assert.equal(await preview(), de['docxReview.error.capacity']);
  reply = { status: 502, body: {} };
  assert.match(await preview(), /\(502\)/);
});

test('Interview-Aufnahme: abgelehnte Datei nennt den Grund samt Grenze', async () => {
  const card = { ...rechercheInterviewMethods, detailItemId: 5 };
  reply = TOO_LARGE;
  await card.ivUploadAudio(5, file);
  assert.match(card.ivError, /höchstens 32 MB/);
  reply = { status: 413, body: { error_code: 'AUDIO_TOO_LARGE' } };
  await card.ivUploadAudio(5, file);
  assert.equal(card.ivError, de['interview.error.AUDIO_TOO_LARGE']);
  reply = { status: 500, body: {} };
  await card.ivUploadAudio(5, file);
  assert.equal(card.ivError, de['interview.error.generic']);
});
