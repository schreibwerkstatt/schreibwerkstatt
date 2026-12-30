'use strict';

// Integration: Buch-Migration Round-Trip. Quell-Buch seeden -> Bundle bauen
// (wie routes/book-migration.js) -> Import-Job laufen lassen -> Ziel-Buch
// vergleichen. Deckt den realen Import-Pfad (JSZip + Validate + Content-Store-
// Anlage) gegen die Test-DB ab.

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');

const { bootstrap, waitForJob } = require('./_helpers/setup');

let ctxBoot;
let contentStore, bookBundle, bookImport, shared;

const OWNER = 'autor@test.dev';
const reqCtx = { session: { user: { email: OWNER } } };

before(() => {
  ctxBoot = bootstrap();
  contentStore = require('../../lib/content-store');
  bookBundle = require('../../lib/book-bundle');
  bookImport = require('../../routes/jobs/book-import');
  shared = ctxBoot.shared;
});

after(() => {
  require('../../routes/jobs/semantic-learning')._clearSemanticLearningTimers();
  ctxBoot.cleanup();
});

beforeEach(() => { ctxBoot.dbSeed.reset(); });

async function buildBundleBuffer(bookId, includes = null, opts = {}) {
  const tree = await contentStore.bookTree(bookId, reqCtx);
  const book = await contentStore.loadBook(bookId, reqCtx);
  const metas = [];
  for (const p of (tree.topPages || [])) metas.push(p);
  (function walk(chs) { for (const c of chs) { for (const p of (c.pages || [])) metas.push(p); walk(c.subchapters || []); } })(tree.chapters || []);
  const details = await contentStore.loadPagesBatch(metas, reqCtx, { batchSize: 15, onError: () => null });
  const htmlById = new Map();
  for (const d of details) if (d && d.id) htmlById.set(d.id, d.html || '');
  // `withImages`: Bild-BLOBs wie die Export-Route (routes/book-migration.js),
  // samt Beitragsbild der Blog-Daten.
  let imagesByPage;
  if (opts.withImages) {
    const featured = new Map();
    for (const [pid, m] of require('../../db/blog-meta').listBlogMetaForBook(bookId)) {
      if (m.featuredImageId) featured.set(pid, [m.featuredImageId]);
    }
    imagesByPage = require('../../db/page-images').collectReferencedImages(htmlById, bookId, featured);
  }
  const nodes = bookBundle.treeToNodes(tree, htmlById, imagesByPage);
  const norm = bookBundle.normalizeIncludes(includes);
  const manifest = bookBundle.buildManifest({ sourceBookId: bookId, exportedAt: '2026-05-30T00:00:00Z', includes: norm });
  const settings = { language: 'de', region: 'CH', buchtyp: 'roman', ...(opts.settings || {}) };
  const bookJson = bookBundle.buildBookJson({ book, settings, nodes });
  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify(manifest));
  zip.file('book.json', JSON.stringify(bookJson));
  if (Object.values(norm).some(Boolean)) {
    const { collectExtras } = require('../../db/book-migration-data');
    const extras = collectExtras(bookId, norm, opts.scopeEmail ?? null);
    // `analysisOverride` baut ein Alt-Bundle nach: vor der Scope-Regel sammelte
    // der Export den Analyse-Block ungefiltert, also die Analysen ALLER User.
    const analysis = opts.analysisOverride || extras.analysis;
    if (analysis) zip.file('analysis.json', JSON.stringify(analysis));
    if (extras.lektorat) zip.file('lektorat.json', JSON.stringify(extras.lektorat));
    if (extras.chats)    zip.file('chats.json', JSON.stringify(extras.chats));
    if (extras.research) zip.file('research.json', JSON.stringify(extras.research));
    if (extras.werk)     zip.file('werk.json', JSON.stringify(extras.werk));
  }
  return zip.generateAsync({ type: 'nodebuffer' });
}

async function runImport(buffer) {
  const jobId = shared.createJob('book-import', 0, OWNER, 'job.label.bookImport', {}, `t:${Math.random()}`);
  bookImport.importBuffers.set(jobId, { buffer });
  await bookImport.runBookImportJob(jobId, { userEmail: OWNER });
  return shared.jobs.get(jobId);
}

test('Round-Trip: Export-Bundle -> Import erzeugt strukturgleiches Buch', async () => {
  ctxBoot.dbSeed.setBook({
    books: [{ id: 900, name: 'Quellbuch' }],
    chapters: [
      { id: 9001, book_id: 900, name: 'Kapitel A', position: 0 },
      { id: 9002, book_id: 900, name: 'Kapitel B', position: 1 },
    ],
    pages: [
      { id: 90001, book_id: 900, name: 'Intro', chapter_id: null, position: 0 },
      { id: 90002, book_id: 900, name: 'A1', chapter_id: 9001, position: 0 },
      { id: 90003, book_id: 900, name: 'A2', chapter_id: 9001, position: 1 },
      { id: 90004, book_id: 900, name: 'B1', chapter_id: 9002, position: 0 },
    ],
    pageBodies: {
      90001: '<p>Vorwort-Text</p>',
      90002: '<p>Erste Seite</p>',
      90003: '<p>Zweite Seite</p>',
      90004: '<p>Kapitel B Seite</p>',
    },
  });

  const buffer = await buildBundleBuffer(900);
  const job = await runImport(buffer);

  assert.equal(job.status, 'done', job.error || '');
  const newBookId = job.result.bookId;
  assert.ok(newBookId && newBookId !== 900);
  assert.equal(job.result.pagesCreated, 4);
  assert.equal(job.result.chaptersCreated, 2);

  // Ziel-Buch laden + Struktur vergleichen.
  const tree = await contentStore.bookTree(newBookId, reqCtx);
  const flat = contentStore.flattenTree(tree);
  const names = flat.map(f => f.page.name).sort();
  assert.deepEqual(names, ['A1', 'A2', 'B1', 'Intro']);

  const chapterNames = (tree.chapters || []).map(c => c.name).sort();
  assert.deepEqual(chapterNames, ['Kapitel A', 'Kapitel B']);

  // HTML einer Seite verifizieren (durch _cleanHtmlSafe gelaufen -> data-bid,
  // aber Textinhalt erhalten).
  const a1 = flat.find(f => f.page.name === 'A1');
  const full = await contentStore.loadPage(a1.page.id, reqCtx);
  assert.match(full.html, /Erste Seite/);

  // Owner gesetzt.
  const { db } = require('../../db/connection');
  const owner = db.prepare('SELECT owner_email FROM books WHERE book_id = ?').get(newBookId);
  assert.equal(owner.owner_email, OWNER);

  // Settings uebernommen.
  const settings = ctxBoot.dbSchema.getBookSettings(newBookId);
  assert.equal(settings.buchtyp, 'roman');
});

test('Re-Import erzeugt ein zweites unabhaengiges Buch', async () => {
  ctxBoot.dbSeed.setBook({
    books: [{ id: 901, name: 'Quelle2' }],
    chapters: [{ id: 9011, book_id: 901, name: 'K', position: 0 }],
    pages: [{ id: 90011, book_id: 901, name: 'S', chapter_id: 9011, position: 0 }],
    pageBodies: { 90011: '<p>Inhalt</p>' },
  });
  const buffer = await buildBundleBuffer(901);
  const j1 = await runImport(buffer);
  const j2 = await runImport(buffer);
  assert.equal(j1.status, 'done');
  assert.equal(j2.status, 'done');
  assert.notEqual(j1.result.bookId, j2.result.bookId);
});

test('Extra-Round-Trip: Analyse/Lektorat/Chats werden mit remappten IDs uebernommen', async () => {
  ctxBoot.dbSeed.setBook({
    books: [{ id: 950, name: 'AnalyseQuelle' }],
    chapters: [{ id: 9501, book_id: 950, name: 'Kap', position: 0 }],
    pages: [{ id: 95001, book_id: 950, name: 'Seite1', chapter_id: 9501, position: 0 }],
    pageBodies: { 95001: '<p>Text</p>' },
  });

  const { db } = require('../../db/connection');
  const iso = '2026-05-30T10:00:00.000Z';
  // Figur mit Page-Referenz
  db.prepare(`INSERT INTO figures (book_id,fig_id,name,updated_at,user_email,erste_erwaehnung_page_id)
              VALUES (?,?,?,?,?,?)`).run(950, 'fig-held', 'Held', iso, OWNER, 95001);
  // Figur ohne Eigennamen mit Abschnitts-Beleg
  db.prepare("UPDATE figures SET namenlos = 1 WHERE book_id = 950 AND fig_id = 'fig-held'").run();
  db.prepare("INSERT INTO figure_page_belege (figure_id,page_id,quelle) SELECT id, 95001, 'analyse' FROM figures WHERE book_id = 950").run();
  // Szene mit Chapter+Page-Referenz
  db.prepare(`INSERT INTO figure_scenes (book_id,user_email,titel,chapter_id,page_id,updated_at)
              VALUES (?,?,?,?,?,?)`).run(950, OWNER, 'Showdown', 9501, 95001, iso);
  // Lektorat-Check
  db.prepare(`INSERT INTO page_checks (page_id,book_id,checked_at,error_count,fazit,user_email,chapter_id)
              VALUES (?,?,?,?,?,?,?)`).run(95001, 950, iso, 2, 'solide', OWNER, 9501);
  // Chat-Session (page) + Nachricht
  const sess = db.prepare(`INSERT INTO chat_sessions (book_id,kind,page_id,user_email,created_at,last_message_at)
              VALUES (?,?,?,?,?,?)`).run(950, 'page', 95001, OWNER, iso, iso);
  db.prepare(`INSERT INTO chat_messages (session_id,role,content,created_at)
              VALUES (?,?,?,?)`).run(sess.lastInsertRowid, 'user', 'Hallo', iso);

  const buffer = await buildBundleBuffer(950, { analysis: true, lektorat: true, chats: true });
  const job = await runImport(buffer);
  assert.equal(job.status, 'done', job.error || '');
  const newBookId = job.result.bookId;

  assert.equal(job.result.extras.analysis.figures, 1);
  assert.equal(job.result.extras.lektorat.pageChecks, 1);
  assert.equal(job.result.extras.chats.sessions, 1);
  assert.equal(job.result.extras.chats.messages, 1);

  // Neue Page-/Chapter-IDs ermitteln.
  const tree = await contentStore.bookTree(newBookId, reqCtx);
  const flat = contentStore.flattenTree(tree);
  const newPageId = flat.find(f => f.page.name === 'Seite1').page.id;
  const newChapterId = (tree.chapters || [])[0].id;
  assert.ok(newPageId && newPageId !== 95001);

  const fig = db.prepare('SELECT * FROM figures WHERE book_id = ?').get(newBookId);
  assert.equal(fig.name, 'Held');
  assert.equal(fig.user_email, OWNER);
  assert.equal(fig.erste_erwaehnung_page_id, newPageId); // Page-Referenz remapped
  assert.equal(fig.namenlos, 1);
  assert.deepEqual(db.prepare('SELECT page_id, quelle FROM figure_page_belege WHERE figure_id = ?').all(fig.id), [{ page_id: newPageId, quelle: 'analyse' }]);

  const scene = db.prepare('SELECT * FROM figure_scenes WHERE book_id = ?').get(newBookId);
  assert.equal(scene.titel, 'Showdown');
  assert.equal(scene.page_id, newPageId);
  assert.equal(scene.chapter_id, newChapterId); // Chapter-Referenz remapped

  const pc = db.prepare('SELECT * FROM page_checks WHERE book_id = ?').get(newBookId);
  assert.equal(pc.page_id, newPageId);
  assert.equal(pc.fazit, 'solide');
  assert.equal(pc.user_email, OWNER);

  const cs = db.prepare('SELECT * FROM chat_sessions WHERE book_id = ?').get(newBookId);
  assert.equal(cs.kind, 'page');
  assert.equal(cs.page_id, newPageId);
  const msgCount = db.prepare('SELECT COUNT(*) AS c FROM chat_messages WHERE session_id = ?').get(cs.id);
  assert.equal(msgCount.c, 1);
});

test('Recherche-Round-Trip: Fundstuecke samt Anhang, URLs, Tags und Verknuepfungen; buchweite Chat-Sessions', async () => {
  ctxBoot.dbSeed.setBook({
    books: [{ id: 960, name: 'RechercheQuelle' }],
    chapters: [{ id: 9601, book_id: 960, name: 'Kap', position: 0 }],
    pages: [{ id: 96001, book_id: 960, name: 'Seite1', chapter_id: 9601, position: 0 }],
    pageBodies: { 96001: '<p>Text</p>' },
  });
  const { db } = require('../../db/connection');
  const iso = '2026-05-30T10:00:00.000Z';
  const fig = db.prepare(`INSERT INTO figures (book_id,fig_id,name,updated_at,user_email) VALUES (?,?,?,?,?)`)
    .run(960, 'fig-a', 'Anna', iso, OWNER).lastInsertRowid;
  const item = db.prepare(`INSERT INTO research_items (book_id,user_email,kind,title,body,image,image_mime,status)
              VALUES (?,?,?,?,?,?,?,?)`).run(960, OWNER, 'fact', 'Mondlandung', '1969', Buffer.from([1, 2, 3]), 'image/png', 'eingearbeitet').lastInsertRowid;
  db.prepare('INSERT INTO research_item_urls (item_id,url,label,position) VALUES (?,?,?,?)').run(item, 'https://example.org/a', 'A', 0);
  db.prepare('INSERT INTO research_item_tags (item_id,tag) VALUES (?,?)').run(item, 'raumfahrt');
  db.prepare("INSERT INTO research_item_links (item_id,target_kind,page_id) VALUES (?,'page',?)").run(item, 96001);
  db.prepare("INSERT INTO research_item_links (item_id,target_kind,figure_id) VALUES (?,'figure',?)").run(item, fig);
  db.prepare(`INSERT INTO chat_sessions (book_id,kind,page_id,user_email,created_at,last_message_at)
              VALUES (?,?,?,?,?,?)`).run(960, 'research', null, OWNER, iso, iso);

  // Ohne Analyse: die Figuren-Verknuepfung hat kein Gegenueber und faellt weg.
  let job = await runImport(await buildBundleBuffer(960, { research: true, chats: true }));
  assert.equal(job.status, 'done', job.error || '');
  assert.deepEqual(job.result.extras.research, { items: 1, links: 1, linksDropped: 1 });
  assert.equal(job.result.extras.chats.sessions, 1);
  let nb = job.result.bookId;
  const ri = db.prepare('SELECT * FROM research_items WHERE book_id = ?').get(nb);
  assert.equal(ri.title, 'Mondlandung');
  assert.equal(ri.status, 'eingearbeitet');
  assert.deepEqual([...ri.image], [1, 2, 3]);
  assert.equal(db.prepare('SELECT url FROM research_item_urls WHERE item_id = ?').get(ri.id).url, 'https://example.org/a');
  assert.equal(db.prepare('SELECT tag FROM research_item_tags WHERE item_id = ?').get(ri.id).tag, 'raumfahrt');
  const flat = contentStore.flattenTree(await contentStore.bookTree(nb, reqCtx));
  const newPage = flat.find(f => f.page.name === 'Seite1').page.id;
  assert.equal(db.prepare("SELECT page_id FROM research_item_links WHERE item_id = ? AND target_kind='page'").get(ri.id).page_id, newPage);
  assert.equal(db.prepare('SELECT kind FROM chat_sessions WHERE book_id = ?').get(nb).kind, 'research');

  // Mit Analyse: die Figuren-Verknuepfung zeigt auf die neu angelegte Figur.
  job = await runImport(await buildBundleBuffer(960, { research: true, analysis: true }, { scopeEmail: OWNER }));
  assert.equal(job.status, 'done', job.error || '');
  assert.deepEqual(job.result.extras.research, { items: 1, links: 2, linksDropped: 0 });
  nb = job.result.bookId;
  const newFig = db.prepare('SELECT id FROM figures WHERE book_id = ?').get(nb).id;
  const ri2 = db.prepare('SELECT id FROM research_items WHERE book_id = ?').get(nb).id;
  assert.equal(db.prepare("SELECT figure_id FROM research_item_links WHERE item_id = ? AND target_kind='figure'").get(ri2).figure_id, newFig);
});

test('Content-only-Export (keine includes) laesst Extra-Tabellen leer', async () => {
  ctxBoot.dbSeed.setBook({
    books: [{ id: 951, name: 'NurInhalt' }],
    chapters: [{ id: 9511, book_id: 951, name: 'K', position: 0 }],
    pages: [{ id: 95101, book_id: 951, name: 'S', chapter_id: 9511, position: 0 }],
    pageBodies: { 95101: '<p>x</p>' },
  });
  const { db } = require('../../db/connection');
  db.prepare(`INSERT INTO figures (book_id,fig_id,name,updated_at,user_email) VALUES (?,?,?,?,?)`)
    .run(951, 'f1', 'X', '2026-05-30T10:00:00.000Z', OWNER);

  const buffer = await buildBundleBuffer(951); // keine includes
  const job = await runImport(buffer);
  assert.equal(job.status, 'done', job.error || '');
  assert.equal(job.result.extras, null);
  const fig = db.prepare('SELECT COUNT(*) AS c FROM figures WHERE book_id = ?').get(job.result.bookId);
  assert.equal(fig.c, 0);
});

test('Kaputtes Manifest -> Job-Error badManifest', async () => {
  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify({ format: 'andere-app', version: 1 }));
  zip.file('book.json', JSON.stringify({ book: { name: 'X' }, tree: [{ type: 'page', name: 'p' }] }));
  const buffer = await zip.generateAsync({ type: 'nodebuffer' });
  const job = await runImport(buffer);
  assert.equal(job.status, 'error');
});

// Zwei Leute am selben Buch heisst zwei Analysen: `figures`/`locations`/`scenes`/
// … sind pro `user_email` skopiert, jede Analyse hat ihren eigenen `fig_1`-Raum.
// Beim Restore bekommen alle Zeilen die E-Mail des Importierenden — nimmt das
// Bundle beide Analysen mit, verschmelzen sie zu EINEM Katalog, in dem jede
// Figur zweimal steht (mit umbenanntem Schluessel `fig_1__2`). Genau das war im
// Figuren-Katalog und im Referenz-Slot zu sehen.
const MITARBEIT = 'mitarbeit@test.dev';

function _seedZweiAnalysen(bookId) {
  const { db } = require('../../db/connection');
  const iso = '2026-06-01T10:00:00.000Z';
  const insFig = db.prepare('INSERT INTO figures (book_id,fig_id,name,updated_at,user_email) VALUES (?,?,?,?,?)');
  // Analyse des Owners: drei Figuren. Analyse der Mitarbeiterin: zwei — mit
  // denselben fig_ids, was innerhalb einer Analyse unmoeglich ist.
  insFig.run(bookId, 'fig_1', 'Held', iso, OWNER);
  insFig.run(bookId, 'fig_2', 'Gegenspieler', iso, OWNER);
  insFig.run(bookId, 'fig_3', 'Nebenfigur', iso, OWNER);
  insFig.run(bookId, 'fig_1', 'Held', iso, MITARBEIT);
  insFig.run(bookId, 'fig_2', 'Gegenspieler', iso, MITARBEIT);
  db.prepare('INSERT INTO figure_scenes (book_id,user_email,titel,updated_at) VALUES (?,?,?,?)')
    .run(bookId, MITARBEIT, 'Szene der Mitarbeiterin', iso);
  return db;
}

test('Export nimmt genau EINE Analyse mit — die des exportierenden Users', async () => {
  ctxBoot.dbSeed.setBook({
    books: [{ id: 952, name: 'ZweiAnalysen' }],
    pages: [{ id: 95201, book_id: 952, name: 'S', chapter_id: null, position: 0 }],
    pageBodies: { 95201: '<p>x</p>' },
  });
  _seedZweiAnalysen(952);

  const { collectExtras } = require('../../db/book-migration-data');
  const extras = collectExtras(952, { analysis: true }, OWNER);
  assert.deepEqual(extras.analysis.figures.map(f => f.fig_id).sort(), ['fig_1', 'fig_2', 'fig_3']);
  assert.ok(extras.analysis.figures.every(f => f.user_email === OWNER));
  assert.equal(extras.analysis.scenes.length, 0, 'die Szene gehoert zur anderen Analyse');
  assert.equal(extras.analysisScope.email, OWNER);
  assert.equal(extras.analysisScope.skippedScopes, 1);
  assert.equal(extras.analysisScope.skippedRows, 3, '2 Figuren + 1 Szene der Mitarbeiterin');

  // Und aus der Sicht der Mitarbeiterin genau umgekehrt.
  const mit = collectExtras(952, { analysis: true }, MITARBEIT);
  assert.deepEqual(mit.analysis.figures.map(f => f.fig_id).sort(), ['fig_1', 'fig_2']);
  assert.equal(mit.analysis.scenes.length, 1);
});

test('Alt-Bundle mit zwei Analysen: der Import spielt nur eine ein, keine Dubletten', async () => {
  ctxBoot.dbSeed.setBook({
    books: [{ id: 953, name: 'AltBundle' }],
    pages: [{ id: 95301, book_id: 953, name: 'S', chapter_id: null, position: 0 }],
    pageBodies: { 95301: '<p>x</p>' },
  });
  const db = _seedZweiAnalysen(953);

  // Analyse-Block wie ihn der Export VOR der Scope-Regel gebaut hat: ungefiltert.
  const analysisOverride = {
    figures: db.prepare('SELECT * FROM figures WHERE book_id = ?').all(953),
    scenes: db.prepare('SELECT * FROM figure_scenes WHERE book_id = ?').all(953),
  };
  assert.equal(analysisOverride.figures.length, 5, 'Vorbedingung: beide Analysen im Bundle');

  const buffer = await buildBundleBuffer(953, { analysis: true }, { analysisOverride });
  const job = await runImport(buffer);
  assert.equal(job.status, 'done', job.error || '');
  const newBookId = job.result.bookId;

  const figs = db.prepare('SELECT fig_id, name FROM figures WHERE book_id = ? ORDER BY fig_id').all(newBookId);
  assert.deepEqual(figs.map(f => f.fig_id), ['fig_1', 'fig_2', 'fig_3'],
    'die vollstaendigste Analyse gewinnt, die andere bleibt draussen');
  assert.equal(figs.filter(f => f.fig_id.includes('__')).length, 0,
    'kein umbenannter Schluessel — der Kollisions-Rename ist nur noch letzte Absicherung');
  assert.equal(new Set(figs.map(f => f.name)).size, figs.length, 'keine Namens-Dublette im Katalog');

  // Der Import sagt, dass er nicht alles eingespielt hat.
  assert.equal(job.result.extras.analysis.skippedScopes, 1);
  assert.equal(job.result.extras.analysis.skippedRows, 3);
});

test('Fremdes Bundle: MIME-Typen der Recherche-Anhaenge laufen durch die Allowlist', async () => {
  ctxBoot.dbSeed.setBook({
    books: [{ id: 970, name: 'MimeQuelle' }],
    chapters: [{ id: 9701, book_id: 970, name: 'Kap', position: 0 }],
    pages: [{ id: 97001, book_id: 970, name: 'Seite1', chapter_id: 9701, position: 0 }],
    pageBodies: { 97001: '<p>Text</p>' },
  });
  const { db } = require('../../db/connection');
  const ins = db.prepare(`INSERT INTO research_items (book_id,user_email,kind,title,image,image_mime,doc,doc_mime,status)
              VALUES (?,?,?,?,?,?,?,?,?)`);
  ins.run(970, OWNER, 'image', 'boese', Buffer.from('<script>x</script>'), 'text/html',
    Buffer.from('alert(1)'), 'text/javascript', 'offen');
  ins.run(970, OWNER, 'image', 'gut', Buffer.from([1, 2, 3]), 'image/png',
    Buffer.from('%PDF'), 'application/pdf', 'offen');

  const job = await runImport(await buildBundleBuffer(970, { research: true }));
  assert.equal(job.status, 'done', job.error || '');
  const rows = db.prepare('SELECT title, image_mime, doc_mime FROM research_items WHERE book_id = ? ORDER BY title')
    .all(job.result.bookId);
  assert.deepEqual(rows.map(r => ({ ...r })), [
    { title: 'boese', image_mime: null, doc_mime: null },
    { title: 'gut', image_mime: 'image/png', doc_mime: 'application/pdf' },
  ]);
});

test('collectReferencedImages: Bild-Referenz auf ein fremdes Buch wird nicht eingesammelt', () => {
  ctxBoot.dbSeed.setBook({
    books: [{ id: 980, name: 'Eigen' }, { id: 981, name: 'Fremd' }],
    chapters: [{ id: 9801, book_id: 980, name: 'K', position: 0 }, { id: 9811, book_id: 981, name: 'K', position: 0 }],
    pages: [
      { id: 98001, book_id: 980, name: 'Eigene', chapter_id: 9801, position: 0 },
      { id: 98101, book_id: 981, name: 'Fremde', chapter_id: 9811, position: 0 },
    ],
    pageBodies: { 98001: '<p>a</p>', 98101: '<p>b</p>' },
  });
  const { insertPageImage, collectReferencedImages } = require('../../db/page-images');
  const own = insertPageImage({ pageId: 98001, mime: 'image/png', image: Buffer.from([1]) });
  const foreign = insertPageImage({ pageId: 98101, mime: 'image/png', image: Buffer.from([2]) });
  const html = `<img src="/content/page-image/${own}"><img src="/content/page-image/${foreign}">`;
  const got = collectReferencedImages(new Map([[98001, html]]), 980).get(98001);
  assert.deepEqual(got.map(i => i.oldId), [Number(own)]);
});

function _seedTwoPages(id) {
  ctxBoot.dbSeed.setBook({
    books: [{ id, name: `Quelle${id}` }],
    chapters: [{ id: id * 10 + 1, book_id: id, name: 'Kap', position: 0 }],
    pages: [
      { id: id * 100 + 1, book_id: id, name: 'S1', chapter_id: id * 10 + 1, position: 0 },
      { id: id * 100 + 2, book_id: id, name: 'S2', chapter_id: id * 10 + 1, position: 1 },
    ],
    pageBodies: { [id * 100 + 1]: '<p>eins</p>', [id * 100 + 2]: '<p>zwei</p>' },
  });
}
const _bookNames = async () => (await contentStore.listBooks(reqCtx)).map(b => b.name);

test('Teilimport: gescheiterte Abschnitte stehen im Ergebnis (failed / pagesInBundle)', async () => {
  _seedTwoPages(990);
  const buf = await buildBundleBuffer(990);
  const orig = contentStore.createPage;
  contentStore.createPage = async (body, ctx) => {
    if (body.name === 'S2') throw new Error('sanitize failed');
    return orig(body, ctx);
  };
  let job;
  try { job = await runImport(buf); } finally { contentStore.createPage = orig; }
  assert.equal(job.status, 'done', job.error || '');
  assert.equal(job.result.pagesCreated, 1);
  assert.equal(job.result.failed, 1);
  assert.equal(job.result.pagesInBundle, 2);
});

test('Kein Abschnitt angelegt: Job-Fehler swbookNoPagesCreated, Buch zurueckgenommen', async () => {
  _seedTwoPages(991);
  const buf = await buildBundleBuffer(991);
  const before = await _bookNames();
  const orig = contentStore.createPage;
  contentStore.createPage = async () => { throw new Error('sanitize failed'); };
  let job;
  try { job = await runImport(buf); } finally { contentStore.createPage = orig; }
  assert.equal(job.status, 'error');
  assert.equal(job.error, 'job.error.swbookNoPagesCreated');
  assert.deepEqual(job.errorParams, { n: 2 });
  assert.deepEqual(await _bookNames(), before);
});

test('Abbruch waehrend des Anlegens: «cancelled», Buch zurueckgenommen', async () => {
  _seedTwoPages(992);
  const buf = await buildBundleBuffer(992);
  const before = await _bookNames();
  const jobId = shared.createJob('book-import', 0, OWNER, 'job.label.bookImport', {}, `t:${Math.random()}`);
  shared.jobs.get(jobId).status = 'running';
  const orig = contentStore.createPage;
  contentStore.createPage = async (body, ctx) => { shared.cancelJob(jobId, OWNER); return orig(body, ctx); };
  bookImport.importBuffers.set(jobId, { buffer: buf });
  try { await bookImport.runBookImportJob(jobId, { userEmail: OWNER }); } finally { contentStore.createPage = orig; }
  assert.equal(shared.jobs.get(jobId).status, 'cancelled');
  assert.deepEqual(await _bookNames(), before);
});

test('Schullaufbahn-Round-Trip: Schulsystem des Buchs und Schulweg je Figur reisen mit', async () => {
  ctxBoot.dbSeed.setBook({
    books: [{ id: 960, name: 'SchulQuelle' }],
    chapters: [{ id: 9601, book_id: 960, name: 'Kap', position: 0 }],
    pages: [{ id: 96001, book_id: 960, name: 'Seite1', chapter_id: 9601, position: 0 }],
    pageBodies: { 96001: '<p>Text</p>' },
  });
  const { db } = require('../../db/connection');
  const iso = '2026-05-30T10:00:00.000Z';
  const fig = db.prepare('INSERT INTO figures (book_id,fig_id,name,updated_at,user_email) VALUES (?,?,?,?,?)')
    .run(960, 'fig-dennis', 'Dennis', iso, OWNER).lastInsertRowid;
  db.prepare(`INSERT INTO figure_school_paths (figure_id,weg,einschulung_jahr,repetitionen_json,source,updated_at)
              VALUES (?,?,?,?,?,?)`).run(fig, 'bez_gym', 1992, '[{"stufe":"primar","klasse":3}]', 'autor', iso);
  const schulsystem = { vorlage: 'ch_so_1990', jahre: { obergym: 4 }, standard_weg: 'bez_lehre' };

  const buffer = await buildBundleBuffer(960, { analysis: true }, { settings: { schulsystem } });
  const job = await runImport(buffer);
  assert.equal(job.status, 'done', job.error || '');
  const newBookId = job.result.bookId;

  const { getBookSchulsystem } = require('../../db/book-settings');
  assert.deepEqual(getBookSchulsystem(newBookId), schulsystem);
  const row = db.prepare(`SELECT fsp.* FROM figure_school_paths fsp JOIN figures f ON f.id = fsp.figure_id
                           WHERE f.book_id = ?`).get(newBookId);
  assert.ok(row && row.figure_id !== fig, 'an die neue Figuren-ID gehängt');
  assert.equal(row.weg, 'bez_gym');
  assert.equal(row.einschulung_jahr, 1992);
  assert.equal(row.source, 'autor');
  assert.equal(row.repetitionen_json, '[{"stufe":"primar","klasse":3}]');
});

test('Berufsweg/Hobbys-Round-Trip: Stationen samt Vorschlag und Beleg reisen an die neue Figur', async () => {
  ctxBoot.dbSeed.setBook({
    books: [{ id: 961, name: 'StationQuelle' }],
    chapters: [{ id: 9611, book_id: 961, name: 'Kap', position: 0 }],
    pages: [{ id: 96101, book_id: 961, name: 'Seite1', chapter_id: 9611, position: 0 }],
    pageBodies: { 96101: '<p>Text</p>' },
  });
  const { db } = require('../../db/connection');
  const st = require('../../db/figure-stationen');
  const fig = db.prepare('INSERT INTO figures (book_id,fig_id,name,updated_at,user_email) VALUES (?,?,?,?,?)')
    .run(961, 'fig-sina', 'Sina', '2026-05-30T10:00:00.000Z', OWNER).lastInsertRowid;
  st.createStation('berufe', fig, { taetigkeit: 'Schreinerin', art: 'ausbildung', arbeitgeber: 'Holz AG', von_jahr: 1996, von_monat: 8, bis_jahr: 1999 }, { status: 'aktiv', source: 'autor' });
  st.createStation('hobbys', fig, { hobby: 'Unihockey', zitat: 'spielt Unihockey', page_id: 96101 }, { status: 'vorschlag', source: 'ki' });

  const buffer = await buildBundleBuffer(961, { analysis: true });
  const job = await runImport(buffer);
  assert.equal(job.status, 'done', job.error || '');
  const newFig = db.prepare('SELECT id FROM figures WHERE book_id = ? AND name = ?').get(job.result.bookId, 'Sina').id;
  assert.notEqual(newFig, fig);
  const b = st.listStationenForFigure('berufe', newFig);
  assert.deepEqual(b.map(x => [x.taetigkeit, x.art, x.arbeitgeber, x.von_jahr, x.von_monat, x.bis_jahr, x.status, x.source]),
    [['Schreinerin', 'ausbildung', 'Holz AG', 1996, 8, 1999, 'aktiv', 'autor']]);
  const h = st.listStationenForFigure('hobbys', newFig);
  assert.equal(h.length, 1);
  assert.equal(h[0].status, 'vorschlag');
  assert.equal(h[0].zitat, 'spielt Unihockey');
  assert.ok(h[0].page_id && h[0].page_id !== 96101, 'Beleg auf den neuen Abschnitt umgeschlüsselt');
});


// Werk-Block (db/book-migration-data/werk.js): ein Querschnitt durch die
// Umschlüssel-Arten — Buch (1:1-PK), Abschnitt, Kapitel, Figur aus dem
// Analyse-Block, Kette innerhalb des Blocks (Strang → Akt → Beat → Beat-Figur),
// Share-Link mit neuem Token samt Kommentar-Antwort, Chat-Bild mit
// context_info, BLOB, Quelle mit `data-src` im Text, User-Scope.
test('Werk-Round-Trip: Publikation, Plot, Share, KI-Ergebnis, Chat-Bild, Quelle reisen umgeschlüsselt mit', async () => {
  const { db } = require('../../db/connection');
  const OTHER = 'koautor@test.dev';
  db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(OTHER);
  const src = db.prepare(`INSERT INTO sources (owner_email, csl_type, authors, editors, title, year, citekey, created_at, updated_at)
    VALUES (?, 'book', '[]', '[]', 'Die Quelle', '1999', 'quelle99', ?, ?)`).run(OTHER, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z').lastInsertRowid;
  ctxBoot.dbSeed.setBook({
    books: [{ id: 962, name: 'WerkQuelle' }],
    chapters: [{ id: 9621, book_id: 962, name: 'Kap', position: 0 }],
    pages: [{ id: 96201, book_id: 962, name: 'Seite1', chapter_id: 9621, position: 0 }],
    pageBodies: { 96201: `<p>Wie belegt <span class="cite" data-src="${src}" data-loc="4">(Q, 1999)</span>.</p>` },
  });
  const iso = '2026-05-30T10:00:00.000Z';
  const ins = (sql, ...a) => db.prepare(sql).run(...a).lastInsertRowid;
  const fig = ins('INSERT INTO figures (book_id,fig_id,name,updated_at,user_email) VALUES (?,?,?,?,?)', 962, 'fig-ida', 'Ida', iso, OWNER);
  ins('INSERT INTO source_citations (source_id, page_id, count, first_offset) VALUES (?,?,1,0)', src, 96201);
  ins(`INSERT INTO book_publication (book_id, isbn, description, cover_image, cover_mime, epub_css_style, epub_justify, created_at, updated_at)
       VALUES (?, '978-3-1', 'Klappentext', ?, 'image/png', 'classic', 1, ?, ?)`, 962, Buffer.from([1, 2, 3]), iso, iso);
  const thread = ins('INSERT INTO plot_threads (book_id,user_email,name,figure_id,position) VALUES (?,?,?,?,0)', 962, OWNER, 'A-Strang', fig);
  const act = ins('INSERT INTO plot_acts (book_id,user_email,name,position,thread_id,archiviert,created_at,updated_at) VALUES (?,?,?,0,?,0,?,?)', 962, OWNER, 'Akt 1', thread, iso, iso);
  const beat = ins(`INSERT INTO plot_beats (book_id,act_id,thread_id,user_email,titel,status,verworfen,chapter_id,sort_order,created_at,updated_at)
       VALUES (?,?,?,?,?,'geplant',0,?,0,?,?)`, 962, act, thread, OWNER, 'Begegnung', 9621, iso, iso);
  ins('INSERT INTO plot_beat_figures (beat_id, figure_id) VALUES (?,?)', beat, fig);
  ins("INSERT INTO plot_beat_abgleich (beat_id,book_id,page_id,ergebnis,satz,gewollt,beat_sig,geprueft_at) VALUES (?,?,?,'abweichung','anders',1,'s',?)", beat, 962, 96201, iso);
  ins('INSERT INTO plot_beat_abgleich_stellen (beat_id,page_id,page_sig) VALUES (?,?,?)', beat, 96201, 'sig');
  // Fremdes Plot-Board im selben Buch: reist nicht mit (ein Board pro Bundle).
  ins('INSERT INTO plot_acts (book_id,user_email,name,position,archiviert,created_at,updated_at) VALUES (?,?,?,0,0,?,?)', 962, OTHER, 'Fremder Akt', iso, iso);
  ins("INSERT INTO page_editorial_status (page_id,book_id,status,updated_by,updated_at) VALUES (?,?,'ueberarbeitet',?,?)", 96201, 962, OWNER, iso);
  ins("INSERT INTO chapter_reviews (book_id,chapter_id,reviewed_at,review_json,user_email) VALUES (?,?,?,'{\"note\":5}',?)", 962, 9621, iso, OWNER);
  db.prepare("INSERT INTO share_links (token,kind,book_id,owner_email,view_count,created_at,show_toc) VALUES ('alt-token','book',?,?,7,?,1)").run(962, OWNER, iso);
  const c1 = ins("INSERT INTO share_comments (share_token,reader_name,body,created_at,anchor_bid) VALUES ('alt-token','Lea','Schön',?, 'b1')", iso);
  ins("INSERT INTO share_comments (share_token,body,created_at,parent_id,author_email) VALUES ('alt-token','Danke',?,?,?)", iso, c1, OWNER);
  // Word-Rückläufer: Vorschlag ohne Link, Herkunft review_imports.
  const ri = ins("INSERT INTO review_imports (book_id,created_by,filename,suggestion_count,created_at) VALUES (?,?,'verlag.docx',1,?)", 962, OWNER, iso);
  ins("INSERT INTO share_comments (import_id,reader_name,body,created_at,anchor_bid,anchor_quote,suggestion_text,suggestion_state,suggestion_kind) VALUES (?,'Lektorat','',?,'b1','alt','neu','open','replace')", ri, iso);
  const sess = ins("INSERT INTO chat_sessions (book_id,kind,user_email,created_at,last_message_at) VALUES (?,'book',?,?,?)", 962, OWNER, iso, iso);
  const img = ins("INSERT INTO chat_images (session_id,prompt,mime,size,image,created_at) VALUES (?,'Burg','image/png','1024x1024',?,?)", sess, Buffer.from([9, 9]), iso);
  ins("INSERT INTO chat_messages (session_id,role,content,context_info,created_at) VALUES (?,'assistant','Bild',?,?)", sess, JSON.stringify({ images: [{ image_id: img, prompt: 'Burg' }] }), iso);
  ins('INSERT INTO writing_time (user_email,book_id,date,seconds) VALUES (?,?,?,?)', OWNER, 962, '2026-05-29', 3600);
  ins(`INSERT INTO writing_sprints (user_email,book_id,started_at,ended_at,seconds,planned_seconds,chars_start,chars_end)
       VALUES (?,?,?,?,1500,1500,100,900)`, OWNER, 962, iso, iso);
  ins('INSERT INTO writing_activity (user_email,book_id,date,source,chars_added,chars_removed,saves) VALUES (?,?,?,?,?,?,1)', OWNER, 962, '2026-05-29', 'focus', 700, 50);
  // Einreichung mit Fassung: die Fassung reist nicht mit (verlauf), der Verweis wird NULL.
  const snap = ins(`INSERT INTO book_snapshots (book_id,seq,content_json,created_at) VALUES (?,1,'{}',?)`, 962, iso);
  const subm = ins(`INSERT INTO book_submissions (book_id,recipient,kind,status,materials,sent_on,snapshot_id)
       VALUES (?,'Agentur Nord','agentur','gesendet','["expose"]','2026-05-01',?)`, 962, snap);
  ins("INSERT INTO book_submission_events (submission_id,kind,on_date,note,snapshot_id,created_at) VALUES (?,'nachgefasst','2026-06-01','Mail',?,?)", subm, snap, iso);
  // Ablage: buchweit geteilt — auch die Passage des Koautors reist mit; Herkunft,
  // Beleg und Kapitel-Querverweis im Passage-HTML werden umgeschlüsselt.
  ins(`INSERT INTO book_stash (book_id,page_id,user_email,html,created_at) VALUES (?,?,?,?,?)`, 962, 96201, OWNER,
    `<p>Gestrichen <span class="cite" data-src="${src}" data-loc="9">(Q, 1999)</span>, siehe <span class="xref" data-xref="chapter" data-xref-id="9621">Kap</span>.</p>`, iso);
  // Aktiver Inhalt in einer Passage (fremdes .swbook): fällt beim Import im Sanitizer.
  ins(`INSERT INTO book_stash (book_id,page_id,user_email,html,created_at) VALUES (?,NULL,?,?,?)`, 962, OTHER,
    '<div onclick="alert(1)">Vom Koautor</div><script>alert(2)</script><a href="javascript:alert(3)">x</a>', iso);
  // Passage mit eigener Bildkopie (page_images.stash_id): das Bild reist mit.
  const imgStash = ins('INSERT INTO book_stash (book_id,page_id,user_email,html,created_at) VALUES (?,NULL,?,?,?)', 962, OWNER, '', iso);
  const stashImg = ins("INSERT INTO page_images (stash_id,mime,width,height,size,image) VALUES (?,'image/png',4,3,2,?)", imgStash, Buffer.from([7, 8]));
  db.prepare('UPDATE book_stash SET html = ? WHERE id = ?').run(`<figure><img src="/content/page-image/${stashImg}" alt=""><figcaption>Bild</figcaption></figure>`, imgStash);
  // Welt-Fakt: gepflegter Ersatz mit manuellem Kapitel-Bezug + Unterdrückung, die auf ihn zeigt.
  const wf = ins("INSERT INTO world_facts (book_id,kategorie,subjekt,fakt,user_email,manually_edited,updated_at) VALUES (?,'ort','Turm','Der Turm hat sieben Stockwerke',?,1,?)", 962, OWNER, iso);
  ins('INSERT INTO world_fact_chapters (fact_id,chapter_id,manual) VALUES (?,?,1)', wf, 9621);
  ins('INSERT INTO world_fact_pages (fact_id,page_id) SELECT ?, MIN(page_id) FROM pages WHERE book_id = 962', wf);
  ins("INSERT INTO world_fact_suppressions (book_id,user_email,fact_key,subjekt,fakt,replaced_by) VALUES (?,?,'turm: der turm hat neun stockwerke','Turm','Der Turm hat neun Stockwerke',?)", 962, OWNER, wf);
  // Inhaltsangabe des Abschnitts (Buchwissen, docs/inhaltsangaben.md).
  ins("INSERT INTO page_summaries (page_id,book_id,content_sig,inhalt,model,created_at,updated_at) VALUES (?,?,'sig1','Ida belegt eine These.','m',?,?)", 96201, 962, iso, iso);
  const meta = require('../../lib/semantic-learning/shared').makeMetadata('beat', {
    queryText: 'Begegnung', targetText: 'Seite1', features: { cos: 0.7 },
  });
  ins(`INSERT INTO semantic_feedback
       (user_email,book_id,task,model_key,query_hash,target_hash,label,features_json,created_at,updated_at)
       VALUES (?,?,'beat',?,?,?,1,?,?,?)`,
    OWNER, 962, meta.modelKey, meta.queryHash, meta.targetHash, JSON.stringify(meta.features), iso, iso);

  const buffer = await buildBundleBuffer(962, { analysis: true, chats: true, werk: true }, { scopeEmail: OWNER });
  const job = await runImport(buffer);
  assert.equal(job.status, 'done', job.error || '');
  assert.equal(job.result.extras?.error || null, null, JSON.stringify(job.result.extras));
  assert.equal(job.result.semanticLearningScheduled, 1, 'importierte Labels lösen das Neu-Training aus');
  const nb = job.result.bookId;
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const newPage = one('SELECT page_id FROM pages WHERE book_id = ?', nb).page_id;
  const newChap = one('SELECT chapter_id FROM chapters WHERE book_id = ?', nb).chapter_id;
  const newFig = one("SELECT id FROM figures WHERE book_id = ? AND name = 'Ida'", nb).id;

  const pub = one('SELECT * FROM book_publication WHERE book_id = ?', nb);
  assert.equal(pub.isbn, '978-3-1');
  assert.equal(pub.description, 'Klappentext');
  assert.deepEqual([...pub.cover_image], [1, 2, 3], 'BLOB über base64');

  const acts = db.prepare('SELECT * FROM plot_acts WHERE book_id = ?').all(nb);
  assert.deepEqual(acts.map(a => [a.name, a.user_email]), [['Akt 1', OWNER]], 'nur das eigene Board');
  const b = one('SELECT * FROM plot_beats WHERE book_id = ?', nb);
  assert.equal(b.act_id, acts[0].id);
  assert.equal(b.chapter_id, newChap);
  assert.equal(one('SELECT figure_id FROM plot_threads WHERE id = ?', b.thread_id).figure_id, newFig);
  assert.equal(one('SELECT figure_id FROM plot_beat_figures WHERE beat_id = ?', b.id).figure_id, newFig);
  const abg = one('SELECT * FROM plot_beat_abgleich WHERE beat_id = ?', b.id);
  assert.deepEqual([abg.book_id, abg.page_id, abg.satz, abg.gewollt], [nb, newPage, 'anders', 1]);
  assert.equal(one('SELECT page_id FROM plot_beat_abgleich_stellen WHERE beat_id = ?', b.id).page_id, newPage);

  assert.equal(one('SELECT status FROM page_editorial_status WHERE page_id = ?', newPage).status, 'ueberarbeitet');
  assert.equal(one('SELECT chapter_id FROM chapter_reviews WHERE book_id = ?', nb).chapter_id, newChap);

  const link = one('SELECT * FROM share_links WHERE book_id = ?', nb);
  assert.notEqual(link.token, 'alt-token', 'neues Token');
  assert.equal(link.view_count, 0);
  const comments = db.prepare('SELECT * FROM share_comments WHERE share_token = ? ORDER BY id').all(link.token);
  assert.equal(comments.length, 2);
  assert.equal(comments[1].parent_id, comments[0].id, 'Antwort hängt an der neuen Wurzel');
  const imp = one('SELECT * FROM review_imports WHERE book_id = ?', nb);
  assert.equal(imp.filename, 'verlag.docx');
  const impRows = db.prepare('SELECT * FROM share_comments WHERE import_id = ?').all(imp.id);
  assert.deepEqual(impRows.map(r => [r.share_token, r.suggestion_text, r.suggestion_kind]), [[null, 'neu', 'replace']]);

  const newSess = one('SELECT id FROM chat_sessions WHERE book_id = ?', nb).id;
  const newImg = one('SELECT id FROM chat_images WHERE session_id = ?', newSess).id;
  const ci = JSON.parse(one('SELECT context_info FROM chat_messages WHERE session_id = ?', newSess).context_info);
  assert.equal(ci.images[0].image_id, newImg);

  assert.equal(one('SELECT seconds FROM writing_time WHERE book_id = ?', nb).seconds, 3600);
  const sprint = one('SELECT * FROM writing_sprints WHERE book_id = ?', nb);
  assert.deepEqual([sprint.user_email, sprint.chars_end - sprint.chars_start], [OWNER, 800]);
  const activity = one("SELECT * FROM writing_activity WHERE book_id = ? AND source = 'focus'", nb);
  assert.deepEqual([activity.user_email, activity.chars_added, activity.chars_removed], [OWNER, 700, 50]);
  const sub = one('SELECT * FROM book_submissions WHERE book_id = ?', nb);
  assert.deepEqual([sub.recipient, sub.materials, sub.sent_on, sub.snapshot_id], ['Agentur Nord', '["expose"]', '2026-05-01', null]);
  const step = one('SELECT * FROM book_submission_events WHERE submission_id = ?', sub.id);
  assert.deepEqual([step.kind, step.on_date, step.note, step.snapshot_id], ['nachgefasst', '2026-06-01', 'Mail', null], 'Verlauf reist mit');
  const stashRows = db.prepare('SELECT page_id, user_email, html FROM book_stash WHERE book_id = ? ORDER BY id').all(nb);
  assert.equal(stashRows.length, 3, 'Ablage reist für alle Mitautoren, nicht nur für den Exportierenden');
  assert.deepEqual(stashRows.map(r => [r.page_id, r.user_email]), [[newPage, OWNER], [null, OWNER], [null, OWNER]]);
  const newStashImg = Number(/page-image\/(\d+)/.exec(stashRows[2].html)[1]);
  assert.notEqual(newStashImg, stashImg);
  const imgRow = one('SELECT i.image, i.width, i.page_id, s.book_id FROM page_images i JOIN book_stash s ON s.id = i.stash_id WHERE i.id = ?', newStashImg);
  assert.deepEqual([[...imgRow.image], imgRow.width, imgRow.page_id, imgRow.book_id], [[7, 8], 4, null, nb], 'Bild der Passage reist mit');
  assert.match(stashRows[1].html, /Vom Koautor/);
  assert.doesNotMatch(stashRows[1].html, /<script|onclick|javascript:/i, 'Ablage-Passage läuft durch cleanPageHtml');

  const newWf = one("SELECT id FROM world_facts WHERE book_id = ? AND subjekt = 'Turm'", nb).id;
  assert.deepEqual(one('SELECT chapter_id, manual FROM world_fact_chapters WHERE fact_id = ?', newWf), { chapter_id: newChap, manual: 1 });
  assert.equal(one('SELECT p.book_id FROM world_fact_pages wfp JOIN pages p ON p.page_id = wfp.page_id WHERE wfp.fact_id = ?', newWf)?.book_id, nb, 'Beleg am Abschnitt der Kopie');
  const sup = one('SELECT fact_key, replaced_by FROM world_fact_suppressions WHERE book_id = ?', nb);
  assert.equal(sup.replaced_by, newWf, 'Unterdrückung zeigt auf den neuen Ersatz-Fakt');
  assert.deepEqual(one('SELECT book_id, content_sig, inhalt FROM page_summaries WHERE page_id = ?', newPage),
    { book_id: nb, content_sig: 'sig1', inhalt: 'Ida belegt eine These.' });
  const learned = one('SELECT user_email, query_hash, target_hash, label FROM semantic_feedback WHERE book_id = ?', nb);
  assert.ok(learned, `semantic_feedback fehlt: ${JSON.stringify(job.result.extras)}`);
  assert.deepEqual(learned, { user_email: OWNER, query_hash: meta.queryHash, target_hash: meta.targetHash, label: 1 });

  // Quelle: in der Bibliothek des Importierenden angelegt, Text zeigt auf sie.
  const mine = one("SELECT id FROM sources WHERE owner_email = ? AND title = 'Die Quelle'", OWNER);
  assert.ok(mine && mine.id !== src);
  const html = (await contentStore.loadPage(newPage, reqCtx)).html;
  assert.match(html, new RegExp(`data-src="${mine.id}"`));
  assert.match(stashRows[0].html, new RegExp(`data-src="${mine.id}"`), 'Beleg in der Ablage zeigt auf die neue Quelle');
  assert.match(stashRows[0].html, new RegExp(`data-xref-id="${newChap}"`), 'Querverweis in der Ablage zeigt aufs neue Kapitel');
  // Zweiter Import: Quelle wird wiederverwendet, Feedback bleibt in allen drei
  // Büchern unabhängig erhalten statt auf das neueste Buch verschoben zu werden.
  const secondJob = await runImport(buffer);
  const nb2 = secondJob.result.bookId;
  assert.equal(one("SELECT COUNT(*) AS n FROM sources WHERE owner_email = ? AND title = 'Die Quelle'", OWNER).n, 1);
  for (const bookId of [962, nb, nb2]) {
    assert.equal(one('SELECT label FROM semantic_feedback WHERE book_id = ? AND query_hash = ? AND target_hash = ?', bookId, meta.queryHash, meta.targetHash).label, 1);
  }
  assert.equal(one('SELECT COUNT(*) AS n FROM semantic_feedback WHERE query_hash = ? AND target_hash = ?', meta.queryHash, meta.targetHash).n, 3);
});

test('Blog-Daten-Round-Trip: Beitragsbild (nicht im Text) reist mit und zeigt auf das neue Bild', async () => {
  const { db } = require('../../db/connection');
  ctxBoot.dbSeed.setBook({
    books: [{ id: 971, name: 'BlogQuelle' }],
    pages: [{ id: 97101, book_id: 971, name: 'Beitrag', position: 0 }],
    pageBodies: { 97101: '<p>Text ohne Bild</p>' },
  });
  const { insertPageImage } = require('../../db/page-images');
  const img = insertPageImage({ pageId: 97101, mime: 'image/png', width: 2, height: 2, image: Buffer.from([7, 7, 7]) });
  require('../../db/blog-meta').setBlogMeta(97101, 971, { featuredImageId: img, featuredImageAlt: 'Alt', tags: ['Agil'] }, OWNER);

  const buffer = await buildBundleBuffer(971, { werk: true }, { scopeEmail: OWNER, withImages: true });
  const job = await runImport(buffer);
  assert.equal(job.status, 'done', job.error || '');
  const nb = job.result.bookId;
  const newPage = db.prepare('SELECT page_id FROM pages WHERE book_id = ?').get(nb).page_id;
  const meta = require('../../db/blog-meta').getBlogMeta(newPage);
  assert.ok(meta, 'Blog-Daten reisen mit');
  assert.deepEqual(meta.tags, ['Agil']);
  assert.ok(meta.featuredImageId && meta.featuredImageId !== img, 'Beitragsbild umgeschlüsselt');
  const row = db.prepare('SELECT page_id, image FROM page_images WHERE id = ?').get(meta.featuredImageId);
  assert.equal(row.page_id, newPage);
  assert.deepEqual([...row.image], [7, 7, 7]);
});

test('Ablage-Import: ein beschädigtes Bild zeigt danach auf keines, nie auf eine fremde ID', () => {
  const { db } = require('../../db/schema');
  const { markStashImageRefs, restoreWerk } = require('../../db/book-migration-data/werk');
  const iso = new Date().toISOString();
  db.prepare('INSERT INTO books (book_id,name,owner_email,created_at,updated_at) VALUES (964,?,?,?,?)').run('Ziel', OWNER, iso, iso);
  const stashImages = [{ id: 41, stash_id: 5, mime: 'image/png', image: { __b64: 'Bwg=' } }, { id: 42, stash_id: 5, mime: 'image/png', image: null }];
  const html = markStashImageRefs('<img src="/content/page-image/41"><img src="/content/page-image/42">', stashImages);
  restoreWerk(964, { stashImages, tables: { book_stash: [{ id: 5, book_id: 1, html, created_at: iso }] } },
    { email: OWNER, pageOf: () => null, chapterOf: () => null });
  const row = db.prepare('SELECT id, html FROM book_stash WHERE book_id = 964').get();
  const own = db.prepare('SELECT id FROM page_images WHERE stash_id = ?').get(row.id).id;
  assert.equal(row.html, `<img src="/content/page-image/${own}"><img src="/content/page-image/0">`);
});

test('Import: ein nicht mitgereistes Bild zeigt danach auf keines, nie auf eine fremde ID', async () => {
  const { insertPageImage, getPageImage } = require('../../db/page-images');
  const { db } = require('../../db/schema');
  const iso = new Date().toISOString();
  for (const [id, name] of [[965, 'Quelle'], [966, 'Fremd']]) {
    db.prepare('INSERT INTO books (book_id,name,owner_email,created_at,updated_at) VALUES (?,?,?,?,?)').run(id, name, OWNER, iso, iso);
  }
  const page = await contentStore.createPage({ book_id: 965, name: 'A', html: '<p>x</p>' }, reqCtx);
  const nur = await contentStore.createPage({ book_id: 965, name: 'B', html: '<p>x</p>' }, reqCtx);
  const other = await contentStore.createPage({ book_id: 966, name: 'C', html: '<p>x</p>' }, reqCtx);
  const own = Number(insertPageImage({ pageId: page.id, mime: 'image/png', image: Buffer.from([1]) }));
  const foreign = Number(insertPageImage({ pageId: other.id, mime: 'image/png', image: Buffer.from([2]) }));
  const fig = (id) => `<figure><img src="/content/page-image/${id}" alt=""></figure>`;
  await contentStore.savePage(page.id, { html: fig(own) + fig(foreign) }, reqCtx);
  await contentStore.savePage(nur.id, { html: fig(foreign) }, reqCtx);
  db.prepare('INSERT INTO book_stash (book_id,user_email,html,created_at) VALUES (965,?,?,?)').run(OWNER, fig(foreign), iso);

  const job = await runImport(await buildBundleBuffer(965, { werk: true }, { scopeEmail: OWNER, withImages: true }));
  assert.equal(job.status, 'done', job.error || '');
  const nb = job.result.bookId;
  const ids = (html) => [...html.matchAll(/page-image\/(\d+)/g)].map((m) => Number(m[1]));
  const html = (name) => db.prepare('SELECT body_html FROM pages WHERE book_id = ? AND page_name = ?').get(nb, name).body_html;
  const [neu, weg] = ids(html('A'));
  assert.equal(getPageImage(neu).book_id, nb, 'eigenes Bild reist mit');
  assert.equal(weg, 0);
  assert.deepEqual(ids(html('B')), [0], 'auch im Abschnitt ohne ein einziges mitgereistes Bild');
  const revs = db.prepare('SELECT body_html FROM page_revisions WHERE book_id = ?').all(nb);
  assert.ok(revs.length, 'Revisionen vorhanden');
  for (const r of revs) {
    for (const id of ids(r.body_html)) assert.ok(id === 0 || id === neu, `Revision zeigt auf fremde ID ${id}`);
  }
  assert.deepEqual(ids(db.prepare('SELECT html FROM book_stash WHERE book_id = ?').get(nb).html), [0], 'Ablage');
});

test('Import: bekommt ein Bild zufällig seine alte ID wieder, bleibt es im Text', async () => {
  const { insertPageImage } = require('../../db/page-images');
  const { materializeOps } = require('../../lib/bundle-apply');
  const { db } = require('../../db/schema');
  const iso = new Date().toISOString();
  db.prepare('INSERT INTO books (book_id,name,owner_email,created_at,updated_at) VALUES (967,?,?,?,?)').run('Umzug', OWNER, iso, iso);
  // Die nächste vergebene ID: das ist beim Umzug auf eine frische Instanz der Normalfall.
  const probe = await contentStore.createPage({ book_id: 967, name: 'P', html: '<p>x</p>' }, reqCtx);
  const next = Number(insertPageImage({ pageId: probe.id, mime: 'image/png', image: Buffer.from([1]) })) + 1;
  const op = { op: 'page', srcId: null, parentTempId: null, name: 'Mit Bild', html: `<figure><img src="/content/page-image/${next}" alt=""></figure>`, images: [{ oldId: next, mime: 'image/png', width: 1, height: 1, b64: 'Bwg=' }] };
  const r = await materializeOps(967, [op], reqCtx, { dropMissingImages: true });
  assert.equal(r.failed, 0);
  const row = db.prepare("SELECT p.body_html, i.id FROM pages p JOIN page_images i ON i.page_id = p.page_id WHERE p.book_id = 967 AND p.page_name = 'Mit Bild'").get();
  assert.equal(Number(row.id), next, 'Voraussetzung: gleiche ID');
  assert.match(row.body_html, new RegExp(`/content/page-image/${next}"`));
});

test('Analyse-Block nimmt den «Stand» der Karten mit', async () => {
  ctxBoot.dbSeed.setBook({
    books: [{ id: 957, name: 'Stand' }],
    pages: [{ id: 95701, book_id: 957, name: 'S', chapter_id: null, position: 0 }],
    pageBodies: { 95701: '<p>x</p>' },
  });
  const db = _seedZweiAnalysen(957);
  const ins = db.prepare('INSERT INTO analysis_stand (book_id, user_email, bereich, analysed_at, model, delta) VALUES (957, ?, ?, ?, ?, ?)');
  ins.run(OWNER, 'figuren', '2026-05-01T00:00:00.000Z', 'modell-a', 1);
  ins.run(MITARBEIT, 'orte', '2026-05-02T00:00:00.000Z', 'modell-b', 0);
  const { collectExtras, restoreExtras } = require('../../db/book-migration-data');
  const extras = JSON.parse(JSON.stringify(collectExtras(957, { analysis: true }, OWNER)));
  ctxBoot.dbSeed.setBook({ books: [{ id: 958, name: 'Ziel' }], pages: [], pageBodies: {} });
  extras.analysis.analysisStand.push({ bereich: 'unbekannt', analysed_at: 'x' });
  restoreExtras(958, extras, {}, OWNER);
  assert.deepEqual(require('../../db/analysis-stand').loadAnalysisStand(958, OWNER),
    { figuren: { at: '2026-05-01T00:00:00.000Z', model: 'modell-a', delta: true } });
});
