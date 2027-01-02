// Tests für app-hash-router: _computeHash + _hashCategory + _applyHash.
//   - State → URL: showXxxCard-Flags + selected*Id werden zu einem Permalink
//   - URL → State: _applyHash interpretiert Hash und ruft die Toggle-Methoden
//   - push vs. replace: gleiche Kategorie → replace, Kategoriewechsel → push
//   - Deep-Link (Reload): Sub-Karten werden via Toggle gemountet, kapitel-review
//     setzt chapterId direkt am Root-SSoT bevor toggle awaited wird
import test from 'node:test';
import assert from 'node:assert/strict';
import { appHashRouterMethods } from '../../public/js/app/app-hash-router.js';
import { EXCLUSIVE_CARDS } from '../../public/js/cards/feature-registry.js';

// ── DOM-Stubs ────────────────────────────────────────────────────────────────
const events = [];
globalThis.window = globalThis.window || {};
globalThis.window.dispatchEvent = (e) => events.push({ type: e.type, detail: e.detail });
globalThis.CustomEvent = globalThis.CustomEvent || class {
  constructor(type, init) { this.type = type; this.detail = init?.detail; }
};

function makeLocation(hash = '') {
  const loc = { pathname: '/', search: '', hash };
  return loc;
}
function makeHistory() {
  const calls = [];
  return {
    calls,
    pushState: (_s, _t, url) => { calls.push({ kind: 'push', url }); },
    state: null,
    replaceState(state, _t, url) {
      // Gleiche Adresse: nur die Besucht-Marke (app-hash-router/visited.js).
      if (url === (globalThis.location.hash || '/')) { this.state = state; return; }
      calls.push({ kind: 'replace', url });
    },
  };
}

function makeCtx({ hash = '', books = [{ id: 42 }, { id: 99 }] } = {}) {
  globalThis.location = makeLocation(hash);
  globalThis.history = makeHistory();
  // Karten-Toggles als Spies, die das Flag flippen (mimicken app-view.js).
  function makeToggle(flag) {
    return async function () { this[flag] = true; };
  }
  // Nav-State lebt in Alpine.store('nav') (kein Root-Proxy mehr). Im Test
  // spiegelt ein internes nav-Objekt unter $store.nav; Getter/Setter-Aliasse
  // halten die bestehenden c.selectedBookId-Mutationen am Leben.
  const nav = { selectedBookId: null, books, pages: [], tree: [], werkstattDraftId: null, plotBeatId: null, rueckblickEntryId: null, cardTab: {} };
  // selectedXxxId leben in Alpine.store('catalogUi'). Getter/Setter-Aliasse
  // halten die bestehenden c.selectedFigurId-Mutationen am Leben.
  const catalogUi = { figurenTab: 'liste', selectedFigurId: null, selectedOrtId: null, selectedSongId: null, selectedSzeneId: null };
  return {
    get selectedBookId() { return nav.selectedBookId; },
    set selectedBookId(v) { nav.selectedBookId = v; },
    get books() { return nav.books; },
    set books(v) { nav.books = v; },
    get pages() { return nav.pages; },
    set pages(v) { nav.pages = v; },
    get tree() { return nav.tree; },
    set tree(v) { nav.tree = v; },
    get werkstattDraftId() { return nav.werkstattDraftId; },
    set werkstattDraftId(v) { nav.werkstattDraftId = v; },
    get plotBeatId() { return nav.plotBeatId; },
    set plotBeatId(v) { nav.plotBeatId = v; },
    get rueckblickEntryId() { return nav.rueckblickEntryId; },
    set rueckblickEntryId(v) { nav.rueckblickEntryId = v; },
    get selectedFigurId() { return catalogUi.selectedFigurId; },
    set selectedFigurId(v) { catalogUi.selectedFigurId = v; },
    get selectedOrtId() { return catalogUi.selectedOrtId; },
    set selectedOrtId(v) { catalogUi.selectedOrtId = v; },
    get selectedSongId() { return catalogUi.selectedSongId; },
    set selectedSongId(v) { catalogUi.selectedSongId = v; },
    get selectedSzeneId() { return catalogUi.selectedSzeneId; },
    set selectedSzeneId(v) { catalogUi.selectedSzeneId = v; },
    $store: { nav, catalogUi },
    currentPage: null,
    kapitelReviewChapterId: null,
    showEditorCard: false,
    showFiguresCard: false,
    showFigurWerkstattCard: false,
    showOrteCard: false,
    showSzenenCard: false,
    showEreignisseCard: false,
    showKontinuitaetCard: false,
    showBookReviewCard: false,
    showKapitelReviewCard: false,
    showBookChatCard: false,
    showBookStatsCard: false,
    showStilCard: false,
    showFehlerHeatmapCard: false,
    showBookSettingsCard: false,
    showUserSettingsCard: false,
    showFinetuneExportCard: false,
    _hashInitialized: false,
    _initialApplyDone: false,
    _resetBookScopedState() {},
    loadPages: async () => {},
    // Buchwechsel-Kette (app-navigation.js) — hier nur Reset + loadPages.
    async _enterSelectedBook() { this._resetBookScopedState(); await this.loadPages({ source: 'bookSwitch' }); },
    _closeOtherMainCards() {},
    selectPage: async function (p) { this.currentPage = p; this.showEditorCard = true; },
    openFigurById: async function (id) { this.selectedFigurId = id; this.showFiguresCard = true; },
    openOrtById: async function (id) { this.selectedOrtId = id; this.showOrteCard = true; },
    toggleFiguresCard: makeToggle('showFiguresCard'),
    toggleFigurWerkstattCard: makeToggle('showFigurWerkstattCard'),
    toggleOrteCard: makeToggle('showOrteCard'),
    toggleSzenenCard: makeToggle('showSzenenCard'),
    toggleEreignisseCard: makeToggle('showEreignisseCard'),
    toggleKontinuitaetCard: makeToggle('showKontinuitaetCard'),
    toggleBookReviewCard: makeToggle('showBookReviewCard'),
    toggleKapitelReviewCard: makeToggle('showKapitelReviewCard'),
    toggleBookChatCard: makeToggle('showBookChatCard'),
    toggleBookStatsCard: makeToggle('showBookStatsCard'),
    toggleStilCard: makeToggle('showStilCard'),
    toggleFehlerHeatmapCard: makeToggle('showFehlerHeatmapCard'),
    toggleBookSettingsCard: makeToggle('showBookSettingsCard'),
    toggleUserSettingsCard: makeToggle('showUserSettingsCard'),
    toggleFinetuneExportCard: makeToggle('showFinetuneExportCard'),
    ...appHashRouterMethods,
  };
}

// ── _computeHash ─────────────────────────────────────────────────────────────
test('_computeHash: kein selectedBookId → leerer Hash', () => {
  const c = makeCtx();
  assert.equal(c._computeHash(), '');
});

test('_computeHash: nur Profil-Card → #profil', () => {
  const c = makeCtx();
  c.showUserSettingsCard = true;
  assert.equal(c._computeHash(), '#profil');
});

test('_computeHash: Profil-Reiter → #profil/<reiter>, Grund-Reiter ohne Suffix', () => {
  const c = makeCtx();
  c.showUserSettingsCard = true;
  c.$store.nav.cardTab.userSettingsTab = 'devices';
  assert.equal(c._computeHash(), '#profil/devices');
  c.$store.nav.cardTab.userSettingsTab = 'general';
  assert.equal(c._computeHash(), '#profil');
});

test('_computeHash: Editor + Page → #book/X/page/Y', () => {
  const c = makeCtx();
  c.selectedBookId = 42;
  c.showEditorCard = true;
  c.currentPage = { id: 7 };
  assert.equal(c._computeHash(), '#book/42/page/7');
});

test('_computeHash: Figuren-Liste → #book/X/figuren', () => {
  const c = makeCtx();
  c.selectedBookId = 42;
  c.showFiguresCard = true;
  assert.equal(c._computeHash(), '#book/42/figuren');
});

test('_computeHash: einzelne Figur → #book/X/figur/Y', () => {
  const c = makeCtx();
  c.selectedBookId = 42;
  c.showFiguresCard = true;
  c.selectedFigurId = 11;
  assert.equal(c._computeHash(), '#book/42/figur/11');
});

test('_computeHash: Figuren-Reiter → #book/X/figuren/<reiter>', () => {
  const c = makeCtx();
  c.selectedBookId = 42;
  c.showFiguresCard = true;
  c.$store.catalogUi.figurenTab = 'soziogramm';
  assert.equal(c._computeHash(), '#book/42/figuren/soziogramm');
});

test('_computeHash: Figur gewählt, aber anderer Reiter → Reiter-Permalink', () => {
  const c = makeCtx();
  c.selectedBookId = 42;
  c.showFiguresCard = true;
  c.selectedFigurId = 11;
  c.$store.catalogUi.figurenTab = 'alter';
  assert.equal(c._computeHash(), '#book/42/figuren/alter');
  c.$store.catalogUi.figurenTab = 'liste';
  assert.equal(c._computeHash(), '#book/42/figur/11');
});

test('_computeHash: kapitel-Review mit chapterId → #book/X/kapitel/Y', () => {
  const c = makeCtx();
  c.selectedBookId = 42;
  c.showKapitelReviewCard = true;
  c.kapitelReviewChapterId = 99;
  assert.equal(c._computeHash(), '#book/42/kapitel/99');
});

test('_computeHash: Werkstatt-Liste → #book/X/werkstatt', () => {
  const c = makeCtx();
  c.selectedBookId = 42;
  c.showFigurWerkstattCard = true;
  assert.equal(c._computeHash(), '#book/42/werkstatt');
});

test('_computeHash: einzelner Werkstatt-Draft → #book/X/werkstatt/Y', () => {
  const c = makeCtx();
  c.selectedBookId = 42;
  c.showFigurWerkstattCard = true;
  c.werkstattDraftId = 7;
  assert.equal(c._computeHash(), '#book/42/werkstatt/7');
});

test('_computeHash: Buch-Chat → #book/X/chat', () => {
  const c = makeCtx();
  c.selectedBookId = 42;
  c.showBookChatCard = true;
  assert.equal(c._computeHash(), '#book/42/chat');
});

// ── _hashCategory ────────────────────────────────────────────────────────────
test('_hashCategory: jeder Katalog-Eintrag ist eine eigene Kategorie, die Liste ebenso (push)', () => {
  const c = makeCtx();
  for (const [view, list] of [['figur', 'figuren'], ['ort', 'orte'], ['song', 'songs'], ['szene', 'szenen'], ['ereignis', 'ereignisse']]) {
    const cats = [`${view}/1`, `${view}/2`, list].map(h => c._hashCategory('#book/42/' + h));
    assert.equal(new Set(cats).size, 3, view);
    assert.equal(c._hashCategory('#book/42/' + view), c._hashCategory('#book/42/' + list));
  }
});

test('_hashCategory: Figuren-Reiter teilen die Kategorie der Liste (replace)', () => {
  const c = makeCtx();
  assert.equal(c._hashCategory('#book/42/figuren/alter'), c._hashCategory('#book/42/figuren'));
});

test('_hashCategory: jeder Beat, jedes Fundstück und jede Werkstatt-Figur ist eine eigene Kategorie (push)', () => {
  const c = makeCtx();
  for (const view of ['plot', 'recherche', 'werkstatt']) {
    const cats = ['', '/7', '/8'].map(x => c._hashCategory(`#book/42/${view}${x}`));
    assert.equal(new Set(cats).size, 3, view);
  }
});

test('_writeHash: Werkstatt ohne Figur → Vorauswahl ist kein eigener Schritt (replace)', () => {
  for (const [from, to, kind] of [['werkstatt', 'werkstatt/7', 'replace'], ['werkstatt/7', 'werkstatt', 'replace'], ['werkstatt/7', 'werkstatt/8', 'push'], ['stats', 'werkstatt', 'push']]) {
    const c = makeCtx({ hash: '#book/42/' + from });
    c._hashInitialized = true;
    c._writeHash('#book/42/' + to);
    assert.equal(globalThis.history.calls.at(-1).kind, kind, `${from} → ${to}`);
  }
});

test('_writeHash: Rückblick ohne ID wird vom nächsten Eintrag ersetzt, sonst ist jeder Wechsel ein Schritt', () => {
  for (const [from, to, kind] of [['rueckblick', 'rueckblick/7', 'replace'], ['rueckblick/7', 'rueckblick', 'push'], ['rueckblick/7', 'rueckblick/8', 'push']]) {
    const c = makeCtx({ hash: '#book/42/' + from });
    c._hashInitialized = true;
    c._writeHash('#book/42/' + to);
    assert.equal(globalThis.history.calls.at(-1).kind, kind, `${from} → ${to}`);
  }
});

test('_writeHash: Rückblick ohne ID → Klick auf «Verlauf» ist ein Schritt, der gemerkte Reiter beim Öffnen nicht', () => {
  for (const [acted, kind] of [[true, 'push'], [false, 'replace']]) {
    const c = makeCtx({ hash: '#book/42/rueckblick' });
    c._hashInitialized = true;
    c._hashUserActed = acted;
    c._writeHash('#book/42/rueckblick/verlauf');
    assert.equal(globalThis.history.calls.at(-1).kind, kind);
  }
});

test('_hashCategory: anderes Buch → andere Kategorie (push)', () => {
  const c = makeCtx();
  assert.notEqual(c._hashCategory('#book/42/figuren'), c._hashCategory('#book/99/figuren'));
});

test('_hashCategory: jeder Rückblick-Eintrag ist eine eigene Kategorie (push)', () => {
  const c = makeCtx();
  // Übersicht, Eintrag 5 und Eintrag 8 unterscheiden sich alle → Browser-Zurück
  // navigiert schrittweise zwischen Einträgen und zur Kalender-Übersicht.
  assert.equal(c._hashCategory('#book/42/rueckblick'), '42:rueckblick');
  assert.equal(c._hashCategory('#book/42/rueckblick/5'), '42:rueckblick:5');
  assert.notEqual(c._hashCategory('#book/42/rueckblick/5'), c._hashCategory('#book/42/rueckblick/8'));
  assert.notEqual(c._hashCategory('#book/42/rueckblick/5'), c._hashCategory('#book/42/rueckblick'));
});

test('_hashCategory: jeder Abschnitt ist eine eigene Kategorie (push)', () => {
  const c = makeCtx();
  assert.notEqual(c._hashCategory('#book/42/page/7'), c._hashCategory('#book/42/page/8'));
});

// ── _writeHash ───────────────────────────────────────────────────────────────
test('_computeHash: Ansicht und Unter-Reiter stehen in der Adresse', () => {
  for (const [flag, nav, tabs, want] of [
    ['showOrteCard', {}, { orteTab: 'grid' }, 'orte/grid'],
    ['showOrteCard', {}, { orteTab: 'list' }, 'orte'],
    ['showSzenenCard', {}, { szenenTab: 'grid' }, 'szenen/grid'],
    ['showRechercheCard', {}, { rechercheTab: 'status' }, 'recherche/status'],
    ['showIdeenBoardCard', {}, { ideenBoardTab: 'list' }, 'ideen/list'],
    ['showTagebuchRueckblickCard', { rueckblickEntryId: 7 }, {}, 'rueckblick/7'],
    ['showTagebuchRueckblickCard', { rueckblickEntryId: 7 }, { rueckblickListTab: 'list' }, 'rueckblick/7/list'],
    ['showTagebuchRueckblickCard', { rueckblickEntryId: 7 }, { rueckblickTab: 'verlauf', rueckblickListTab: 'list' }, 'rueckblick/verlauf/list'],
    ['showMotivCard', { motivId: 5 }, { motivTab: 'graph', motivDetailTab: 'details' }, 'motiv/5'],
    ['showMotivCard', { motivId: 5 }, { motivTab: 'outline', motivDetailTab: 'occ' }, 'motiv/outline/5/occ'],
    ['showMotivCard', { motivId: 5 }, { motivTab: 'band', motivDetailTab: 'occ' }, 'motiv/band'],
    ['showMotivCard', {}, { motivDetailTab: 'occ' }, 'motiv'],
  ]) {
    const c = makeCtx();
    c.selectedBookId = 42;
    c[flag] = true;
    Object.assign(c.$store.nav, nav, { cardTab: tabs });
    assert.equal(c._computeHash(), '#book/42/' + want);
  }
  const c = makeCtx();
  c.showAdminSettingsCard = true;
  c.$store.nav.cardTab = { adminSettingsTab: 'provider', adminProviderTab: 'ollama' };
  assert.equal(c._computeHash(), '#admin/settings/provider/ollama');
  c.$store.nav.cardTab.adminSettingsTab = 'smtp';
  assert.equal(c._computeHash(), '#admin/settings/smtp');
});

test('_computeHash: gewählter Ort steht nur in der Liste in der Adresse, die Tabelle zeigt keinen', () => {
  const c = makeCtx();
  c.selectedBookId = 42; c.showOrteCard = true; c.selectedOrtId = 'ort_1';
  assert.equal(c._computeHash(), '#book/42/ort/ort_1');
  c.$store.nav.cardTab = { orteTab: 'grid' };
  assert.equal(c._computeHash(), '#book/42/orte/grid');
});

test('_hashCategory: Reiter-Segmente sind keine Einträge, Einträge mit Reiter bleiben derselbe', () => {
  const c = makeCtx();
  const cat = (h) => c._hashCategory('#book/42/' + h);
  assert.equal(cat('recherche/status'), cat('recherche'));
  assert.equal(cat('motiv/band'), cat('motiv'));
  assert.equal(cat('motiv/5/occ'), cat('motiv/5'));
  assert.equal(cat('motiv/outline/5'), cat('motiv/5'));
  assert.notEqual(cat('motiv/5'), cat('motiv/6'));
  assert.equal(cat('rueckblick/7/list'), cat('rueckblick/7'));
  assert.equal(cat('rueckblick/list'), cat('rueckblick'));
  assert.notEqual(cat('rueckblick/verlauf'), cat('rueckblick'));
});

test('_writeHash: erster Write → replaceState (kein neuer History-Eintrag)', () => {
  const c = makeCtx();
  c._writeHash('#book/42/figuren');
  assert.equal(globalThis.history.calls.length, 1);
  assert.equal(globalThis.history.calls[0].kind, 'replace');
});

test('_writeHash: Kategorie-Wechsel → pushState', () => {
  const c = makeCtx({ hash: '#book/42/figuren' });
  c._hashInitialized = true; // simuliere bereits initialisiert
  c._writeHash('#book/42/orte');
  assert.equal(globalThis.history.calls.at(-1).kind, 'push');
});

test('_writeHash: Reiter stellt sich selbst ein (Karte öffnet, Rückfall) → replaceState', () => {
  const c = makeCtx({ hash: '#book/42/figuren/alter' });
  c._hashInitialized = true;
  c._writeHash('#book/42/figuren/familie');
  assert.equal(globalThis.history.calls.at(-1).kind, 'replace');
});

test('_writeHash: Reiterwechsel des Users → pushState, je Aktion höchstens ein Schritt', () => {
  for (const [from, to] of [['#book/42/figuren/praesenz', '#book/42/figuren/alter'], ['#book/42/figuren/praesenz', '#book/42/figuren'],
    ['#book/42/plot', '#book/42/plot/links'], ['#profil', '#profil/ai'], ['#admin/usage', '#admin/usage/jobs'], ['#book/42/kapitel/1', '#book/42/kapitel/2']]) {
    const c = makeCtx({ hash: from });
    c._hashInitialized = true;
    c._hashUserActed = true;
    c._writeHash(to);
    assert.equal(globalThis.history.calls.at(-1).kind, 'push', `${from} → ${to}`);
    // Was die Karte danach von sich aus nachzieht, gehört zum selben Schritt.
    globalThis.location.hash = to;
    c._writeHash(from);
    assert.equal(globalThis.history.calls.at(-1).kind, 'replace', `${to} → ${from}`);
  }
});

test('_writeHash: Karte öffnet und stellt ihren gemerkten Reiter ein → ein Schritt', () => {
  const c = makeCtx({ hash: '#book/42/orte' });
  c._hashInitialized = true;
  c._hashUserActed = true;
  c._writeHash('#book/42/plot');
  globalThis.location.hash = '#book/42/plot';
  c._writeHash('#book/42/plot/links');
  assert.deepEqual(globalThis.history.calls.map(x => x.kind), ['push', 'replace']);
});

test('_onHashChange: nach Zurück gilt der alte Klick nicht mehr — ein Rückfall-Reiter kappt «Vorwärts» nicht', async () => {
  const c = makeCtx({ hash: '#book/42/figuren/familie' });
  c.selectedBookId = '42';
  c._hashInitialized = true;
  c._hashUserActed = true;
  c._applyHash = async () => {};
  await c._onHashChange({});
  c._writeHash('#book/42/figuren/figur');
  assert.equal(globalThis.history.calls.at(-1).kind, 'replace');
});

test('_writeHash: Abschnitt → anderer Abschnitt → pushState, Vollbild bleibt', () => {
  const c = makeCtx({ hash: '#book/42/page/7' });
  c._hashInitialized = true;
  let exits = 0;
  const prevDoc = globalThis.document;
  globalThis.document = { fullscreenElement: {}, exitFullscreen: async () => { exits++; } };
  try {
    c._writeHash('#book/42/page/8');
    assert.equal(globalThis.history.calls.at(-1).kind, 'push');
    assert.equal(exits, 0);
    globalThis.location.hash = '#book/42/page/8';
    c._writeHash('#book/42/orte');
    assert.equal(exits, 1);
  } finally { globalThis.document = prevDoc; }
});

test('_writeHash: leerer Hash → räumt URL via replaceState', () => {
  const c = makeCtx({ hash: '#book/42/figuren' });
  c._hashInitialized = true;
  c._writeHash('');
  const last = globalThis.history.calls.at(-1);
  assert.equal(last.kind, 'replace');
  assert.equal(last.url, '/');
});

test('_writeHash: identischer Hash → kein Call', () => {
  const c = makeCtx({ hash: '#book/42/figuren' });
  c._hashInitialized = true;
  c._writeHash('#book/42/figuren');
  assert.equal(globalThis.history.calls.length, 0);
});

// ── _applyHash (Deep-Link) ───────────────────────────────────────────────────
test('_applyHash: Deep-Link auf Profil → toggleUserSettingsCard', async () => {
  const c = makeCtx({ hash: '#profil' });
  await c._applyHash();
  assert.equal(c.showUserSettingsCard, true);
});

test('_applyHash: Deep-Link auf #book/42/figuren → setzt Buch + öffnet Figuren-Karte', async () => {
  const c = makeCtx({ hash: '#book/42/figuren' });
  await c._applyHash();
  assert.equal(String(c.selectedBookId), '42');
  assert.equal(c.showFiguresCard, true);
});

test('_applyHash: Deep-Link auf #book/42/figuren/lebenslauf → Reiter-Wunsch + Karte offen', async () => {
  events.length = 0;
  const c = makeCtx({ hash: '#book/42/figuren/lebenslauf' });
  await c._applyHash();
  assert.equal(c.showFiguresCard, true);
  const { takeCardRequest, CARD_REQUEST } = await import('../../public/js/cards/card-request.js');
  assert.equal(takeCardRequest(CARD_REQUEST.FIGUREN_TAB), 'lebenslauf');
});

test('_applyHash: unbekannter Figuren-Reiter fällt auf die Liste zurück', async () => {
  const c = makeCtx({ hash: '#book/42/figuren/quatsch' });
  await c._applyHash();
  const { takeCardRequest, CARD_REQUEST } = await import('../../public/js/cards/card-request.js');
  assert.equal(takeCardRequest(CARD_REQUEST.FIGUREN_TAB), 'liste');
});

test('_applyHash: Deep-Link auf #book/42/figur/7 → openFigurById', async () => {
  const c = makeCtx({ hash: '#book/42/figur/7' });
  await c._applyHash();
  assert.equal(String(c.selectedBookId), '42');
  assert.equal(c.selectedFigurId, '7');
  assert.equal(c.showFiguresCard, true);
});

test('_applyHash: Deep-Link auf #book/42/kapitel/123 → öffnet Kapitel-Review + setzt chapterId am Root', async () => {
  events.length = 0;
  const c = makeCtx({ hash: '#book/42/kapitel/123' });
  await c._applyHash();
  assert.equal(c.showKapitelReviewCard, true);
  // chapterId lebt am Root als SSoT — Hash-Router schreibt direkt, Sub liest
  // reaktiv via $app.kapitelReviewChapterId. Vor dem Partial-Load gibt es keinen
  // Listener für ein Event, daher kein Dispatch.
  assert.equal(c.kapitelReviewChapterId, '123');
});

test('Kapitelbewertung: geöffnete Bewertung steht in der Adresse, nur beim eigenen Kapitel', async () => {
  const c = makeCtx({ hash: '#book/42/kapitel/123/9' });
  await c._applyHash();
  assert.equal(c.showKapitelReviewCard, true);
  assert.equal(c.kapitelReviewChapterId, '123');
  assert.deepEqual(c.$store.nav.kapitelReviewOpen, { scope: '123', id: '9', fromHash: true });
  assert.equal(c._computeHash(), '#book/42/kapitel/123/9');
  c.kapitelReviewChapterId = '124';
  assert.equal(c._computeHash(), '#book/42/kapitel/124');
  // Zurück auf das Kapitel ohne Bewertung klappt zu.
  globalThis.location.hash = '#book/42/kapitel/123';
  await c._applyHash();
  assert.equal(c.$store.nav.kapitelReviewOpen, null);
});

test('Kapitelbewertung: geht die Karte nicht auf, bleibt keine Bewertung für später liegen', async () => {
  const c = makeCtx({ hash: '#book/42/kapitel/123/9' });
  c.toggleKapitelReviewCard = async () => {};
  c._maybeOpenBookOverview = async () => {};
  await c._applyHash();
  assert.equal(c.$store.nav.kapitelReviewOpen, null);
});

test('Buchbewertung: geöffnete Bewertung steht in der Adresse, ohne ID zugeklappt', async () => {
  const c = makeCtx({ hash: '#book/42/bewertung/9' });
  await c._applyHash();
  assert.equal(c.showBookReviewCard, true);
  assert.deepEqual(c.$store.nav.bookReviewOpen, { scope: '42', id: '9', fromHash: true });
  assert.equal(c._computeHash(), '#book/42/bewertung/9');
  c.selectedBookId = '99';
  assert.equal(c._computeHash(), '#book/99/bewertung');
  c.selectedBookId = '42';
  globalThis.location.hash = '#book/42/bewertung';
  await c._applyHash();
  assert.equal(c.$store.nav.bookReviewOpen, null);
});

test('_hashEntryGone: trifft mehrteilige IDs genau, nicht nur den Anfang', () => {
  const c = makeCtx({ hash: '#book/42/kapitel/123/99' });
  c.selectedBookId = 42;
  c.showKapitelReviewCard = true;
  c.kapitelReviewChapterId = '123';
  c._hashEntryGone('kapitel', '123/9', { notify: false });
  assert.equal(globalThis.history.calls.length, 0);
  c._hashEntryGone('kapitel', '123/99', { notify: false });
  assert.deepEqual(globalThis.history.calls, [{ kind: 'replace', url: '#book/42/kapitel/123' }]);
});

test('_applyHash: Deep-Link auf #book/42/werkstatt/7 → öffnet Werkstatt + dispatcht select-Event', async () => {
  events.length = 0;
  const c = makeCtx({ hash: '#book/42/werkstatt/7' });
  await c._applyHash();
  assert.equal(c.showFigurWerkstattCard, true);
  const sel = events.find(e => e.type === 'figur-werkstatt:select');
  assert.ok(sel, 'figur-werkstatt:select Event fehlt – Sub könnte draftId nicht erhalten');
  assert.equal(sel.detail.draftId, 7);
});

test('_applyHash: Deep-Link auf #book/42/werkstatt → öffnet Werkstatt ohne select-Event', async () => {
  events.length = 0;
  const c = makeCtx({ hash: '#book/42/werkstatt' });
  c.werkstattDraftId = 99; // alter Stand → muss geräumt werden
  await c._applyHash();
  assert.equal(c.showFigurWerkstattCard, true);
  assert.equal(c.werkstattDraftId, null);
  assert.ok(!events.find(e => e.type === 'figur-werkstatt:select'));
});

test('_applyHash: Deep-Link auf #book/42/page/7 → selectPage', async () => {
  const c = makeCtx({ hash: '#book/42/page/7' });
  c.pages = [{ id: 7, name: 'Seite 7' }];
  await c._applyHash();
  assert.equal(c.currentPage?.id, 7);
  assert.equal(c.showEditorCard, true);
});

test('_applyHash: fehlender Abschnitt → Meldung + URL per replace auf die offene Ansicht', async () => {
  const c = makeCtx({ hash: '#book/42/page/999' });
  c.selectedBookId = 42;
  c._initialApplyDone = true;
  c.pages = [{ id: 7, name: 'Seite 7' }];
  c.currentPage = c.pages[0];
  c.showEditorCard = true;
  const status = [];
  c.t = (k) => k;
  c._showJobToast = (m) => status.push(m.message);
  c._maybeOpenBookOverview = async () => {};
  await c._applyHash();
  assert.deepEqual(status, ['app.sectionGone']);
  assert.deepEqual(globalThis.history.calls, [{ kind: 'replace', url: '#book/42/page/7' }]);
});

test('_applyHash: Abschnittsliste leer (nicht geladen) → keine Falschmeldung, URL bleibt', async () => {
  const c = makeCtx({ hash: '#book/42/page/7' });
  c.selectedBookId = 42;
  c._initialApplyDone = true;
  c.t = (k) => k;
  c._showJobToast = () => assert.fail('darf nicht melden');
  let landed = 0;
  c._maybeOpenBookOverview = async () => { landed++; };
  await c._applyHash();
  assert.equal(landed, 1);
  assert.equal(globalThis.history.calls.length, 0);
});

test('_applyHash: unbekannte Buch-ID → no-op (kein Crash)', async () => {
  const c = makeCtx({ hash: '#book/999/figuren' });
  await c._applyHash();
  assert.equal(c.showFiguresCard, false);
});

test('_applyHash: leerer Hash → no-op', async () => {
  const c = makeCtx({ hash: '' });
  await c._applyHash();
  assert.equal(c.showFiguresCard, false);
  assert.equal(c.selectedBookId, null);
});

test('_applyHash: Buchwechsel per Hash (Zurück) läuft über _enterSelectedBook, mit gesetztem _applyingHash', async () => {
  const c = makeCtx({ hash: '#book/99/figuren' });
  c.selectedBookId = '42';
  c._initialApplyDone = true;
  const calls = [];
  c._resetBookScopedState = () => calls.push('reset');
  c.loadPages = async () => { calls.push('loadPages'); };
  c._enterSelectedBook = async function (id, opts) {
    calls.push(['enter', String(id), !!opts?.awaitRole, !!this._applyingHash, String(this.selectedBookId)]);
  };
  await c._applyHash();
  assert.deepEqual(calls, [['enter', '99', true, true, '99']]);
  assert.equal(c._applyingHash, 0);
  assert.equal(c.showFiguresCard, true);
});

test('_onHashChange: überlappende Sprünge — das Ende des ersten gibt den URL-Write nicht frei', async () => {
  const c = makeCtx({ hash: '#book/42/page/7' });
  c.selectedBookId = 42;
  c._initialApplyDone = true;
  c._hashInitialized = true;
  c.pages = [{ id: 7 }];
  let endFirst; let endSecond;
  c.selectPage = function (p) { this.currentPage = p; this.showEditorCard = true; return new Promise(r => { endFirst = r; }); };
  c.toggleOrteCard = function () {
    return new Promise(r => { endSecond = () => { this.showEditorCard = false; this.showOrteCard = true; r(); }; });
  };
  const first = c._onHashChange({});
  globalThis.location.hash = '#book/42/orte';
  const second = c._onHashChange({});
  endFirst();
  await first;
  c._updateHash();
  await Promise.resolve();
  assert.deepEqual(globalThis.history.calls, [], 'alte Ansicht darf das Ziel nicht überschreiben');
  endSecond();
  await second;
});

test('_onHashChange: ein überholter Sprung schaltet zuletzt um → das Ziel der URL wird nochmals hergestellt', async () => {
  const c = makeCtx({ hash: '#book/42/stats' });
  c.selectedBookId = 42;
  c._initialApplyDone = true;
  c._hashInitialized = true;
  c.showOrteCard = true;
  c._scrollToCardByKey = () => {};
  let release;
  const gate = new Promise(r => { release = r; });
  c.toggleBookStatsCard = async function () { await gate; this.showBookStatsCard = true; this.showOrteCard = false; };
  c.toggleOrteCard = async function () { this.showOrteCard = true; this.showBookStatsCard = false; };
  const first = c._onHashChange({});
  globalThis.location.hash = '#book/42/orte';
  await c._onHashChange({});
  release();
  await first;
  assert.equal(c._computeHash(), '#book/42/orte');
  assert.deepEqual(globalThis.history.calls, []);
});

for (const firstEndsLast of [false, true]) {
  test(`_onHashChange: überlappender Sprung auf den Rückblick ohne ID behält die Vorauswahl (erster endet ${firstEndsLast ? 'zuletzt' : 'zuerst'})`, async () => {
    const c = makeCtx({ hash: '#book/42/orte' });
    c.selectedBookId = 42;
    c._initialApplyDone = true;
    c._hashInitialized = true;
    c._scrollToCardByKey = () => {};
    c._closeOtherMainCards = () => {};
    const { calls } = globalThis.history;
    for (const kind of ['push', 'replace']) {
      globalThis.history[`${kind}State`] = (_s, _t, url) => {
        if (kind === 'replace' && url === globalThis.location.hash) return; // Besucht-Marke
        calls.push({ kind, url }); globalThis.location.hash = url;
      };
    }
    let endOrte; let endRueckblick;
    c.toggleOrteCard = function () { this.showOrteCard = true; return new Promise(r => { endOrte = r; }); };
    c.toggleTagebuchRueckblickCard = function () {
      this.showOrteCard = false;
      this.showTagebuchRueckblickCard = true;
      return new Promise(r => { endRueckblick = () => { c.$store.nav.rueckblickEntryId = 8; r(); }; });
    };
    const first = c._onHashChange({});
    globalThis.location.hash = '#book/42/rueckblick';
    const second = c._onHashChange({});
    for (const [end, done] of firstEndsLast ? [[endRueckblick, second], [endOrte, first]] : [[endOrte, first], [endRueckblick, second]]) {
      end();
      await done;
      await new Promise(r => setTimeout(r, 5));
    }
    assert.equal(c.$store.nav.rueckblickEntryId, 8, 'das zweite Anwenden darf die Vorauswahl nicht räumen');
    assert.deepEqual(calls, [{ kind: 'replace', url: '#book/42/rueckblick/8' }]);
  });
}

test('_applyHash: Karte während des Buchwechsels geöffnet → bleibt offen, URL zieht nach', async () => {
  const c = makeCtx({ hash: '#book/99' });
  c.selectedBookId = '42';
  c._initialApplyDone = true;
  c._hashInitialized = true;
  const closed = [];
  c._closeOtherMainCards = (k) => closed.push(k);
  c._maybeOpenBookOverview = () => closed.push('uebersicht');
  c.loadPages = async () => { c.showUserSettingsCard = true; };
  await c._applyHash();
  assert.deepEqual(closed, [], 'die Landung läuft nicht');
  let synced = 0;
  c._updateHash = () => { synced++; };
  await new Promise(r => setTimeout(r, 5));
  assert.equal(synced, 1);
});

// Adresse gewechselt, während das Buch lädt, `hashchange` dazu steht noch aus: die
// Landung des ersten Sprungs darf das neue Ziel nicht als ihr eigenes ersetzen.
test('_applyHash: neue Adresse während des Buchwechsels → der überholte Sprung landet nicht und überschreibt sie nicht', async () => {
  const c = makeCtx({ hash: '#book/99' });
  c.selectedBookId = '42';
  c._initialApplyDone = true;
  c._hashInitialized = true;
  c.loadPages = async () => { globalThis.location.hash = '#book/42'; };
  c._maybeOpenBookOverview = async () => { c.showBookOverviewCard = true; };
  await c._applyHash();
  assert.deepEqual(globalThis.history.calls, []);
  assert.equal(globalThis.location.hash, '#book/42');
});

test('_applyHash: Karte stand schon vor dem Buchwechsel offen → die Landung schliesst sie', async () => {
  const c = makeCtx({ hash: '#book/99' });
  c.selectedBookId = '42';
  c._initialApplyDone = true;
  c.showUserSettingsCard = true;
  const closed = [];
  c._closeOtherMainCards = (k) => closed.push(k);
  c._maybeOpenBookOverview = () => closed.push('uebersicht');
  await c._applyHash();
  assert.deepEqual(closed, ['none', 'uebersicht']);
});

test('_applyHash: Liste ohne ID zieht die URL nach, aber nur, wenn ihre Karte offen ist', async () => {
  for (const opens of [true, false]) {
    const c = makeCtx({ hash: '#book/42/szenen' });
    c.selectedBookId = '42';
    if (!opens) c.toggleSzenenCard = async () => {}; // Rolle/Buchtyp verweigert
    let synced = 0;
    c._updateHash = () => { synced++; };
    await c._applyHash();
    await new Promise(r => setTimeout(r, 5));
    assert.equal(synced, opens ? 1 : 0);
  }
});

// Öffnen dauert (Partial, Übergang): wählt der User in der Zeit ein Motiv, darf
// die Adresse von vorher die Auswahl nicht mehr aufheben bzw. überschreiben.
test('Motiv-Adresse: Auswahl während des Öffnens bleibt, sonst wird die Adresse angewandt', async () => {
  const selects = () => events.filter(e => e.type === 'motiv:select').map(e => e.detail.motifId);
  for (const args of [[], ['5']]) {
    const c = makeCtx();
    c._openCardOnUrlTab = async () => {};
    c._openCardOnUrlSubTab = async () => {};
    events.length = 0;
    await c._applyMotivHash(args);
    assert.deepEqual(selects(), [args[0] ?? null], 'ohne Eingriff: Adresse gilt');

    let resynced = 0;
    c._resyncAfterApply = () => { resynced++; };
    const pickDuringOpen = async () => { c.$store.nav.motivId = 7; };
    c._openCardOnUrlTab = pickDuringOpen;
    c._openCardOnUrlSubTab = pickDuringOpen;
    events.length = 0;
    await c._applyMotivHash(args);
    assert.deepEqual(selects(), [], 'Auswahl des Users bleibt');
    assert.equal(resynced, 1, 'die Adresse zieht auf die Auswahl nach');
    assert.equal(c.$store.nav.motivId, 7);
  }
});

test('Sprung zu einem Motiv: ein einziger Verlaufsschritt, direkt auf das Ziel', async () => {
  const { appNavigationMethods } = await import('../../public/js/app/app-navigation.js');
  const c = makeCtx();
  Object.assign(c, { _beginNavigation: appNavigationMethods._beginNavigation, _endNavigation: appNavigationMethods._endNavigation });
  c.selectedBookId = '42';
  c.$store.nav.motivId = 5; // zuletzt in der Motiv-Werkstatt gewählt
  c.toggleMotivCard = async () => { c.showMotivCard = true; };
  const written = [];
  c._writeHash = (h) => { written.push(h); };
  await appNavigationMethods.openMotifById.call(c, 7);
  assert.equal(written.length, 1);
  assert.match(written[0], /motiv\/7$/);
});

test('_onHashChange: ein frischer Link zählt nicht als Rückkehr, der markierte Eintrag schon', async () => {
  const c = makeCtx({ hash: '#book/42/page/7' });
  const seen = [];
  c._applyHash = async () => { seen.push(c._hashRevisit); };
  await c._onHashChange({});
  await c._onHashChange({});
  assert.deepEqual(seen, [false, true]);
});

test('_onHashChange: der Nachlauf überlappender Sprünge hält einen frischen Link nicht für eine Rückkehr', async () => {
  const c = makeCtx({ hash: '#book/42/stats' });
  c.selectedBookId = 42;
  c._initialApplyDone = true;
  c._hashInitialized = true;
  const seen = [];
  let release;
  const gate = new Promise(r => { release = r; });
  c._computeHash = () => '#book/42';
  c._openedByUserDuringJumps = () => false;
  c._applyHash = async () => { seen.push(c._hashRevisit); if (seen.length === 1) await gate; };
  const first = c._onHashChange({});
  globalThis.location.hash = '#book/42/orte';
  globalThis.history.state = null;
  await c._onHashChange({});
  release();
  await first;
  assert.deepEqual(seen, [false, false, false]);
});

test('Jede Karte: offene Karte → Adresse aus der Registry → dieselbe Karte', async () => {
  for (const card of EXCLUSIVE_CARDS.filter(c => c.hash || c.topHash || c.admin)) {
    const closed = Object.fromEntries(EXCLUSIVE_CARDS.map(c => [c.flag, false]));
    const c = Object.assign(makeCtx(), closed);
    c.selectedBookId = 42;
    c[card.flag] = true;
    const hash = c._computeHash();
    assert.equal(hash, card.hash ? '#book/42/' + card.hash : '#' + (card.topHash || 'admin/' + card.admin.slug), card.key);

    const d = Object.assign(makeCtx({ hash }), closed, { _initialApplyDone: true, _maybeOpenBookOverview: async () => {} });
    d.selectedBookId = 42;
    for (const e of EXCLUSIVE_CARDS) d[e.toggle] = async function () { this[e.flag] = true; };
    await d._applyHash();
    assert.deepEqual(EXCLUSIVE_CARDS.filter(e => d[e.flag]).map(e => e.key), [card.key], hash);
  }
});
