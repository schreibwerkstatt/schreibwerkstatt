// Lokaler Extraktions-Prompt der Komplettanalyse (public/js/prompts/komplett/extraktion/system.js,
// `_isLocal`-Zweige): Szenen-Schnitt und Reihenfolge nach Bedeutung.
//
// Gemessen an zwei echten Büchern (Qwen3.8-27B, Single-Pass): ohne Definition schneidet das
// Modell genau eine Szene pro Abschnitt, und an den Schema-Deckeln (maxItems, nur lokal)
// füllt es Orte/Fakten mit Kleinkram auf oder bricht ab, bevor die handlungsrelevanten
// Einträge kommen. Beide lokalen Prompts mit Szenen (kombinierter Call, Orte-/Szenen-Pass)
// tragen darum die Szenen-Definition und die Relevanz-Regel; der Cloud-Prompt bleibt
// unverändert («Kein Cap», eigene Definition).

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

function systems(provider) {
  prompts.configurePrompts(cfg, provider);
  return {
    extraktion: text(prompts.SYSTEM_KOMPLETT_EXTRAKTION),
    orte: text(prompts.SYSTEM_KOMPLETT_ORTE_PASS),
  };
}

test('lokal: Szenen-Definition mit Schnitt bei Ort-/Zeit-/Figurenwechsel in beiden Szenen-Prompts', () => {
  const s = systems('ollama');
  for (const [name, sys] of Object.entries(s)) {
    assert.match(sys, /abgegrenzter Handlungsabschnitt/, `${name}: Szenen-Definition`);
    assert.match(sys, /Wechsel von Ort, Zeit oder Figuren/, `${name}: Schnitt-Regel`);
    assert.match(sys, /mehrere Szenen/, `${name}: ein Abschnitt kann mehrere Szenen tragen`);
  }
});

test('lokal: Listen nach Bedeutung ordnen, nicht bis zur Grenze auffüllen', () => {
  const s = systems('ollama');
  for (const [name, sys] of Object.entries(s)) {
    assert.match(sys, /wichtigsten zuerst/, `${name}: Relevanz-Reihenfolge`);
    assert.match(sys, /nicht bis zur Grenze auffüllen/, `${name}: kein Auffüllen`);
  }
});

test('Cloud-Prompt bleibt ohne Deckel-Regel', () => {
  const s = systems('claude');
  assert.ok(!/nicht bis zur Grenze auffüllen/.test(s.extraktion));
  assert.match(s.extraktion, /Kein Cap auf Anzahl Szenen/);
});

// Abgeschlossenes Werk: der Buchkontext verbietet Aufgaben zur Weiterentwicklung, die
// Szenen-Kommentar-Regel verlangte bei «mittel»/«schwach» einen Verbesserungshinweis.
// Beide Modelle lösten den Widerspruch verschieden (Judge-Vergleich). Die Regel selbst
// sagt jetzt, was gilt: Schwäche benennen, keine Aufgabe.
test('Szenen-Kommentar: bei abgeschlossenem Werk Schwäche benennen statt Verbesserungshinweis (lokal + Cloud)', () => {
  for (const provider of ['ollama', 'claude']) {
    const s = systems(provider);
    const sys = provider === 'claude' ? { extraktion: s.extraktion } : s;
    for (const [name, txt] of Object.entries(sys)) {
      assert.match(txt, /als abgeschlossen markiert[^\n]*statt des Verbesserungshinweises/, `${provider}/${name}`);
    }
  }
});

test('namenlos + abschnitte nur im Cloud-Schema: eine Grammar erzwänge ein geratenes «false»', async () => {
  const schemas = await import(pathToFileURL(path.join(ROOT, 'public', 'js', 'prompts', 'komplett', 'schemas.js')).href);
  const figur = () => schemas.SCHEMA_KOMPLETT_EXTRAKTION.properties.figuren.items.properties;
  const extraktion = systems('claude').extraktion;
  assert.ok(figur().namenlos && figur().abschnitte);
  assert.match(extraktion, /- namenlos: true, wenn der Text der Figur KEINEN Eigennamen gibt/);
  systems('ollama');
  assert.ok(!('namenlos' in figur()) && !('abschnitte' in figur()));
});
