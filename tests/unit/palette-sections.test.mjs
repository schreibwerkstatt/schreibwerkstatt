// Sektions-Aufbau der Command-Palette (public/js/cards/palette-sections.js):
// Sichtbarkeit von Karten/Aktionen nach Rolle + Buchtyp, Auffüllen des
// „Zuletzt"-Blocks, Wortanfangs-Gate für Sekundärtexte, Kapitel-Sprungziel.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildPaletteSections, recentFeatures, visiblePaletteFeatures,
  visiblePaletteActions, matchFeatureFuzzy, RECENT_TARGET_COUNT, RECENT_MIN_COUNT,
  recencyBonus, cardLabelHit, RECENCY_BONUS_MAX, RECENCY_BONUS_SPAN,
} from '../../public/js/cards/palette-sections.js';
import { PROVIDERS } from '../../public/js/cards/palette-providers.js';
import { hasWordPrefix } from '../../public/js/cards/palette-fuzzy.js';
import { firstPageInChapter } from '../../public/js/book/tree/first-page.js';
import {
  DEFAULT_RECENT_KEYS, KOMPLETT_HIDDEN_BUCHTYPEN, REQUIRED_CONFIG_FLAGS, FEATURES, isFeatureAvailable, unavailabilityReasonKey,
} from '../../public/js/cards/feature-registry.js';

globalThis.Alpine ||= { store: () => ({ pages: [], tree: [], selectedBookId: 1 }) };
const de = JSON.parse(fs.readFileSync(new URL('../../public/js/i18n/de.json', import.meta.url), 'utf8'));
const t = (k) => de[k] || '';

const ctxFor = (over = {}) => ({
  selectedBookId: 1, pages: [{ id: 1 }], bookRole: 'owner',
  buchtyp: 'roman', cloudModelEffective: true, ...over,
});

const build = (query, ctx, extra = {}) => buildPaletteSections({
  query, ctx, devMode: false, recentFeatureKeys: [], recentPageIds: [],
  t, root: {}, providers: [], ...extra,
});

const actionKeys = (ctx, devMode = false) => visiblePaletteActions(ctx, devMode).map(a => a.key);

test('Komplett-Analyse: nur ab editor sichtbar, ohne Buch deaktiviert statt versteckt', () => {
  assert.ok(actionKeys(ctxFor({ bookRole: 'editor' })).includes('action.komplett'));
  assert.ok(!actionKeys(ctxFor({ bookRole: 'lektor' })).includes('action.komplett'));
  assert.ok(!actionKeys(ctxFor({ bookRole: 'viewer' })).includes('action.komplett'));
  const noBook = ctxFor({ selectedBookId: null, bookRole: null, pages: [] });
  assert.ok(actionKeys(noBook).includes('action.komplett'));
  const item = build('', noBook).find(s => s.key === 'app').items.find(i => i.key === 'action.komplett');
  assert.equal(item.available, false);
  assert.equal(item.reasonKey, 'palette.disabled.needBook');
});

test('Aktionen ohne minRole stehen auch Lesern offen', () => {
  const keys = actionKeys(ctxFor({ bookRole: 'viewer' }));
  assert.ok(keys.includes('action.theme.cycle'));
  assert.ok(keys.includes('action.logout'));
});

test('hiddenForBuchtyp versteckt auch Aktionen', () => {
  for (const typ of KOMPLETT_HIDDEN_BUCHTYPEN) {
    assert.ok(!actionKeys(ctxFor({ buchtyp: typ })).includes('action.komplett'), typ);
  }
});

test('requiresConfig: Karten und Aktionen fehlen ohne den Dienst', () => {
  const off = ctxFor({ config: {} });
  const on = ctxFor({ config: Object.fromEntries(REQUIRED_CONFIG_FLAGS.map(k => [k, true])) });
  const cards = (ctx) => visiblePaletteFeatures(ctx).map(f => f.key);
  assert.ok(!cards(off).includes('buchlandkarte'));
  assert.ok(cards(on).includes('buchlandkarte'));
  assert.ok(!actionKeys(off).includes('action.userSettings.ai'));
  assert.ok(actionKeys(on).includes('action.userSettings.ai'));
  // Ohne Buch-Rolle (Home-Screen) greift das Gate genauso.
  assert.ok(!cards({ ...off, bookRole: null }).includes('buchlandkarte'));
});

test('requiresConfig: Hilfe zeigt die Karte als nicht eingerichtet', () => {
  const feat = FEATURES.find(f => f.key === 'buchlandkarte');
  assert.equal(isFeatureAvailable(feat, ctxFor({ config: {} })), false);
  assert.equal(unavailabilityReasonKey(feat, ctxFor({ config: {} })), 'palette.disabled.needService');
  assert.equal(isFeatureAvailable(feat, ctxFor({ config: { semanticSearchEnabled: true } })), true);
});

test('REQUIRED_CONFIG_FLAGS sammelt jedes requiresConfig der Registry', () => {
  for (const k of ['semanticSearchEnabled', 'userAiAccessEnabled', 'languagetoolEnabled']) {
    assert.ok(REQUIRED_CONFIG_FLAGS.includes(k), k);
  }
});

test('devMode blendet Abmelden aus', () => {
  assert.ok(!actionKeys(ctxFor(), true).includes('action.logout'));
});

test('„Zuletzt": erst filtern, dann mit Defaults auffüllen', () => {
  const ctx = ctxFor();
  const visible = visiblePaletteFeatures(ctx);
  // tagebuchRueckblick ist im Roman unsichtbar und darf keinen Platz belegen.
  const recent = recentFeatures(['tagebuchRueckblick', 'stil'], visible).map(f => f.key);
  // Defaults füllen nur bis RECENT_MIN_COUNT auf, Genutztes darf mehr Plätze haben.
  assert.equal(recent.length, RECENT_MIN_COUNT);
  assert.equal(recent[0], 'stil');
  assert.ok(!recent.includes('tagebuchRueckblick'));
  assert.deepEqual(recent.slice(1), DEFAULT_RECENT_KEYS.filter(k => k !== 'stil').slice(0, 2));
});

test('„Zuletzt": keine Duplikate zwischen Tracking und Defaults', () => {
  const recent = recentFeatures([DEFAULT_RECENT_KEYS[0]], visiblePaletteFeatures(ctxFor())).map(f => f.key);
  assert.equal(new Set(recent).size, recent.length);
});

test('hasWordPrefix: nur zusammenhängend am Wortanfang, diakritik-tolerant', () => {
  assert.ok(hasWordPrefix('rück', 'Monats-Rückblick'));
  assert.ok(hasWordPrefix('ruck', 'Rückblick'));
  assert.ok(hasWordPrefix('blick', 'Ein Blick zurück'));
  assert.ok(!hasWordPrefix('blick', 'Rückblick'));
  assert.ok(!hasWordPrefix('rot', 'Prüft Ton und Tempo'));
  assert.ok(!hasWordPrefix('', 'egal'));
});

test('Sekundärtexte: Fuzzy-Subsequenz in der Beschreibung allein reicht nicht', () => {
  const tx = { 'l.label': 'Stil', 'l.desc': 'Prüft Rhythmus, Ton und Satzlängen' };
  const feat = { key: 'x', labelKey: 'l.label', descKey: 'l.desc' };
  const tt = (k) => tx[k] || '';
  assert.equal(matchFeatureFuzzy(feat, 'rot', tt), null);   // r…o…t nur verstreut
  const m = matchFeatureFuzzy(feat, 'rhyth', tt);            // Wortanfang in der Beschreibung
  assert.ok(m);
  assert.deepEqual(m.indices, []);
  const l = matchFeatureFuzzy(feat, 'stil', tt);             // Label schlägt Beschreibung
  assert.ok(l.score < m.score);
});

test('Mix-Modus: eine Treffer-Sektion, nach Score sortiert', () => {
  const secs = build('einst', ctxFor());
  const matches = secs.find(s => s.key === 'matches');
  assert.ok(matches && matches.items.length);
  const scores = matches.items.map(i => i.score);
  assert.deepEqual(scores, [...scores].sort((a, b) => a - b));
});

test('Befehls-Modus: leer nur Aktionen, mit Eingabe auch Karten', () => {
  const secs = build('>', ctxFor());
  assert.equal(secs.length, 1);
  assert.ok(secs[0].items.every(i => i.kind === 'action'));
  const plot = build('> plot', ctxFor());
  assert.equal(plot.length, 1);
  assert.equal(plot[0].key, 'commands');
  assert.equal(plot[0].items[0].key, 'plot');
});

test('firstPageInChapter: Kapitel ohne eigene Abschnitte springt ins erste Unterkapitel', () => {
  const p = { id: 9 };
  const tree = [
    { type: 'chapter', id: 1, depth: 1, pages: [] },
    { type: 'chapter', id: 2, depth: 2, pages: [] },
    { type: 'chapter', id: 3, depth: 3, pages: [p] },
    { type: 'chapter', id: 4, depth: 1, pages: [{ id: 10 }] },
  ];
  assert.equal(firstPageInChapter(tree, 1), p);
  assert.equal(firstPageInChapter(tree, '4').id, 10);
  // Teilbaum endet am nächsten Kapitel gleicher Tiefe.
  const leer = [{ type: 'chapter', id: 1, depth: 1, pages: [] }, { type: 'chapter', id: 2, depth: 1, pages: [p] }];
  assert.equal(firstPageInChapter(leer, 1), null);
  assert.equal(firstPageInChapter(tree, 99), null);
});

test('Recency-Bonus: zuletzt geöffnete Karte gewinnt den knappen Abstand', () => {
  const order = (recent) => build('buch', ctxFor(), { recentFeatureKeys: recent })
    .find(s => s.key === 'matches').items.map(i => i.key);
  // Ohne Nutzung entscheidet die Label-Länge (Buch-Chat ist am kürzesten).
  assert.equal(order([])[0], 'bookchat');
  // Wer zuletzt den Buchorganizer geöffnet hat, bekommt ihn oben.
  assert.equal(order(['bookOrganizer'])[0], 'bookOrganizer');
  assert.equal(order(['plot', 'bookEditor'])[0], 'bookEditor');
});

test('Recency-Bonus schiebt keinen schwachen Treffer vor einen klaren Label-Treffer', () => {
  // «einst»: Label-Präfix «Einstellungen» vs. Hilfe nur über das Alias «einstieg».
  const items = build('einst', ctxFor(), { recentFeatureKeys: ['help'] })
    .find(s => s.key === 'matches').items;
  assert.equal(items[0].key, 'bookSettings');
});

test('recencyBonus: linear über RECENCY_BONUS_SPAN Plätze, danach null', () => {
  const keys = Array.from({ length: 15 }, (_, i) => 'k' + i);
  assert.equal(recencyBonus('k0', keys), RECENCY_BONUS_MAX);
  assert.ok(recencyBonus('k1', keys) < RECENCY_BONUS_MAX);
  assert.equal(recencyBonus('k' + RECENCY_BONUS_SPAN, keys), 0);
  assert.equal(recencyBonus('fehlt', keys), 0);
  assert.equal(recencyBonus('k0', null), 0);
});

test('Zuletzt: ausgeblendete Karten machen Platz für die nächst-jüngeren, nicht für Defaults', () => {
  // Den Tagebuch-Rückblick gibt es im Roman nicht; die vierte getrackte Karte rückt nach.
  const visible = visiblePaletteFeatures(ctxFor());
  const tracked = ['tagebuchRueckblick', 'plot', 'motiv', 'recherche', 'stil'];
  assert.ok(!visible.some(f => f.key === 'tagebuchRueckblick'), 'Annahme: Rückblick im Roman ausgeblendet');
  assert.deepEqual(recentFeatures(tracked, visible).map(f => f.key), ['plot', 'motiv', 'recherche', 'stil']);
});

test('Mix-Modus: Volltext fragt nicht mit, wenn die Eingabe ein Karten-Label anfängt', () => {
  let searched = [];
  const ft = { key: 'fulltext', sectionKey: 'x', mixMinLength: 3, mixSkipOnCardLabel: true, search: (_r, q) => { searched.push(q); return []; } };
  build('buch', ctxFor(), { providers: [ft] });
  build('ideen', ctxFor(), { providers: [ft] });
  assert.deepEqual(searched, []);
  build('Urs', ctxFor(), { providers: [ft] });   // Figurenname, kein Karten-Label
  assert.deepEqual(searched, ['Urs']);
  assert.equal(cardLabelHit([{ labelKey: 'tile.bookchat' }], 'chat', t), true);
  assert.equal(cardLabelHit([{ labelKey: 'tile.bookchat' }], 'hat', t), false);
});

// ── Rangfolge Karte gegen Name ───────────────────────────────────────────────
// Kartentreffer standen immer zuerst: «cora» + Enter öffnete den Buchorganizer
// (Bu-c-h-or-g-a-nizer), obwohl ein Ort genau so heisst.
const catalogRoot = (figuren = [], orte = []) => ({
  $store: { catalog: { figuren, orte, szenen: [], globalZeitstrahl: [] }, nav: { werkstattDrafts: [] } },
});
const NAMES = PROVIDERS.filter(p => p.key === 'figuren' || p.key === 'orte');
const mixed = (q, root) => build(q, ctxFor(), { providers: NAMES, root });
const first = (secs) => secs[0]?.items[0];

test('Name schlägt verstreuten Kartentreffer', () => {
  const root = catalogRoot([{ id: 'f1', name: 'Urs Meier' }, { id: 'f2', name: 'Lena' }, { id: 'f3', name: 'Mark' }], [{ id: 'o1', name: 'Cora' }]);
  assert.equal(first(mixed('cora', root)).key, 'ort:o1');
  assert.equal(first(mixed('Urs', root)).key, 'figur:f1');
  assert.equal(first(mixed('lena', root)).key, 'figur:f2');
  // «mark» ist nur der Anfang des Alias «markdown», aber der ganze Name.
  assert.equal(first(mixed('mark', root)).key, 'figur:f3');
});

test('Karte bleibt vorn, wenn die Eingabe ihr Label trifft', () => {
  const root = catalogRoot([{ id: 'f1', name: 'Buch' }, { id: 'f2', name: 'Recha' }, { id: 'f3', name: 'Plot' }], [{ id: 'o1', name: 'Landkirche' }]);
  assert.equal(first(mixed('buch', root)).kind, 'toggle');
  assert.equal(first(mixed('rec', root)).key, 'recherche');
  assert.equal(first(mixed('plot', root)).key, 'plot');
  // Zusammenhängend mitten im Kompositum «Buchlandkarte».
  const on = ctxFor({ config: Object.fromEntries(REQUIRED_CONFIG_FLAGS.map(k => [k, true])) });
  assert.equal(first(build('landk', on, { providers: NAMES, root })).key, 'buchlandkarte');
});

test('Genauer Name steht vor längeren Namen anderer Art', () => {
  const root = catalogRoot([{ id: 'f1', name: 'Tante Cora' }], [{ id: 'o1', name: 'Cora' }]);
  assert.deepEqual(mixed('cora', root).slice(0, 2).map(s => s.key), ['orte', 'figuren']);
});

// ── Tippfehler, Wortfolge ────────────────────────────────────────────────────
test('Tippfehler: Eingaben, die auf Prod ins Leere liefen, finden ihre Karte', () => {
  const has = (q, key) => (build(q, ctxFor())[0]?.items || []).some(i => i.key === key);
  assert.ok(has('buchpor', 'bookOrganizer'));
  assert.ok(has('Bucvhedi', 'bookEditor'));
  assert.ok(has('wrotschatz', 'wortschatz'));
  assert.equal(build('qqqqqq', ctxFor()).length, 0);
});

test('Tippfehler gilt auch für Namen, aber nur ohne guten Treffer', () => {
  const root = catalogRoot([{ id: 'f1', name: 'Ferdinand' }]);
  assert.equal(first(mixed('Ferdniand', root)).key, 'figur:f1');
  assert.equal(first(build('@Ferdniand', ctxFor(), { providers: PROVIDERS, root })).key, 'figur:f1');
  assert.equal(first(mixed('Figuren', catalogRoot([{ id: 'f2', name: 'Figoren' }]))).key, 'figuren');
  assert.ok(!mixed('Figuren', catalogRoot([{ id: 'f2', name: 'Figoren' }])).some(s => s.key === 'figuren'));
});

test('Wortfolge ist egal: «export pdf» findet den PDF-Export', () => {
  assert.ok(build('export pdf', ctxFor())[0].items.slice(0, 2).some(i => i.key === 'pdfExport'));
  assert.equal(first(mixed('meier urs', catalogRoot([{ id: 'f1', name: 'Urs Meier' }]))).key, 'figur:f1');
});

// ── Reiter-Einträge ──────────────────────────────────────────────────────────
test('Reiter-Einträge erscheinen nur, wenn die Eingabe den Reiter meint', () => {
  const keys = (q) => (build(q, ctxFor())[0]?.items || []).map(i => i.key);
  const tabs = (q, fam) => keys(q).filter(k => k.startsWith(fam));
  assert.deepEqual(tabs('buch', 'action.bookSettings.'), ['action.bookSettings.book']);
  assert.deepEqual(tabs('bucheinst', 'action.bookSettings.'), []);
  assert.equal(keys('bucheinst')[0], 'bookSettings');
  assert.equal(keys('Bucheinstellungen: Publikation')[0], 'action.bookSettings.publication');
  assert.equal(keys('PDF-Export: Cover')[0], 'action.pdfExport.cover');
  // «Druck» trägt den Alias «pdf/x» — «pdf export» meint trotzdem die Karte.
  assert.deepEqual(tabs('pdf export', 'action.pdfExport.'), []);
  assert.deepEqual(tabs('pdf/x', 'action.pdfExport.'), ['action.pdfExport.print']);
  // «Mein Profil» hat keine eigene Karte in der Palette: ein Vertreter bleibt.
  assert.deepEqual(tabs('mein profil', 'action.userSettings.'), ['action.userSettings.general']);
});

// ── Startliste ───────────────────────────────────────────────────────────────
test('Startliste: bis RECENT_TARGET_COUNT genutzte Karten, danach nicht doppelt', () => {
  const recentKeys = ['plot', 'motiv', 'recherche', 'stil', 'wortschatz', 'figuren', 'orte'];
  const secs = build('', ctxFor(), { recentFeatureKeys: recentKeys });
  assert.equal(RECENT_TARGET_COUNT, 6);
  assert.deepEqual(secs[0].items.map(i => i.key), recentKeys.slice(0, 6));
  const toggles = secs.flatMap(s => s.items).filter(i => i.kind === 'toggle').map(i => i.key);
  assert.equal(new Set(toggles).size, toggles.length);
});

test('Startliste: buchübergreifende Einträge vor den Kartengruppen, nicht doppelt', () => {
  const secs = build('', ctxFor());
  const at = (k) => secs.findIndex(s => s.key === k);
  assert.deepEqual(secs[at('acrossBooks')].items.map(i => i.key), ['action.myBooks', 'action.myStats', 'action.autorenprofil']);
  assert.ok(at('acrossBooks') < at('review'));
  assert.ok(!secs[at('app')].items.some(i => i.key === 'action.myBooks'));
});

test('Startliste: der gerade offene Abschnitt fehlt unter «Zuletzt besucht»', () => {
  const ctx = ctxFor({ pages: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }] });
  const secs = build('', ctx, { recentPageIds: [1, 2], openPageId: 1 });
  assert.deepEqual(secs.find(s => s.key === 'recentPages').items.map(i => i.key), ['page:2']);
});
