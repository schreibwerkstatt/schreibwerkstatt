// Komplettanalyse (stabilisiert, docs/komplett.md): Handlungsjahr und «reale
// Schauplätze» aus den Bucheinstellungen stehen im Buchkontext der Extraktion —
// Anker für Jahres-/Altersangaben und Orte. Schreib-Konventionen (Gender, Anrede,
// Mundart, Zielgruppe) gehören NICHT in die Extraktion: sie ändern dort nichts
// und schrieben nur den gecachten Buchpräfix neu.
// Vorher: keine Handlungsjahr-/Reale-Orte-Zeile. Nachher: beide, nur wenn gesetzt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const cfg = JSON.parse(readFileSync(new URL('../../prompt-config.json', import.meta.url), 'utf8'));
const m = await import(new URL('../../public/js/prompts.js', import.meta.url).href);
m.configurePrompts(cfg, 'claude');

const blocksText = (b) => (Array.isArray(b) ? b.map(x => x.text || '').join('\n') : String(b || ''));

test('Komplett-Extraktion: Handlungsjahr + reale Schauplätze, keine Schreib-Konventionen', () => {
  const p = m.getLocalePromptsForBook('de-CH', 'roman', null, false, null, null, false, {
    handlungsjahr: 1987, orteReal: true, zielgruppe: 'Jugendliche', genderSchreibweise: 'stern', ansprache: 'du', mundartDialoge: true,
  });
  const s = blocksText(p.SYSTEM_KOMPLETT_EXTRAKTION_BLOCKS);
  assert.match(s, /HANDLUNGSJAHR: .*1987/);
  assert.match(s, /REALE SCHAUPLÄTZE:/);
  assert.doesNotMatch(s, /GENDER-SCHREIBWEISE|ANSPRACHE:|MUNDART IN DIALOGEN|ZIELGRUPPE/);
});

test('Komplett-Extraktion: ohne Angaben unverändert (kein Cache-Bruch für Bücher ohne Angaben)', () => {
  const ohne = blocksText(m.getLocalePromptsForBook('de-CH', 'roman', null, false).SYSTEM_KOMPLETT_EXTRAKTION_BLOCKS);
  const leer = blocksText(m.getLocalePromptsForBook('de-CH', 'roman', null, false, null, null, false, {}).SYSTEM_KOMPLETT_EXTRAKTION_BLOCKS);
  assert.equal(leer, ohne);
  assert.doesNotMatch(ohne, /HANDLUNGSJAHR|REALE SCHAUPLÄTZE/);
});
