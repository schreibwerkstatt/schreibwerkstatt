// Figurenkarte gegen den Kennungswechsel der Komplettanalyse
// (public/js/cards/figuren-card.js + book/figuren-pflege.js, -schulweg.js,
// -stationen.js, -alter.js).
//
// Die Komplettanalyse vergibt `fig_id` bei jedem Lauf neu; die Zeile `figures.id`
// (`row_id` im Katalog-GET) bleibt. Die Karte adressiert Figuren über fig_id —
// ein vor dem Lauf geöffnetes Formular zielte danach auf eine andere Figur.
// Geprüft wird hier, ohne Alpine:
//   * jede Figuren-Schreibanfrage trägt die beim Öffnen gesehene Zeilen-ID
//     (`expect_id`), ein 409 FIGURE_CHANGED schliesst das Formular und lädt neu;
//   * ein Katalog-Reload mit verschobener Zuordnung schliesst offene Formulare
//     und zieht Auswahl, Lebenslauf-Spalten und Permalink auf die neuen fig_ids;
//   * der Steckbrief vergleicht mit dem Stand beim Öffnen, nicht mit dem Live-
//     Katalog (ein Feld, das ein anderer Tab inzwischen geändert hat, wird nicht
//     zurückgesetzt; ein selbst bearbeitetes Feld meldet den Konflikt);
//   * Antworten nach einem Buchwechsel landen nicht in der Karte;
//   * Stichtag weg ⇒ Filter «am Stichtag» weg; Reiter «Lebenslauf» lädt beim Öffnen.

import { test } from 'node:test';
import assert from 'node:assert/strict';

function setup({ figuren = [] } = {}) {
  let factory = null;
  const stores = {
    catalog: { figuren },
    catalogUi: { figurenFilters: { suche: '', kapitelId: '', seiteId: '' }, selectedFigurId: null },
    nav: { selectedBookId: 1, pages: [] },
    shell: { uiLocale: 'de' },
  };
  const calls = [];
  const root = {
    $store: stores,
    _chapterIdOrderMap: new Map(),
    _chapterLabelMap: new Map(),
    t: (k) => k,
    tn: (k) => k,
    loadFigurenCalls: 0,
    async loadFiguren() { this.loadFigurenCalls++; },
    showFiguresCard: true,
  };
  globalThis.window = { Alpine: { data: (_n, fn) => { factory = fn; }, store: (n) => stores[n] }, __app: root, addEventListener() {}, dispatchEvent() {} };
  globalThis.Alpine = { store: (n) => stores[n] };
  // Antworten je «METHODE pfad» (Pfad ohne Query); Funktion = (call) → { status, body }.
  const routes = {};
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(url, 'http://x');
    const method = opts.method || 'GET';
    const call = { method, path: u.pathname, query: Object.fromEntries(u.searchParams), body: opts.body ? JSON.parse(opts.body) : null };
    calls.push(call);
    const h = routes[`${method} ${u.pathname}`];
    const r = typeof h === 'function' ? await h(call) : (h || { status: 200, body: {} });
    return {
      ok: r.status < 400, status: r.status,
      json: async () => r.body, clone() { return { json: async () => r.body }; },
    };
  };
  return { root, stores, calls, routes, getFactory: () => factory };
}

async function card(env) {
  const { registerFigurenCard } = await import('../../public/js/cards/figuren-card.js');
  registerFigurenCard();
  const c = env.getFactory()();
  c._memos = {};
  return c;
}

const ANNA = { id: 'fig_1', row_id: 7, name: 'Anna', beruf: 'Koch', rolle: '' };
const BEAT = { id: 'fig_2', row_id: 8, name: 'Beat', beruf: '', rolle: '' };

test('Steckbrief: PATCH trägt expect_id und nur die selbst geänderten Felder', async () => {
  const env = setup({ figuren: [ANNA, BEAT] });
  const c = await card(env);
  c.startFigurEdit(ANNA);
  c.figurEditDraft.rolle = 'Heldin';
  // Ein anderer Tab hat inzwischen den Beruf gepflegt; der Katalog ist neu geladen.
  const live = { ...ANNA, beruf: 'Bäckerin' };
  env.stores.catalog.figuren = [live, BEAT];
  await c.saveFigurEdit(live);
  const patch = env.calls.find(x => x.method === 'PATCH');
  assert.ok(patch, 'PATCH gesendet');
  assert.equal(patch.path, '/figures/1/fig_1');
  assert.deepEqual(patch.body.fields, { rolle: 'Heldin' }, 'Beruf des anderen Tabs bleibt');
  assert.equal(patch.body.expect_id, 7);
});

test('Steckbrief: selbst geändertes Feld, das inzwischen anders lautet → Konflikt statt Überschreiben', async () => {
  const env = setup({ figuren: [ANNA] });
  const c = await card(env);
  c.startFigurEdit(ANNA);
  c.figurEditDraft.beruf = 'Ärztin';
  const live = { ...ANNA, beruf: 'Bäckerin' };
  await c.saveFigurEdit(live);
  assert.equal(env.calls.filter(x => x.method === 'PATCH').length, 0, 'nichts überschrieben');
  assert.equal(c.figurEditId, 'fig_1', 'Formular bleibt offen');
  assert.ok(c.figurEditError, 'Konflikt gemeldet');
  // Zweites Speichern ist die bewusste Entscheidung: jetzt geht der eigene Wert raus.
  await c.saveFigurEdit(live);
  const patch = env.calls.find(x => x.method === 'PATCH');
  assert.deepEqual(patch?.body.fields, { beruf: 'Ärztin' });
});

test('409 FIGURE_CHANGED: Formular zu, Hinweis, Katalog neu', async () => {
  const env = setup({ figuren: [ANNA] });
  env.routes['PATCH /figures/1/fig_1'] = { status: 409, body: { error_code: 'FIGURE_CHANGED' } };
  const c = await card(env);
  c.startFigurEdit(ANNA);
  c.figurEditDraft.rolle = 'Heldin';
  await c.saveFigurEdit(ANNA);
  assert.equal(c.figurEditId, null);
  assert.ok(c.figurIdentityNotice);
  assert.equal(env.root.loadFigurenCalls, 1);
});

test('Schulweg und Stationen: expect_id an jeder Schreibanfrage', async () => {
  const env = setup({ figuren: [ANNA] });
  env.routes['PUT /figures/1/schulwege/fig_1'] = { status: 200, body: { schulweg: { weg: null } } };
  env.routes['POST /figures/1/stationen/hobbys/fig_1'] = { status: 200, body: { station: { id: 3 } } };
  const c = await card(env);
  c.figurSchulData = { schulsystem: null, wege: {}, geburten: {} };
  c.startFigurSchulEdit(ANNA);
  await c.saveFigurSchulEdit(ANNA);
  await c.rejectFigurSchulVorschlag(ANNA);
  c.startFigurStationNew(ANNA, 'hobbys');
  c.figurStationDraft.hobby = 'Schach';
  await c.saveFigurStationEdit(ANNA);
  await c._figurStationRequest(ANNA, 'hobbys', '/3', 'DELETE');
  const writes = env.calls.filter(x => x.method !== 'GET');
  assert.deepEqual(writes.map(x => `${x.method} ${x.path}`), [
    'PUT /figures/1/schulwege/fig_1',
    'DELETE /figures/1/schulwege/fig_1/vorschlag',
    'POST /figures/1/stationen/hobbys/fig_1',
    'DELETE /figures/1/stationen/hobbys/fig_1/3',
  ]);
  for (const w of writes) assert.equal(w.query.expect_id, '7', `${w.method} ${w.path}`);
});

test('Katalog-Reload mit neuen fig_ids: Formulare zu, Auswahl und Lebenslauf folgen der Zeile', async () => {
  const env = setup({ figuren: [ANNA, BEAT] });
  const c = await card(env);
  c._figurIdentitaetAbgleich(env.stores.catalog.figuren);
  c.startFigurEdit(ANNA);
  c.figurStationEdit = { figId: 'fig_2', kind: 'hobbys', id: null };
  c.figurSchulEditId = 'fig_1';
  c.figurenLebenslaufIds = ['fig_1', 'fig_2'];
  env.stores.catalogUi.selectedFigurId = 'fig_2';
  // Komplettanalyse: Anna (Zeile 7) heisst jetzt fig_3, Beat (Zeile 8) fig_1.
  const neu = [{ ...ANNA, id: 'fig_3' }, { ...BEAT, id: 'fig_1' }];
  env.stores.catalog.figuren = neu;
  c._figurIdentitaetAbgleich(neu);
  assert.equal(c.figurEditId, null, 'Steckbrief nicht auf Beat committen');
  assert.ok(c.figurIdentityNotice);
  assert.equal(c.figurStationEdit, null);
  assert.equal(c.figurSchulEditId, null);
  assert.deepEqual(c.figurenLebenslaufIds, ['fig_3', 'fig_1']);
  assert.equal(env.stores.catalogUi.selectedFigurId, 'fig_1');
  const gets = env.calls.filter(x => x.method === 'GET').map(x => x.path);
  assert.ok(gets.includes('/figures/1/stationen'), 'Stationen neu');
  assert.ok(gets.includes('/figures/1/schulwege'), 'Schulwege neu');
  assert.ok(gets.includes('/plot/links'), 'Plot-Rückverweise neu');
});

test('Katalog-Reload ohne Zuordnungswechsel: Formular bleibt offen, nichts nachgeladen', async () => {
  const env = setup({ figuren: [ANNA, BEAT] });
  const c = await card(env);
  c._figurIdentitaetAbgleich(env.stores.catalog.figuren);
  c.startFigurEdit(ANNA);
  const neu = [{ ...ANNA, beruf: 'Bäckerin' }, BEAT];
  c._figurIdentitaetAbgleich(neu);
  assert.equal(c.figurEditId, 'fig_1');
  assert.equal(c.figurIdentityNotice, '');
  assert.equal(env.calls.length, 0);
});

test('Buchwechsel während Schulweg-/Stations-Request: Antwort landet nicht in der Karte', async () => {
  const env = setup({ figuren: [ANNA] });
  const c = await card(env);
  env.routes['PUT /figures/1/schulwege/fig_1'] = () => { env.stores.nav.selectedBookId = 2; return { status: 200, body: { schulweg: { weg: 'x' } } }; };
  c.figurSchulData = { schulsystem: null, wege: {}, geburten: {} };
  c.startFigurSchulEdit(ANNA);
  await c.saveFigurSchulEdit(ANNA);
  assert.deepEqual(c.figurSchulData.wege, {}, 'Schulweg des alten Buchs nicht übernommen');

  env.stores.nav.selectedBookId = 1;
  env.routes['POST /figures/1/stationen/hobbys/fig_1'] = () => { env.stores.nav.selectedBookId = 2; return { status: 400, body: { error_code: 'STATION_INVALID' } }; };
  await c._figurStationRequest(ANNA, 'hobbys', '', 'POST', { hobby: 'x' });
  assert.equal(c.figurStationError, '', 'Fehler des alten Buchs nicht angezeigt');
  assert.equal(env.calls.filter(x => x.path === '/figures/1/stationen' || x.path === '/figures/2/stationen').length, 0);
});

test('Stichtag entfernen setzt den Filter «am Stichtag» zurück', async () => {
  const env = setup({ figuren: [ANNA] });
  const c = await card(env);
  c.figurenAlterStichtag = { jahr: 2001, monat: '6' };
  c.figurenAlterFilters.nur = 'amStichtag';
  c.clearFigurenAlterStichtag();
  assert.deepEqual(c.figurenAlterStichtag, { jahr: null, monat: '' });
  assert.equal(c.figurenAlterFilters.nur, '');
  c.figurenAlterFilters.nur = 'mitAlter';
  c.clearFigurenAlterStichtag();
  assert.equal(c.figurenAlterFilters.nur, 'mitAlter', 'anderer Filter bleibt');
});

test('Reiter «Lebenslauf» beim Öffnen: Alters-Index und Vorauswahl laden', async () => {
  const env = setup({ figuren: [ANNA] });
  const c = await card(env);
  const seen = [];
  c.ensureFigurenAlter = async () => { seen.push('alter'); };
  c.figurenLebenslaufEnsureAuswahl = () => { seen.push('auswahl'); };
  c.figurenGraphModus = 'lebenslauf';
  await c._ensureFigurenTabDaten();
  assert.deepEqual(seen, ['alter'], 'Schulwege und Stationen fehlen: noch keine Vorauswahl');
  seen.length = 0;
  Object.assign(c, { figurenAlterData: {}, figurSchulBereit: true, figurStationenBereit: true });
  await c._ensureFigurenTabDaten();
  assert.deepEqual(seen, ['alter', 'auswahl']);
  seen.length = 0;
  c.figurenGraphModus = 'alter';
  await c._ensureFigurenTabDaten();
  assert.deepEqual(seen, ['alter']);
});

test('Katalog-Reload mit neuen fig_ids: der geladene Alters-Index (nach fig_id) wird neu geholt', async () => {
  const env = setup({ figuren: [ANNA, BEAT] });
  env.routes['GET /figures/1/alter'] = { status: 200, body: { figuren: [{ fig_id: 'fig_2', alter_von: 50 }], geburten: {}, scan: null } };
  const c = await card(env);
  c.figurenAlterData = { figuren: [{ fig_id: 'fig_1', alter_von: 50 }], geburten: {}, scan: null };
  c._figurenAlterLoadedBookId = '1';
  c._figurIdentitaetAbgleich(env.stores.catalog.figuren);
  const neu = [{ ...ANNA, id: 'fig_2' }, { ...BEAT, id: 'fig_1' }];
  env.stores.catalog.figuren = neu;
  c._figurIdentitaetAbgleich(neu);
  assert.equal(c.figurenAlterData, null, 'die Zeilen der anderen Figur stehen nicht weiter da');
  await new Promise(r => setTimeout(r, 20));
  assert.equal(env.calls.filter(x => x.path === '/figures/1/alter').length, 1);
  assert.equal(c.figurenAlterData.figuren[0].fig_id, 'fig_2');
});

test('Neuer Geburtstag im Steckbrief: Alters-Index samt Geburten neu geholt, ohne geladenen Index kein Request', async () => {
  for (const geladen of [true, false]) {
    const env = setup({ figuren: [ANNA] });
    const c = await card(env);
    c.figurenAlterData = geladen ? { figuren: [], geburten: {}, scan: null } : null;
    c.startFigurEdit(ANNA);
    c.figurEditDraft.geburtstag = '1960';
    await c.saveFigurEdit(ANNA);
    await new Promise(r => setTimeout(r, 20));
    assert.equal(env.calls.filter(x => x.path === '/figures/1/alter').length, geladen ? 1 : 0);
  }
});

test('Reiter «Alter» und «Lebenslauf» sind erst bereit, wenn alle Antworten da sind; ein Fehlschlag zählt als Antwort', async () => {
  const env = setup({ figuren: [] });
  const c = await card(env);
  c.cardLoading = true;
  const stand = () => [c.figurenAlterBereit(), c.figurenLebenslaufBereit()];
  assert.deepEqual(stand(), [false, false]);
  env.routes['GET /figures/1/schulwege'] = { status: 500, body: {} };
  await c.loadFigurenSchulwege();
  env.routes['GET /figures/1/alter'] = { status: 500, body: {} };
  await c.loadFigurenAlter();
  assert.deepEqual(stand(), [false, false], 'Katalog fehlt noch');
  env.stores.catalog.figuren = [ANNA];
  assert.deepEqual(stand(), [true, false], 'Stationen fehlen dem Lebenslauf');
  await c.loadFigurenStationen();
  assert.deepEqual(stand(), [true, true]);
  c.cardLoading = false;
  env.stores.catalog.figuren = [];
  assert.deepEqual(stand(), [true, true], 'Buch ohne Figuren: Leerzustand statt Skelett');
  c._resetFigurenAlter(); c._resetFigurSchulweg(); c._resetFigurStationen();
  assert.deepEqual(stand(), [false, false], 'Buchwechsel: neu warten');
});

test('Gleichzeitiges Öffnen lädt den Alters-Index einmal', async () => {
  const env = setup({ figuren: [ANNA] });
  const c = await card(env);
  await Promise.all([c.ensureFigurenAlter(), c.ensureFigurenAlter()]);
  assert.equal(env.calls.filter(x => x.path === '/figures/1/alter').length, 1);
});

test('View-Reset lässt eigene Läufe weiterlaufen, Buchwechsel räumt sie samt Job-ID ab', async () => {
  const env = setup({ figuren: [ANNA] });
  const c = await card(env);
  const laeufe = [
    { reset: '_resetFigurenAlter', timer: '_figurenAlterPollTimer', job: '_figurenAlterJobId', loading: 'figurenAlterLoading' },
    { reset: '_resetFigurSchulweg', timer: '_figurSchulPollTimer', job: '_figurSchulJobId', loading: 'figurSchulJobLoading' },
    { reset: '_resetFigurStationen', timer: '_figurStationPollTimer', job: '_figurStationJobId', loading: 'figurStationJobLoading' },
  ];
  for (const l of laeufe) {
    const timer = setInterval(() => {}, 1e6);
    Object.assign(c, { [l.timer]: timer, [l.job]: 'j1', [l.loading]: true });
    c[l.reset]({ keepJob: true });
    assert.equal(c[l.timer], timer, l.reset);
    assert.equal(c[l.job], 'j1', l.reset);
    assert.equal(c[l.loading], true, l.reset);
    c[l.reset]();
    assert.equal(c[l.timer], null, l.reset);
    assert.equal(c[l.job], null, l.reset);
    assert.equal(c[l.loading], false, l.reset);
    clearInterval(timer);
  }
});
