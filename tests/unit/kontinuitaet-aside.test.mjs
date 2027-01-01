// Leiste «Kontinuität» am Notebook-Editor (public/js/book/kontinuitaet-aside.js)
// und ihr Store (cards/kontinuitaet-store.js): welche Befunde zum Abschnitt
// gehören und was über ihre Stellen gesagt werden darf.
import test from 'node:test';
import assert from 'node:assert/strict';

const { kontinuitaetAsideMethods, kontinuitaetAsideState } = await import('../../public/js/book/kontinuitaet-aside.js');
const { kontinuitaetStore } = await import('../../public/js/cards/kontinuitaet-store.js');

const page = (id, name) => ({ id, name });
const TREE = [
  { id: 1, type: 'chapter', name: 'Eins', pages: [page(10, 'Ankunft'), page(11, 'Abend')] },
  { id: 2, type: 'chapter', name: 'Zwei', pages: [page(20, 'Gipfel')] },
];

let nextId = 1;
const issue = (over) => ({
  id: nextId++, typ: 'figur', schwere: 'niedrig', beschreibung: 'x', stelle_a: '', stelle_b: '',
  page_a_id: null, page_b_id: null, resolved: false, dismissed: false, changed: false, ...over,
});

function setup(issues, { html = '<p>Sie nahm die <b>Zahn</b>radbahn.</p><p>Oben lag Schnee.</p>', pageId = 10 } = {}) {
  const store = { ...kontinuitaetStore };
  const stores = { nav: { selectedBookId: 7, tree: TREE, pages: TREE.flatMap(c => c.pages) }, kontinuitaet: store };
  globalThis.Alpine = { store: (k) => stores[k] };
  const app = { currentPage: page(pageId, '…'), originalHtml: html, pageContentLoading: false, t: (k, p) => (p ? k + JSON.stringify(p) : k) };
  globalThis.window = { Alpine: globalThis.Alpine, __app: app };
  store.accept(7, { issues });
  return { card: { ...kontinuitaetAsideState(), ...kontinuitaetAsideMethods }, store, app, stores };
}

test('nur offene Befunde mit Stelle im Abschnitt, schwerste zuerst', () => {
  const { card, store } = setup([
    issue({ id: 1, page_a_id: 10 }),
    issue({ id: 2, page_b_id: 10, schwere: 'kritisch' }),
    issue({ id: 3, page_a_id: 20, schwere: 'kritisch' }),
    issue({ id: 4, page_a_id: 10, resolved: true }),
    issue({ id: 5, page_a_id: 10, dismissed: true }),
    issue({ id: 6 }),
  ]);
  assert.deepEqual(card.kontAsideIssues().map(i => i.id), [2, 1]);
  assert.equal(store.openCount(10), 2);
  assert.equal(store.openCount(undefined), 0);
  assert.equal(store.unplacedCount(), 1);
});

test('Befunde eines anderen Buchs zählen nicht', () => {
  const { store, stores } = setup([issue({ page_a_id: 10 })]);
  stores.nav.selectedBookId = 8;
  assert.equal(store.openCount(10), 0);
});

test('eben erledigt: bleibt im Abschnitt stehen, zählt nicht mehr, im nächsten ist es weg', async () => {
  const it = issue({ id: 1, page_a_id: 10, page_b_id: 20 });
  const { card, store, app } = setup([it]);
  globalThis.fetch = async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  await card.kontAsideResolve(it);
  assert.equal(store.openCount(10), 0);
  assert.deepEqual(card.kontAsideIssues().map(i => i.id), [1]);
  app.currentPage = page(20, 'Gipfel');
  assert.deepEqual(card.kontAsideIssues(), []);
});

test('Stelle im Abschnitt: gefunden auch über Auszeichnung mitten im Wort hinweg', () => {
  const { card } = setup([]);
  const [a] = card.kontAsideStellen(issue({ stelle_a: 'Eins: «nahm die Zahnradbahn»', page_a_id: 10 }));
  assert.equal(a.stand, 'found');
  assert.equal(a.text, 'nahm die Zahnradbahn');
  assert.ok(card.kontAsideCanJump(a));
});

test('Zitat fehlt: «geändert» nur mit Anlass, sonst «sinngemäss»', () => {
  const { card, app } = setup([]);
  const stand = (over) => card.kontAsideStellen(issue({ stelle_a: 'Eins: «nahm die Seilbahn»', page_a_id: 10, ...over }))[0].stand;
  assert.equal(stand({}), 'differs');
  assert.equal(stand({ changed: true }), 'changed');
  // In dieser Sitzung noch gefunden, dann umgeschrieben und gespeichert.
  const it = issue({ stelle_a: 'Eins: «Oben lag Schnee»', page_a_id: 10 });
  assert.equal(card.kontAsideStellen(it)[0].stand, 'found');
  app.originalHtml = '<p>Oben lag Regen.</p>';
  assert.equal(card.kontAsideStellen(it)[0].stand, 'changed');
});

test('solange der Abschnitt lädt oder ohne Zitat wird nichts behauptet', () => {
  const { card, app } = setup([]);
  assert.equal(card.kontAsideStellen(issue({ stelle_a: 'Eins: Tom kennt Lilli', page_a_id: 10 }))[0].stand, '');
  app.pageContentLoading = true;
  const [a] = card.kontAsideStellen(issue({ stelle_a: 'Eins: «Oben lag Schnee»', page_a_id: 10, changed: true }));
  assert.equal(a.stand, '');
  assert.equal(card.kontAsideCanJump(a), false);
});

test('andere Stelle: Abschnittsname und Zitat; nur ein Kapitel → Text der Stelle; Erzählzeit → kein Ziel', () => {
  const { card } = setup([]);
  const [, b] = card.kontAsideStellen(issue({ stelle_a: 'x', page_a_id: 10, stelle_b: 'Zwei: «mit der Seilbahn»', page_b_id: 20 }));
  assert.deepEqual([b.here, b.place, b.text, b.pageId, b.quote], [false, 'Gipfel', 'mit der Seilbahn', 20, 'mit der Seilbahn']);
  const [, c] = card.kontAsideStellen(issue({ stelle_a: 'x', page_a_id: 10, stelle_b: 'Zwei' }));
  assert.deepEqual([c.place, c.text, c.pageId, c.quote], ['', 'Zwei', 20, '']);
  const [, z] = card.kontAsideStellen(issue({ typ: 'anachronismus', stelle_a: 'x', page_a_id: 10, stelle_b: 'Juli 2000' }));
  assert.equal(z.zeit, true);
  assert.equal(card.kontAsideCanJump(z), false);
});

test('Im Chat besprechen: Befund, Stellen und Empfehlung als Entwurf', () => {
  const { card, app } = setup([]);
  let draft = null;
  app.openPageChatDraft = (t) => { draft = t; };
  card.kontAsideDiscuss(issue({ beschreibung: 'Zweimal kennengelernt.', stelle_a: 'A', stelle_b: 'B', empfehlung: 'Streichen.' }));
  assert.match(draft, /Zweimal kennengelernt\./);
  assert.match(draft, /A ↔ B/);
  assert.match(draft, /Streichen\./);
});

test('store.load: ein überholter Aufruf überschreibt den jüngeren nicht', async () => {
  const { store } = setup([]);
  const answers = [];
  globalThis.fetch = () => new Promise((res) => answers.push((d) => res(new Response(JSON.stringify(d), { status: 200, headers: { 'Content-Type': 'application/json' } }))));
  const a = store.load(); const b = store.load();
  answers[1]({ issues: [issue({ id: 2, page_a_id: 10 })] }); await b;
  answers[0]({ issues: [] }); await a;
  assert.equal(store.openCount(10), 1);
});
