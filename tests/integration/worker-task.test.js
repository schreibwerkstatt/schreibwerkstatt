'use strict';
// Schwere Arbeit neben dem Server (lib/worker-task.js) und kurze Stücke im
// Hauptprozess (lib/yield-loop.js): der Event-Loop bleibt frei, Ergebnis, Fehler,
// Abbruch und Speicherüberlauf kommen sauber beim Aufrufer an.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.WORKER_TASKS = 'on';
const { useTmpDb } = require('../unit/_helpers/tmp-db');
useTmpDb('worker-task');
require('../../db/schema');
const { db } = require('../../db/connection');
const contentStore = require('../../lib/content-store');
const { runTask, taskState } = require('../../lib/worker-task');
const { TASKS } = require('../../lib/worker-task/tasks');
const { cleanPageHtml, ensureBlockIds } = require('../../lib/html-clean');
const { pacedWrites } = require('../../lib/yield-loop');
const blogHtml = require('../../lib/blog-html');
const wpHtml = require('../../lib/wp-html');
const hubspotHtml = require('../../lib/hubspot-html');

const now = new Date().toISOString();
db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (1, ?, ?, ?)').run('B', now, now);

/** Längste Pause des Event-Loops, während `fn` läuft. */
async function longestPause(fn) {
  let max = 0;
  let last = performance.now();
  const timer = setInterval(() => { const t = performance.now(); max = Math.max(max, t - last); last = t; }, 5);
  try { return { value: await fn(), max: Math.max(max, performance.now() - last) }; }
  finally { clearInterval(timer); }
}

const DENSE = '<p>' + '<b>x</b> '.repeat(20000) + '</p>';

test('dichtes Markup speichern: gleiches Ergebnis wie direkt, Event-Loop bleibt frei', async () => {
  const strip = (h) => h.replace(/ data-bid="[^"]*"/g, '');
  const t0 = performance.now();
  const direct = ensureBlockIds(cleanPageHtml(DENSE));
  const directMs = performance.now() - t0;
  const { value: page, max } = await longestPause(() => runTask('cleanPageBody', [DENSE]));
  assert.equal(strip(page), strip(direct));
  assert.ok(max < directMs / 2, `Pause ${Math.round(max)} ms, direkt ${Math.round(directMs)} ms`);
});

test('sehr langer Abschnitt im Sync: Stil-Index wie direkt, Event-Loop bleibt frei', async () => {
  const { measurePage, measurePageNow, styleIndexContext } = require('../../lib/page-style-index');
  const html = '<p>Anna ging langsam durch den Regen nach Hause und dachte an Zürich.</p>'.repeat(8000);
  const ctx = styleIndexContext(1);
  const t0 = performance.now();
  const direct = measurePageNow(html, ctx);
  const directMs = performance.now() - t0;
  const { value, max } = await longestPause(() => measurePage(html, ctx));
  assert.deepEqual(value, direct);
  assert.ok(max < directMs / 2, `Pause ${Math.round(max)} ms, direkt ${Math.round(directMs)} ms`);
});

test('Store-Weg: dichtes Markup landet bereinigt in der DB', async () => {
  const p = await contentStore.createPage({ book_id: 1, name: 'Dicht', html: DENSE });
  await contentStore.savePage(p.id, { html: `${DENSE}<p><img src="x" onerror="alert(1)"></p>` });
  const body = db.prepare('SELECT body_html FROM pages WHERE page_id = ?').pluck().get(p.id);
  assert.ok(body.includes('<b>x</b>') && !body.includes('onerror'));
});

test('eigene DB-Verbindung: der Worker sieht den aktuellen Stand', async () => {
  const p = await contentStore.createPage({ book_id: 1, name: 'Neu', html: '<p></p>' });
  const { items } = await runTask('druckreifeScan', [1, 'a@b.ch']);
  assert.ok(items.some((i) => i.kind === 'emptyPage' && i.pageId === p.id));
});

test('Fehler behält Code und Meldung', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-'));
  const upload = path.join(dir, 'up');
  fs.writeFileSync(upload, 'keine Datenbank, nur Text '.repeat(100));
  try {
    await assert.rejects(runTask('dbCheckUpload', [upload, path.join(dir, 'st')]), (e) => e.code === 'NOT_SQLITE');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Abbruch beendet den Worker und gibt die Spur frei', async () => {
  const ac = new AbortController();
  const p = runTask('cleanFragment', ['<p>' + '<b>'.repeat(300000)], { signal: ac.signal });
  setTimeout(() => ac.abort(), 100);
  const t0 = performance.now();
  await assert.rejects(p);
  assert.ok(performance.now() - t0 < 2000);
  assert.equal(taskState().active.save, 0);
  assert.equal(await runTask('cleanFragment', ['<p>a</p>']), '<p>a</p>');
});

test('Speichern wartet nicht hinter laufenden Importen', async () => {
  const ac = new AbortController();
  const big = Buffer.from('<p>' + '<b>'.repeat(300000));
  const imports = [1, 2, 3].map(() => runTask('parseImport', ['a.html', big, null], { signal: ac.signal }).catch(() => {}));
  await new Promise((r) => setImmediate(r));
  const save = runTask('cleanPageBody', ['<p>a</p>'], { signal: ac.signal });
  save.catch(() => {});
  await new Promise((r) => setImmediate(r));
  const waiting = Object.values(taskState().waiting).reduce((a, b) => a + b, 0);
  try {
    assert.equal(waiting, 1, 'nur der dritte Import wartet, das Speichern läuft');
  } finally { ac.abort(); await Promise.allSettled([...imports, save]); }
});

test('Ausgabe-Aufgaben laufen im echten Worker: Argumente und Ergebnis reisen als Daten', async () => {
  const { loadContents } = require('../../lib/load-contents');
  const { defaultConfig } = require('../../lib/pdf-export-defaults');
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (2, ?, ?, ?)').run('Ausgabe', now, now);
  await contentStore.createPage({ book_id: 2, name: 'Eins', html: '<p>Ein Satz mit Inhalt.</p>' });
  const bundle = await loadContents({ scope: 'book', id: 2 });
  const profile = { id: 1, name: 'P', config: defaultConfig() };
  const isPdf = (b) => assert.ok(Buffer.isBuffer(b) && b.subarray(0, 5).toString() === '%PDF-');
  const isZip = (b) => assert.ok(Buffer.isBuffer(b) && b.subarray(0, 2).toString() === 'PK');
  const pdf = await runTask('renderPdf', [{ book: bundle.book, groups: bundle.groups, profile, lang: 'de', scope: 'book' }]);
  isPdf(pdf.buffer);
  assert.ok(Object.keys(pdf.meta).length > 0, 'Befunde des Satzes kommen zurück');
  isPdf((await runTask('renderCover', [{ book: bundle.book, profile, lang: 'de' }])).buffer);
  isZip((await runTask('buildDocx', [bundle, { lang: 'de', author: 'A' }])).buffer);
  isZip(await runTask('buildEpub', [bundle, { lang: 'de', author: 'A' }]));
  for (const fmt of Object.keys(require('../../lib/export-builders').FORMATS)) {
    const out = await runTask('buildFormat', [fmt, bundle, { lang: 'de', author: 'A' }]);
    assert.ok(out.length > 0, fmt);
  }
});

test('Speicherüberlauf trifft nur den Worker', async () => {
  const before = TASKS.cleanFragment.heapMb;
  while (taskState().warm) await new Promise((r) => { runTask('cleanFragment', ['<p>' + '<b>'.repeat(300000)], { timeoutMs: 1 }).catch(r); });
  TASKS.cleanFragment.heapMb = 24;
  try {
    await assert.rejects(runTask('cleanFragment', ['<p>' + '<i>x</i>'.repeat(400000)]), (e) => e.code === 'ERR_WORKER_OUT_OF_MEMORY');
  } finally {
    if (before === undefined) delete TASKS.cleanFragment.heapMb; else TASKS.cleanFragment.heapMb = before;
  }
  assert.equal(await runTask('cleanFragment', ['<p>a</p>']), '<p>a</p>');
});

test('Blog-Umwandlung: grosser Post im Worker, gleiches Ergebnis, stats befüllt', async () => {
  const raw = '<!-- wp:paragraph --><p>Text und <em>mehr</em>.</p><!-- /wp:paragraph -->\n'.repeat(700);
  const a = {}; const b = {};
  assert.equal(await blogHtml.wpToAppHtml(raw + '<div class="wp-block-group sw-headline"><p>Lead</p></div>', a),
    await wpHtml.wpToAppHtml(raw + '<div class="wp-block-group sw-headline"><p>Lead</p></div>', b));
  assert.deepEqual(a, b);
  assert.equal(a.lead, 'Lead');
  const hs = '<p>Absatz</p>'.repeat(700) + "<p>{{ cta('abc-123') }}</p>";
  assert.equal(await blogHtml.hubspotToAppHtml(hs), hubspotHtml.hubspotToAppHtml(hs));
  assert.deepEqual(await blogHtml.hubspotCtaKeys(hs), new Set(['cta:abc-123']));
});

test('pacedWrites: alles geschrieben, dazwischen kommt anderes dran', async () => {
  const seen = [];
  const { max } = await longestPause(() => pacedWrites(db, Array.from({ length: 60 }, (_, i) => i), (i) => {
    seen.push(i);
    const until = performance.now() + 5;
    while (performance.now() < until) { /* 5 ms Arbeit */ }
  }));
  assert.equal(seen.length, 60);
  assert.ok(max < 150, `Pause ${Math.round(max)} ms bei 300 ms Arbeit`);
  await pacedWrites(db, [], () => assert.fail());
});
