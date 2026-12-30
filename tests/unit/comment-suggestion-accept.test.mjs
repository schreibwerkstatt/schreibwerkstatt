// Übernehmen von Änderungsvorschlägen (public/js/editor/comment-suggestion-bulk.js):
// ein Ablauf für einzeln und gesammelt — Sperre des offenen Abschnitts, ein Save,
// Ansicht vor dem Festhalten, Konflikt und geänderte Vorschläge getrennt gemeldet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };
const { document } = parseHTML('<!doctype html><html><body></body></html>');
const createElement = document.createElement.bind(document);
document.createElement = (tag) => {
  if (tag !== 'textarea') return createElement(tag);
  let v = '';
  return { set innerHTML(x) { v = ENT[x] ?? x; }, get value() { return v; } };
};
document.implementation ??= { createHTMLDocument: () => parseHTML('<!doctype html><html><body></body></html>').document };
globalThis.document = document;
globalThis.window = globalThis;
globalThis.CSS ??= { escape: (s) => String(s) };

const { contentRepo } = await import('../../public/js/repo/content.js');
const { acceptSuggestionsOnPage } = await import('../../public/js/editor/comment-suggestion-bulk.js');

let log; let patch; let save;
const res = (status, body) => ({ ok: status < 400, status, headers: { get: () => 'application/json' }, json: async () => body, text: async () => JSON.stringify(body) });
test.beforeEach(() => {
  log = [];
  patch = () => res(200, { ok: true });
  save = async () => ({ updated_at: 't2' });
  globalThis.__app = { currentPage: { id: 5 }, editMode: false, saveApplying: null };
  contentRepo.loadPage = async () => { log.push(['load', globalThis.__app.saveApplying]); return { html: '<p data-bid="aa11">rot rot blau</p>', name: 'A', updated_at: 't1' }; };
  contentRepo.savePage = async (id, p) => { log.push(['save', p.html]); return save(); };
  globalThis.fetch = async (url, o) => { log.push(['patch', url, JSON.parse(o.body).expected_text, globalThis.__app.saveApplying]); return patch(url); };
});

const sugg = (id, quote, start, text) => ({ id, anchor_bid: 'aa11', anchor_quote: quote, anchor_start: start, anchor_end: start + quote.length, suggestion_text: text, suggestion_kind: 'replace' });

test('offener Abschnitt ist vom Laden bis zum Festhalten gesperrt, danach frei', async () => {
  const r = await acceptSuggestionsOnPage({
    pageId: 5, suggestions: [sugg(1, 'blau', 8, 'grün')],
    afterSave: ({ html, saved }) => { log.push(['view', globalThis.__app.saveApplying, html.includes('grün'), saved.updated_at]); },
  });
  assert.deepEqual(r.accepted, [1]);
  assert.deepEqual(log.map(l => l[0]), ['load', 'save', 'view', 'patch']);
  assert.ok(log[0][1] != null && log[2][1] != null && log[3][3] != null, 'gesperrt über alle Schritte');
  assert.equal(globalThis.__app.saveApplying, null);
});

test('wird der Abschnitt bearbeitet oder schon gespeichert: busy, nichts geschrieben', async () => {
  globalThis.__app.editMode = true;
  assert.equal((await acceptSuggestionsOnPage({ pageId: 5, suggestions: [sugg(1, 'blau', 8, 'x')] })).busy, true);
  globalThis.__app.editMode = false;
  globalThis.__app.saveApplying = 40;
  assert.equal((await acceptSuggestionsOnPage({ pageId: 5, suggestions: [sugg(1, 'blau', 8, 'x')] })).busy, true);
  assert.equal(globalThis.__app.saveApplying, 40, 'fremde Sperre bleibt');
  assert.deepEqual(log, []);
});

test('anderer Abschnitt offen: läuft ohne Sperre', async () => {
  globalThis.__app.currentPage.id = 9;
  globalThis.__app.editMode = true;
  const r = await acceptSuggestionsOnPage({ pageId: 5, suggestions: [sugg(1, 'blau', 8, 'grün')] });
  assert.deepEqual(r.accepted, [1]);
  assert.equal(log[0][1], null);
});

test('scheitert der Save, fällt die Sperre; 409 wird als Konflikt gemeldet', async () => {
  save = async () => { throw Object.assign(new Error('x'), { status: 409 }); };
  const r = await acceptSuggestionsOnPage({ pageId: 5, suggestions: [sugg(1, 'blau', 8, 'grün')] });
  assert.equal(r.conflict, true);
  assert.deepEqual(r.accepted, []);
  assert.equal(globalThis.__app.saveApplying, null);
  save = async () => { throw Object.assign(new Error('x'), { status: 500 }); };
  await assert.rejects(acceptSuggestionsOnPage({ pageId: 5, suggestions: [sugg(1, 'blau', 8, 'grün')] }));
  assert.equal(globalThis.__app.saveApplying, null);
});

test('mehrere im selben Block: ein Save, spätere Offsets wandern mit', async () => {
  const r = await acceptSuggestionsOnPage({ pageId: 5, suggestions: [sugg(2, 'rot', 4, 'gelb'), sugg(1, 'rot', 0, 'orange')] });
  assert.deepEqual(r.accepted, [1, 2]);
  const saves = log.filter(l => l[0] === 'save');
  assert.equal(saves.length, 1);
  assert.equal(saves[0][1], '<p data-bid="aa11">orange gelb blau</p>');
});

test('Vorschlag inzwischen geändert (409 beim Festhalten): als changed gemeldet', async () => {
  patch = (url) => (url.includes('/1/') ? res(409, { error_code: 'SUGGESTION_CHANGED' }) : res(200, {}));
  const r = await acceptSuggestionsOnPage({ pageId: 5, suggestions: [sugg(1, 'blau', 8, 'grün'), sugg(2, 'rot', 0, 'orange')] });
  assert.deepEqual(r.changed, [1]);
  assert.deepEqual(r.statusFailed, [1]);
  assert.deepEqual(r.accepted, [2]);
});

test('Text gespeichert, Vermerk gescheitert: das zweite Übernehmen setzt nur den Status', async () => {
  let html = '<p data-bid="aa11">Er war sehr sehr müde.</p>';
  let stamp = 't1';
  contentRepo.loadPage = async () => ({ html, name: 'A', updated_at: stamp });
  contentRepo.savePage = async (id, p) => { log.push(['save']); html = p.html; stamp = 't2'; return { updated_at: stamp }; };
  patch = () => res(500, {});
  const s = sugg(77, 'sehr', 7, '');
  const r = await acceptSuggestionsOnPage({ pageId: 5, suggestions: [s] });
  assert.deepEqual(r.statusFailed, [77]);
  patch = () => res(200, { ok: true });
  assert.deepEqual((await acceptSuggestionsOnPage({ pageId: 5, suggestions: [s] })).accepted, [77]);
  assert.match(html, /Er war sehr müde\./);
  assert.equal(log.filter(l => l[0] === 'save').length, 1);
});

test('Vermerk fehlgeschlagen, Text danach zurückgesetzt: erneutes Übernehmen setzt wieder ein', async () => {
  patch = () => res(500, {});
  await acceptSuggestionsOnPage({ pageId: 5, suggestions: [sugg(77, 'blau', 8, 'grün')] });
  // Der Autor hat die Fassung davor wiederhergestellt: gleicher Text, neuer Stempel.
  patch = () => res(200, {});
  contentRepo.loadPage = async () => ({ html: '<p data-bid="aa11">rot rot blau</p>', name: 'A', updated_at: 't3' });
  log = [];
  const r = await acceptSuggestionsOnPage({ pageId: 5, suggestions: [sugg(77, 'blau', 8, 'grün')] });
  assert.deepEqual(r.accepted, [77]);
  assert.deepEqual(r.already, []);
  assert.match(log.find(l => l[0] === 'save')[1], /grün/);
});

test('Vermerk fehlt, danach ein weiterer Vorschlag im selben Abschnitt: der erste wird nicht noch einmal eingesetzt', async () => {
  let html = '<p data-bid="aa11">Er war sehr sehr müde.</p>';
  let n = 1;
  contentRepo.loadPage = async () => ({ html, name: 'A', updated_at: `s${n}` });
  contentRepo.savePage = async (id, p) => { html = p.html; n++; return { updated_at: `s${n}` }; };
  patch = () => res(500, {});
  const s = sugg(78, 'sehr', 7, '');
  await acceptSuggestionsOnPage({ pageId: 5, suggestions: [s] });
  patch = () => res(200, { ok: true });
  assert.deepEqual((await acceptSuggestionsOnPage({ pageId: 5, suggestions: [sugg(79, 'müde', 12, 'matt')] })).accepted, [79]);
  assert.deepEqual((await acceptSuggestionsOnPage({ pageId: 5, suggestions: [s] })).already, [78]);
  assert.match(html, /Er war sehr matt\./);
});

test('unvermerkte A, danach umgekehrtes B, dann A erneut: A setzt seinen Text wieder ein', async () => {
  let html = '<p data-bid="aa11">rot rot blau</p>';
  let n = 1;
  contentRepo.loadPage = async () => ({ html, name: 'A', updated_at: `u${n}` });
  const saves = [];
  contentRepo.savePage = async (id, p) => { saves.push(p.html); html = p.html; n++; return { updated_at: `u${n}` }; };
  patch = () => res(500, {});
  const a = sugg(7901, 'blau', 8, 'grün');
  const b = sugg(7902, 'grün', 8, 'blau');
  const first = await acceptSuggestionsOnPage({ pageId: 5, suggestions: [a] });
  assert.deepEqual(first.statusFailed, [7901]);
  patch = () => res(200, { ok: true });
  assert.deepEqual((await acceptSuggestionsOnPage({ pageId: 5, suggestions: [b] })).accepted, [7902]);
  const retry = await acceptSuggestionsOnPage({ pageId: 5, suggestions: [a] });
  assert.deepEqual(retry.accepted, [7901]);
  assert.deepEqual(retry.already, []);
  assert.equal(saves.length, 3);
  assert.match(html, /rot rot grün/);
});

test('unvermerkte A: Verschiebung durch davor liegendes B und Rücknahme durch C, dann A erneut', async () => {
  let html = '<p data-bid="aa11">rot rot blau</p>';
  let n = 1;
  contentRepo.loadPage = async () => ({ html, name: 'A', updated_at: `u${n}` });
  contentRepo.savePage = async (id, p) => { html = p.html; n++; return { updated_at: `u${n}` }; };
  patch = () => res(500, {});
  const a = sugg(7911, 'blau', 8, 'grün');
  await acceptSuggestionsOnPage({ pageId: 5, suggestions: [a] });
  patch = () => res(200, { ok: true });
  await acceptSuggestionsOnPage({ pageId: 5, suggestions: [sugg(7912, 'rot', 0, 'rotorange')] });
  await acceptSuggestionsOnPage({ pageId: 5, suggestions: [sugg(7913, 'grün', 14, 'blau')] });
  const retry = await acceptSuggestionsOnPage({ pageId: 5, suggestions: [a] });
  assert.deepEqual(retry.accepted, [7911]);
  assert.equal(n, 5, 'A wird nach der Verschiebung wieder gespeichert');
  assert.equal(html, '<p data-bid="aa11">rotorange rot grün</p>');
});
