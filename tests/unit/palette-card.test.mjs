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

const { registerPaletteCard, paletteCloseMeta, isBlockedPaletteChord } = await import('../../public/js/cards/palette-card.js');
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
    // Die Volltextsuche sucht erst ab zwei Zeichen — «Keine Treffer» wäre falsch.
    for (const q of ['?', '?a', '? a ']) {
      c.paletteQuery = q;
      assert.equal(c.paletteEmptyState(), 'short', q);
    }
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

test('Volltextausfall bleibt sichtbar, wenn andere Treffer da sind', () => {
  const c = factory();
  try {
    FT._cache = { key: 'abc|1', items: [], more: false, error: true };
    c.paletteQuery = 'abc';
    c.paletteSections = () => [{ key: 'orte', items: [{}] }];
    assert.equal(c.paletteFulltextFailed(), true);
    c.paletteQuery = 'abd';
    assert.equal(c.paletteFulltextFailed(), false);
    // Ohne Treffer sagt es schon der Leerzustand.
    c.paletteQuery = 'abc';
    c.paletteSections = () => [];
    assert.equal(c.paletteFulltextFailed(), false);
  } finally {
    FT.cancel();
  }
});

test('⌘K bei offener Palette: Eingabe und Rückkehr-Ziel bleiben, Fokus zurück ins Suchfeld', () => {
  const c = factory();
  const calls = [];
  const editor = { focus() {} };
  c.paletteOpen = true;
  c.paletteQuery = 'plot';
  c._returnFocusEl = editor;
  c.$refs = { paletteInput: { focus: () => calls.push('focus'), select: () => calls.push('select') } };
  c.openPalette();
  assert.equal(c.paletteQuery, 'plot');
  assert.equal(c._returnFocusEl, editor);
  assert.deepEqual(calls, ['focus', 'select']);
});

test('Chords der offenen Palette erreichen die globalen Kürzel nicht — ausser ⌘/Strg+K', () => {
  assert.equal(isBlockedPaletteChord(keyEvent('e', { metaKey: true })), true);
  assert.equal(isBlockedPaletteChord(keyEvent('p', { ctrlKey: true })), true);
  assert.equal(isBlockedPaletteChord(keyEvent('j', { altKey: true })), true);
  assert.equal(isBlockedPaletteChord(keyEvent('K', { metaKey: true, shiftKey: true })), true);
  assert.equal(isBlockedPaletteChord(keyEvent('k', { metaKey: true })), false);
  assert.equal(isBlockedPaletteChord(keyEvent('k', { ctrlKey: true })), false);
  assert.equal(isBlockedPaletteChord(keyEvent('a')), false);
  const c = factory();
  const ev = keyEvent('e', { metaKey: true });
  c.onOverlayKeydown(ev);
  assert.equal(ev.stopped, true);
  assert.equal(ev.prevented, false, 'Browser-Default bleibt');
});

test('palette.close: Meta nur kategorial, nie der Suchtext', () => {
  assert.deepEqual(paletteCloseMeta('  ', 0), { outcome: 'dismissed', mode: 'all', qlen: 0, blocked: 0 });
  assert.deepEqual(paletteCloseMeta('@ Urs', 2), { outcome: 'dismissed', mode: 'figuren', qlen: 3, blocked: 2 });
  assert.equal(paletteCloseMeta('> neu', 0).mode, 'commands');
  const card = paletteCloseMeta('buch', 0, { item: { kind: 'toggle', key: 'bookchat', feature: { key: 'bookchat' }, sectionKey: 'matches' }, rank: 1 });
  assert.deepEqual(card, { outcome: 'chose', mode: 'all', qlen: 4, blocked: 0, rank: 1, section: 'matches', target: 'card', feature: 'bookchat' });
  const action = paletteCloseMeta('ideen', 0, { item: { kind: 'action', key: 'action.pageIdeen', feature: { key: 'action.pageIdeen' }, sectionKey: 'matches' }, rank: 2 });
  assert.equal(action.target, 'action');
  assert.equal(action.feature, 'action.pageIdeen');
  const recent = paletteCloseMeta('', 0, { item: { kind: 'page', key: 'page:4', providerKey: 'pages', sectionKey: 'recentPages' }, rank: 4 });
  assert.equal(recent.target, 'recentPage');
  const fts = paletteCloseMeta('?cora', 0, { item: { key: 'fts:page:9', providerKey: 'fulltext', sectionKey: 'fulltext' }, rank: 3 });
  assert.equal(fts.target, 'fulltext');
  assert.equal(fts.mode, 'fulltext');
  const all = paletteCloseMeta('?cora', 0, { item: { key: 'fts:all', providerKey: 'fulltext', sectionKey: 'fulltext' }, rank: 9 });
  assert.equal(all.target, 'fulltextAll');
  for (const m of [card, action, recent, fts, all]) {
    assert.ok(!Object.values(m).some(v => typeof v === 'string' && /cora|buch|ideen/i.test(v) && v !== 'action.pageIdeen'), 'kein Suchtext in der Meta');
  }
});

test('Auswahl per Klick: Sektion und Listenplatz gehen ans Schliessen', () => {
  const c = factory();
  const item = { key: 'figuren', kind: 'toggle', available: true, feature: { key: 'figuren', flag: 'showFiguren', toggle: 'toggleFiguren' } };
  c._flatItems = () => [{ key: 'plot', sectionKey: 'matches' }, { ...item, sectionKey: 'matches' }];
  let closedWith = null;
  c.closePalette = (opts) => { closedWith = opts; };
  let toggled = 0;
  globalThis.window.__app = { showFiguren: false, toggleFiguren() { toggled++; } };
  try {
    c.activateItem(item, 'matches');
  } finally {
    delete globalThis.window.__app;
  }
  assert.equal(toggled, 1);
  assert.equal(closedWith.jump, true);
  assert.equal(closedWith.choice.rank, 2);
  assert.equal(closedWith.choice.item.sectionKey, 'matches');
});

test('Klick auf deaktivierten Eintrag zählt als blockiert, Palette bleibt offen', () => {
  const c = factory();
  let closed = 0;
  c.closePalette = () => { closed++; };
  c._showToast = () => {};
  c.activateItem({ key: 'x', kind: 'toggle', available: false, reasonKey: 'r' }, 'matches');
  c.activateItem({ key: 'x', kind: 'toggle', available: false, reasonKey: 'r' }, 'matches');
  assert.equal(c._blockedClicks, 2);
  assert.equal(closed, 0);
});

test('Neue Volltexttreffer: die Markierung bleibt auf dem gewählten Eintrag, sonst oben', () => {
  const c = factory();
  c.paletteOpen = true;
  const sec = (...keys) => [{ key: 'fulltext', items: keys.map(key => ({ key })) }];
  let sections = sec('a', 'b', 'c');
  c.paletteSections = () => sections;
  c.paletteIdx = 1;
  assert.equal(c.paletteIsActive('fulltext', 'b'), true);
  sections = sec('x', 'y', 'b');
  c._onProviderResult();
  assert.equal(c.paletteIsActive('fulltext', 'b'), true);
  // Eintrag weg → zurück an den Anfang, nicht auf einen zufälligen Nachbarn.
  sections = sec('x', 'y', 'z');
  c._onProviderResult();
  assert.equal(c.paletteIdx, 0);
  // Nichts gewählt: der erste Eintrag bleibt markiert, auch wenn er wechselt.
  sections = sec('z', 'x');
  c._onProviderResult();
  assert.equal(c.paletteIdx, 0);
});
