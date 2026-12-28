// Zeile «… sinngemäss suchen» der Command-Palette (public/js/cards/palette-semantic.js):
// wann sie erscheint, wo sie steht und was sie öffnet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPaletteSections } from '../../public/js/cards/palette-sections.js';
import { isQuestion } from '../../public/js/cards/palette-semantic.js';

globalThis.Alpine ||= { store: () => ({ pages: [], tree: [], selectedBookId: 1 }) };
const t = (k, p) => (p?.q ? `${k}:${p.q}` : k);
const ctxFor = (over = {}) => ({
  selectedBookId: 1, pages: [{ id: 1 }], bookRole: 'owner', buchtyp: 'roman', cloudModelEffective: true,
  config: { semanticSearchEnabled: true }, ...over,
});
const hit = { key: 'fts:page:1', label: 'Treffer', score: 0, indices: [], available: true };
const fulltext = { key: 'fulltext', sectionKey: 'palette.section.fulltext', search: () => [hit] };
const build = (query, ctx = ctxFor(), providers = [fulltext]) => buildPaletteSections({
  query, ctx, devMode: false, recentFeatureKeys: [], recentPageIds: [], t, root: {}, providers,
});
const keys = (sections) => sections.map(s => s.key);

test('Frage: die Zeile steht zuerst, Enter öffnet die Suchkarte sinngemäss', () => {
  const sections = build('Wann ist das Daily von Stefan?');
  assert.equal(sections[0].key, 'semantic');
  const calls = [];
  sections[0].items[0].run({ openSearchWithQuery: (...a) => calls.push(a) });
  assert.deepEqual(calls, [['Wann ist das Daily von Stefan?', null, 'semantic']]);
});

test('mehrere Wörter ohne Frage: die Zeile steht hinter allen Treffern', () => {
  const k = keys(build('Cora Blasen'));
  assert.equal(k.at(-1), 'semantic');
  assert.ok(k.includes('fulltext'));
});

test('ein Wort, leere Eingabe und Befehls-Modus: keine Zeile', () => {
  for (const q of ['', 'landk', 'Stefan?', '> export pdf jetzt']) assert.ok(!keys(build(q)).includes('semantic'), q);
});

test('ohne Bedeutungssuche oder ohne Buch: keine Zeile', () => {
  const q = 'wann ist das daily';
  assert.ok(!keys(build(q, ctxFor({ config: { semanticSearchEnabled: false } }))).includes('semantic'));
  assert.ok(!keys(build(q, ctxFor({ selectedBookId: null }))).includes('semantic'));
});

test('isQuestion: Fragezeichen oder Fragewort ab drei Wörtern', () => {
  assert.ok(isQuestion('hat Stefan ein Natel?'));
  assert.ok(isQuestion('welches auto fuhr stefan'));
  assert.ok(isQuestion('when does the meeting start'));
  assert.ok(!isQuestion('wo Stefan'));
  assert.ok(!isQuestion('sexuelle gewalt'));
});
