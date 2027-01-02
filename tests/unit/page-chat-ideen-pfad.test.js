'use strict';
// Abschnitts-Chat: offene Ideen des Abschnitts und ALLER Kapitel seines Pfads
// (routes/jobs/shared/queries.js#getOpenIdeen mit `chapterIds`). Eine Pendenz am
// Oberkapitel gilt für jeden Abschnitt darunter — sie steht mit [#id] im Prompt und
// kann als erledigt vorgeschlagen werden (docs/chats/abschnitts-chat.md#abschnitts-chat).

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('page-chat-ideen-pfad');
delete process.env.ADMIN_EMAIL;

require('../../db/migrations');
const { db } = require('../../db/connection');
const { getOpenIdeen } = require('../../routes/jobs/shared/queries');

const USER = 'autor@x.ch';
const NOW = '2026-12-01T10:00:00.000Z';
const BOOK = 9301;
const TEIL = 93010;   // Oberkapitel
const KAP = 93011;    // direktes Kapitel des Abschnitts
const ANDERES = 93012;
const PAGE = 93020;

db.prepare('INSERT OR IGNORE INTO app_users (email, display_name) VALUES (?, ?)').run(USER, 'A');
db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)')
  .run(BOOK, 'Buch', NOW, NOW, USER);
for (const id of [TEIL, KAP, ANDERES]) {
  db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, ?, ?, 0, ?)')
    .run(id, BOOK, 'K' + id, NOW);
}
db.prepare('INSERT INTO pages (page_id, book_id, chapter_id, page_name, body_html, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
  .run(PAGE, BOOK, KAP, 'Abschnitt', '<p>x</p>', NOW);

let t = 0;
function idee({ page = null, chapter = null, content, status = 'offen' }) {
  const ts = `2026-12-01T10:00:0${t++}.000Z`;
  return db.prepare(`INSERT INTO ideen (book_id, page_id, chapter_id, user_email, content, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(BOOK, page, chapter, USER, content, status, ts, ts).lastInsertRowid;
}

const iTeil = idee({ chapter: TEIL, content: 'Bogen schliessen' });
const iKap = idee({ chapter: KAP, content: 'Zeitlinie prüfen' });
const iPage = idee({ page: PAGE, content: 'Brief einbauen' });
idee({ chapter: ANDERES, content: 'fremdes Kapitel' });
idee({ chapter: TEIL, content: 'schon erledigt', status: 'erledigt' });

test('mit Kapitelpfad: Abschnitt, direktes Kapitel, dann Oberkapitel (als ancestor)', () => {
  const rows = getOpenIdeen(PAGE, USER, { chapterIds: [TEIL, KAP] });
  assert.deepEqual(rows.map(r => r.id), [iPage, iKap, iTeil]);
  const teil = rows.find(r => r.id === iTeil);
  assert.equal(teil.scope, 'chapter');
  assert.equal(teil.chapter_id, TEIL);
  assert.equal(teil.ancestor, true);
  assert.equal(rows.find(r => r.id === iKap).ancestor, undefined);
});

test('ohne Kapitelpfad (Gliederung fehlt): nur das direkte Kapitel', () => {
  const rows = getOpenIdeen(PAGE, USER);
  assert.deepEqual(rows.map(r => r.id), [iPage, iKap]);
  assert.equal(rows[1].chapter_id, KAP);
});

test('leerer Pfad (Abschnitt ohne Kapitel): nur Abschnitts-Ideen', () => {
  assert.deepEqual(getOpenIdeen(PAGE, USER, { chapterIds: [] }).map(r => r.id), [iPage]);
});
