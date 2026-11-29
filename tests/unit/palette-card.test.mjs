// Command-Palette-Karte (public/js/cards/palette-card.js): Tastatur im Input
// und Leerzustand der Liste. Alpine ist gestubbt; die Karte wird über die
// registrierte Factory instanziiert.
import test from 'node:test';
import assert from 'node:assert/strict';

let factory;
const nav = { selectedBookId: 1 };
globalThis.window = globalThis.window || {};
globalThis.window.Alpine = { data: (_n, f) => { factory = f; }, store: () => nav };
globalThis.window.addEventListener = globalThis.window.addEventListener || (() => {});
globalThis.Alpine = globalThis.window.Alpine;

const { registerPaletteCard } = await import('../../public/js/cards/palette-card.js');
const { PROVIDERS } = await import('../../public/js/cards/palette-providers.js');
registerPaletteCard();
const FT = PROVIDERS.find(p => p.key === 'fulltext');

function keyEvent(key, extra = {}) {
  const ev = { key, keyCode: 0, isComposing: false, shiftKey: false, stopped: false, prevented: false, ...extra };
  ev.stopPropagation = () => { ev.stopped = true; };
  ev.preventDefault = () => { ev.prevented = true; };
  return ev;
}

test('Esc während IME-Komposition: Palette bleibt offen, Event geht an niemanden weiter', () => {
  // Der Overlay-Handler (@keydown.escape) und window-Esc-Handler (Vollbild)
  // prüfen keine Komposition — die Taste darf sie gar nicht erst erreichen.
  const c = factory();
  let closed = 0;
  c.closePalette = () => { closed++; };
  for (const ev of [keyEvent('Escape', { isComposing: true }), keyEvent('Escape', { keyCode: 229 })]) {
    c.onPaletteKeydown(ev);
    assert.equal(ev.stopped, true);
    assert.equal(ev.prevented, false);
  }
  assert.equal(closed, 0);
});

test('Esc ohne Komposition schliesst und stoppt', () => {
  const c = factory();
  let closed = 0;
  c.closePalette = () => { closed++; };
  const ev = keyEvent('Escape');
  c.onPaletteKeydown(ev);
  assert.equal(closed, 1);
  assert.equal(ev.stopped, true);
});

test('Leerzustand: «Suche läuft» nur, wenn die Volltextsuche zur aktuellen Eingabe läuft', () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => new Promise(() => {});
  try {
    const c = factory();
    c.paletteSections = () => [];
    FT.search({}, 'abcd', (k) => k);           // ältere, noch laufende Anfrage
    c.paletteQuery = 'abcd';
    assert.equal(c.paletteEmptyState(), 'searching');
    c.paletteQuery = 'ab';                      // unter mixMinLength: keine Volltextsuche
    assert.equal(c.paletteEmptyState(), 'empty');
    c.paletteQuery = '?a';
    assert.equal(c.paletteEmptyState(), 'empty');
  } finally {
    FT.cancel();
    globalThis.fetch = realFetch;
  }
});

test('Leerzustand: Fehler der Volltextsuche heisst «error», nicht «Keine Treffer»', () => {
  const c = factory();
  c.paletteSections = () => [];
  try {
    FT._cache = { key: 'abc|1', items: [], more: false, error: true };
    c.paletteQuery = 'abc';
    assert.equal(c.paletteEmptyState(), 'error');
  } finally {
    FT.cancel();
  }
});
