'use strict';
// Regal-Route «Meine Buecher» (routes/mybooks.js): was GET /me/books aus den
// drei Quellen zusammensetzt (book_access, book_shelf + Kennzahlen,
// book_settings, Content-Store) und wo die ACL-Grenze liegt.
// Die Kennzahlen-SQL selbst prueft tests/unit/book-shelf.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { bootstrap } = require('./_helpers/setup');

const ctx = bootstrap();
const { db } = require('../../db/connection');
const appUsers = require('../../db/app-users');
const bookAccess = require('../../db/book-access');
const { ensureBookSettingsRow, setBookIsFinished } = require('../../db/book-settings');
const contentStore = require('../../lib/content-store');

const ME = 'regal-route@test.dev';
const OTHER = 'regal-fremd@test.dev';
let server, baseUrl;
let sessionUser = ME;
let ownBook, sharedBook, foreignBook;

test.before(async () => {
  appUsers.createUser({ email: ME, displayName: 'Regal' });
  appUsers.createUser({ email: OTHER, displayName: 'Fremd' });

  ownBook = await contentStore.createBook({ name: 'Eigenes', owner_email: ME }, null);
  bookAccess.grantAccess(ownBook.id, ME, 'owner', ME);
  const ch1 = await contentStore.createChapter({ book_id: ownBook.id, name: 'Eins' }, null);
  await contentStore.createChapter({ book_id: ownBook.id, name: 'Zwei' }, null);
  await contentStore.createPage({ book_id: ownBook.id, chapter_id: ch1.id, name: 'A', html: '<p>Text.</p>' }, null);
  ensureBookSettingsRow(ownBook.id, ME);
  setBookIsFinished(ownBook.id, true);
  db.prepare('UPDATE book_settings SET goal_target_chars = ?, goal_deadline = ? WHERE book_id = ?')
    .run(150000, '2027-03-31', ownBook.id);

  sharedBook = await contentStore.createBook({ name: 'Mitgelesen', owner_email: OTHER }, null);
  bookAccess.grantAccess(sharedBook.id, OTHER, 'owner', OTHER);
  bookAccess.grantAccess(sharedBook.id, ME, 'lektor', OTHER);

  foreignBook = await contentStore.createBook({ name: 'Fremd', owner_email: OTHER }, null);
  bookAccess.grantAccess(foreignBook.id, OTHER, 'owner', OTHER);

  await new Promise((resolve) => {
    const app = express();
    app.use((req, _res, next) => {
      req.session = sessionUser ? { user: { email: sessionUser } } : {};
      next();
    });
    app.use('/me/books', require('../../routes/mybooks'));
    server = app.listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); });
  });
});

test.after(() => { if (server) server.close(); ctx.cleanup?.(); });

async function getShelf() {
  const res = await fetch(`${baseUrl}/me/books`);
  assert.equal(res.status, 200);
  const body = await res.json();
  return new Map(body.books.map(b => [b.book_id, b]));
}

test('GET: nur Buecher mit Zugriff, Rolle je Buch', async () => {
  const shelf = await getShelf();
  assert.ok(shelf.has(ownBook.id));
  assert.ok(shelf.has(sharedBook.id), 'mitgelesenes Buch gehoert ins Regal');
  assert.equal(shelf.has(foreignBook.id), false, 'ohne book_access nicht sichtbar');
  assert.equal(shelf.get(ownBook.id).role, 'owner');
  assert.equal(shelf.get(sharedBook.id).role, 'lektor');
});

test('GET: Kapitelzahl live, ohne Tages-Snapshot', async () => {
  const n = db.prepare('SELECT COUNT(*) AS n FROM book_stats_history WHERE book_id = ?').get(ownBook.id).n;
  assert.equal(n, 0, 'Vorbedingung: kein Snapshot');
  const shelf = await getShelf();
  assert.equal(shelf.get(ownBook.id).chapters, 2);
  assert.equal(shelf.get(sharedBook.id).chapters, 0);
});

test('GET: Fertig-Status und Schreibziel aus book_settings, Defaults ohne Zeile', async () => {
  const shelf = await getShelf();
  const own = shelf.get(ownBook.id);
  assert.equal(own.is_finished, 1);
  assert.equal(own.goal_target_chars, 150000);
  assert.equal(own.goal_deadline, '2027-03-31');
  const shared = shelf.get(sharedBook.id);
  assert.equal(shared.is_finished, 0);
  assert.equal(shared.goal_target_chars, null);
});

test('PUT: Anheften wirkt in GET, Teil-Update laesst Archiv stehen', async () => {
  const put = (body) => fetch(`${baseUrl}/me/books/${sharedBook.id}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal((await put({ archived: true })).status, 200);
  assert.equal((await put({ pinned: true })).status, 200);
  const row = (await getShelf()).get(sharedBook.id);
  assert.equal(row.pinned, true);
  assert.equal(row.archived, true, 'pinned-Update beruehrt archived nicht');
  assert.equal((await put({})).status, 400);
});

test('PUT: fremdes Buch ist gesperrt, ohne Session 401', async () => {
  const res = await fetch(`${baseUrl}/me/books/${foreignBook.id}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pinned: true }),
  });
  assert.ok(res.status === 403 || res.status === 404, `Status ${res.status}`);
  sessionUser = null;
  try {
    assert.equal((await fetch(`${baseUrl}/me/books`)).status, 401);
  } finally {
    sessionUser = ME;
  }
});

// ── Schreibhilfen je Buch (book_shelf.writing_aids) ─────────────────────────

const putAids = (bookId, body) => fetch(`${baseUrl}/me/books/${bookId}/writing-aids`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

test('Schreibhilfen: ohne Eintrag leer, PUT normalisiert, GET liest zurueck', async () => {
  let res = await fetch(`${baseUrl}/me/books/${ownBook.id}/writing-aids`);
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).writing_aids, {});

  res = await putAids(ownBook.id, { writing_aids: {
    nameAutocomplete: false, readability: 'x', fremd: 1,
    styleMarks: { enabled: true, sentenceMax: 22, readability: true },
  } });
  assert.equal(res.status, 200);
  const saved = (await res.json()).writing_aids;
  assert.equal(saved.nameAutocomplete, false);
  assert.equal('readability' in saved, false, 'ungueltiger Wert faellt weg');
  assert.equal('fremd' in saved, false);
  assert.equal(saved.styleMarks.sentenceMax, 22);
  assert.equal('readability' in saved.styleMarks, false, 'Lesbarkeit ist ein eigener Schluessel');

  res = await fetch(`${baseUrl}/me/books/${ownBook.id}/writing-aids`);
  assert.deepEqual((await res.json()).writing_aids, saved);
});

test('Schreibhilfen: gelten je Person, Liste nur mit Zugriff, null setzt zurueck', async () => {
  assert.equal((await putAids(sharedBook.id, { writing_aids: { readability: false } })).status, 200);
  // Die Besitzerin des geteilten Buchs sieht ihren eigenen (leeren) Stand.
  sessionUser = OTHER;
  try {
    const res = await fetch(`${baseUrl}/me/books/${sharedBook.id}/writing-aids`);
    assert.deepEqual((await res.json()).writing_aids, {});
  } finally {
    sessionUser = ME;
  }
  let list = (await (await fetch(`${baseUrl}/me/books/writing-aids`)).json()).overrides;
  assert.deepEqual(list.map(o => o.book_id).sort(), [ownBook.id, sharedBook.id].sort());

  // Zugriff entzogen → faellt aus der Liste, auch wenn die Zeile bleibt.
  bookAccess.revokeAccess(sharedBook.id, ME);
  try {
    list = (await (await fetch(`${baseUrl}/me/books/writing-aids`)).json()).overrides;
    assert.deepEqual(list.map(o => o.book_id), [ownBook.id]);
  } finally {
    bookAccess.grantAccess(sharedBook.id, ME, 'lektor', OTHER);
  }

  assert.equal((await putAids(ownBook.id, { writing_aids: null })).status, 200);
  const row = db.prepare('SELECT writing_aids FROM book_shelf WHERE book_id = ? AND user_email = ?').get(ownBook.id, ME);
  assert.equal(row.writing_aids, null, 'nichts uebersteuert = NULL');
});

test('Schreibhilfen: volle Ignorier-Liste der Wiederholung passt unter die JSON-Grenze', async () => {
  // REPEAT_IGNORE_MAX Woerter in maximaler Laenge (shared/writing-aids.js).
  const words = Array.from({ length: 300 }, (_, i) => String(i).padStart(3, '0') + 'w'.repeat(57));
  const res = await putAids(ownBook.id, { writing_aids: { readability: true, repeatIgnore: words } });
  assert.equal(res.status, 200);
  const saved = (await res.json()).writing_aids;
  assert.equal(saved.repeatIgnore.length, 300);
  assert.equal(saved.readability, true);
  assert.equal((await putAids(ownBook.id, { writing_aids: null })).status, 200);
});

test('Schreibhilfen: PATCH ergaenzt den Stand des Servers, statt ihn zu ersetzen', async () => {
  const patch = (bookId, body) => fetch(`${baseUrl}/me/books/${bookId}/writing-aids`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const ignore = (word, ignored = true) => patch(ownBook.id, { repeatIgnore: { word, ignored } });
  assert.equal((await putAids(ownBook.id, { writing_aids: { readability: false } })).status, 200);
  // Zwei Geraete kennen den Stand des anderen nicht.
  await Promise.all([ignore('Kunst'), ignore('Board')]);
  let res = await patch(ownBook.id, { set: { nameAutocomplete: true } });
  assert.equal(res.status, 200);
  let saved = (await res.json()).writing_aids;
  assert.deepEqual([...saved.repeatIgnore].sort(), ['Board', 'Kunst']);
  assert.deepEqual([saved.readability, saved.nameAutocomplete], [false, true]);
  saved = (await (await ignore('kunst', false)).json()).writing_aids;
  assert.deepEqual(saved.repeatIgnore, ['Board']);

  for (const bad of [{}, { set: [1] }, { repeatIgnore: { word: '' } }, { repeatIgnore: { word: 7 } }]) {
    assert.equal((await patch(ownBook.id, bad)).status, 400, JSON.stringify(bad));
  }
  const foreign = await patch(foreignBook.id, { set: { readability: true } });
  assert.ok(foreign.status === 403 || foreign.status === 404, `Status ${foreign.status}`);
  assert.equal((await putAids(ownBook.id, { writing_aids: null })).status, 200);
});

test('Schreibhilfen: ungueltiger Body 400, fremdes Buch gesperrt', async () => {
  assert.equal((await putAids(ownBook.id, {})).status, 400);
  assert.equal((await putAids(ownBook.id, { writing_aids: [1] })).status, 400);
  assert.equal((await putAids(ownBook.id, { writing_aids: { pad: 'x'.repeat(21000) } })).status, 400);
  const res = await putAids(foreignBook.id, { writing_aids: { readability: true } });
  assert.ok(res.status === 403 || res.status === 404, `Status ${res.status}`);
});

test('Schreibhilfen: Nutzungs-Event stylemarks.settings nur bei geänderter Stilmarkierung, null = reset', async () => {
  sessionUser = ME;
  const events = () => db.prepare(
    "SELECT book_id, meta_json FROM usage_events WHERE user_email = ? AND event = 'stylemarks.settings' ORDER BY id",
  ).all(ME).map(r => ({ book: r.book_id, ...JSON.parse(r.meta_json) }));
  assert.equal((await putAids(ownBook.id, { writing_aids: null })).status, 200);
  const before = events().length;
  const sm = { enabled: true, cats: { long: false } };
  assert.equal((await putAids(ownBook.id, { writing_aids: { styleMarks: sm } })).status, 200);
  assert.equal((await putAids(ownBook.id, { writing_aids: { styleMarks: sm, readability: true } })).status, 200); // Stilmarken gleich
  assert.equal((await putAids(ownBook.id, { writing_aids: null })).status, 200);
  assert.deepEqual(events().slice(before), [
    { book: ownBook.id, scope: 'book', enabled: 'yes', filler: 'yes', weak: 'yes', long: 'no', repeat: 'yes', thresholds: 'no' },
    { book: ownBook.id, scope: 'book', reset: 'yes' },
  ]);
});

test('Stilprüfung je Abschnitt: pro Person, nur Abschnitte des Buchs, Teilen erbt, Event nur bei Änderung', async () => {
  const mk = (book, name) => contentStore.createPage({ book_id: book.id, name, html: '<p>Erster Absatz.</p><p>Zweiter Absatz.</p>' }, null);
  const page = await mk(sharedBook, 'Stil');
  const foreign = await mk(foreignBook, 'Fremd');
  const patch = (bookId, pageId, body) => fetch(`${baseUrl}/me/books/${bookId}/sections/${pageId}/style-hidden`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const hidden = async () => (await (await fetch(`${baseUrl}/me/books/${sharedBook.id}/writing-aids`)).json()).section_hidden;
  assert.deepEqual(await hidden(), {});

  let res = await patch(sharedBook.id, page.id, { kind: 'weak', hidden: true });
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).hidden, ['weak']);
  await patch(sharedBook.id, page.id, { kind: 'weak', hidden: true });
  assert.deepEqual((await (await patch(sharedBook.id, page.id, { kind: 'all', hidden: true })).json()).hidden, ['all', 'weak']);
  assert.deepEqual(await hidden(), { [page.id]: ['all', 'weak'] });
  sessionUser = OTHER;
  try { assert.deepEqual(await hidden(), {}, 'gilt nur für die eigene Person'); } finally { sessionUser = ME; }

  const split = await contentStore.splitPage(page.id, {
    head_html: '<p>Erster Absatz.</p>', tail_html: '<p>Zweiter Absatz.</p>', new_name: 'Stil 2',
  }, null);
  assert.deepEqual((await hidden())[split.tail.id], ['all', 'weak']);

  assert.deepEqual((await (await patch(sharedBook.id, page.id, { kind: 'all', hidden: false })).json()).hidden, ['weak']);
  assert.equal((await patch(sharedBook.id, foreign.id, { kind: 'weak', hidden: true })).status, 404);
  assert.equal((await patch(sharedBook.id, page.id, { kind: 'x', hidden: true })).status, 400);
  assert.equal((await patch(sharedBook.id, page.id, { kind: 'weak' })).status, 400);
  res = await patch(foreignBook.id, foreign.id, { kind: 'weak', hidden: true });
  assert.ok(res.status === 403 || res.status === 404, `Status ${res.status}`);
  const events = db.prepare("SELECT meta_json FROM usage_events WHERE user_email = ? AND event = 'stylemarks.section' ORDER BY id").all(ME);
  assert.deepEqual(events.map(e => JSON.parse(e.meta_json)), [
    { action: 'hide', kind: 'weak' }, { action: 'hide', kind: 'all' }, { action: 'show', kind: 'all' },
  ]);
});
