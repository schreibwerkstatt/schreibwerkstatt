'use strict';
// Schreibsprint: der Server zählt die eigenen Zeichen aus page_revisions
// (db/page-revisions.js#ownCharsBetween) — jeder Client (Web, Mac-App) gleich,
// Mitautoren nicht. Doku: docs/my-stats.md#sprints.
const test = require('node:test');
const assert = require('node:assert');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('sprint-own-chars');

const { db } = require('../../db/connection');
require('../../db/migrations');
const { upsertBookByName } = require('../../db/books');
const appUsers = require('../../db/app-users');
const rev = require('../../db/page-revisions');
const { normalizeSprint } = require('../../routes/usersettings/sprints');

appUsers.createUser({ email: 'ich@x.test', displayName: 'Ich' });
appUsers.createUser({ email: 'co@x.test', displayName: 'Co' });

function seedPage(bookId, pageId) {
  db.prepare('INSERT INTO pages (page_id, book_id, page_name, updated_at) VALUES (?, ?, ?, ?)')
    .run(pageId, bookId, 'S', new Date().toISOString());
}
const at = (min) => new Date(Date.UTC(2026, 11, 22, 16, min)).toISOString();
const put = (pageId, bookId, text, source, userEmail, min) =>
  rev.insert({ pageId, bookId, bodyHtml: `<p>${text}</p>`, source, userEmail, createdAt: at(min) });

test('eigene Saves aller Clients zählen netto, Mitautor und Fenster-Ränder nicht', () => {
  upsertBookByName(1, 'B1');
  seedPage(1, 11);
  seedPage(1, 12);
  put(11, 1, 'a'.repeat(100), 'main', 'ich@x.test', 0);            // vor dem Sprint
  put(11, 1, 'a'.repeat(150), 'macapp', 'ich@x.test', 12);          // +50 (Mac-App)
  put(11, 1, 'a'.repeat(170), 'main', 'co@x.test', 14);             // Mitautor +20: zählt nicht
  put(11, 1, 'a'.repeat(160), 'focus', 'ich@x.test', 16);           // −10 gegen Mitautor-Stand
  put(12, 1, 'b'.repeat(40), 'book', 'ich@x.test', 20);             // neuer Abschnitt: +40
  put(11, 1, 'a'.repeat(500), 'macapp', 'ich@x.test', 50);          // nach dem Sprint
  assert.equal(rev.ownCharsBetween('ich@x.test', 1, at(10), at(40)), 80);
  assert.equal(rev.ownCharsBetween('co@x.test', 1, at(10), at(40)), 20);
});

test('anderes Buch, Import und Wiederherstellen zählen nicht', () => {
  upsertBookByName(2, 'B2');
  upsertBookByName(3, 'B3');
  seedPage(2, 21);
  seedPage(3, 31);
  put(21, 2, 'x'.repeat(10), 'main', 'ich@x.test', 0);
  put(21, 2, 'x'.repeat(5000), 'import', 'ich@x.test', 12);
  put(21, 2, 'x'.repeat(5010), 'main', 'ich@x.test', 13);           // +10
  put(21, 2, 'x'.repeat(20), 'restore', 'ich@x.test', 14);
  put(21, 2, 'x'.repeat(25), 'macapp', 'ich@x.test', 15);           // +5
  put(31, 3, 'y'.repeat(999), 'main', 'ich@x.test', 12);
  assert.equal(rev.ownCharsBetween('ich@x.test', 2, at(10), at(40)), 15);
  assert.equal(rev.ownCharsBetween('ich@x.test', 4, at(10), at(40)), 0, 'Buch ohne Revisionen');
});

test('normalizeSprint: chars_end des Clients ist nicht mehr nötig', () => {
  const now = Date.parse(at(45));
  const { sprint, error } = normalizeSprint({
    started_at: at(10), ended_at: at(40), planned_seconds: 1800, chars_start: 1000,
  }, now);
  assert.equal(error, undefined);
  assert.equal(sprint.seconds, 1800);
  assert.equal(sprint.charsEnd, undefined);
});

test('Teilen und Zusammenführen schreiben keinen Text', () => {
  upsertBookByName(5, 'B5');
  seedPage(5, 51);
  seedPage(5, 52);
  // Abschnitt ohne Revision (Import/Alt-Bestand): «before split» ohne Vorgängerin.
  rev.insert({ pageId: 51, bookId: 5, bodyHtml: '<p>' + 'k'.repeat(300) + '</p>', source: 'main', userEmail: 'ich@x.test', summary: 'before split', createdAt: at(11) });
  put(51, 5, 'k'.repeat(200), 'split', 'ich@x.test', 12);          // Kopf −100
  put(52, 5, 'k'.repeat(100), 'split', 'ich@x.test', 12);          // Schwanz +100
  put(51, 5, 'k'.repeat(210), 'main', 'ich@x.test', 13);           // +10
  rev.insert({ pageId: 51, bookId: 5, bodyHtml: '<p>' + 'k'.repeat(210) + '</p><p>x</p>', source: 'main', userEmail: 'ich@x.test', summary: 'before merge', createdAt: at(14) });
  put(51, 5, 'k'.repeat(320), 'merge', 'ich@x.test', 15);          // + Folgeabschnitt
  put(51, 5, 'k'.repeat(325), 'macapp', 'ich@x.test', 16);         // +5
  assert.equal(rev.ownCharsBetween('ich@x.test', 5, at(10), at(40)), 15);
});

test('Verworfener Offline-Text: der Nachzug ohne Autor nimmt ihn zurück', () => {
  upsertBookByName(6, 'B6');
  seedPage(6, 61);
  put(61, 6, 'o'.repeat(100), 'main', 'ich@x.test', 0);
  put(61, 6, 'o'.repeat(160), 'offline', 'ich@x.test', 12);       // +60 offline
  put(61, 6, 'o'.repeat(200), 'offline', 'ich@x.test', 13);       // +40 offline
  rev.insert({ pageId: 61, bookId: 6, bodyHtml: '<p>' + 'o'.repeat(110) + '</p>', source: 'main', summary: 'after offline', createdAt: at(14) }); // −90: Server-Stand behalten
  assert.equal(rev.ownCharsBetween('ich@x.test', 6, at(10), at(40)), 10);
  assert.equal(rev.ownCharsBetween('co@x.test', 6, at(10), at(40)), 0, 'Nachzug gehört dem Konto der abgelösten Revision');
});

test('Uhrenabgleich und Nachlauf: Zählfenster in Server-Zeit', () => {
  const { clockOffsetMs, GRACE_MS } = require('../../routes/usersettings/sprints');
  const now = Date.parse(at(45));
  assert.equal(clockOffsetMs(at(43), now), 2 * 60e3, 'Client-Uhr 2 min nach');
  assert.equal(clockOffsetMs('kaputt', now), 0);
  assert.equal(clockOffsetMs(new Date(now - 13 * 3600e3).toISOString(), now), 0, 'unglaubwürdig grosser Versatz zählt nicht');
  const { sprint } = normalizeSprint({
    started_at: at(8), ended_at: at(38), planned_seconds: 1800, chars_start: 0, client_now: at(43),
  }, now);
  assert.equal(sprint.startedAt, at(8), 'gespeichert wird der Client-Start (Dedup-Schlüssel)');
  assert.equal(sprint.countStart, at(10));
  assert.equal(sprint.countEnd, new Date(Date.parse(at(40)) + GRACE_MS).toISOString());
  const late = normalizeSprint({ started_at: at(10), ended_at: new Date(now - 10e3).toISOString(), planned_seconds: 1800, chars_start: 0 }, now).sprint;
  assert.equal(late.countEnd, at(45), 'Nachlauf nie nach «jetzt»');
});
