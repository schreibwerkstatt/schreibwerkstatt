// Fine-Tuning-Export: Warnung bei fehlgeschlagenen KI-Aufrufen (stats.aiCalls,
// gefüllt von routes/jobs/finetune-export/lib/augment-util.js#aiTry). Jede
// Phase, die der Server zählt, hat ein Label in der Karte.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { aiCallFailures, aiPhaseLabel, AI_PHASE_LABEL_KEYS } from '../../public/js/book/finetune-ai-calls.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const t = (k) => `T(${k})`;

test('nur Phasen mit Fehlschlägen, mit Gesamtzahl und Label', () => {
  const out = aiCallFailures({
    paraphrase: { ok: 117, failed: 3 },
    'voice-rewrite': { ok: 40, failed: 0 },
    'reader-persona': { ok: 0, failed: 2 },
  }, t);
  assert.deepEqual(out, [
    { phase: 'paraphrase', label: 'T(finetune.ai.paraphrase)', failed: 3, total: 120 },
    { phase: 'reader-persona', label: 'T(finetune.ai.persona)', failed: 2, total: 2 },
  ]);
  assert.deepEqual(aiCallFailures(undefined, t), []);
  assert.deepEqual(aiCallFailures({ x: null }, t), []);
});

test('unbekannte Phase: roher Name', () => {
  assert.equal(aiPhaseLabel('neu-phase', t), 'neu-phase');
});

test('jede gezählte Phase des Servers hat ein Label in beiden Sprachen', () => {
  const dir = path.join(ROOT, 'routes/jobs/finetune-export');
  const phases = new Set();
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (p.endsWith('.js')) {
        const src = fs.readFileSync(p, 'utf8');
        for (const m of src.matchAll(/\b(?:aiTry|cachedCall)\(ctx,\s*'([a-z-]+)'/g)) phases.add(m[1]);
      }
    }
  };
  walk(dir);
  assert.ok(phases.size >= 7, `Phasen gefunden: ${[...phases]}`);
  const de = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/js/i18n/de.json'), 'utf8'));
  const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/js/i18n/en.json'), 'utf8'));
  for (const ph of phases) {
    const key = AI_PHASE_LABEL_KEYS[ph];
    assert.ok(key, `Phase «${ph}» ohne Label`);
    assert.ok(de[key] && en[key], `${key} fehlt in de/en`);
  }
});
