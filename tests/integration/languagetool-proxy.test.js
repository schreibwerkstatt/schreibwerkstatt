'use strict';
// Integration-Test fuer /languagetool/check. Mockt das Upstream-LT-API via
// globalem fetch-Stub: enabled-OK, disabled, upstream-Fehler, Timeout, Absatz-
// Cache, Filter beim Ausliefern (Woerterbuch pro User, Buchnamen, abgeschaltete
// Regeln), Buch-ACL, Abbruch der Worker. Keine echte LT-Instanz noetig.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const dbSeed = require('./_helpers/db-seed');

let ctx;
let srv;
let originalFetch;
let fetchHandler = null;

test.before(async () => {
  ctx = bootstrap();
  originalFetch = global.fetch;
  // global fetch wird vom Proxy fuer den LT-Upstream-Call genutzt; im Test
  // ueber `fetchHandler` umlenken. fetchHandler === null -> Original durchreichen.
  global.fetch = async (url, opts) => {
    if (fetchHandler && String(url).includes('/v2/check')) {
      return fetchHandler(url, opts);
    }
    return originalFetch(url, opts);
  };
  // Die Route hat selbst keinen Guard (den bringt der Mount in server.js); die
  // Session liefert immer einen User, `{ as }` schaltet ihn um (Mehrbenutzer-Faelle).
  srv = await startApp({ user: 'tester@test.dev', mount: (app) => {
    app.use('/languagetool', require('../../routes/languagetool'));
  } });
});

test.after(async () => {
  global.fetch = originalFetch;
  await srv?.close();
  ctx.cleanup();
});

const check = (body, user) => srv.api('POST', '/languagetool/check', body, user ? { as: user } : undefined);

function setLT({ enabled, url, picky = false }) {
  const { db } = require('../../db/connection');
  const upsert = db.prepare(`
    INSERT INTO app_settings (key, value_json, encrypted, updated_at, updated_by)
    VALUES (?, ?, 0, datetime('now'), 'test')
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
  `);
  upsert.run('languagetool.enabled', JSON.stringify(enabled));
  upsert.run('languagetool.url',     JSON.stringify(url));
  upsert.run('languagetool.picky',   JSON.stringify(picky));
  const appSettings = require('../../lib/app-settings');
  appSettings.clearCache();
}

// Absatz-Cache ist textbasiert und lebt testuebergreifend — jeder Test startet leer.
test.beforeEach(() => {
  const { db } = require('../../db/connection');
  db.prepare('DELETE FROM languagetool_para_cache').run();
});

test('disabled -> 404 languagetool_disabled', async () => {
  setLT({ enabled: false, url: 'http://lt.lan:8010' });
  fetchHandler = null;
  const r = await check({ text: 'hallo' });
  assert.equal(r.status, 404);
  const j = r.json;
  assert.equal(j.error, 'languagetool_disabled');
});

test('enabled but no URL -> 404 disabled', async () => {
  setLT({ enabled: true, url: '' });
  const r = await check({ text: 'hallo' });
  assert.equal(r.status, 404);
});

test('upstream OK -> matches passed through', async () => {
  setLT({ enabled: true, url: 'http://lt.lan:8010' });
  fetchHandler = async () => new Response(JSON.stringify({
    language: { code: 'de-CH' },
    matches: [
      { message: 'Tippfehler', offset: 0, length: 5, rule: { id: 'GERMAN_SPELLER', category: { id: 'TYPOS', name: 'Rechtschreibung' } }, replacements: [{ value: 'hallo' }] },
    ],
    software: { name: 'LanguageTool', version: '6.0' },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const r = await check({ text: 'hallo welt', language: 'de-CH' });
  assert.equal(r.status, 200);
  const j = r.json;
  assert.equal(Array.isArray(j.matches), true);
  assert.equal(j.matches.length, 1);
  assert.equal(j.matches[0].rule.id, 'GERMAN_SPELLER');
});

test('Vorschlag gleich dem Wort faellt nur in Schweizer Text weg', async () => {
  setLT({ enabled: true, url: 'http://lt.lan:8010' });
  const text = 'auf eigenen Füssen stehen';
  fetchHandler = async () => new Response(JSON.stringify({
    matches: [{
      message: 'Meinten Sie «Füßen»?', offset: 12, length: 6, context: { text, offset: 12, length: 6 },
      rule: { id: 'FUSS_FUESSEN', category: { id: 'CONFUSED_WORDS' } }, replacements: [{ value: 'Füssen' }],
    }],
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  for (const [language, n] of [['de-CH', 0], ['de-DE', 1]]) {
    const r = await check({ text, language });
    assert.equal(r.json.matches.length, n, language);
  }
});

test('upstream 500 -> 502 languagetool_upstream', async () => {
  setLT({ enabled: true, url: 'http://lt.lan:8010' });
  fetchHandler = async () => new Response('boom', { status: 500 });
  const r = await check({ text: 'hallo' });
  assert.equal(r.status, 502);
  const j = r.json;
  assert.equal(j.error, 'languagetool_upstream');
  assert.equal(j.upstream_status, 500);
});

test('upstream abort -> 408 timeout', async () => {
  setLT({ enabled: true, url: 'http://lt.lan:8010' });
  fetchHandler = async (_url, opts) => {
    // Signal-respektierender Abort: AbortError werfen.
    return new Promise((_resolve, reject) => {
      opts?.signal?.addEventListener('abort', () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
      // Triggern: bewusst abort werfen statt warten (vermeidet 10s-Wait).
      const err = new Error('aborted');
      err.name = 'AbortError';
      setTimeout(() => reject(err), 5);
    });
  };
  const r = await check({ text: 'hallo' });
  assert.equal(r.status, 408);
});

test('empty text -> empty matches without upstream call', async () => {
  setLT({ enabled: true, url: 'http://lt.lan:8010' });
  let called = false;
  fetchHandler = async () => { called = true; return new Response('{}', { status: 200 }); };
  const r = await check({ text: '' });
  assert.equal(r.status, 200);
  const j = r.json;
  assert.deepEqual(j, { matches: [] });
  assert.equal(called, false);
});

test('URL with /v2 suffix is stripped before forwarding', async () => {
  setLT({ enabled: true, url: 'http://lt.lan:8010/v2' });
  let capturedUrl = '';
  fetchHandler = async (url) => {
    capturedUrl = String(url);
    return new Response(JSON.stringify({ matches: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const r = await check({ text: 'hi' });
  assert.equal(r.status, 200);
  assert.equal(capturedUrl, 'http://lt.lan:8010/v2/check');
});

test('chunking: >50KB text is split, matches merged with absolute offsets', async () => {
  setLT({ enabled: true, url: 'http://lt.lan:8010' });
  // Bau zwei 30KB-Paragraphen mit unterschiedlichem Inhalt; Chunker macht 2 Calls.
  const p1 = 'a'.repeat(30_000);
  const p2 = 'b'.repeat(30_000);
  const text = `${p1}\n\n${p2}`;
  let callCount = 0;
  const seenTexts = [];
  fetchHandler = async (_url, opts) => {
    callCount++;
    const params = new URLSearchParams(opts.body);
    const chunkText = params.get('text');
    seenTexts.push(chunkText.slice(0, 10));
    // Match-Offset 5 in jedem Chunk -> nach Adjust: 0 + 5 = 5, dann (30_000+2) + 5 fuer den 2. Chunk.
    return new Response(JSON.stringify({
      matches: [
        { message: 'm', offset: 5, length: 3, rule: { id: 'X' }, replacements: [] },
      ],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const r = await check({ text, language: 'de-DE' });
  assert.equal(r.status, 200);
  const j = r.json;
  assert.equal(callCount, 2);
  assert.equal(j.chunks, 2);
  assert.equal(j.matches.length, 2);
  // Erster match bei offset 5, zweiter offset 5 + Position des 2. Chunks im Original.
  assert.equal(j.matches[0].offset, 5);
  assert.ok(j.matches[1].offset >= 30_000);
});

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

function seedUser(email) {
  const { db } = require('../../db/connection');
  db.prepare(`INSERT OR IGNORE INTO app_users (email, display_name, global_role, status, created_at) VALUES (?, ?, 'user', 'active', ${NOW})`)
    .run(email, email);
}

function seedBook(bookId, members = []) {
  dbSeed.seedBook({ id: bookId, name: `lt-book-${bookId}`, user: null });
  for (const [email, role] of members) {
    seedUser(email);
    require('../../db/book-access').grantAccess(bookId, email, role, email);
  }
}

function dropBook(bookId) {
  const { db } = require('../../db/connection');
  db.prepare('DELETE FROM books WHERE book_id = ?').run(bookId);
}

// Upstream-Stub: meldet jedes Vorkommen der Woerter in `words` als Tippfehler
// (Offsets relativ zum gesendeten Text, mit passendem context).
function spellerStub(words, counter) {
  return async (_url, opts) => {
    counter.calls++;
    const text = new URLSearchParams(opts.body).get('text');
    counter.texts.push(text);
    const matches = [];
    for (const w of words) {
      let i = text.indexOf(w);
      while (i >= 0) {
        matches.push({
          message: 'Tippfehler', offset: i, length: w.length,
          rule: { id: 'GERMAN_SPELLER_RULE', category: { id: 'TYPOS' } },
          context: { text, offset: i, length: w.length },
          replacements: [],
        });
        i = text.indexOf(w, i + 1);
      }
    }
    return new Response(JSON.stringify({ matches }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
}

test('para-cache: unveraenderte Absaetze gehen nicht erneut an LT, Offsets bleiben absolut', async () => {
  setLT({ enabled: true, url: 'http://lt.lan:8010' });
  const counter = { calls: 0, texts: [] };
  fetchHandler = spellerStub(['Fehlr'], counter);

  const a = 'Erster Absatz mit Fehlr.';
  const b = 'Zweiter Absatz ohne.';
  const r1 = (await check({ text: `${a}\n\n${b}`, language: 'de-DE' })).json;
  assert.equal(counter.calls, 1);
  assert.equal(r1.cached, 0);
  assert.equal(r1.matches.length, 1);
  assert.equal(r1.matches[0].offset, a.indexOf('Fehlr'));

  // Nur Absatz b aendert sich; a kommt aus dem Cache, sein Treffer verschiebt
  // sich mit, weil davor ein neuer Absatz steht.
  const pre = 'Neuer Anfang mit Fehlr.';
  const text2 = `${pre}\n\n${a}\n\n${b} Ergaenzt.`;
  const r2 = (await check({ text: text2, language: 'de-DE' })).json;
  assert.equal(counter.calls, 2);
  assert.equal(r2.cached, 1, 'Absatz a aus dem Cache');
  assert.ok(!counter.texts[1].includes(a), 'Absatz a nicht erneut gesendet');
  assert.deepEqual(r2.matches.map(m => m.offset), [
    pre.indexOf('Fehlr'),
    pre.length + 2 + a.indexOf('Fehlr'),
  ]);

  // Identischer Text: alles aus dem Cache.
  const r3 = (await check({ text: text2, language: 'de-DE' })).json;
  assert.equal(counter.calls, 2, 'kein Upstream-Call');
  assert.equal(r3.cached, 3);
  assert.equal(r3.matches.length, 2);
});

test('Woerterbuch eines Users wirkt nicht fuer einen anderen (geteilter Cache, Filter beim Ausliefern)', async () => {
  setLT({ enabled: true, url: 'http://lt.lan:8010' });
  seedBook(900002, [['tester@test.dev', 'owner'], ['kollege@test.dev', 'editor']]);
  const dict = require('../../db/user-dictionary');
  const counter = { calls: 0, texts: [] };
  fetchHandler = spellerStub(['Kantifest'], counter);
  const body = { text: 'Wir feiern Kantifest am Wochenende.', bookId: 900002 };

  const r1 = (await check(body)).json;
  assert.equal(r1.matches.length, 1);

  dict.add('tester@test.dev', { word: 'Kantifest', bookId: 0, lang: '*' });
  const r2 = (await check(body)).json;
  assert.equal(r2.cached, 1);
  assert.equal(r2.matches.length, 0, 'eigenes Woerterbuch greift sofort, auch auf Cache-Hit');

  const r3 = (await check(body, 'kollege@test.dev')).json;
  assert.equal(r3.cached, 1);
  assert.equal(r3.matches.length, 1, 'Kollege sieht den Treffer weiterhin');

  dict.remove('tester@test.dev', { word: 'Kantifest', bookId: 0, lang: '*' });
  const r4 = (await check(body)).json;
  assert.equal(r4.matches.length, 1, 'Entfernen greift sofort');
  assert.equal(counter.calls, 1);

  dropBook(900002);
});

test('Bindestrich-Zusammensetzung mit Woerterbuch-Teil: Rest-Teile prueft LT einzeln nach', async () => {
  setLT({ enabled: true, url: 'http://lt.lan:8010' });
  seedBook(900005, [['tester@test.dev', 'owner']]);
  const dict = require('../../db/user-dictionary');
  dict.add('tester@test.dev', { word: 'Kilbu', bookId: 900005, lang: '*' });
  const texts = [];
  const hit = (text, w) => {
    const i = text.indexOf(w);
    return { message: 'Tippfehler', offset: i, length: w.length,
      rule: { id: 'GERMAN_SPELLER_RULE', category: { id: 'TYPOS' } },
      context: { text, offset: i, length: w.length }, replacements: [] };
  };
  fetchHandler = async (_url, opts) => {
    const text = new URLSearchParams(opts.body).get('text');
    texts.push(text);
    // Haupttext: LT meldet die Zusammensetzungen als Ganzes; Teile-Pruefung: nur «Zeltq» falsch.
    const matches = text.startsWith('Das ')
      ? ['Kilbu-Zelt', 'Kilbu-Zeltq', 'Kilbu-Grammatik'].map(w => hit(text, w))
      : (text.includes('Zeltq') ? [hit(text, 'Zeltq')] : []);
    if (text.startsWith('Das ')) matches[2].rule = { id: 'DE_CASE', category: { id: 'CASING' } };
    return new Response(JSON.stringify({ matches }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const body = { text: 'Das Kilbu-Zelt und das Kilbu-Zeltq und Kilbu-Grammatik.', bookId: 900005 };
  const words = (r) => r.matches.map(m => m.context.text.substr(m.context.offset, m.context.length));
  // Die synchrone Teile-Prüfung loggt Dauer und Teilzahl (info).
  const logger = require('../../logger');
  const origInfo = logger.info;
  const lines = [];
  logger.info = function (msg, ...rest) { lines.push(String(msg)); return origInfo.call(this, msg, ...rest); };
  let r1;
  try { r1 = (await check(body)).json; } finally { logger.info = origInfo; }
  const teile = lines.find(l => /^teile /.test(l));
  assert.ok(teile, `Teile-Logzeile fehlt: ${lines.join(' | ')}`);
  assert.match(teile, /^teile \d+ms anzahl=2 cache=0 geprueft=2 ok=1$/);
  assert.deepEqual(words(r1), ['Kilbu-Zeltq', 'Kilbu-Grammatik'], 'nur die bestaetigte Zusammensetzung faellt; Nicht-Rechtschreibung bleibt');
  assert.equal(texts.length, 2, 'eine Teile-Anfrage');
  assert.deepEqual(texts[1].split('\n\n').sort(), ['Zelt', 'Zeltq']);
  lines.length = 0;
  logger.info = function (msg, ...rest) { lines.push(String(msg)); return origInfo.call(this, msg, ...rest); };
  let r2;
  try { r2 = (await check(body)).json; } finally { logger.info = origInfo; }
  assert.match(lines.find(l => /^teile /.test(l)) || '', /^teile \d+ms anzahl=2 cache=2 geprueft=0$/);
  assert.deepEqual(words(r2), ['Kilbu-Zeltq', 'Kilbu-Grammatik']);
  assert.equal(texts.length, 2, 'Urteile aus dem Speicher, kein weiterer Upstream-Call');
  dropBook(900005);
});

test('Figuren- und Ortsnamen des Buchs gelten als richtig geschrieben (inkl. Genitiv)', async () => {
  setLT({ enabled: true, url: 'http://lt.lan:8010' });
  seedBook(900003, [['tester@test.dev', 'owner']]);
  const { db } = require('../../db/connection');
  db.prepare(`INSERT INTO figures (book_id, fig_id, name, kurzname, user_email, updated_at) VALUES (?, 'f1', 'Ilvana Brest', 'Ilvi', ?, ${NOW})`)
    .run(900003, 'tester@test.dev');
  db.prepare(`INSERT INTO locations (book_id, loc_id, name, user_email, updated_at) VALUES (?, 'l1', 'Kaltwasserau', ?, ${NOW})`)
    .run(900003, 'tester@test.dev');
  const counter = { calls: 0, texts: [] };
  fetchHandler = spellerStub(['Ilvanas', 'Ilvi', 'Kaltwasserau', 'Quatschwort'], counter);
  const r = (await check({ text: 'Ilvanas Hund lief mit Ilvi nach Kaltwasserau. Quatschwort.', bookId: 900003 })).json;
  assert.deepEqual(r.matches.map(m => m.context.text.substr(m.context.offset, m.context.length)), ['Quatschwort']);
  dropBook(900003);
});

test('abgeschaltete Regel faellt raus — pro Buch und global', async () => {
  setLT({ enabled: true, url: 'http://lt.lan:8010' });
  seedBook(900004, [['tester@test.dev', 'owner']]);
  seedBook(900005, [['tester@test.dev', 'owner']]);
  const ltRules = require('../../db/languagetool-rules');
  fetchHandler = spellerStub(['Fehlr'], { calls: 0, texts: [] });
  const text = 'Ein Fehlr.';
  ltRules.add('tester@test.dev', { ruleId: 'GERMAN_SPELLER_RULE', bookId: 900004 });
  assert.equal((await check({ text, bookId: 900004 })).json.matches.length, 0);
  assert.equal((await check({ text, bookId: 900005 })).json.matches.length, 1, 'anderes Buch unberuehrt');
  ltRules.add('tester@test.dev', { ruleId: 'GERMAN_SPELLER_RULE', bookId: 0 });
  assert.equal((await check({ text, bookId: 900005 })).json.matches.length, 0);
  ltRules.remove('tester@test.dev', { ruleId: 'GERMAN_SPELLER_RULE', bookId: 0 });
  dropBook(900004);
  dropBook(900005);
});

test('einzeln ausgeschaltete Stilmarkierung unterdrueckt die passende LT-Regel — global und je Buch', async () => {
  setLT({ enabled: true, url: 'http://lt.lan:8010', picky: true });
  seedBook(900004, [['tester@test.dev', 'owner']]);
  seedBook(900005, [['tester@test.dev', 'owner']]);
  const appUsers = require('../../db/app-users');
  const shelf = require('../../db/book-shelf');
  const ids = ['TOO_LONG_SENTENCE_DE', 'DE_REPEATEDWORDS_NUN', 'GERMAN_WORD_REPEAT_RULE', 'GERMAN_WORD_REPEAT_BEGINNING_RULE'];
  fetchHandler = async () => new Response(JSON.stringify({
    language: { code: 'de-CH' },
    matches: ids.map((id, i) => ({ message: id, offset: i, length: 1, rule: { id, category: { id: 'STYLE' } }, replacements: [] })),
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const shown = async (bookId) => (await check({ text: 'Ein Satz ohne Ende.', bookId })).json.matches.map(m => m.rule.id);
  const cats = (off) => ({ filler: true, weak: true, long: !off.includes('long'), repeat: !off.includes('repeat') });
  const setGlobal = (v) => appUsers.setStyleMarks('tester@test.dev', v);
  try {
    // Vorgabe (Hauptschalter aus, keine Kategorie einzeln aus): nichts faellt weg.
    setGlobal({ enabled: false, cats: cats([]) });
    assert.deepEqual(await shown(900004), ids);
    setGlobal({ enabled: true, cats: cats(['long']) });
    assert.deepEqual(await shown(900004), ids.slice(1), 'global gilt im Buch');
    assert.deepEqual(await shown(undefined), ids.slice(1), 'global gilt ohne Buch');
    // Eigene Stilmarkierungen des Buchs gewinnen gegen die globalen.
    shelf.setWritingAids(900005, 'tester@test.dev', { styleMarks: { enabled: true, cats: cats(['repeat']) } });
    assert.deepEqual(await shown(900005), [ids[0], ids[2], ids[3]]);
    assert.deepEqual(await shown(900004), ids.slice(1), 'anderes Buch unberuehrt');
  } finally {
    setGlobal(null);
    dropBook(900004);
    dropBook(900005);
  }
});

test('im Abschnitt ausgeblendete Stilprüfung nimmt die gleichen LT-Regeln dort mit', async () => {
  setLT({ enabled: true, url: 'http://lt.lan:8010' });
  seedBook(900007, [['tester@test.dev', 'owner'], ['zweite@test.dev', 'editor']]);
  const now = new Date().toISOString();
  const { db } = require('../../db/connection');
  const page = db.prepare('INSERT INTO pages (page_id, book_id, page_name, updated_at) VALUES (?, 900007, ?, ?)');
  page.run(970001, 'A', now);
  page.run(970002, 'B', now);
  const { setHidden } = require('../../db/page-style-hidden');
  const ids = ['TOO_LONG_SENTENCE_DE', 'DE_REPEATEDWORDS_NUN', 'GERMAN_WORD_REPEAT_RULE'];
  fetchHandler = async () => new Response(JSON.stringify({
    language: { code: 'de-CH' },
    matches: ids.map((id, i) => ({ message: id, offset: i, length: 1, rule: { id, category: { id: 'STYLE' } }, replacements: [] })),
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const shown = async (pageId) => (await check({ text: 'Noch ein Satz ohne Ende.', bookId: 900007, pageId })).json.matches.map(m => m.rule.id);
  const hide = (kind, hidden) => setHidden(900007, 970001, 'tester@test.dev', kind, hidden);
  try {
    setHidden(900007, 970001, 'zweite@test.dev', 'all', true);
    assert.deepEqual(await shown(970001), ids, 'fremdes Ausblenden zählt nicht');
    hide('repeat', true);
    assert.deepEqual(await shown(970001), [ids[0], ids[2]]);
    assert.deepEqual(await shown(970002), ids, 'anderer Abschnitt unberührt');
    assert.deepEqual(await shown(undefined), ids, 'ohne Abschnitt gilt nur Buch bzw. global');
    hide('repeat', false);
    hide('weak', true);
    assert.deepEqual(await shown(970001), ids, 'ohne LT-Gegenstück ändert sich nichts');
    hide('all', true);
    assert.deepEqual(await shown(970001), [ids[2]], 'alles ausgeblendet zählt hier, anders als der Hauptschalter');
  } finally {
    dropBook(900007);
  }
});

test('fremdes Buch -> 403, kein Upstream-Call', async () => {
  setLT({ enabled: true, url: 'http://lt.lan:8010' });
  seedBook(900006, [['owner@test.dev', 'owner']]);
  const counter = { calls: 0, texts: [] };
  fetchHandler = spellerStub([], counter);
  const r = await check({ text: 'Hallo', bookId: 900006 });
  assert.equal(r.status, 403);
  assert.equal(counter.calls, 0);
  dropBook(900006);
});

test('Upstream-Fehler bricht die uebrigen Worker ab', async () => {
  setLT({ enabled: true, url: 'http://lt.lan:8010' });
  let calls = 0;
  fetchHandler = (_url, opts) => {
    calls++;
    if (calls === 1) return Promise.resolve(new Response('boom', { status: 500 }));
    // Antwortet nach 20 ms — es sei denn, der Proxy bricht vorher ab. Ohne
    // Abbruch holten die Worker danach Anfrage 5 und 6.
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => resolve(new Response('{"matches":[]}', { status: 200, headers: { 'Content-Type': 'application/json' } })), 20);
      opts.signal.addEventListener('abort', () => { clearTimeout(t); reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); });
    });
  };
  // 6 Absaetze a 30 KB -> 6 Upstream-Anfragen, Pool 4.
  const text = Array.from({ length: 6 }, (_, i) => String.fromCharCode(97 + i).repeat(30_000)).join('\n\n');
  const r = await check({ text, language: 'de-DE' });
  assert.equal(r.status, 502);
  await new Promise(res => setTimeout(res, 100));
  assert.equal(calls, 4, 'Anfragen 5 und 6 starten nicht mehr');
});

test('text >TEXT_MAX (500KB) -> 413', async () => {
  setLT({ enabled: true, url: 'http://lt.lan:8010' });
  fetchHandler = async () => new Response('{}', { status: 200 });
  // 600KB text.
  const text = 'x'.repeat(600_000);
  const r = await check({ text });
  assert.equal(r.status, 413);
  const j = r.json;
  assert.equal(j.error, 'text_too_large');
});

test('Upstream-Fehler: bereits beantwortete Anfragen landen trotzdem im Cache', async () => {
  setLT({ enabled: true, url: 'http://lt.lan:8010' });
  const a = 'a'.repeat(30_000);
  const b = 'b'.repeat(30_000);
  const sent = [];
  let failB = true;
  fetchHandler = (_url, opts) => {
    const t = new URLSearchParams(opts.body).get('text');
    sent.push(t);
    const ok = () => new Response('{"matches":[]}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (t.includes('b') && failB) return new Promise(res => setTimeout(() => res(new Response('boom', { status: 500 })), 20));
    return Promise.resolve(ok());
  };
  const r1 = await check({ text: `${a}\n\n${b}`, language: 'de-DE' });
  assert.equal(r1.status, 502);
  failB = false;
  sent.length = 0;
  const r2 = await check({ text: `${a}\n\n${b}`, language: 'de-DE' });
  assert.equal(r2.status, 200);
  assert.equal(r2.json.cached, 1, 'Absatz a aus dem ersten (gescheiterten) Request');
  assert.ok(sent.every(t => !t.includes('a')), 'Absatz a nicht erneut gesendet');
});

test('ungueltige Client-Sprache geht nicht an LT und nicht in den Cache-Key', async () => {
  setLT({ enabled: true, url: 'http://lt.lan:8010' });
  const langs = [];
  fetchHandler = (_url, opts) => {
    langs.push(new URLSearchParams(opts.body).get('language'));
    return Promise.resolve(new Response('{"matches":[]}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
  };
  const r = await check({ text: 'Hallo Welt.', language: 'de-CH&level=picky' });
  assert.equal(r.status, 200);
  assert.equal(langs.length, 1);
  assert.notEqual(langs[0], 'de-CH&level=picky');
  assert.match(langs[0], /^(auto|[a-z]{2,3}(-[A-Za-z0-9]{2,8})*)$/);
});
