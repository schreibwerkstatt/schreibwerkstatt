// KI-Profil-Verwaltung (Provider-Tab, Sub-Tab „Profile").
// Wird im adminSettingsCard-Alpine-Scope gespreaded. Root-Zugriffe ueber
// `window.__app`, weil Alpine-Magics in JS-Methoden nicht zuverlaessig sind.
//
// Ein Profil ueberschreibt punktuell die globalen `ai.<provider>.*`-Settings des
// Nachbar-Sub-Tabs; JEDES leer gelassene Feld bleibt global. Darum sind die
// Formularfelder bewusst leer statt mit dem globalen Wert vorbelegt: ein
// vorbelegtes Feld waere beim Speichern eine Kopie, die spaeter nicht mehr
// mitzieht, wenn der Admin die Instanz-Einstellung aendert.

import { afterUnsaved } from '../unsaved.js';
import { fetchJson, sendJson } from '../utils.js';
import { tFetchError, tRaw, tnRaw } from '../i18n.js';
import { AI_PROFILE_TEMPLATES, aiProfileTemplate } from './ai-profile-templates.js';

const EMPTY_PROFILE = {
  id: null, name: '', provider: 'openai-compat', model: '', host: '',
  api_key: '', cloud: '', temperature: '', context_window: '',
  max_tokens_out: '', repeat_penalty: '', think: '', max_parallel: '', notes: '',
};

// Modellstufen eines openai-compat-Profils (`tiers`, Felder aus
// lib/ai/job-tiers.js#OPENAI_COMPAT_TIER_FIELDS, vom Server mit den Admin-Settings
// geliefert). Im Formular je Stufe ein Objekt mit allen Feldern als String; '' = Wert der
// Instanz-Stufe (bzw. bei eigenem Host: Profil-Basis). Der Server normalisiert.
const PROFILE_TIERS = Object.freeze(['max', 'standard', 'light']);
const PROFILE_TIER_FIELDS = Object.freeze(['model', 'context_window', 'max_tokens_out', 'timeout_ms',
  'think', 'reasoning_budget', 'think_budget', 'think_temperature']);
function _tierForm(src) {
  return Object.fromEntries(PROFILE_TIERS.map(t => [t,
    Object.fromEntries(PROFILE_TIER_FIELDS.map(k => [k, src?.[t]?.[k] ?? ''])),
  ]));
}

// Felder im eingeklappten Bereich «Abweichungen vom globalen Wert», je mit der
// Bedingung, unter der das Formular sie für den gewählten Provider zeigt.
const PROFILE_OVERRIDE_FIELDS = Object.freeze([
  ['context_window', () => true],
  ['max_tokens_out', () => true],
  ['cloud', p => p === 'openai-compat'],
  ['max_parallel', p => p === 'openai-compat'],
  ['temperature', p => p !== 'claude'],
  ['repeat_penalty', p => p !== 'claude'],
]);

export const adminAiProfilesMethods = {
  // Gesetzte Überschreibungen (Badge am eingeklappten Bereich). Nur Felder, die
  // für den gewählten Provider sichtbar sind — ein versteckter Altwert zählt nicht.
  adminProfilesOverrideCount() {
    const f = this.adminProfilesForm || {};
    return PROFILE_OVERRIDE_FIELDS
      .filter(([k, shown]) => shown(f.provider) && String(f[k] ?? '').trim() !== '')
      .length;
  },

  adminProfilesNew() {
    return { ...EMPTY_PROFILE, tiers: _tierForm(null) };
  },

  // Gesetzte Felder einer Profil-Stufe (Badge an der Stufe).
  adminProfilesTierCount(tier) {
    const t = this.adminProfilesForm?.tiers?.[tier] || {};
    return PROFILE_TIER_FIELDS.filter(k => String(t[k] ?? '').trim() !== '').length;
  },

  // Was ein leeres Stufen-Feld bedeutet: der Wert der Instanz-Stufe, solange das Profil
  // keinen eigenen Host hat (mit eigenem Host gelten die Instanz-Stufen nicht).
  adminProfilesTierHint(tier, key) {
    if (String(this.adminProfilesForm?.host || '').trim()) return '';
    const k = `ai.openai-compat.${key}.tier.${tier}`;
    const v = this.adminSettingsForm?.[k];
    if (v === undefined || v === null || v === '' || v === 0 || v === '0' || v === 'inherit') return '';
    const shown = key === 'think' ? window.__app?.t?.(`admin.settings.option.tierThink${v === 'on' ? 'On' : 'Off'}`) : String(v);
    return window.__app?.t?.('admin.profiles.inheritsTier', { value: shown }) || '';
  },

  async adminProfilesLoad() {
    if (this.adminProfilesLoading) return;
    this.adminProfilesLoading = true;
    this.adminProfilesError = '';
    try {
      const j = await fetchJson('/admin/ai-profiles');
      this.adminProfilesList = j.profiles || [];
    } catch (e) {
      this.adminProfilesError = tFetchError(e);
    } finally {
      this.adminProfilesLoading = false;
    }
  },

  adminProfilesEdit(profile) {
    return afterUnsaved(() => {
      // `api_key` bleibt leer: der Klartext verlaesst den Server nie. Leer lassen =
      // gespeicherten Key behalten (die Route setzt `__unchanged__`), etwas eintippen
      // = ersetzen.
      this.adminProfilesForm = {
        ...EMPTY_PROFILE,
        ...profile,
        api_key: '',
        temperature: profile.temperature ?? '',
        context_window: profile.context_window ?? '',
        max_tokens_out: profile.max_tokens_out ?? '',
        repeat_penalty: profile.repeat_penalty ?? '',
        max_parallel: profile.max_parallel ?? '',
        // Dreiwertig als STRING, weil die Combobox Strings liefert: '' = global,
        // 'true'/'false' = ausdruecklich gesetzt. Ein Boolean hier wuerde beim
        // Bearbeiten nie auf eine Option matchen und stumm auf „global" zurueckfallen.
        cloud: profile.cloud === null || profile.cloud === undefined ? '' : String(profile.cloud),
        think: profile.think === null || profile.think === undefined ? '' : String(profile.think),
        model: profile.model || '',
        host: profile.host || '',
        notes: profile.notes || '',
        tiers: _tierForm(profile.tiers),
      };
      this.adminProfilesEditing = true;
    });
  },

  adminProfilesCreate() {
    return afterUnsaved(() => {
      this.adminProfilesForm = this.adminProfilesNew();
      this.adminProfilesTemplateId = '';
      this.adminProfilesEditing = true;
    });
  },

  // Vorlage beim Anlegen (ai-profile-templates.js): setzt das Formular neu auf die
  // Vorlage — Host und API-Key bleiben leer (= Instanz-Einstellung). «Keine Vorlage»
  // leert wieder. Beim Bearbeiten nicht angeboten: ein bestehendes Profil
  // ueberschriebe sonst unbemerkt seine Felder.
  adminProfilesTemplateOptions() {
    const t = window.__app?.t?.bind(window.__app) || tRaw;
    return [
      { value: '', label: t('admin.profiles.template.none') },
      ...AI_PROFILE_TEMPLATES.map(tpl => ({ value: tpl.id, label: t(tpl.label) })),
    ];
  },

  adminProfilesApplyTemplate(id) {
    if (this.adminProfilesForm?.id) return;
    const tpl = aiProfileTemplate(id);
    const t = window.__app?.t?.bind(window.__app) || tRaw;
    this.adminProfilesForm = tpl
      ? { ...EMPTY_PROFILE, ...tpl.form, tiers: _tierForm(tpl.form?.tiers), name: t(tpl.label), notes: t(tpl.notes) }
      : this.adminProfilesNew();
  },

  adminProfilesCancel() {
    this.adminProfilesEditing = false;
    this.adminProfilesError = '';
  },

  async adminProfilesSave() {
    const f = this.adminProfilesForm || {};
    this.adminProfilesSaving = true;
    this.adminProfilesError = '';
    try {
      const body = { ...f };
      // Leeres Key-Feld heisst „nicht anfassen" — nur beim Anlegen ist leer auch leer.
      if (f.id && !String(f.api_key || '').trim()) delete body.api_key;
      delete body.id;
      // Stufen nur bei openai-compat; sonst ausdrücklich leeren, damit ein Providerwechsel
      // keine fremden Stufen stehen lässt.
      if (f.provider !== 'openai-compat') body.tiers = null;
      const url = f.id ? `/admin/ai-profiles/${f.id}` : '/admin/ai-profiles';
      await sendJson(url, f.id ? 'PUT' : 'POST', body);
      this.adminProfilesEditing = false;
      await this.adminProfilesLoad();
    } catch (e) {
      this.adminProfilesError = tFetchError(e);
    } finally {
      this.adminProfilesSaving = false;
    }
  },

  async adminProfilesDelete(profile) {
    // Zugewiesene User werden abgehaengt (FK SET NULL) und folgen danach wieder dem
    // globalen Provider. Das gehoert in die Rueckfrage, nicht in eine Ueberraschung.
    const msg = profile.user_count
      ? tnRaw('admin.profiles.confirmDeleteUsers', profile.user_count, { name: profile.name })
      : tRaw('admin.profiles.confirmDelete', { name: profile.name });
    if (!await window.__app.appConfirm({ message: msg, danger: true })) return;
    this.adminProfilesError = '';
    try {
      await sendJson(`/admin/ai-profiles/${profile.id}`, 'DELETE');
      await this.adminProfilesLoad();
    } catch (e) {
      this.adminProfilesError = tFetchError(e);
    }
  },

  // Zeigt an, was ein leeres Feld effektiv bedeutet: den globalen Wert dieses
  // Providers aus dem Nachbar-Sub-Tab (adminSettingsForm ist bereits geladen).
  adminProfilesGlobalHint(key) {
    const p = this.adminProfilesForm?.provider;
    if (!p) return '';
    const v = this.adminSettingsForm?.[`ai.${p}.${key}`];
    if (v === undefined || v === null || v === '') return '';
    return window.__app?.t?.('admin.profiles.inheritsGlobal', { value: String(v) }) || '';
  },
};
