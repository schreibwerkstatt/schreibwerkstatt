// Trainingsprofile der Fine-Tuning-Export-Karte (public/js/book/finetune-profiles.js):
// erzeugtes Studio-YAML (Werte, Schritte, Export-Vorgaben), Studio-Beilagen
// und Modelfile je Chat-Template, Drift gegen die kommentierte Referenz
// docs/unsloth-config/studio-config.yaml (Default-Profil) und gegen die
// Profiltabelle in docs/finetuning.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  FINETUNE_PROFILES, DEFAULT_FINETUNE_PROFILE_ID, finetuneProfileById, studioConfig, buildStudioYaml,
  studioSteps, exportOptions, EXPORT_DEFAULTS,
} from '../../public/js/book/finetune-profiles.js';
import { studioYamlFor, modelfileFor } from '../../public/js/book/finetune-studio-files.js';

const read = (rel) => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');

const scalar = (raw) => {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  const n = Number(raw);
  return raw !== '' && Number.isFinite(n) ? n : raw;
};

// Flacher Parser für das Studio-Schema (zwei Ebenen + Listen), reicht für
// beide Dateien: `section.key` → Wert bzw. Liste.
function flatYaml(text) {
  const out = {};
  let section = null;
  let listKey = null;
  for (const line of text.split('\n')) {
    const code = line.replace(/\s+#.*$/, '');
    if (!code.trim() || code.trimStart().startsWith('#')) continue;
    let m;
    if ((m = /^(\w+):\s*$/.exec(code))) { section = m[1]; listKey = null; continue; }
    if ((m = /^ {2}(\w+):\s*$/.exec(code))) { listKey = `${section}.${m[1]}`; out[listKey] = []; continue; }
    if ((m = /^ {4}- (.+)$/.exec(code))) { out[listKey].push(scalar(m[1].trim())); continue; }
    if ((m = /^ {2}(\w+):\s*(.+)$/.exec(code))) { out[`${section}.${m[1]}`] = scalar(m[2].trim()); listKey = null; continue; }
    throw new Error(`unerwartete YAML-Zeile: ${line}`);
  }
  return out;
}

const flatConfig = (cfg) => {
  const out = {};
  for (const [section, fields] of Object.entries(cfg)) {
    for (const [k, v] of Object.entries(fields)) out[`${section}.${k}`] = v;
  }
  return out;
};

test('Profil-IDs sind eindeutig, Default existiert, Sequenz passt ins Export-Feld', () => {
  const ids = FINETUNE_PROFILES.map(p => p.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes(DEFAULT_FINETUNE_PROFILE_ID));
  for (const p of FINETUNE_PROFILES) {
    assert.ok(p.seq > 0 && p.seq <= 16384, `${p.id}: seq ausserhalb des numInput-Bereichs`);
    assert.equal(p.batch * p.accum, 16, `${p.id}: effektive Batch weicht von 16 ab`);
  }
  assert.equal(finetuneProfileById('gibt-es-nicht').id, DEFAULT_FINETUNE_PROFILE_ID);
});

test('buildStudioYaml liefert genau die Werte aus studioConfig', () => {
  for (const p of FINETUNE_PROFILES) {
    const yaml = buildStudioYaml(p, { header: ['Kopf', 'Zeile: mit Doppelpunkt'] });
    assert.deepEqual(flatYaml(yaml), flatConfig(studioConfig(p)), p.id);
  }
});

test('max_seq_length folgt dem Export-Feld, 0 fällt aufs Profil zurück', () => {
  const p = finetuneProfileById(DEFAULT_FINETUNE_PROFILE_ID);
  assert.equal(studioConfig(p, { maxSeqTokens: 2048 }).training.max_seq_length, 2048);
  assert.equal(studioConfig(p, { maxSeqTokens: 0 }).training.max_seq_length, p.seq);
});

test('Studio-YAML: eval_steps als Anteil, feste Länge ohne Early Stopping, Gesamtschritte', () => {
  const p = finetuneProfileById('ministral3-8b-20gb');
  const yaml = buildStudioYaml(p, { maxSeqTokens: 4096, trainCount: 9637 });
  // 16-GB-Profil: feste Sicherungsabstände.
  assert.match(buildStudioYaml(finetuneProfileById('ministral3-8b-16gb'), { trainCount: 9637 }), /^ {2}save_steps: 100$/m);
  const val = (k) => Number(new RegExp(`^  ${k}: (.+)$`, 'm').exec(yaml)[1]);
  assert.ok(val('eval_steps') > 0 && val('eval_steps') < 1, 'Anteil 0–1');
  assert.equal(val('early_stopping_patience'), 0);
  assert.equal(val('learning_rate'), 1e-4);
  assert.equal(val('lora_dropout'), 0.05);
  assert.equal(val('num_epochs'), 1);
  const steps = studioSteps(p, 9637);
  assert.equal(steps.perEpoch, Math.ceil(9637 / 16));
  assert.equal(val('save_steps'), Math.round(steps.total * 0.1));
  // max_steps-Variante: ≈ 1.5 Epochen.
  const yamlSteps = buildStudioYaml({ ...p, trainBy: 'steps', trainEpochs: 1.5 }, { trainCount: 9637 });
  assert.equal(Number(/^  max_steps: (\d+)$/m.exec(yamlSteps)[1]), Math.ceil(Math.ceil(9637 / 16) * 1.5));
  // Export-Vorgaben: Profil-Overrides gehen über die Basis, Rest bleibt.
  const o = exportOptions({ export: { maxAnswerChars: { continue: 1000 } } });
  assert.equal(o.maxAnswerChars.continue, 1000);
  assert.equal(o.maxAnswerChars.sceneWrite, EXPORT_DEFAULTS.maxAnswerChars.sceneWrite);
  assert.equal(o.types.verbatim, false, 'verbatim standardmässig aus');
});

test('Profile: Qwen3 14B mit ChatML und eigener Token-Schätzung; Studio-Config mit empfohlener Länge', () => {
  const qwen = finetuneProfileById('qwen3-14b-16gb');
  assert.equal(qwen.id, 'qwen3-14b-16gb');
  assert.deepEqual([qwen.seq, qwen.batch, qwen.accum, qwen.r], [2048, 1, 16, 16]);
  assert.equal(qwen.chatTemplate, 'chatml');
  assert.ok(qwen.charsPerToken.de < finetuneProfileById('ministral3-8b-16gb').charsPerToken.de);
  assert.ok(FINETUNE_PROFILES.every(p => p.charsPerToken && p.chatTemplate));
  const t = (k, p) => k + (p ? JSON.stringify(p) : '');
  const stats = { profileId: 'ministral3-8b-16gb', train: 6000, recommendedSeqLen: 1024, maxSeqTokens: 4096, tokensP95: 740, tokensMax: 3158, overRecommendedSeq: 32, systemPrompt: 'Du bist «X».' };
  const yaml = studioYamlFor({ profileId: stats.profileId, stats, t });
  assert.match(yaml, /^ {2}max_seq_length: 1024$/m);
  assert.match(yaml, /^ {2}save_steps: 100$/m);
  assert.match(yaml, /^ {2}eval_steps: 0\.1$/m);
  assert.match(yaml, /^ {2}early_stopping_patience: 0$/m);
  assert.match(yaml, /seqLen.*"max":3158.*"over":32/);
  assert.match(modelfileFor({ stats: { ...stats, profileId: 'qwen3-14b-16gb' }, t }), /<\|im_start\|>[\s\S]*PARAMETER stop "<\|im_end\|>"/);
  assert.doesNotMatch(modelfileFor({ stats, t }), /im_start/);
});

test('Modelfile-Kopf trägt den Buchnamen des Sets, nicht den des gewählten Buchs', () => {
  const t = (k, p) => k + (p ? JSON.stringify(p) : '');
  const stats = { profileId: 'ministral3-8b-16gb', systemPrompt: 'Du bist «X».', bookName: 'Altes Buch' };
  assert.match(modelfileFor({ stats, bookName: 'Neues Buch', t }), /"book":"Altes Buch"/);
  assert.match(modelfileFor({ stats: { ...stats, bookName: '' }, bookName: 'Neues Buch', t }), /"book":"Neues Buch"/,
    'Sets ohne Buchnamen: Rückfall auf den übergebenen');
});

test('docs/unsloth-config/studio-config.yaml entspricht dem Default-Profil', () => {
  const docs = flatYaml(read('docs/unsloth-config/studio-config.yaml'));
  const expected = flatConfig(studioConfig(finetuneProfileById(DEFAULT_FINETUNE_PROFILE_ID)));
  assert.deepEqual(docs, expected);
});

test('docs/finetuning.md listet jedes Profil mit seinen Werten', () => {
  const md = read('docs/finetuning.md');
  for (const p of FINETUNE_PROFILES) {
    const row = `| ${p.name} | ${p.vramGb} GB | ${p.batch} | ${p.accum} | ${p.seq} | ${p.r} |`;
    assert.ok(md.includes(row), `fehlende Zeile: ${row}`);
  }
});
