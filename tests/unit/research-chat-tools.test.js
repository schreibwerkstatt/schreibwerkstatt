'use strict';
// Tests für routes/jobs/research-chat-tools.js:
//  - propose_research_item: Validierung (URL-Schema, Pflichtfelder, Cap) + Sammeln in ctx.proposals
//  - list_research_items / read_research_item: lesen vorhandenes Material
//  - list_book_entities: liefert Kontext-Kategorien
//
// Persistiert NICHTS automatisch — propose_research_item füllt nur ctx.proposals.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');

const { useTmpDb } = require('./_helpers/tmp-db');
const tmpDb = useTmpDb('rct');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';

require('../../db/migrations');
const { db } = require('../../db/schema');
const { executeResearchTool } = require('../../routes/jobs/research-chat-tools');

const USER = 'tester@example.com';
const BOOK_ID = 70001;
const NOW = '2026-01-01T00:00:00.000Z';

// Seed: Buch + ein Recherche-Item.
db.prepare("INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, 'Testbuch', ?, ?)").run(BOOK_ID, NOW, NOW);
const itemRes = db.prepare(
  `INSERT INTO research_items (book_id, user_email, kind, title, body, source, created_at, updated_at)
   VALUES (?, ?, 'note', 'Bronzezeit', 'Notiz über Bronzezeit-Grabungen', 'Wikipedia', ?, ?)`
).run(BOOK_ID, USER, NOW, NOW);
const ITEM_ID = itemRes.lastInsertRowid;
db.prepare(
  `INSERT INTO research_item_urls (item_id, url, label, position, created_at) VALUES (?, ?, ?, 0, ?)`
).run(ITEM_ID, 'https://de.wikipedia.org/wiki/Bronzezeit', 'Bronzezeit – Wikipedia', NOW);

const mkCtx = () => ({ bookId: BOOK_ID, userEmail: USER, proposals: [], logger: { warn() {}, info() {} } });

test('list_research_items liefert vorhandene Einträge', async () => {
  const out = await executeResearchTool('list_research_items', {}, mkCtx());
  assert.ok(Array.isArray(out.items));
  assert.equal(out.items.length, 1);
  assert.equal(out.items[0].title, 'Bronzezeit');
  assert.equal(out.items[0].kind, 'note');
});

test('read_research_item liefert Volltext inkl. URLs', async () => {
  const out = await executeResearchTool('read_research_item', { id: ITEM_ID }, mkCtx());
  assert.equal(out.id, ITEM_ID);
  assert.match(out.body, /Bronzezeit-Grabungen/);
  assert.equal(out.source, 'Wikipedia');
  assert.ok(Array.isArray(out.urls));
  assert.equal(out.urls.length, 1);
  assert.equal(out.urls[0].url, 'https://de.wikipedia.org/wiki/Bronzezeit');
  assert.equal(out.urls[0].label, 'Bronzezeit – Wikipedia');
});

test('read_research_item: unbekannte id → error', async () => {
  const out = await executeResearchTool('read_research_item', { id: 999999 }, mkCtx());
  assert.ok(out.error);
});

test('list_book_entities liefert Kontext-Kategorien', async () => {
  const out = await executeResearchTool('list_book_entities', {}, mkCtx());
  for (const k of ['figuren', 'schauplaetze', 'szenen', 'plot_abschnitte', 'handlungsstraenge']) {
    assert.ok(Array.isArray(out[k]), `${k} sollte ein Array sein`);
  }
});

test('propose_research_item: gültige Notiz wird in ctx.proposals gesammelt (NICHT persistiert)', async () => {
  const ctx = mkCtx();
  const before = db.prepare('SELECT COUNT(*) AS n FROM research_items WHERE book_id = ?').get(BOOK_ID).n;
  const out = await executeResearchTool('propose_research_item',
    { kind: 'fact', title: 'Fundstück', body: 'Ein Fakt', source: 'https://example.org' }, ctx);
  assert.equal(out.ok, true);
  assert.equal(ctx.proposals.length, 1);
  assert.equal(ctx.proposals[0].kind, 'fact');
  // Kein DB-Insert — der User bestätigt erst im Frontend.
  const after = db.prepare('SELECT COUNT(*) AS n FROM research_items WHERE book_id = ?').get(BOOK_ID).n;
  assert.equal(after, before);
});

test('propose_research_item: mehrere URLs (mit Label) werden gesammelt', async () => {
  const ctx = mkCtx();
  const out = await executeResearchTool('propose_research_item', {
    kind: 'link', title: 'Mehrere Quellen',
    urls: [
      { url: 'https://example.org/a', label: 'A' },
      { url: 'https://example.org/b' },
      'https://example.org/a', // Duplikat → verworfen
    ],
  }, ctx);
  assert.equal(out.ok, true);
  assert.equal(ctx.proposals.length, 1);
  assert.equal(ctx.proposals[0].urls.length, 2);
  assert.equal(ctx.proposals[0].urls[0].url, 'https://example.org/a');
  assert.equal(ctx.proposals[0].urls[0].label, 'A');
  assert.equal(ctx.proposals[0].urls[1].label, '');
});

test('propose_research_item: nicht-http(s)-URL ohne gültige URL wird abgelehnt', async () => {
  const ctx = mkCtx();
  const out = await executeResearchTool('propose_research_item',
    { kind: 'link', title: 'Böse', urls: [{ url: 'javascript:alert(1)' }] }, ctx);
  assert.equal(out.ok, false);
  assert.equal(ctx.proposals.length, 0);
});

test('propose_research_item: leerer Vorschlag wird abgelehnt', async () => {
  const ctx = mkCtx();
  const out = await executeResearchTool('propose_research_item', { kind: 'note' }, ctx);
  assert.equal(out.ok, false);
  assert.equal(ctx.proposals.length, 0);
});

test('unbekanntes Werkzeug wirft', async () => {
  await assert.rejects(() => executeResearchTool('nope', {}, mkCtx()), /Unbekanntes Werkzeug/);
});

// ── Abgleich mit dem Archiv (Dubletten) ─────────────────────────────────────

test('propose_research_item: URL schon im Archiv → exists_item_id + already_in_archive', async () => {
  const ctx = mkCtx();
  const out = await executeResearchTool('propose_research_item', {
    kind: 'link', title: 'Bronzezeit nochmal',
    urls: [{ url: 'https://de.wikipedia.org/wiki/Bronzezeit/' }],
  }, ctx);
  assert.equal(out.ok, true);
  assert.equal(out.already_in_archive.id, ITEM_ID);
  assert.equal(out.already_in_archive.match, 'url');
  assert.equal(ctx.proposals[0].exists_item_id, ITEM_ID);
  assert.equal(ctx.proposals[0].exists_match, 'url');
});

test('propose_research_item: neuer Fund → kein exists_item_id', async () => {
  const ctx = mkCtx();
  const out = await executeResearchTool('propose_research_item', {
    kind: 'fact', title: 'Eisenverhüttung im Jura', body: 'Rennöfen ab 600 v. Chr.',
  }, ctx);
  assert.equal(out.ok, true);
  assert.equal(out.already_in_archive, undefined);
  assert.equal(ctx.proposals[0].exists_item_id, undefined);
});

// ── lookup_literature (Register-Suche) ──────────────────────────────────────
// Kein Netz: globalThis.fetch wird pro Test ersetzt. Geprueft wird die Form fuers
// Modell, das Merken der Treffer als zulaessige Belege und dass ein
// ausgefallenes Register als Ausfall gemeldet wird statt als „nichts gefunden".
test('lookup_literature: Crossref-Treffer mit doi.org-URL, OpenLibrary-Ausfall gemeldet, Treffer gemerkt', async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).startsWith('https://api.crossref.org/works?')) {
      return new Response(JSON.stringify({ message: { items: [{
        DOI: '10.1000/xyz', type: 'journal-article', title: ['Bronze Age Mining'],
        author: [{ given: 'Ada', family: 'Muster' }], issued: { 'date-parts': [[2019]] },
        'container-title': ['Journal of Archaeology'],
      }] } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('down', { status: 503 });
  };
  try {
    const ctx = mkCtx();
    const out = await executeResearchTool('lookup_literature', { q: 'bronze age mining' }, ctx);
    assert.equal(out.count, 1);
    assert.deepEqual(out.treffer[0], {
      titel: 'Bronze Age Mining', autoren: 'Ada Muster', jahr: '2019', typ: 'article',
      in: 'Journal of Archaeology', doi: '10.1000/xyz', url: 'https://doi.org/10.1000/xyz', register: 'crossref',
    });
    assert.deepEqual(out.register_ausgefallen, ['openlibrary']);
    assert.deepEqual(ctx.literatureHits, [{ url: 'https://doi.org/10.1000/xyz', title: 'Bronze Age Mining' }]);
  } finally {
    globalThis.fetch = orig;
  }
});

test('lookup_literature: ohne q/doi/isbn → Fehler, kein Request', async () => {
  const orig = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; return new Response('{}'); };
  try {
    const out = await executeResearchTool('lookup_literature', {}, mkCtx());
    assert.ok(out.error);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = orig;
  }
});

test('propose_research_item: Fehler tragen errorKey', async () => {
  const ctx = mkCtx();
  assert.equal((await executeResearchTool('propose_research_item', { kind: 'note' }, ctx)).errorKey, 'chat.toolError.proposalEmpty');
  const bad = await executeResearchTool('propose_research_item', { kind: 'link', title: 'X', urls: [{ url: 'javascript:alert(1)' }] }, ctx);
  assert.equal(bad.errorKey, 'chat.toolError.invalidParam');
  assert.deepEqual(bad.errorParams, { param: 'urls' });
  const full = mkCtx();
  for (let i = 0; i < 12; i++) await executeResearchTool('propose_research_item', { kind: 'note', title: `Fund ${i}` }, full);
  const cap = await executeResearchTool('propose_research_item', { kind: 'note', title: 'Fund 99' }, full);
  assert.equal(cap.errorKey, 'chat.toolError.proposalCap');
  assert.deepEqual(cap.errorParams, { max: 12 });
});

// Dublette innerhalb EINER Antwort (der Abgleich mit dem Archiv steht oben).
for (const [label, first, second] of [
  ['Titel (Gross-/Kleinschreibung, Leerraum)',
    { kind: 'note', title: 'Schmiedetechnik', body: 'a' },
    { kind: 'note', title: ' schmiedetechnik ', body: 'b' }],
  ['URL (normalisiert), anderer Titel',
    { kind: 'link', title: 'Eins', urls: [{ url: 'https://www.ex.org/artikel?utm_source=x' }] },
    { kind: 'fact', title: 'Ganz anderer Titel', urls: [{ url: 'http://ex.org/artikel/' }] }],
]) {
  test(`propose_research_item: dieselbe ${label} zweimal in einer Antwort → zweiter abgelehnt`, async () => {
    const ctx = mkCtx();
    assert.equal((await executeResearchTool('propose_research_item', first, ctx)).ok, true);
    const b = await executeResearchTool('propose_research_item', second, ctx);
    assert.equal(b.ok, false);
    assert.equal(b.errorKey, 'chat.toolError.proposalDuplicate');
    assert.equal(ctx.proposals.length, 1);
  });
}

test('mergeProposal: edits.urls nur als Teilmenge der eigenen URLs, nie neue', () => {
  const { mergeProposal } = require('../../routes/research-chat-proposals');
  const p = { kind: 'link', title: 'T', urls: [{ url: 'https://a.example/x', label: 'A', verified: true }, { url: 'https://b.example/y', label: 'B', verified: false }] };
  assert.deepEqual(mergeProposal(p, {}).urls.map(u => u.url), ['https://a.example/x', 'https://b.example/y'], 'ohne edits.urls: alle');
  assert.deepEqual(mergeProposal(p, { urls: ['https://a.example/x'] }).urls, [{ url: 'https://a.example/x', label: 'A' }], 'Label bleibt, verified fällt weg');
  assert.deepEqual(mergeProposal(p, { urls: [{ url: 'http://www.b.example/y/' }] }).urls.map(u => u.url), ['https://b.example/y'], 'normalisiert verglichen, gespeicherter String');
  assert.deepEqual(mergeProposal(p, { urls: ['https://evil.example/leak', 'https://a.example/x'] }).urls.map(u => u.url), ['https://a.example/x'], 'neue URL ignoriert');
  assert.deepEqual(mergeProposal(p, { urls: [] }).urls, [], 'alle weggelassen');
});

test('lookup_literature: Job-Signal geht an die Register, Abbruch wird weitergeworfen', async () => {
  const orig = globalThis.fetch;
  const ctrl = new AbortController();
  const signals = [];
  globalThis.fetch = async (_url, opts) => {
    signals.push(opts?.signal);
    ctrl.abort();
    throw Object.assign(new Error('aborted'), { name: 'AbortError' });
  };
  try {
    const ctx = { ...mkCtx(), jobSignal: ctrl.signal };
    await assert.rejects(executeResearchTool('lookup_literature', { q: 'bronze' }, ctx), (e) => e.name === 'AbortError');
    await assert.rejects(executeResearchTool('lookup_literature', { doi: '10.1000/xyz' }, ctx), (e) => e.name === 'AbortError');
    assert.ok(signals.length >= 2 && signals.every(Boolean), 'jeder Register-Request trägt ein Signal');
  } finally {
    globalThis.fetch = orig;
  }
});

// ── propose_idee (geteiltes Werkzeug mit dem Buch-Chat) ─────────────────────
// Prod 2.11.: «kannst du eine idee erstellen?» ohne Kontext-Chip → der Chat legte
// eine Recherche-Notiz an, die Idee entstand von Hand ohne Abschnitt.
db.prepare("INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (7101, ?, 'Der Vater', 1, ?)").run(BOOK_ID, NOW);
db.prepare("INSERT INTO pages (page_id, book_id, chapter_id, page_name, position, updated_at, body_html) VALUES (710101, ?, 7101, 'Lehrbeginn', 1, ?, '<p>Stefan beginnt die Lehre als Polymechaniker.</p>')").run(BOOK_ID, NOW);
db.prepare("INSERT INTO pages (page_id, book_id, chapter_id, page_name, position, updated_at, body_html) VALUES (710102, ?, 7101, 'Abschluss', 2, ?, '<p>x</p>')").run(BOOK_ID, NOW);
db.prepare("INSERT INTO books (book_id, name, created_at, updated_at) VALUES (70002, 'Fremdbuch', ?, ?)").run(NOW, NOW);
db.prepare("INSERT INTO pages (page_id, book_id, page_name, position, updated_at, body_html) VALUES (720101, 70002, 'Fremd', 1, ?, '<p>y</p>')").run(NOW);

test('propose_idee: sammelt in ctx.ideenProposals (nicht bei den Fundstücken), Anker am Abschnitt', async () => {
  const ctx = { ...mkCtx(), ideenProposals: [] };
  const out = await executeResearchTool('propose_idee', { content: '«Polymechaniker» gibt es erst seit 1997 — Berufsbezeichnung anpassen', page_id: 710101, begruendung: 'Fund' }, ctx);
  assert.equal(out.ok, true);
  assert.equal(ctx.proposals.length, 0, 'Fundstück-Indizes bleiben unberührt');
  assert.equal(ctx.ideenProposals.length, 1);
  const p = ctx.ideenProposals[0];
  assert.equal(p.type, 'idee_create');
  assert.deepEqual(p.fields, { content: '«Polymechaniker» gibt es erst seit 1997 — Berufsbezeichnung anpassen', page_id: 710101 });
  assert.equal(p.labels.anchor, 'Lehrbeginn');
  assert.equal(p.begruendung, 'Fund');
});

test('propose_idee: Kapitel und Buch als Ort, fremder Abschnitt abgelehnt, doppelt nur einmal', async () => {
  const ctx = { ...mkCtx(), ideenProposals: [] };
  assert.equal((await executeResearchTool('propose_idee', { content: 'Kapitelweit prüfen', chapter_id: 7101 }, ctx)).ok, true);
  assert.deepEqual(ctx.ideenProposals[0].fields, { content: 'Kapitelweit prüfen', chapter_id: 7101 });
  assert.equal((await executeResearchTool('propose_idee', { content: 'Am Buch' }, ctx)).ok, true);
  assert.deepEqual(ctx.ideenProposals[1].fields, { content: 'Am Buch' });
  const fremd = await executeResearchTool('propose_idee', { content: 'x', page_id: 720101 }, ctx);
  assert.ok(fremd.error);
  assert.match(fremd.errorKey, /^chat\.toolError\.proposal/);
  await executeResearchTool('propose_idee', { content: 'Am Buch' }, ctx);
  assert.equal(ctx.ideenProposals.length, 2);
});

test('mergeIdeenProposals: Werkzeug-Ideen zuerst, dieselbe Idee am selben Ort einmal', () => {
  const { mergeIdeenProposals } = require('../../routes/jobs/research-chat-helpers');
  const a = { type: 'idee_create', fields: { content: 'Datum prüfen', page_id: 710101 } };
  const b = { type: 'idee_create', fields: { content: 'datum prüfen ', page_id: 710101 } };
  const c = { type: 'idee_create', fields: { content: 'Datum prüfen', chapter_id: 7101 } };
  assert.deepEqual(mergeIdeenProposals([a], [b, c]), [a, c]);
  assert.deepEqual(mergeIdeenProposals(undefined, [c]), [c]);
  assert.deepEqual(mergeIdeenProposals([a], []), [a]);
});

test('System-Prompt: mit propose_idee Ideen auch ohne Schreibkontext, nie als Recherche-Eintrag', async () => {
  const P = await import('../../public/js/prompts/recherche.js');
  const base = ['web_search', 'propose_research_item', 'final_answer'];
  const mit = P.buildResearchChatAgentSystemPrompt('B', null, 6, [], [], {}, { toolNames: [...base, 'propose_idee', 'search_passages'] });
  assert.match(mit, /halte sie mit `propose_idee` fest[^\n]*Ruf es auf mit der `page_id` des Abschnitts, den du mit `search_passages` gefunden hast/);
  assert.match(mit, /lege sie nie mit `propose_research_item` an/);
  assert.doesNotMatch(mit, /Ohne SCHREIBKONTEXT keine Ideen/);
  const ohneSuche = P.buildResearchChatAgentSystemPrompt('B', null, 6, [], [], {}, { toolNames: [...base, 'propose_idee'] });
  assert.doesNotMatch(ohneSuche, /search_passages/);
  const ohne = P.buildResearchChatAgentSystemPrompt('B', null, 6, [], [], {}, { toolNames: base });
  assert.match(ohne, /Ohne SCHREIBKONTEXT keine Ideen/);
  assert.doesNotMatch(ohne, /propose_idee/);
});

// ── Verknüpfungen im Vorschlag (db/research-link-resolve.js) ─────────────────
db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(USER);
const fig = (figId, name, kurz = null) => db.prepare(
  'INSERT INTO figures (book_id, fig_id, name, kurzname, user_email, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
).run(BOOK_ID, figId, name, kurz, USER, NOW).lastInsertRowid;
const ort = (locId, name) => db.prepare(
  'INSERT INTO locations (book_id, loc_id, name, user_email, updated_at) VALUES (?, ?, ?, ?, ?)'
).run(BOOK_ID, locId, name, USER, NOW).lastInsertRowid;
const STEFAN = fig('fig_1', 'Stefan');
fig('fig_2', 'Anna Meier', 'Anna');
fig('fig_3', 'Anna Huber', 'Anna');
const OLTEN = ort('loc_1', 'Olten');
const keys = (p) => (p.links || []).map(l => `${l.target_kind}:${l.target_id}`);

test('propose_research_item: Schlagwort mit Figuren-/Ortsnamen wird zur Verknüpfung', async () => {
  const ctx = mkCtx();
  await executeResearchTool('propose_research_item', { kind: 'note', title: 'Polizeirapport', body: 'x', tags: ['Polizeirapport', 'stefan', 'Olten', '2005'] }, ctx);
  const p = ctx.proposals[0];
  assert.deepEqual(keys(p), [`figure:${STEFAN}`, `location:${OLTEN}`]);
  assert.deepEqual(p.tags, ['Polizeirapport', '2005']);
  assert.equal(p.links[0].ref_id, 'fig_1');
});

test('propose_research_item: links über Kennung und Name, ohne Doppel; Unbekanntes wird gemeldet', async () => {
  const ctx = mkCtx();
  const out = await executeResearchTool('propose_research_item', {
    title: 'Mit Links', body: 'x', tags: ['Stefan'],
    links: [{ art: 'figur', id: 'fig_1' }, { art: 'ort', name: 'Olten' }, { art: 'figur', name: 'Niemand' }, { art: 'szene', id: '999' }, { art: '__proto__', id: '1' }],
  }, ctx);
  assert.deepEqual(keys(ctx.proposals[0]), [`figure:${STEFAN}`, `location:${OLTEN}`]);
  assert.deepEqual(ctx.proposals[0].tags, []);
  assert.equal(out.nicht_verknuepft.length, 3);
});

test('propose_research_item: mehrdeutiger Name und fremdes Kapitel werden nicht verknüpft', async () => {
  db.prepare("INSERT INTO books (book_id, name, created_at, updated_at) VALUES (70009, 'Fremd', ?, ?)").run(NOW, NOW);
  db.prepare("INSERT INTO chapters (chapter_id, book_id, chapter_name, updated_at) VALUES (70900, 70009, 'Fremd', ?)").run(NOW);
  db.prepare("INSERT INTO chapters (chapter_id, book_id, chapter_name, updated_at) VALUES (70901, ?, 'Tat', ?)").run(BOOK_ID, NOW);
  const ctx = mkCtx();
  await executeResearchTool('propose_research_item', {
    title: 'Mehrdeutig', body: 'x', tags: ['Anna', 'Tat'], links: [{ art: 'kapitel', id: 70900 }, { art: 'kapitel', id: '70901' }],
  }, ctx);
  assert.deepEqual(keys(ctx.proposals[0]), ['chapter:70901']);
  assert.deepEqual(ctx.proposals[0].tags, ['Anna', 'Tat'], 'ein Kapitelname bleibt Schlagwort');
});

test('propose_research_item mit item_id: nur links ist eine gültige Änderung; vorhandene fällt weg', async () => {
  const ctx = { ...mkCtx(), changeProposals: [] };
  const out = await executeResearchTool('propose_research_item', { item_id: ITEM_ID, links: [{ art: 'figur', name: 'Stefan' }] }, ctx);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.deepEqual(keys(ctx.changeProposals[0]), [`figure:${STEFAN}`]);
  db.prepare("INSERT INTO research_item_links (item_id, target_kind, figure_id, created_at) VALUES (?, 'figure', ?, ?)").run(ITEM_ID, STEFAN, NOW);
  const again = await executeResearchTool('propose_research_item', { item_id: ITEM_ID, links: [{ art: 'figur', name: 'Stefan' }] }, { ...mkCtx(), changeProposals: [] });
  assert.equal(again.ok, false);
  const miss = await executeResearchTool('propose_research_item', { item_id: ITEM_ID, links: [{ art: 'figur', name: 'Niemand' }] }, { ...mkCtx(), changeProposals: [] });
  assert.match(miss.error, /Niemand/);
});
