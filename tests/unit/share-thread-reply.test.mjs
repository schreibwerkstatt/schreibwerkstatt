// Karten des Share-Readers (share-reader/thread-render.js): laden Live-Poll oder
// eine andere Aktion während des Sendens neu, baut der Reader dieselbe Karte noch
// einmal — Fehlermeldung und Sperre müssen in der sichtbaren Box landen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

const { document, Event, window } = parseHTML('<!doctype html><html><body><article></article></body></html>');
globalThis.document = document; globalThis.window = window; globalThis.Event = Event;
globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 };
const { createThreadRenderer } = await import('../../public/js/share-reader/thread-render.js');

const tick = () => new Promise(r => setTimeout(r, 0));
const defer = () => { let no; const p = new Promise((_, n) => { no = n; }); return { p, no }; };
const setup = (api) => createThreadRenderer({
  t: (k) => k, article: document.querySelector('article'), api, savedName: () => 'Anna', reload: async () => {},
  setActive() {}, scrollToAnchor() {}, isAnchorLocated: () => false, unseenReplies: () => [], markThreadSeen: () => false, onResize() {},
});
const node = (root) => ({ root: { id: 1, body: 'x', name: 'A', created_at: '2026-12-01T00:00:00.000Z', ...root }, replies: [] });

test('Antwort scheitert nach einem Neuaufbau: Meldung steht in der sichtbaren Box, Text bleibt', async () => {
  const d = defer();
  const r = setup({ postComment: () => d.p });
  const first = r.renderThread(node());
  first.querySelector('[data-role="reply"]').click();
  const ta = first.querySelector('textarea');
  ta.value = 'Meine Antwort';
  ta.dispatchEvent(new Event('input'));
  first.querySelector('form').dispatchEvent(new Event('submit'));
  await tick();
  const second = r.renderThread(node());
  assert.equal(second.querySelector('button[type="submit"]').disabled, true, 'noch unterwegs');
  d.no(new Error('boom'));
  await tick();
  assert.notEqual(second.querySelector('form [role="status"]').textContent, '');
  assert.equal(second.querySelector('button[type="submit"]').disabled, false);
  assert.equal(second.querySelector('textarea').value, 'Meine Antwort');
  assert.notEqual(r.renderThread(node()).querySelector('form [role="status"]').textContent, '', 'auch nach dem nächsten Neuaufbau');
});

test('Eigenen Kommentar bearbeiten: während des Speicherns lässt sich nichts tippen', async () => {
  const d = defer();
  const r = setup({ editOwnComment: () => d.p });
  const li = r.renderThread(node({ mine: true }));
  li.querySelector('[data-role="edit"]').click();
  const ta = li.querySelector('.share-thread__edit textarea');
  ta.value = 'neu';
  li.querySelector('.share-thread__edit button').click();
  await tick();
  assert.equal(!!ta.readOnly, true);
  d.no(new Error('boom'));
  await tick();
  assert.equal(!!ta.readOnly, false);
});

test('Bearbeiten scheitert nach einem Neuaufbau: Sperre und Meldung stehen im sichtbaren Feld', async () => {
  const d = defer();
  let calls = 0;
  const r = setup({ editOwnComment: () => { calls++; return d.p; } });
  const first = r.renderThread(node({ mine: true }));
  first.querySelector('[data-role="edit"]').click();
  const ta = first.querySelector('.share-thread__edit textarea');
  ta.value = 'neu';
  ta.dispatchEvent(new Event('input'));
  first.querySelector('.share-thread__edit button').click();
  await tick();
  const second = r.renderThread(node({ mine: true }));
  await tick();
  const save = second.querySelector('.share-thread__edit button');
  assert.equal(!!save.disabled, true, 'noch unterwegs');
  d.no(new Error('boom'));
  await tick();
  assert.equal(!!save.disabled, false);
  assert.equal(second.querySelector('.share-thread__edit textarea').value, 'neu');
  assert.notEqual(second.querySelector('.share-thread__actions [role="status"]').textContent, '');
  assert.equal(calls, 1);
});

// Der Poll liefert den neuen Stand vor der Antwort des Sendens: das anschliessende
// Neuladen sieht keine Änderung und baut nichts mehr neu auf.
test('Antwort gelingt nach einem Neuaufbau: die sichtbare Box schliesst', async () => {
  let yes;
  const r = setup({ postComment: () => new Promise(res => { yes = res; }) });
  const first = r.renderThread(node());
  first.querySelector('[data-role="reply"]').click();
  const ta = first.querySelector('textarea');
  ta.value = 'Meine Antwort';
  ta.dispatchEvent(new Event('input'));
  first.querySelector('form').dispatchEvent(new Event('submit'));
  await tick();
  const second = r.renderThread(node());
  yes({});
  await tick();
  assert.equal(second.querySelector('form'), null);
  second.querySelector('[data-role="reply"]').click();
  assert.equal(second.querySelector('textarea').value, '');
  assert.equal(!!second.querySelector('button[type="submit"]').disabled, false);
});

test('Bearbeiten gelingt nach einem Neuaufbau: der sichtbare Editor schliesst', async () => {
  let yes;
  const r = setup({ editOwnComment: () => new Promise(res => { yes = res; }) });
  const first = r.renderThread(node({ mine: true }));
  first.querySelector('[data-role="edit"]').click();
  first.querySelector('.share-thread__edit textarea').value = 'neu';
  first.querySelector('.share-thread__edit button').click();
  await tick();
  const second = r.renderThread(node({ mine: true, body: 'neu' }));
  await tick();
  assert.ok(second.querySelector('.share-thread__edit'));
  yes({});
  await tick();
  assert.equal(second.querySelector('.share-thread__edit'), null);
});
