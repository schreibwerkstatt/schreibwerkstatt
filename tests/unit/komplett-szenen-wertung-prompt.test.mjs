// Szenenwertung der Komplettanalyse (SZENE_KOMMENTAR_SPEC/-RULE in
// public/js/prompts/komplett/schema-strings.js): gemessen wird jede Szene an ihrem
// eigenen Ziel, nicht pauschal an Spannung und Konflikt.
//
// Prod-Beleg (Alltags-/Beziehungsroman): jeder vierte Szenenkommentar im Lektorat nannte
// Spannung oder Konflikt, meist als Begruendung fuer «mittel». Lektorat und Komplettanalyse
// trugen dieselbe Kriterienliste; beide fragen jetzt, was die Szene will und ob sich etwas
// bewegt. Geprueft an jedem gebauten System-Prompt mit Szenen, Cloud und lokal.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'prompt-config.json'), 'utf8'));
const prompts = await import(pathToFileURL(path.join(ROOT, 'public', 'js', 'prompts.js')).href);

const text = (s) => (Array.isArray(s) ? s.map(b => (typeof b === 'string' ? b : b?.text || '')).join('\n') : String(s || ''));

for (const provider of ['claude', 'ollama']) {
  test(`${provider}: Szenenwertung misst am Ziel der Szene, Spannung/Konflikt optional`, () => {
    prompts.configurePrompts(cfg, provider);
    const systems = {
      extraktion: text(prompts.SYSTEM_KOMPLETT_EXTRAKTION),
      orte: text(prompts.SYSTEM_KOMPLETT_ORTE_PASS),
    };
    for (const [name, sys] of Object.entries(systems)) {
      assert.ok(sys.includes('Begründung der wertung'), `${name}: Szenen-Spec fehlt`);
      assert.ok(!sys.includes('festgemacht an Spannung, Tempo'), `${name}: Spannung als fester Massstab`);
      assert.ok(sys.includes('was die Szene will'), `${name}: fragt nicht nach dem Ziel der Szene`);
      assert.ok(sys.includes('kein Pflichtmassstab'), `${name}: Spannung/Konflikt nicht als optionales Ziel markiert`);
      assert.ok(sys.includes('ohne Konflikt oder Spannung ist KEIN Mangel'), `${name}: ruhige Szene nicht freigegeben`);
      assert.ok(!sys.includes('überzeugend/spannend'), `${name}: «stark» als spannend definiert`);
    }
  });
}
