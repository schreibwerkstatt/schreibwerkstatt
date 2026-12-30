// Korrekturvorschlag im Lektorat: «Bearbeiten» an einem zweiten Befund übernimmt
// den offenen Entwurf des ersten, statt ihn zu überschreiben.
import test from 'node:test';
import assert from 'node:assert/strict';

let factory;
globalThis.window = { __app: null, Alpine: { data: (_n, f) => { factory = f; } }, matchMedia: () => ({ matches: false, addEventListener() {} }) };
const { registerLektoratFindingsCard } = await import('../../public/js/cards/lektorat-findings-card.js');
registerLektoratFindingsCard();

function card() {
  let previews = 0;
  window.__app = {
    lektoratFindings: [{ original: 'a', korrektur: 'b' }, { original: 'c', korrektur: 'd' }],
    selectedFindings: [false, false],
    _refreshLektoratPreview() { previews++; },
  };
  return { c: factory(), previews: () => previews };
}

test('geänderter Entwurf wird beim Wechsel übernommen', () => {
  const { c } = card();
  c.startEditKorrektur(0);
  c.editDraft = 'mein Vorschlag';
  c.startEditKorrektur(1);
  const [a] = window.__app.lektoratFindings;
  assert.equal(a.korrektur, 'mein Vorschlag');
  assert.equal(a.userEdited, true);
  assert.equal(c.editingIdx, 1);
  assert.equal(c.editDraft, 'd');
});

test('unveränderter Entwurf: der Wechsel fasst den ersten Befund nicht an', () => {
  const { c, previews } = card();
  c.startEditKorrektur(0);
  c.startEditKorrektur(1);
  assert.deepEqual(window.__app.lektoratFindings[0], { original: 'a', korrektur: 'b' });
  assert.deepEqual(window.__app.selectedFindings, [false, false]);
  assert.equal(previews(), 0);
});

test('Leerraum im Vorschlag der KI ist keine Eingabe', () => {
  const { c, previews } = card();
  window.__app.lektoratFindings[0].korrektur = 'b ';
  c.startEditKorrektur(0);
  c.startEditKorrektur(1);
  assert.deepEqual(window.__app.lektoratFindings[0], { original: 'a', korrektur: 'b ' });
  assert.equal(previews(), 0);
});

test('geleerter Entwurf wird beim Wechsel verworfen', () => {
  const { c } = card();
  c.startEditKorrektur(0);
  c.editDraft = ' ';
  c.startEditKorrektur(1);
  assert.equal(window.__app.lektoratFindings[0].korrektur, 'b');
});

test('nur eine neue Befundliste schliesst den Editor, nicht die Änderung eines Befunds', () => {
  const { c } = card();
  let fire;
  c.$watch = (_get, cb) => { fire = () => cb(window.__app.lektoratFindings); };
  c.init();
  c.startEditKorrektur(0);
  c.editDraft = 'mein Vorschlag';
  c.startEditKorrektur(1);
  fire(); // Alpine meldet auch Feldänderungen im selben Array.
  assert.equal(c.editingIdx, 1);
  assert.equal(c.editDraft, 'd');
  window.__app.lektoratFindings = [{ original: 'x', korrektur: 'y' }];
  fire();
  assert.equal(c.editingIdx, -1);
});

// Ein bereits übernommener Befund steht mit seiner Korrektur im Text: ein später
// geänderter Vorschlag hiesse, Karte und Text sagen Verschiedenes.
test('Entwurf eines inzwischen übernommenen Befunds wird verworfen', () => {
  for (const how of ['applied', 'umgeschrieben']) {
    const { c, previews } = card();
    window.__app.appliedOriginals = [];
    c.startEditKorrektur(0);
    c.editDraft = 'mein Vorschlag';
    if (how === 'applied') window.__app.appliedOriginals.push('a');
    else window.__app.lektoratFindings[0].umgeschrieben = true;
    c.startEditKorrektur(1);
    assert.equal(window.__app.lektoratFindings[0].korrektur, 'b', how);
    assert.equal(window.__app.selectedFindings[0], false, how);
    assert.equal(previews(), 0, how);
    assert.equal(c.editingIdx, 1);
    assert.equal(c.editDraft, 'd');
  }
});
