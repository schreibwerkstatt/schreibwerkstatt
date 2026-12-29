// Ereignis-Regeln der Komplettanalyse: Single-Pass, Multi-Pass (grosse Bücher) und Delta-Lauf
// lesen nach derselben Regel. Sonst erfasst ein Lauf, was der nächste wieder entfernt.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const prompts = await import('../../public/js/prompts.js');
const cfg = JSON.parse(fs.readFileSync(new URL('../../prompt-config.json', import.meta.url), 'utf8'));
prompts.configurePrompts(cfg, 'claude');

const KEYS = {
  'Multi-Pass': 'SYSTEM_KOMPLETT_EXTRAKTION_BLOCKS',
  'Figuren-Pass': 'SYSTEM_KOMPLETT_FIGUREN_PASS_BLOCKS',
  'Ereignis-Pass': 'SYSTEM_KOMPLETT_EVENTS_PASS_BLOCKS',
  'Delta-Lauf': 'SYSTEM_KOMPLETT_DELTA_BLOCKS',
};
const text = (key) => [].concat(prompts.getLocalePromptsForBook('de-CH', null, '')[key])
  .map(b => (typeof b === 'string' ? b : b.text)).join('\n');

/** Regelzeilen des Blocks. Nicht verglichen: `ereignis` (Liste je Figur oder Figurenliste)
 *  und die Zeilen zur Zuordnung je Figur. */
function regeln(key) {
  const t = text(key), i = t.indexOf('Ereignis-Regeln:');
  assert.ok(i >= 0, `${key} hat Ereignis-Regeln`);
  assert.equal(t.indexOf('Ereignis-Regeln:', i + 1), -1, `${key}: genau eine Fassung`);
  const out = [];
  for (const l of t.slice(i).split('\n').slice(1)) { if (!l.startsWith('- ')) break; out.push(l); }
  return out.filter(l => !/^- (ereignis:|figur_name:|Nur Figuren ausgeben)/.test(l));
}

test('alle Läufe tragen dieselben Ereignis-Regeln', () => {
  const soll = regeln(KEYS['Ereignis-Pass']);
  assert.ok(soll.length >= 8, `${soll.length} Regeln`);
  for (const [name, key] of Object.entries(KEYS)) assert.deepEqual(regeln(key), soll, name);
});

test('die gemeinsame Regel verlangt Vollständigkeit, Zeitgeschehen samt Sport und null statt 0', () => {
  const s = regeln(KEYS['Multi-Pass']).join('\n');
  assert.match(s, /VOLLSTÄNDIGKEIT vor Kürze/);
  assert.match(s, /UNBEKANNT HEISST null, NIEMALS 0/);
  const extern = s.split('\n').find(l => l.startsWith("- typ='extern'"));
  for (const w of ['Kriege', 'Sport', 'Kultur', 'Wirtschaftskrisen', 'Seuchen', 'Naturkatastrophen', 'nur kurz erwähnt', 'ALLEN betroffenen Figuren']) {
    assert.ok(extern?.includes(w), w);
  }
});

test('Volllauf: gleiches Ereignis bei allen Figuren wortgleich, Name wie in der Figurenliste', () => {
  const t = text(KEYS['Multi-Pass']);
  assert.match(t, /WORTGLEICH formulieren/);
  assert.match(t, /- figur_name: exakt wie in figuren\[\]\.name dieser Antwort/);
});
