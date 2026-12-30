'use strict';
// Render-Fehler der öffentlichen Leseansicht (lib/share-helpers.js#loadContentForLink):
// ein echter Fehler steht mit Buch im Log und endet als 500 — «Not found» gibt es
// nur, wenn der geteilte Inhalt wirklich fehlt.

const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('share-content-errors');
require('../../db/migrations').runMigrations();

const contentStore = require('../../lib/content-store');
const logger = require('../../logger');
const H = require('../../lib/share-helpers');

const TOKEN = 'abcdefghijklmnopqrstuv';
const LINKS = {
  page: { kind: 'page', token: TOKEN, book_id: 77, page_id: 5 },
  chapter: { kind: 'chapter', token: TOKEN, book_id: 77, chapter_id: 6 },
  book: { kind: 'book', token: TOKEN, book_id: 77, book_name: 'Buch' },
};

async function withStubs(error, fn) {
  const names = ['loadPage', 'loadChapter', 'loadBook'];
  const orig = Object.fromEntries(names.map(n => [n, contentStore[n]]));
  const origError = logger.error;
  const lines = [];
  for (const n of names) contentStore[n] = async () => { throw error; };
  logger.error = (msg) => { lines.push(String(msg)); };
  try { await fn(lines); } finally {
    Object.assign(contentStore, orig);
    logger.error = origError;
  }
}

for (const kind of Object.keys(LINKS)) {
  test(`${kind}-Share: Render-Fehler wird geloggt und durchgereicht`, async () => {
    await withStubs(new Error('SQLITE_IOERR kaputt'), async (lines) => {
      await assert.rejects(H.loadContentForLink(LINKS[kind]), /kaputt/);
      assert.equal(lines.length, 1);
      assert.match(lines[0], /kaputt/);
      assert.match(lines[0], /book=77/);
      assert.match(lines[0], /token=abcdefgh\b/, 'Token nur gekürzt');
    });
  });
  test(`${kind}-Share: fehlender Inhalt (404 der Facade) bleibt null ohne Fehlerzeile`, async () => {
    await withStubs(Object.assign(new Error('weg'), { status: 404 }), async (lines) => {
      assert.equal(await H.loadContentForLink(LINKS[kind]), null);
      assert.deepEqual(lines, []);
    });
  });
}

test('contentLangAttr: Buchsprache als lang-Attribut, ohne Buch leer', () => {
  assert.equal(H.contentLangAttr({ book_id: 77, owner_email: null }), 'lang="de-CH"');
});

test('share.html: Text und Titel tragen die Sprache des Buchs, nicht die des Browsers', () => {
  const html = H.fillTemplate(H.TEMPLATE_OK, { lang: 'en', content_lang_attr: 'lang="de-CH"' });
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<article [^>]*id="share-article"[^>]* lang="de-CH">/);
  assert.match(html, /<h1 class="share-header__title" lang="de-CH">/);
  const toc = H.buildTocBlock({ toc: [{ level: 1, anchor: 'a', label: 'A' }, { level: 1, anchor: 'b', label: 'B' }] }, 'en', 'lang="de-CH"');
  assert.match(toc, /<ol class="share-toc__list" lang="de-CH">/);
});
