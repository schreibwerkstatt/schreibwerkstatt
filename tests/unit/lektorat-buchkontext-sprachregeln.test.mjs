// Lektorat (stabilisiert, docs/lektorat.md): Sprachkonventionen und Buchangaben
// aus den Bucheinstellungen stehen im System-Prompt des Lektorats — gewollte
// Gender-Schreibweise und Mundart in Dialogen werden sonst als Fehler gemeldet,
// Anrede und Zielgruppe fehlen den Korrekturvorschlägen.
// Vorher: keine dieser Zeilen im SYSTEM_LEKTORAT. Nachher: je eine Zeile, nur wenn gesetzt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const cfg = JSON.parse(readFileSync(new URL('../../prompt-config.json', import.meta.url), 'utf8'));
const m = await import(new URL('../../public/js/prompts.js', import.meta.url).href);
m.configurePrompts(cfg, 'claude');

const OPTS = {
  handlungsjahr: 1987, orteReal: true, zielgruppe: 'Jugendliche ab 14',
  genderSchreibweise: 'doppelpunkt', ansprache: 'sie', mundartDialoge: true,
};

test('Lektorat: Sprachkonventionen und Buchangaben im System-Prompt', () => {
  const s = String(m.getLocalePromptsForBook('de-CH', 'roman', null, false, null, null, false, OPTS).SYSTEM_LEKTORAT);
  assert.match(s, /GENDER-SCHREIBWEISE: .*Doppelpunkt/);
  assert.match(s, /ANSPRACHE: .*«Sie»/);
  assert.match(s, /MUNDART IN DIALOGEN:/);
  assert.match(s, /ZIELGRUPPE.*Jugendliche ab 14/);
  assert.match(s, /HANDLUNGSJAHR: .*1987/);
  assert.match(s, /REALE SCHAUPLÄTZE:/);
});

test('Lektorat: ohne Angaben keine Zeilen (Cache-Signatur bleibt für Bücher ohne Angaben gleich)', () => {
  const ohne = String(m.getLocalePromptsForBook('de-CH', 'roman', null, false).SYSTEM_LEKTORAT);
  const leer = String(m.getLocalePromptsForBook('de-CH', 'roman', null, false, null, null, false, {}).SYSTEM_LEKTORAT);
  assert.equal(leer, ohne);
  assert.doesNotMatch(ohne, /GENDER-SCHREIBWEISE|ANSPRACHE:|MUNDART IN DIALOGEN|ZIELGRUPPE|HANDLUNGSJAHR|REALE SCHAUPLÄTZE/);
});

test('Lektorat: Gender und Ansprache nur bei deutschen Büchern', () => {
  const s = String(m.getLocalePromptsForBook('en-US', 'roman', null, false, null, null, false, OPTS).SYSTEM_LEKTORAT);
  assert.doesNotMatch(s, /GENDER-SCHREIBWEISE|ANSPRACHE:/);
  assert.match(s, /MUNDART IN DIALOGEN:/);
});
