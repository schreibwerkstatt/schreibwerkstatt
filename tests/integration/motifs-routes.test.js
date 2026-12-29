'use strict';
// Integration: Routen der Motiv-Werkstatt (routes/motifs.js) über HTTP.
//
// Festgehalten wird, was die reinen Unit-Tests nicht sehen:
//   * Rollen der Lesungen: wer einen Lauf starten bzw. den Graph lesen darf,
//     darf auch das Detail dahinter öffnen (Lauf-Detail, Fundstellen).
//   * PUT /:id/links schreibt alle Brücken in einer Transaktion.
//   * /figure-usage nennt unter dem Score-Floor dieselben Zahlen wie der Graph und
//     verschweigt die Belegzahl, solange nie gescannt wurde.
//   * /consistency liest den ganzen Kapitelbaum: ein Soll auf dem Oberkapitel deckt
//     Fundstellen im Unterkapitel.
//   * Farben werden nur als Palette-Schlüssel gespeichert.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const OWNER = 'mr-owner@test.dev';
const LEKTOR = 'mr-lektor@test.dev';
const BOOK = 7401;

let ctx; let srv; let motifsDb; let db;

test.before(async () => {
  ctx = bootstrap();
  ({ db } = require('../../db/schema'));
  const appUsers = require('../../db/app-users');
  const bookAccess = require('../../db/book-access');
  motifsDb = require('../../db/motifs');
  for (const email of [OWNER, LEKTOR]) if (!appUsers.getUser(email)) appUsers.createUser({ email });
  ctx.dbSeed.setBook({
    books: [{ id: BOOK, name: 'Motive' }],
    chapters: [
      { id: 74010, book_id: BOOK, name: 'Teil 1' },
      { id: 74011, book_id: BOOK, name: '1.1' },
      { id: 74020, book_id: BOOK, name: 'Teil 2' },
    ],
    pages: [
      { id: 74111, book_id: BOOK, name: 'P1', chapter_id: 74011 },
      { id: 74121, book_id: BOOK, name: 'P2', chapter_id: 74020 },
    ],
  });
  db.prepare('UPDATE chapters SET parent_chapter_id = 74010 WHERE chapter_id = 74011').run();
  db.prepare('UPDATE books SET owner_email = ? WHERE book_id = ?').run(OWNER, BOOK);
  bookAccess.grantAccess(BOOK, OWNER, 'owner', OWNER);
  bookAccess.grantAccess(BOOK, LEKTOR, 'lektor', OWNER);

  srv = await startApp({ user: OWNER, mount: (app) => {
    app.use('/motifs', require('../../routes/motifs'));
  } });
});
test.after(async () => { await srv?.close(); ctx.cleanup(); });

test('Lektor öffnet eigenen Konsistenz-Lauf und eigene Fundstellen (keine editor-Pflicht beim Lesen)', async () => {
  const runId = motifsDb.insertConsistencyRun({ bookId: BOOK, userEmail: LEKTOR, result: { konflikte: [], fazit: 'ok' } });
  const run = await srv.api('GET', `/motifs/consistency-runs/${runId}`, null, { as: LEKTOR });
  assert.equal(run.status, 200);
  const m = motifsDb.createMotif(BOOK, LEKTOR, { name: 'Lektor-Motiv' });
  const occ = await srv.api('GET', `/motifs/${m.id}/occurrences`, null, { as: LEKTOR });
  assert.equal(occ.status, 200);
  // Am Katalog schreiben bleibt editor …
  const edit = await srv.api('PATCH', `/motifs/${m.id}`, { name: 'x' }, { as: LEKTOR });
  assert.equal(edit.status, 403);
  // … den eigenen Lauf löschen darf, wer ihn starten darf (lektor).
  const del = await srv.api('DELETE', `/motifs/consistency-runs/${runId}`, null, { as: LEKTOR });
  assert.equal(del.status, 200);
  const bsId = motifsDb.insertBrainstormRun({ bookId: BOOK, userEmail: LEKTOR, vorschlagCount: 1, result: { vorschlaege: [] } });
  const delBs = await srv.api('DELETE', `/motifs/brainstorm-runs/${bsId}`, null, { as: LEKTOR });
  assert.equal(delBs.status, 200);
});

test('PUT /:id/links: jede genannte Brücke muss eine Liste sein', async () => {
  const m = motifsDb.createMotif(BOOK, OWNER, { name: 'Formcheck' });
  await srv.api('PUT', `/motifs/${m.id}/links`, { chapters: [74010] });
  for (const bad of [{ chapters: '74010' }, { pages: {} }, { figures: null }]) {
    const r = await srv.api('PUT', `/motifs/${m.id}/links`, bad);
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.equal(r.json.error_code, 'LINKS_INVALID');
  }
  const g = motifsDb.getGraph(BOOK, OWNER, 0).motifs.find(x => x.id === m.id);
  assert.deepEqual(g.chapters.map(c => c.id), [74010], 'abgewiesene Requests ändern nichts');
});

test('PATCH /:id: fremdes Thema und Trigger als Nicht-Liste → 400, Bestand bleibt', async () => {
  const t = motifsDb.createTheme(BOOK, OWNER, { name: 'Eigenes' });
  const foreign = motifsDb.createTheme(BOOK, LEKTOR, { name: 'Fremdes' });
  const m = motifsDb.createMotif(BOOK, OWNER, { name: 'Thema-Check', themeId: t.id, triggerTerms: ['Wasser'] });
  const r1 = await srv.api('PATCH', `/motifs/${m.id}`, { theme_id: foreign.id });
  assert.equal(r1.status, 400);
  const r2 = await srv.api('PATCH', `/motifs/${m.id}`, { trigger_terms: 'Wasser' });
  assert.equal(r2.status, 400);
  const now = motifsDb.getMotif(m.id);
  assert.equal(now.theme_id, t.id);
  assert.deepEqual(now.trigger_terms, ['Wasser']);
  const r3 = await srv.api('PATCH', `/motifs/${m.id}`, { theme_id: null, trigger_terms: [] });
  assert.equal(r3.status, 200);
  assert.equal(motifsDb.getMotif(m.id).theme_id, null, 'null löst das Thema bewusst');
});

test('PUT /order: Teil-/Doppel-Liste ergibt trotzdem eindeutige Positionen', async () => {
  for (const name of ['O1', 'O2', 'O3']) motifsDb.createMotif(BOOK, OWNER, { name });
  const before = motifsDb.listMotifs(BOOK, OWNER).map(x => x.id);
  const [a, b] = before;
  const r = await srv.api('PUT', '/motifs/order', { book_id: BOOK, order: [b, b, 999999, a] });
  assert.equal(r.status, 200);
  const after = motifsDb.listMotifs(BOOK, OWNER);
  assert.deepEqual(after.slice(0, 2).map(x => x.id), [b, a]);
  assert.equal(new Set(after.map(x => x.position)).size, after.length, 'keine doppelten Positionen');
});

test('PUT /:id/links setzt mehrere Brücken; fremde IDs fallen weg', async () => {
  const m = motifsDb.createMotif(BOOK, OWNER, { name: 'Brücke' });
  const r = await srv.api('PUT', `/motifs/${m.id}/links`, { chapters: [74010, 999999], pages: [74121] });
  assert.equal(r.status, 200);
  const g = motifsDb.getGraph(BOOK, OWNER, 0).motifs.find(x => x.id === m.id);
  assert.deepEqual(g.chapters.map(c => c.id), [74010]);
  assert.deepEqual(g.pages.map(p => p.id), [74121]);
});

test('Farbe: nur Palette-Schlüssel, alles andere wird null', async () => {
  const ok = await srv.api('POST', '/motifs/themes', { book_id: BOOK, name: 'T1', farbe: 'wine' });
  assert.equal(ok.json.farbe, 'wine');
  const bad = await srv.api('POST', '/motifs/themes', { book_id: BOOK, name: 'T2', farbe: 'red;background:url(x)' });
  assert.equal(bad.json.farbe, null);
});

test('figure-usage: ungescannt ohne Belegzahl, danach unter dem Score-Floor', async () => {
  const { bookId: BOOK2, pageId } = seedBook({ id: 7402, name: 'Figuren', user: OWNER, role: 'owner', page: true });
  const { createDraftFigure } = require('../../db/draft-figures');
  const draft = createDraftFigure(BOOK2, OWNER, { name: 'Anna', mindmap: {} });
  const draftId = draft.id ?? draft;
  const m = motifsDb.createMotif(BOOK2, OWNER, { name: 'Spiegel' });
  motifsDb.setMotifDraftFigures(m.id, [draftId]);

  const before = await srv.api('GET', `/motifs/figure-usage?book_id=${BOOK2}&draft_id=${draftId}`);
  assert.equal(before.status, 200);
  assert.equal(before.json.motifCount, 1);
  assert.equal(before.json.scanned, false);
  assert.equal(before.json.belegteCount, null);
  assert.equal(before.json.motifs[0].occurrenceCount, undefined);

  // Ein schwacher semantischer Treffer unter dem Default-Floor (0.45) zählt nicht.
  motifsDb.replaceOccurrences(m.id, BOOK2, [
    { kind: 'page', pageId, score: 0.1, snippet: 'schwach', source: 'semantic' },
  ]);
  const after = await srv.api('GET', `/motifs/figure-usage?book_id=${BOOK2}&draft_id=${draftId}`);
  assert.equal(after.json.scanned, true);
  assert.equal(after.json.motifs[0].occurrenceCount, 0);
  assert.equal(after.json.belegteCount, 0);
});

test('/consistency: Soll auf Oberkapitel deckt Fundstelle im Unterkapitel', async () => {
  const m = motifsDb.createMotif(BOOK, OWNER, { name: 'Wasser' });
  motifsDb.setMotifChapters(m.id, [74010]);
  motifsDb.replaceOccurrences(m.id, BOOK, [
    { kind: 'page', pageId: 74111, score: null, snippet: 'Regen', source: 'trigger' },
  ]);
  const r = await srv.api('GET', `/motifs/consistency?book_id=${BOOK}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.scanned, true);
  const own = r.json.befunde.filter(f => f.motiv_id === m.id);
  assert.deepEqual(own.map(f => f.code), [], 'kein sollIstDivergenz — 1.1 liegt unter Teil 1');

  // Gegenprobe: Soll auf Teil 2, Fund in 1.1 → Divergenz.
  motifsDb.setMotifChapters(m.id, [74020]);
  const r2 = await srv.api('GET', `/motifs/consistency?book_id=${BOOK}`);
  assert.ok(r2.json.befunde.some(f => f.motiv_id === m.id && f.code === 'sollIstDivergenz'));
});

test('/consistency: verknüpfter Beat im Buch, dessen Abschnitte das Motiv nicht tragen', async () => {
  const plotDb = require('../../db/plot');
  const act = plotDb.createAct(BOOK, OWNER, { name: 'Akt' });
  const m = motifsDb.createMotif(BOOK, OWNER, { name: 'Kontrolle' });
  const pages = db.prepare('SELECT page_id FROM pages WHERE book_id = ? ORDER BY page_id LIMIT 2').all(BOOK).map(r => r.page_id);
  assert.equal(pages.length, 2);
  const mk = (titel, extra) => plotDb.createBeat(BOOK, act.id, OWNER, { titel, status: 'im_buch', motifIds: [m.id], ...extra });
  const fremd = mk('Fremd'); const gleich = mk('Gleich');
  const geplant = mk('Geplant', { status: 'geplant' }); const verworfen = mk('Verworfen', { verworfen: 1 });
  mk('Unverortet');
  const occ = (pageId) => [{ kind: 'page', pageId, score: 0.9, snippet: 'x', source: 'semantic' }];
  motifsDb.replaceOccurrences(m.id, BOOK, occ(pages[0]));
  plotDb.replaceBeatOccurrences(gleich.id, BOOK, occ(pages[0]));
  for (const b of [fremd, geplant, verworfen]) plotDb.replaceBeatOccurrences(b.id, BOOK, occ(pages[1]));

  const read = async () => (await srv.api('GET', `/motifs/consistency?book_id=${BOOK}`)).json.befunde
    .filter(f => f.code === 'beatOhneMotiv');
  assert.deepEqual((await read()).map(f => [f.motiv_id, f.beat_id, f.params.beat]), [[m.id, fremd.id, 'Fremd']]);

  // Ein Treffer unter dem Score-Floor belegt das Motiv nicht.
  motifsDb.replaceOccurrences(m.id, BOOK, [...occ(pages[0]), { ...occ(pages[1])[0], score: 0.1 }]);
  assert.deepEqual((await read()).map(f => f.beat_id), [fremd.id]);
  motifsDb.replaceOccurrences(m.id, BOOK, [...occ(pages[0]), ...occ(pages[1])]);
  assert.deepEqual(await read(), []);
});

test('Lektorat-Kontext: Soll auf Oberkapitel gilt im Abschnitt des Unterkapitels', () => {
  const m = motifsDb.createMotif(BOOK, OWNER, { name: 'Glocke' });
  motifsDb.setMotifChapters(m.id, [74010]);
  const names = motifsDb.getPageMotifs(BOOK, 74011, 74111, OWNER).map(x => x.name);
  assert.ok(names.includes('Glocke'));
  // Fremder Ast (Teil 2) erbt nichts.
  assert.ok(!motifsDb.getPageMotifs(BOOK, 74020, 74121, OWNER).map(x => x.name).includes('Glocke'));
});

test('PATCH /relations/:id dreht die Richtung, nur für dasselbe Paar, Kollision = 409', async () => {
  const [a, b, c] = ['Ebbe', 'Flut', 'Mond'].map(name => motifsDb.createMotif(BOOK, OWNER, { name }).id);
  const id = motifsDb.createRelation(a, b, 'bedingt');
  const ends = () => { const r = motifsDb.listRelations(BOOK, OWNER).find(x => x.id === id); return [r.from_motif_id, r.to_motif_id]; };
  const patch = (from, to) => srv.api('PATCH', `/motifs/relations/${id}`, { from_motif_id: from, to_motif_id: to });

  assert.equal((await patch(b, a)).status, 200);
  assert.deepEqual(ends(), [b, a]);
  assert.equal((await patch(b, a)).status, 200, 'schon so gerichtet: nichts zu tun');
  assert.deepEqual(ends(), [b, a]);
  assert.equal((await patch(a, c)).status, 400);
  motifsDb.createRelation(a, b, 'bedingt');
  assert.equal((await patch(a, b)).status, 409);
  assert.deepEqual(ends(), [b, a]);
});
