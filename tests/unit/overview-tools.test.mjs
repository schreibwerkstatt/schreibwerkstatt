// Werkzeug-Kachel der Buch-Übersicht (public/js/book-overview/tools.js):
// dieselben Karten wie die Palette, nach Registry-Gruppen, ohne Übersicht/Hilfe.
import test from 'node:test';
import assert from 'node:assert/strict';
import { toolGroups } from '../../public/js/book-overview/tools.js';
import { visiblePaletteFeatures } from '../../public/js/cards/palette-sections.js';
import { FEATURE_GROUPS, REQUIRED_CONFIG_FLAGS } from '../../public/js/cards/feature-registry.js';

const ctxFor = (over = {}) => ({
  selectedBookId: 1, pages: [{ id: 1 }], bookRole: 'owner', buchtyp: 'roman', cloudModelEffective: true,
  config: Object.fromEntries(REQUIRED_CONFIG_FLAGS.map(k => [k, true])), ...over,
});
const keysOf = (groups) => groups.flatMap(g => g.items.map(f => f.key));

test('Kachel zeigt genau die Palette-Karten, ohne Übersicht, Hilfe und Einstieg', () => {
  const visible = visiblePaletteFeatures(ctxFor());
  const keys = keysOf(toolGroups(visible));
  for (const k of ['overview', 'help', 'onboarding']) assert.ok(!keys.includes(k), k);
  const expected = visible.map(f => f.key).filter(k => !['overview', 'help', 'onboarding'].includes(k));
  assert.deepEqual([...keys].sort(), [...expected].sort());
});

test('Gruppen in Registry-Reihenfolge, ohne App-Gruppe und ohne leere Gruppen', () => {
  const groups = toolGroups(visiblePaletteFeatures(ctxFor()));
  const order = groups.map(g => g.group);
  assert.deepEqual(order, FEATURE_GROUPS.filter(g => order.includes(g)));
  assert.ok(!order.includes('app'));
  assert.ok(groups.every(g => g.items.length > 0 && g.labelKey));
});

test('Buchtyp filtert wie in der Palette (Journalismus: kein Plot, keine Figuren)', () => {
  const keys = keysOf(toolGroups(visiblePaletteFeatures(ctxFor({ buchtyp: 'journalismus' }))));
  assert.ok(!keys.includes('plot'));
  assert.ok(!keys.includes('figuren'));
  assert.ok(keys.includes('titelwerkstatt'));
});

test('Betrachter sieht nur Karten ab Rolle viewer', () => {
  const keys = keysOf(toolGroups(visiblePaletteFeatures(ctxFor({ bookRole: 'viewer' }))));
  assert.ok(keys.includes('export'));
  assert.ok(!keys.includes('figuren'));
});
