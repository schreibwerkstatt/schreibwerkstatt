'use strict';
// Seed-Bausteine fuer Unit-Tests mit Wegwerf-DB (./tmp-db#useTmpDb): Zeilen,
// die viele Tests nur als FK-Ziel brauchen.
//
//   const { seedBook } = require('./_helpers/seed');           // CJS
//   import { seedBook } from './_helpers/seed.js';             // ESM
//   const bookId = seedBook(db, { owner: 'a@x.ch' });           // Auto-ID
//   seedBook(db, { id: 2001, name: 'Buch A', owner, users: [OTHER] });
//
// `owner` und `users` landen per INSERT OR IGNORE in app_users (books.owner_email
// ist FK darauf; `users` fuer weitere Personen, die der Test als FK-Ziel braucht).
// Ohne `owner` bleibt owner_email NULL — ein Buch ohne Eigentuemer, wie es der
// Discovery-Pfad db/books#upsertBookByName anlegt.
//
// Auto-IDs zaehlen je Prozess ab 70001; Tests, die eine feste ID brauchen
// (Fixture-Literale, zweite Connection), geben `id` mit.

let autoId = 70000;

/**
 * @param {import('better-sqlite3').Database} db
 * @param {{ id?: number, name?: string, owner?: string|null, users?: string[], now?: string }} [opts]
 * @returns {number} book_id
 */
function seedBook(db, { id, name, owner = null, users = [], now = new Date().toISOString() } = {}) {
  const bookId = id ?? ++autoId;
  for (const email of [owner, ...users]) {
    if (email) db.prepare('INSERT OR IGNORE INTO app_users (email, display_name) VALUES (?, ?)').run(email, email);
  }
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, last_seen_at, owner_email) VALUES (?, ?, ?, ?, ?, ?)')
    .run(bookId, name ?? `Buch ${bookId}`, now, now, now, owner);
  return bookId;
}

module.exports = { seedBook };
