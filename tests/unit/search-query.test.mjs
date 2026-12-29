// Unit-Tests fuer lib/search.js Query-Parser +
// HTML-Text-Normalisierung. Voller Index-Flow (auch leere Allowlist): search-index.test.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrapSearchDb } from './_helpers/search-db.js';

const _bootstrap = () => bootstrapSearchDb('search-query-');

test('buildMatchQuery: Single-Token sanitized + quoted', () => {
  const { search, teardown } = _bootstrap();
  try {
    assert.equal(search.buildMatchQuery('hallo'), '"hallo"*');
    assert.equal(search.buildMatchQuery('  hallo  '), '"hallo"*');
  } finally { teardown(); }
});

test('buildMatchQuery: AND-Verkettung mehrerer Tokens', () => {
  const { search, teardown } = _bootstrap();
  try {
    assert.equal(search.buildMatchQuery('alpha beta'), '"alpha"* "beta"*');
  } finally { teardown(); }
});

test('buildMatchQuery: Phrase mit Anfuehrungszeichen', () => {
  const { search, teardown } = _bootstrap();
  try {
    assert.equal(search.buildMatchQuery('"hallo welt"'), '"hallo welt"');
    assert.equal(search.buildMatchQuery('alpha "hallo welt" beta'),
      '"hallo welt" "alpha"* "beta"*');
  } finally { teardown(); }
});

test('buildMatchQuery: Negation via -prefix', () => {
  const { search, teardown } = _bootstrap();
  try {
    // FTS5 kennt kein vorangestelltes Minus (wirft «no such column»), nur NOT.
    assert.equal(search.buildMatchQuery('alpha -beta'), '("alpha"*) NOT "beta"');
    assert.equal(search.buildMatchQuery('alpha -beta -gamma'), '("alpha"*) NOT "beta" NOT "gamma"');
    // Ausgeschlossene Phrase bleibt ausgeschlossen (nicht positiv gesucht).
    assert.equal(search.buildMatchQuery('-"Hans Peter" anna'), '("anna"*) NOT "Hans Peter"');
    // Nur Ausschluesse: nichts, wovon ausgeschlossen werden koennte.
    assert.equal(search.buildMatchQuery('-beta'), '');
  } finally { teardown(); }
});

test('buildMatchQuery: Prefix-Match via trailing *', () => {
  const { search, teardown } = _bootstrap();
  try {
    assert.equal(search.buildMatchQuery('schwert*'), '"schwert"*');
  } finally { teardown(); }
});

test('buildMatchQuery: Spezialzeichen werden gestrippt — kein FTS5-Syntax-Error', () => {
  const { search, teardown } = _bootstrap();
  try {
    // SQL-Syntax-Versuch: Quote + Semicolon + AND-Operator. Alles raus.
    const out = search.buildMatchQuery(`'; DROP TABLE search_index; --`);
    assert.match(out, /^"DROP"\* "TABLE"\* "search_index"\*$/);
    // Klammer/Punkt/Komma werden gestrippt.
    assert.equal(search.buildMatchQuery('(alpha, beta).'), '"alpha"* "beta"*');
  } finally { teardown(); }
});

test('buildMatchQuery: leere/zu kurze Tokens werden verworfen', () => {
  const { search, teardown } = _bootstrap();
  try {
    assert.equal(search.buildMatchQuery(''), '');
    assert.equal(search.buildMatchQuery('   '), '');
    // Einzelner Buchstabe < 2 Zeichen.
    assert.equal(search.buildMatchQuery('a b cd'), '"cd"');
  } finally { teardown(); }
});

test('htmlToText: identisch zu sync/page-revisions Normalisierung', () => {
  const { search, teardown } = _bootstrap();
  try {
    assert.equal(search.htmlToText('<p>Hallo  <b>Welt</b></p>'), 'Hallo Welt');
    assert.equal(search.htmlToText('<p>A</p><p>B</p>'), 'A B');
    assert.equal(search.htmlToText('  '), '');
    assert.equal(search.htmlToText(null), '');
    assert.equal(search.htmlToText(undefined), '');
  } finally { teardown(); }
});

test('query: Empty-Input liefert leere Hits', () => {
  const { search, teardown } = _bootstrap();
  try {
    const r1 = search.query('');
    assert.deepEqual(r1, { hits: [], fallback: false, more: false });
    const r2 = search.query('   ');
    assert.deepEqual(r2, { hits: [], fallback: false, more: false });
  } finally { teardown(); }
});

// nav_id = ID, mit der die Oberflaeche einen Treffer oeffnet. Fuer Figuren und
// Schauplaetze ist das NICHT der PK, den der Index fuehrt, sondern die TEXT-ID
// (fig_id/loc_id) — nur die kennen die Katalog-Listen und der Deep-Link-Hash.
// Ohne die Aufloesung oeffnet ein Klick auf einen Volltext-Treffer die Karte,
// ohne dass die Zeile darin je aufgeht.
test('attachNavIds: figure/location bekommen ihre TEXT-ID, der Rest den PK', () => {
  const { db, search, teardown } = _bootstrap();
  try {
    db.prepare("INSERT INTO books (book_id, name, created_at, updated_at) VALUES (7, 'Buch', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')").run();
    db.prepare("INSERT INTO figures (id, book_id, fig_id, name, updated_at) VALUES (11, 7, 'fig_abc', 'Gerold', '2026-01-01T00:00:00.000Z')").run();
    db.prepare("INSERT INTO locations (id, book_id, loc_id, name, updated_at) VALUES (22, 7, 'loc_xyz', 'Schloss', '2026-01-01T00:00:00.000Z')").run();

    const rows = search.attachNavIds([
      { kind: 'figure', entity_id: 11 },
      { kind: 'location', entity_id: 22 },
      { kind: 'page', entity_id: 33 },
      { kind: 'scene', entity_id: 44 },
      // Geloeschte Entitaet: kein Treffer in der Tabelle → PK bleibt stehen,
      // statt dass das Feld fehlt und der Aufrufer stillschweigend `undefined`
      // in die URL schreibt.
      { kind: 'figure', entity_id: 999 },
    ]);

    assert.equal(rows[0].nav_id, 'fig_abc');
    assert.equal(rows[1].nav_id, 'loc_xyz');
    assert.equal(rows[2].nav_id, 33);
    assert.equal(rows[3].nav_id, 44);
    assert.equal(rows[4].nav_id, 999);
    // entity_id bleibt unangetastet — daran haengen die Server-Konsumenten.
    assert.equal(rows[0].entity_id, 11);
  } finally { teardown(); }
});

test('buildMatchQuery anyTerms: ODER ohne Füllwörter, Phrasen bleiben, Negation fällt weg', () => {
  const { search, teardown } = _bootstrap();
  try {
    const q = search.buildMatchQuery('Wo trifft Anna ihren Bruder "zum ersten Mal"? -Streit', { anyTerms: true });
    assert.equal(q, '"zum ersten Mal" OR "trifft" OR "Bruder" OR "Anna"');
    assert.equal(search.buildMatchQuery('die und der', { anyTerms: true }), '');
    // Deckel auf die längsten Wörter.
    const many = Array.from({ length: 30 }, (_, i) => `wort${String(i).padStart(2, '0')}${'x'.repeat(i % 5)}`).join(' ');
    assert.equal(search.buildMatchQuery(many, { anyTerms: true }).split(' OR ').length, 16);
    // Ohne anyTerms bleibt das UND-Verhalten (mit Auto-Prefix).
    assert.equal(search.buildMatchQuery('Anna Bruder'), '"Anna"* "Bruder"*');
  } finally { teardown(); }
});

test('buildMatchQuery: Auto-Prefix ab 3 Zeichen, 2-Zeichen-Woerter exakt', () => {
  const { search, teardown } = _bootstrap();
  try {
    assert.equal(search.buildMatchQuery('ab'), '"ab"');
    assert.equal(search.buildMatchQuery('abc'), '"abc"*');
    assert.equal(search.buildMatchQuery('ab*'), '"ab"*');
  } finally { teardown(); }
});

test('buildMatchQuery: ß und ss sind gleichwertig', () => {
  const { search, teardown } = _bootstrap();
  try {
    assert.equal(search.buildMatchQuery('Strasse'), '("Strasse"* OR "straße"*)');
    assert.equal(search.buildMatchQuery('Straße'), '("Straße"* OR "strasse"*)');
    assert.equal(search.buildMatchQuery('Gruss', { anyTerms: true }), '("Gruss" OR "gruß")');
  } finally { teardown(); }
});

// Index-Ebene: rowid-Upsert, User-Scope, Bindestrich-Tokenisierung, Folgeseiten.
function _seed(db) {
  const ts = '2026-01-01T00:00:00.000Z';
  db.prepare("INSERT INTO app_users (email, created_at) VALUES ('a@x.ch', ?), ('b@x.ch', ?)").run(ts, ts);
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (7, ?, ?, ?)').run('Buch', ts, ts);
  db.prepare('INSERT INTO pages (page_id, book_id, page_name, body_html, updated_at) VALUES (?, 7, ?, ?, ?)')
    .run(1, 'Garten', '<p>Anna trifft Hans-Peter an der Straße.</p>', ts);
  db.prepare('INSERT INTO pages (page_id, book_id, page_name, body_html, updated_at) VALUES (?, 7, ?, ?, ?)')
    .run(2, 'Annas Tag', '<p>Anna allein.</p>', ts);
  db.prepare("INSERT INTO figures (id, book_id, fig_id, name, user_email, updated_at) VALUES (11, 7, 'fig_1', 'Anna', 'a@x.ch', ?)").run(ts);
  db.prepare("INSERT INTO figures (id, book_id, fig_id, name, user_email, updated_at) VALUES (12, 7, 'fig_1', 'Anna', 'b@x.ch', ?)").run(ts);
}

test('query: Ausschluss, Prefix, Bindestrich-Teilwort, ß/ss gegen echten Index', () => {
  const { db, search, teardown } = _bootstrap();
  try {
    _seed(db);
    search.reindexAll();
    const ids = (q) => search.query(q, { bookId: 7, kinds: ['page'] }).hits.map(h => h.entity_id).sort();
    assert.deepEqual(ids('Anna'), [1, 2]);
    assert.deepEqual(ids('anna -hans'), [2]);
    assert.deepEqual(ids('Hans'), [1]);
    assert.deepEqual(ids('Hans-Peter'), [1]);
    assert.deepEqual(ids('Strasse'), [1]);
    assert.deepEqual(ids('-anna'), []);
  } finally { teardown(); }
});

test('query: Daten pro User nur aus dem eigenen Bestand (Option user)', () => {
  const { db, search, teardown } = _bootstrap();
  try {
    _seed(db);
    search.reindexAll();
    const figs = (opts) => search.query('Anna', { bookId: 7, kinds: ['figure', 'page'], ...opts })
      .hits.filter(h => h.kind === 'figure').map(h => h.entity_id).sort();
    assert.deepEqual(figs({ user: 'a@x.ch' }), [11]);
    assert.deepEqual(figs({ user: 'b@x.ch' }), [12]);
    // Ohne Option ungefiltert (Server-Konsumenten skopieren selbst).
    assert.deepEqual(figs({}), [11, 12]);
    // Abschnitte gehoeren dem Buch, nicht dem User.
    assert.equal(search.query('Anna', { bookId: 7, kinds: ['page'], user: 'a@x.ch' }).hits.length, 2);
  } finally { teardown(); }
});

test('query: more-Flag, leere Folgeseite ohne Trigram-Fallback', () => {
  const { db, search, teardown } = _bootstrap();
  try {
    _seed(db);
    search.reindexAll();
    const first = search.query('Anna', { bookId: 7, kinds: ['page'], limit: 1 });
    assert.equal(first.hits.length, 1);
    assert.equal(first.more, true);
    const second = search.query('Anna', { bookId: 7, kinds: ['page'], limit: 1, offset: 1 });
    assert.equal(second.more, false);
    const past = search.query('Annas', { bookId: 7, kinds: ['page'], offset: 10 });
    assert.deepEqual(past, { hits: [], fallback: false, more: false });
  } finally { teardown(); }
});

test('upsert/remove per rowid: Aktualisieren ersetzt, Entfernen loescht genau die Zeile', () => {
  const { db, search, teardown } = _bootstrap();
  try {
    _seed(db);
    search.reindexAll();
    db.prepare("UPDATE pages SET body_html = '<p>Bruno allein.</p>' WHERE page_id = 2").run();
    search.upsertPage(2);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM search_index WHERE kind = 'page' AND entity_id = 2").get().n, 1);
    assert.deepEqual(search.query('Bruno', { bookId: 7, kinds: ['page'] }).hits.map(h => h.entity_id), [2]);
    search.remove('page', 2);
    assert.equal(search.query('Bruno', { bookId: 7, kinds: ['page'] }).hits.length, 0);
    assert.deepEqual(search.query('Anna', { bookId: 7, kinds: ['page'] }).hits.map(h => h.entity_id), [1]);
  } finally { teardown(); }
});

// Titel-Gewicht: bm25 zaehlt die Gewichte ueber ALLE Spalten der FTS-Tabelle,
// die vier UNINDEXED-Spalten eingeschlossen. Ein Titel-Treffer muss klar vor
// einem Text-Treffer stehen, auch wenn das Wort im Text doppelt vorkommt.
test('query/matchAll: Titel-Treffer rankt strikt vor Text-Treffer', () => {
  const { db, search, teardown } = _bootstrap();
  try {
    const ts = '2026-01-01T00:00:00.000Z';
    db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (7, ?, ?, ?)').run('Buch', ts, ts);
    const page = db.prepare('INSERT INTO pages (page_id, book_id, page_name, body_html, updated_at) VALUES (?, 7, ?, ?, ?)');
    // Zweimal im Text gegen einmal in einem langen Titel: ohne Titel-Gewicht
    // gewaenne der Text-Treffer.
    page.run(1, 'Erste Seite', '<p>Ein Schwert lag da, das Schwert glänzte.</p>', ts);
    page.run(2, 'Das Schwert des alten Königs', '<p>Ein Messer lag da.</p>', ts);
    for (let i = 3; i < 8; i++) page.run(i, 'Füller ' + i, '<p>Nichts davon lag da.</p>', ts);
    search.reindexAll();
    const q = search.query('Schwert', { bookId: 7, kinds: ['page'] }).hits;
    assert.deepEqual(q.map(h => h.entity_id), [2, 1]);
    assert.ok(q[0].rank < q[1].rank, `Titel ${q[0].rank} muss strikt vor Text ${q[1].rank} liegen`);
    const m = search.matchAll('Schwert', { bookId: 7, kinds: ['page'] }).rows;
    assert.ok(m.find(r => r.entity_id === 2).rank < m.find(r => r.entity_id === 1).rank);
  } finally { teardown(); }
});

// Satzzeichen IM Wort trennen wie der Tokenizer, statt die Teile zu verkleben:
// «O'Brien» steht im Index als «o» «brien», «z.B.» als «z» «b».
test('buildMatchQuery: Satzzeichen im Wort werden zur Phrase', () => {
  const { search, teardown } = _bootstrap();
  try {
    assert.equal(search.buildMatchQuery("O'Brien"), '"O Brien"*');
    assert.equal(search.buildMatchQuery('z.B.'), '"z B"*');
    assert.equal(search.buildMatchQuery('Cora?'), '"Cora"*');
    assert.equal(search.buildMatchQuery("anna -O'Neill"), '("anna"*) NOT "O Neill"');
  } finally { teardown(); }
});

test('query: Apostroph, Abkuerzung, Inline-Formatierung und weiches Trennzeichen', () => {
  const { db, search, teardown } = _bootstrap();
  try {
    const ts = '2026-01-01T00:00:00.000Z';
    db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (7, ?, ?, ?)').run('Buch', ts, ts);
    const page = db.prepare('INSERT INTO pages (page_id, book_id, page_name, body_html, updated_at) VALUES (?, 7, ?, ?, ?)');
    page.run(1, 'Eins', '<p>O’Brien kam z.B. heute, O\'Neill auch.</p>', ts);
    page.run(2, 'Zwei', '<p>Die <em>Haus</em>tür und die Wort&shy;trennung.</p><p>Ende</p><p>Anfang</p>', ts);
    page.run(3, 'Drei', '<p>Fussnote<sup>1</sup> hier.</p>', ts);
    search.reindexAll();
    const ids = (q) => search.query(q, { bookId: 7, kinds: ['page'] }).hits.map(h => h.entity_id).sort();
    assert.deepEqual(ids('O’Brien'), [1]);
    assert.deepEqual(ids("O'Brien"), [1]);
    assert.deepEqual(ids("O'Neill"), [1]);
    assert.deepEqual(ids('z.B.'), [1]);
    assert.deepEqual(ids('Haustür'), [2]);
    assert.deepEqual(ids('Worttrennung'), [2]);
    // Blockgrenzen trennen weiter: kein «EndeAnfang».
    assert.deepEqual(ids('"Ende Anfang"'), [2]);
    // Hochgestellte Fussnotenziffer klebt nicht am Wort.
    assert.deepEqual(ids('"Fussnote"'), [3]);
    const hit = search.query('Haustür', { bookId: 7, kinds: ['page'] }).hits[0];
    assert.match(hit.snippet, /<mark>Haustür<\/mark>/);
  } finally { teardown(); }
});

test('Trigram-Fallback: ss findet ß im Titel, Apostroph bleibt literal', () => {
  const { db, search, teardown } = _bootstrap();
  try {
    const ts = '2026-01-01T00:00:00.000Z';
    db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (7, ?, ?, ?)').run('Buch', ts, ts);
    const page = db.prepare('INSERT INTO pages (page_id, book_id, page_name, body_html, updated_at) VALUES (?, 7, ?, ?, ?)');
    page.run(1, 'Die Großstadt', '<p>leer</p>', ts);
    page.run(2, "Rock'n'Roll Nacht", '<p>leer</p>', ts);
    search.reindexAll();
    const r = search.query('rossstadt', { bookId: 7, kinds: ['page'] });
    assert.equal(r.fallback, true);
    assert.deepEqual(r.hits.map(h => h.entity_id), [1]);
    const a = search.query("k'n'R", { bookId: 7, kinds: ['page'] });
    assert.equal(a.fallback, true);
    assert.deepEqual(a.hits.map(h => h.entity_id), [2]);
  } finally { teardown(); }
});

// Konto-Loeschung: Indexzeilen, deren Quellzeile weg ist (CASCADE an app_users,
// z.B. Ideen), duerfen nicht mit NULL-User stehen bleiben.
test('pruneOrphans: entfernt Indexzeilen ohne Quellzeile, behaelt die uebrigen', () => {
  const { db, search, teardown } = _bootstrap();
  try {
    _seed(db);
    const ts = '2026-01-01T00:00:00.000Z';
    db.prepare("INSERT INTO ideen (id, book_id, user_email, content, created_at, updated_at) VALUES (31, 7, 'a@x.ch', 'Geheimplan Anna', ?, ?)").run(ts, ts);
    search.reindexAll();
    db.pragma('foreign_keys = OFF');
    db.prepare('DELETE FROM ideen WHERE id = 31').run();
    db.prepare('DELETE FROM figures WHERE id = 12').run();
    db.pragma('foreign_keys = ON');
    const n = search.pruneOrphans();
    assert.equal(n, 2);
    const left = db.prepare('SELECT kind, entity_id FROM search_index ORDER BY kind, entity_id').all()
      .map(r => `${r.kind}:${r.entity_id}`);
    assert.deepEqual(left, ['book:7', 'figure:11', 'page:1', 'page:2']);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM search_trigram WHERE kind IN ('idea','figure') AND entity_id IN (31, 12)").get().n, 0);
  } finally { teardown(); }
});

test('pruneOrphans kennt jede Art des Index (Drift-Gate)', async () => {
  const { search, teardown } = _bootstrap();
  try {
    const { SOURCE_TABLES } = await import('../../lib/search/prune.js');
    assert.deepEqual(Object.keys(SOURCE_TABLES).sort(), [...search.VALID_KINDS].sort());
  } finally { teardown(); }
});

// FTS5 erlaubt das implizite AND nicht neben einer Klammer: ein ss-/ß-Wort (ODER-Gruppe
// beider Schreibungen) neben einem zweiten Wort war ein Syntaxfehler, also null Treffer.
test('buildMatchQuery: ss-/ß-Wort neben weiteren Wörtern ist gültiges FTS5 und trifft', () => {
  const { db, search, teardown } = _bootstrap();
  try {
    db.exec("CREATE VIRTUAL TABLE t_ss USING fts5(body, tokenize='unicode61 remove_diacritics 2')");
    db.prepare('INSERT INTO t_ss (body) VALUES (?)').run('Simon hat keine Tagesstruktur an der Hauptstraße mehr');
    const hits = (q) => db.prepare('SELECT count(*) AS n FROM t_ss WHERE t_ss MATCH ?').get(search.buildMatchQuery(q)).n;
    for (const q of ['Tagesstruktur Simon', 'Simon Tagesstruktur', 'Tagesstruktur Hauptstrasse', 'Simon Tagesstruktur keine', '"Simon hat" Tagesstruktur', 'Tagesstruktur Simon -Olten', 'Simon -Fluss']) {
      assert.equal(hits(q), 1, q);
    }
    assert.equal(hits('Tagesstruktur Olten'), 0, 'weiterhin UND');
    assert.equal(hits('Tagesstruktur Simon -Hauptstrasse'), 0);
  } finally { teardown(); }
});
