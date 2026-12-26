// Anschreiben-Dialog der Einreichungen-Karte (submissions-cover-letter.js) ohne
// Browser: der Brieftext darf auf keinem Weg still verloren gehen — nicht bei
// einem Ladefehler, nicht beim Weitertippen während des Speicherns, nicht beim
// Zugehen der Karte. Doku: docs/einreichungen.md#anschreiben.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const stores = { nav: { selectedBookId: '7' }, shell: { uiLocale: 'de' } };
globalThis.window = globalThis.window || {};
window.Alpine = { data() {}, store: (n) => stores[n] };
globalThis.Alpine = window.Alpine;
window.addEventListener = window.addEventListener || (() => {});
window.dispatchEvent = window.dispatchEvent || (() => true);

const { coverLetterState, coverLetterMethods } = await import('../../public/js/cards/submissions-cover-letter.js');

let calls, answer, confirms, confirmAnswer;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
beforeEach(() => {
  calls = []; confirms = []; confirmAnswer = () => true;
  answer = () => json({ cover_letter: '' });
  window.__app = { t: (k) => k, tn: (k) => k, canEdit: () => true, appConfirm: async (o) => { confirms.push(o); return confirmAnswer(confirms.length); } };
  globalThis.fetch = async (url, opts = {}) => {
    const c = { method: opts.method || 'GET', url: String(url), body: opts.body ? JSON.parse(opts.body) : null };
    calls.push(c);
    return answer(c);
  };
});
const card = () => {
  const c = { ...coverLetterState(), ...coverLetterMethods, submissions: [{ id: 1, recipient: 'Verlag' }], $refs: {} };
  c.$refs.coverLetterDialog = { open: true, showModal() {}, close() { c.onCoverLetterClosed(); } };
  return c;
};
const puts = () => calls.filter(c => c.method === 'PUT');

test('Ladefehler: das Feld bleibt gesperrt, Speichern überschreibt den alten Brief nicht', async () => {
  const c = card();
  answer = (r) => (r.method === 'GET' ? json({ error_code: 'X' }, 500) : json({ cover_letter: r.body.cover_letter }));
  await c.openCoverLetter({ id: 1 });
  assert.equal(c.clLoaded, false);
  assert.equal(c.clReadonly(), true);
  c.clText = 'neu'; c.markCoverLetterDirty();
  await c.saveCoverLetter();
  assert.equal(puts().length, 0);
  await c.draftCoverLetter();
  assert.equal(calls.some(x => x.url.includes('/jobs/')), false, 'kein Entwurf über einem ungelesenen Brief');
});

test('Cmd+S ohne Änderung oder während des Ladens schickt nichts', async () => {
  const c = card();
  let open; const gate = new Promise(r => { open = r; });
  answer = async (r) => { if (r.method === 'GET') await gate; return json({ cover_letter: 'Alt' }); };
  const loading = c.openCoverLetter({ id: 1 });
  await c.saveCoverLetter();
  open(); await loading;
  await c.saveCoverLetter();
  assert.equal(puts().length, 0);
  assert.equal(c.clText, 'Alt');
});

test('Weitertippen während des Speicherns bleibt stehen und gilt als ungespeichert', async () => {
  const c = card();
  await c.openCoverLetter({ id: 1 });
  let open; const gate = new Promise(r => { open = r; });
  answer = async (r) => { await gate; return json({ cover_letter: r.body.cover_letter }); };
  c.clText = 'AAA'; c.markCoverLetterDirty();
  const saving = c.saveCoverLetter();
  c.clText = 'AAA BBB'; c.markCoverLetterDirty();
  open(); await saving;
  assert.equal(c.clText, 'AAA BBB');
  assert.equal(c.clDirty, true);
});

test('Karte geht zu (Browser-Zurück): Rückfrage, Speichern am richtigen Buch, bei Fehler erneut', async () => {
  const c = card();
  await c.openCoverLetter({ id: 1 });
  c.clText = 'Mein Brief'; c.markCoverLetterDirty();
  stores.nav.selectedBookId = '99'; // inzwischen anderes Buch
  let n = 0;
  answer = (r) => (++n === 1 ? json({ error_code: 'X' }, 500) : json({ cover_letter: r.body.cover_letter }));
  try { await c.leaveCoverLetter(); } finally { stores.nav.selectedBookId = '7'; }
  assert.equal(confirms.length, 2, 'nach dem Fehler noch einmal gefragt');
  assert.deepEqual(puts().map(x => [x.url, x.body.cover_letter]),
    [['/submissions/7/1/cover-letter', 'Mein Brief'], ['/submissions/7/1/cover-letter', 'Mein Brief']]);
  assert.equal(c.clSubId, null);
});

test('Karte geht zu ohne Änderung: keine Rückfrage', async () => {
  const c = card();
  await c.openCoverLetter({ id: 1 });
  await c.leaveCoverLetter();
  assert.equal(confirms.length, 0);
  assert.equal(c.clSubId, null);
});
