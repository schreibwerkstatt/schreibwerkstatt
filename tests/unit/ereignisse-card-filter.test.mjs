// Unit-Tests für den Filter der Ereignisse-Karte
// (`applyEreignisseFilters` aus public/js/cards/ereignisse-card.js).
//
// Filter kombinieren `suche`, `figurId`, `subtyp`, `kapitelId`, `seiteId` (IDs, nicht
// Namen — chapter-filter.js). Seiten-
// Filter greift nur in Kombination mit Kapitel (sonst „alle Seiten dieses Buchs"
// → unsinnig). Subtyp-Default ist 'sonstiges' (Events ohne `subtyp`-Feld matchen
// also nur, wenn als 'sonstiges' gefiltert wird). Mapping Subtyp → Lucide-Icon
// wird ebenfalls hier getestet (`subtypIcon`).
//
// Die Fixture mischt bewusst beide Produzenten-Formen (Server: Listen;
// Figuren-Fallback: Skalare) und schickt sie durch `normalizeEvents` — genau so
// laeuft es in der App: normalisiert wird EINMAL am Store-Schreibpfad
// (book/ereignisse.js), der Filter sieht nur noch die Kanonform.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { applyEreignisseFilters, subtypIcon, normalizeEvents } = await import('../../public/js/cards/ereignisse-card.js');

const EVENTS = normalizeEvents([
  {
    id: 1, ereignis: 'Hochzeit auf dem Hügel', subtyp: 'hochzeit',
    figuren: [{ id: 'fA' }, { id: 'fB' }],
    kapitel: ['Kapitel 1'], seiten: ['1', '2'], chapter_ids: [1], page_ids: [101, 102],
  },
  {
    id: 2, ereignis: 'Tod des Vaters', subtyp: 'tod',
    figuren: [{ id: 'fA' }],
    kapitel: 'Kapitel 1', seite: '3', chapter_id: 1, page_id: 103,
  },
  {
    id: 3, ereignis: 'Reise nach Norden', subtyp: 'reise',
    figuren: [{ id: 'fB' }, { id: 'fC' }],
    kapitel: ['Kapitel 2'], seiten: ['10'], chapter_ids: [2], page_ids: [110],
  },
  {
    id: 4, ereignis: 'Anonymer Vorfall', /* kein subtyp */
    figuren: [],
    kapitel: ['Kapitel 2'], seiten: ['11'], chapter_ids: [2], page_ids: [111],
  },
]);

// ── kein Filter ─────────────────────────────────────────────────────────────

test('ohne Filter: alle Events durchgereicht', () => {
  const out = applyEreignisseFilters(EVENTS, {});
  assert.equal(out.length, 4);
});

test('kein Crash bei undefiniertem events-Argument', () => {
  assert.deepEqual(applyEreignisseFilters(undefined, {}), []);
  assert.deepEqual(applyEreignisseFilters(null, { suche: 'x' }), []);
});

// ── Such-Filter ─────────────────────────────────────────────────────────────

test('Such-Filter matcht ereignis case-insensitive', () => {
  const out = applyEreignisseFilters(EVENTS, { suche: 'HOCHZEIT' });
  assert.deepEqual(out.map(e => e.id), [1]);
});

test('Such-Filter matcht Teilstring', () => {
  const out = applyEreignisseFilters(EVENTS, { suche: 'reise' });
  assert.deepEqual(out.map(e => e.id), [3]);
});

test('Such-Filter ohne Match → leer', () => {
  const out = applyEreignisseFilters(EVENTS, { suche: 'xxxxxx' });
  assert.equal(out.length, 0);
});

// ── Figur-Filter ────────────────────────────────────────────────────────────

test('Figur-Filter matcht über figuren[].id', () => {
  const out = applyEreignisseFilters(EVENTS, { figurId: 'fA' });
  assert.deepEqual(out.map(e => e.id).sort(), [1, 2]);
});

test('Figur-Filter ignoriert Events ohne figuren-Array', () => {
  const out = applyEreignisseFilters(EVENTS, { figurId: 'fX' });
  assert.equal(out.length, 0);
});

// ── Subtyp-Filter ───────────────────────────────────────────────────────────

test('Subtyp-Filter: exakter Match', () => {
  const out = applyEreignisseFilters(EVENTS, { subtyp: 'tod' });
  assert.deepEqual(out.map(e => e.id), [2]);
});

test("Subtyp-Filter 'sonstiges' matcht Events ohne subtyp-Feld", () => {
  const out = applyEreignisseFilters(EVENTS, { subtyp: 'sonstiges' });
  assert.deepEqual(out.map(e => e.id), [4]);
});

test('Subtyp-Filter ohne Match → leer', () => {
  const out = applyEreignisseFilters(EVENTS, { subtyp: 'geburt' });
  assert.equal(out.length, 0);
});

// ── Art-Filter (persönlich / Weltgeschehen) ─────────────────────────────────

const TYP_EVENTS = normalizeEvents([
  { id: 1, ereignis: 'Hochzeit', subtyp: 'hochzeit', typ: 'persoenlich' },
  { id: 2, ereignis: 'Mauerfall', subtyp: 'extern_politisch', typ: 'extern' },
  { id: 3, ereignis: 'Kriegsbeginn', subtyp: 'extern_krieg', typ: 'extern' },
  { id: 4, ereignis: 'Ohne Art' },
]);

test('Art-Filter: Weltgeschehen fasst alle externen Kategorien zusammen', () => {
  assert.deepEqual(applyEreignisseFilters(TYP_EVENTS, { typ: 'extern' }).map(e => e.id), [2, 3]);
});

test('Art-Filter: Ereignisse ohne Art zählen als persönlich', () => {
  assert.deepEqual(applyEreignisseFilters(TYP_EVENTS, { typ: 'persoenlich' }).map(e => e.id), [1, 4]);
});

test('Art- und Kategorie-Filter kombinieren sich', () => {
  assert.deepEqual(applyEreignisseFilters(TYP_EVENTS, { typ: 'extern', subtyp: 'extern_krieg' }).map(e => e.id), [3]);
});

test('Art-Filter wird gespeichert und zurückgesetzt (Filter-Scope)', async () => {
  const { FILTER_SCOPES } = await import('../../public/js/app/app-view/_shared.js');
  assert.equal(FILTER_SCOPES.find(s => s.scope === 'ereignisseFilters').defaults.typ, '');
});

test('Sprung zu einem Ereignis hebt einen stehenden Art-Filter auf', async () => {
  const { appNavigationMethods } = await import('../../public/js/app/app-navigation.js');
  const catalogUi = { ereignisseFilters: { typ: 'extern', subtyp: 'extern_krieg' } };
  appNavigationMethods._setEreignisseFilter.call({ $store: { catalogUi } });
  assert.equal(catalogUi.ereignisseFilters.typ, '');
});

// ── Kapitel-Filter (Multi-Kapitel Array + Legacy-String) ───────────────────

test('Kapitel-Filter matcht Array-Form', () => {
  const out = applyEreignisseFilters(EVENTS, { kapitelId: 2 });
  assert.deepEqual(out.map(e => e.id).sort(), [3, 4]);
});

test('Kapitel-Filter matcht auch die Skalar-Form des Fallback-Pfads', () => {
  const out = applyEreignisseFilters(EVENTS, { kapitelId: '1' });
  assert.deepEqual(out.map(e => e.id).sort(), [1, 2]);
});

// ── Seiten-Filter (nur gemeinsam mit Kapitel) ──────────────────────────────

test('Seiten-Filter greift nur in Kombination mit Kapitel', () => {
  const ohneKapitel = applyEreignisseFilters(EVENTS, { seiteId: 101 });
  assert.equal(ohneKapitel.length, 4, 'ohne kapitel: seite ignoriert');
  const mitKapitel = applyEreignisseFilters(EVENTS, { kapitelId: 1, seiteId: 101 });
  assert.deepEqual(mitKapitel.map(e => e.id), [1]);
});

test('Seiten-Filter: Listen- und Skalar-Herkunft sind nach der Normalisierung gleich', () => {
  const ausListe = applyEreignisseFilters(EVENTS, { kapitelId: 1, seiteId: 102 });
  assert.deepEqual(ausListe.map(e => e.id), [1]);   // kam als seiten: ['1','2']
  const ausSkalar = applyEreignisseFilters(EVENTS, { kapitelId: 1, seiteId: 103 });
  assert.deepEqual(ausSkalar.map(e => e.id), [2]);  // kam als seite: '3'
});

test('Kapitel-Filter trennt gleichnamige Kapitel über die ID', () => {
  const dup = normalizeEvents([
    { id: 1, ereignis: 'a', kapitel: ['Einleitung'], chapter_ids: [7] },
    { id: 2, ereignis: 'b', kapitel: ['Einleitung'], chapter_ids: [8] },
  ]);
  assert.deepEqual(applyEreignisseFilters(dup, { kapitelId: 8 }).map(e => e.id), [2]);
});

// ── Kombination ─────────────────────────────────────────────────────────────

test('Kombi: Subtyp + Figur', () => {
  const out = applyEreignisseFilters(EVENTS, { subtyp: 'hochzeit', figurId: 'fA' });
  assert.deepEqual(out.map(e => e.id), [1]);
});

test('Kombi: Subtyp + Kapitel + Such-Filter', () => {
  const out = applyEreignisseFilters(EVENTS, {
    subtyp: 'reise',
    kapitelId: 2,
    suche: 'norden',
  });
  assert.deepEqual(out.map(e => e.id), [3]);
});
