// Vorlagen für KI-Profile (public/js/admin/ai-profile-templates.js): eine Vorlage füllt
// nur Felder, die das Profil-Formular kennt und die Route speichert, nie Host oder
// API-Key (gehören zur Installation), und ihre Texte stehen in beiden Locales.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { AI_PROFILE_TEMPLATES, aiProfileTemplate } from '../../public/js/admin/ai-profile-templates.js';

const { CONFIGURABLE_TIERS, OPENAI_COMPAT_TIER_FIELDS } = createRequire(import.meta.url)('../../lib/ai/job-tiers.js');

const ROOT = new URL('../../', import.meta.url);
const de = JSON.parse(readFileSync(new URL('public/js/i18n/de.json', ROOT), 'utf8'));
const en = JSON.parse(readFileSync(new URL('public/js/i18n/en.json', ROOT), 'utf8'));
const formSrc = readFileSync(new URL('public/js/admin/admin-ai-profiles.js', ROOT), 'utf8');
const formKeys = Object.keys(Function(`return (${/const EMPTY_PROFILE = (\{[\s\S]*?\});/.exec(formSrc)[1]})`)());

test('Vorlagen: eindeutige IDs, nur Formularfelder, nie Host/API-Key', () => {
  const ids = AI_PROFILE_TEMPLATES.map(t => t.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const t of AI_PROFILE_TEMPLATES) {
    for (const k of Object.keys(t.form)) assert.ok(formKeys.includes(k) || k === 'tiers', `${t.id}: unbekanntes Feld ${k}`);
    // Stufen: nur Profil-Stufen und deren Felder (lib/ai/job-tiers.js), Thinking als on/off.
    for (const [tier, fields] of Object.entries(t.form.tiers || {})) {
      assert.ok(CONFIGURABLE_TIERS.includes(tier), `${t.id}: unbekannte Stufe ${tier}`);
      for (const [k, v] of Object.entries(fields)) {
        assert.ok(OPENAI_COMPAT_TIER_FIELDS.some(f => f.key === k), `${t.id}.${tier}: unbekanntes Feld ${k}`);
        if (k === 'think') assert.ok(['on', 'off'].includes(v), `${t.id}.${tier}.think`);
      }
    }
    assert.equal('host' in t.form, false, `${t.id}: Host gehört zur Installation`);
    assert.equal('api_key' in t.form, false, `${t.id}: API-Key gehört zur Installation`);
    // Dreiwertige Felder als String (Combobox-Werte), sonst matcht die Auswahl nicht.
    for (const k of ['cloud', 'think']) if (k in t.form) assert.ok(['', 'true', 'false'].includes(t.form[k]), `${t.id}.${k}`);
    assert.ok(['claude', 'ollama', 'openai-compat'].includes(t.form.provider));
  }
});

test('Vorlagen: Texte in beiden Locales', () => {
  for (const key of ['admin.profiles.field.template', 'admin.profiles.templateHelp', 'admin.profiles.template.none',
    ...AI_PROFILE_TEMPLATES.flatMap(t => [t.label, t.notes])]) {
    assert.ok(de[key], `de: ${key}`);
    assert.ok(en[key], `en: ${key}`);
  }
});

test('Qwen-Vorlage: Thinking nur auf der Stufe «standard» (Lektorat + Chats)', () => {
  const t = aiProfileTemplate('qwen38-27b-litellm');
  assert.deepEqual(t.form, {
    provider: 'openai-compat', model: 'qwen3.8-27b', cloud: 'false', think: 'false',
    max_parallel: 2, context_window: 196608, max_tokens_out: 32768,
    tiers: { standard: { think: 'on', reasoning_budget: 4000 } },
  });
  assert.equal(aiProfileTemplate('gibt-es-nicht'), null);
});
