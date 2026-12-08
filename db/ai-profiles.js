'use strict';
// Helper-API ueber `ai_profiles` — benannte KI-Modell-Konfigurationen, die einem
// User zugewiesen werden (app_users.ai_profile_id). Keine direkte SQL aus
// Konsumenten.
//
// Zwei Arten von Profil:
//   - Admin-Profil (`owner_email IS NULL`) — Instanz-Konfiguration, im Admin
//     gepflegt und Usern zugewiesen.
//   - Eigener Zugang (`owner_email` gesetzt) — ein Konto traegt seinen eigenen
//     API-Zugang (Claude oder OpenAI-kompatibel), hoechstens einen. Er taucht in
//     keiner Admin-Liste auf und ist nicht zuweisbar; ob er greift, entscheidet
//     lib/ai/profile.js#activeProfile (App-Setting `ai.user_api.enabled`).
//
// JEDE Parameter-Spalte ist NULLBAR und bedeutet dann „nimm den globalen Wert
// `ai.<provider>.<key>`" — die Aufloesung dieses Overlays liegt in
// lib/ai/profile.js#aiSetting, NICHT hier. Dieses Modul ist reine Persistenz und
// kennt die Bedeutung der Werte nicht; es entschluesselt nur den API-Key, weil
// der verschluesselt in der Spalte liegt (wie ai.claude.api_key in app_settings).

const { db } = require('./connection');
const { NOW_ISO_SQL } = require('./now');
const { encrypt, decrypt, isEncrypted } = require('../lib/crypto');
const { CONFIGURABLE_TIERS, OPENAI_COMPAT_TIER_FIELDS, THINK_MODES } = require('../lib/ai/job-tiers');

// Spalten, die ein Profil ueberschreiben darf. SSoT dieser Liste — Route,
// Aufloesung und Admin-UI lesen sie, statt die Namen je einzeln zu wiederholen.
// `key` ist zugleich das Suffix des globalen Settings (`ai.<provider>.<key>`);
// genau daran haengt das Overlay in lib/ai/profile.js.
const PROFILE_FIELDS = [
  { key: 'model',          type: 'text' },
  { key: 'host',           type: 'text' },
  { key: 'api_key',        type: 'secret' },
  { key: 'cloud',          type: 'bool' },
  { key: 'temperature',    type: 'real' },
  { key: 'context_window', type: 'int' },
  { key: 'max_tokens_out', type: 'int' },
  { key: 'repeat_penalty', type: 'real' },
  { key: 'think',          type: 'bool' },
  { key: 'max_parallel',   type: 'int' },
];
const PROFILE_FIELD_KEYS = PROFILE_FIELDS.map(f => f.key);

// Modellstufen eines openai-compat-Profils (`tiers_json`): `{ <stufe>: { <feld>: wert } }`,
// Felder aus lib/ai/job-tiers.js#OPENAI_COMPAT_TIER_FIELDS. Ein fehlendes Feld heisst
// «Wert der Instanz-Stufe» bzw. bei eigenem Host «Profil-Basis» — die Aufloesung liegt in
// routes/jobs/shared/model-tier.js. Hier nur Normalisierung: leere Werte, «inherit» und
// unbekannte Stufen/Felder fallen weg, Zahlen werden Zahlen. Bereichsgrenzen prueft die
// Route (routes/admin-ai-profiles.js).
function normalizeTiers(src) {
  if (!src || typeof src !== 'object' || Array.isArray(src)) return null;
  const out = {};
  for (const tier of CONFIGURABLE_TIERS) {
    const t = src[tier];
    if (!t || typeof t !== 'object') continue;
    const fields = {};
    for (const f of OPENAI_COMPAT_TIER_FIELDS) {
      const raw = t[f.key];
      if (raw === null || raw === undefined || raw === '') continue;
      if (f.type === 'text') {
        const v = String(raw).trim();
        if (v) fields[f.key] = v;
      } else if (f.type === 'think') {
        if (THINK_MODES.includes(raw) && raw !== 'inherit') fields[f.key] = raw;
      } else {
        const n = Number(raw);
        if (Number.isFinite(n) && n > 0) fields[f.key] = f.type === 'int' ? Math.round(n) : n;
      }
    }
    if (Object.keys(fields).length) out[tier] = fields;
  }
  return Object.keys(out).length ? out : null;
}
function _tiersJson(src, provider) {
  if (provider !== 'openai-compat') return null;
  const t = normalizeTiers(src);
  return t ? JSON.stringify(t) : null;
}
function _parseTiers(json) {
  if (!json) return null;
  try { return normalizeTiers(JSON.parse(json)); } catch { return null; }
}

const _SELECT = `
  SELECT id, name, provider, model, host, api_key, cloud, temperature,
         context_window, max_tokens_out, repeat_penalty, think, max_parallel,
         tiers_json, notes, created_by, owner_email, created_at, updated_at
    FROM ai_profiles
`;

const _stmtGet     = db.prepare(`${_SELECT} WHERE id = ?`);
const _stmtGetName = db.prepare(`${_SELECT} WHERE name = ?`);
const _stmtList    = db.prepare(`${_SELECT} WHERE owner_email IS NULL ORDER BY provider, name`);
const _stmtGetOwn  = db.prepare(`${_SELECT} WHERE owner_email = ?`);
const _stmtDelOwn  = db.prepare('DELETE FROM ai_profiles WHERE owner_email = ?');
const _stmtDelete  = db.prepare('DELETE FROM ai_profiles WHERE id = ?');
const _stmtUsage   = db.prepare('SELECT COUNT(*) AS n FROM app_users WHERE ai_profile_id = ?');

const _stmtInsert = db.prepare(`
  INSERT INTO ai_profiles (name, provider, model, host, api_key, cloud, temperature,
                           context_window, max_tokens_out, repeat_penalty, think,
                           max_parallel, tiers_json, notes, created_by, owner_email, created_at, updated_at)
  VALUES (@name, @provider, @model, @host, @api_key, @cloud, @temperature,
          @context_window, @max_tokens_out, @repeat_penalty, @think,
          @max_parallel, @tiers_json, @notes, @created_by, @owner_email, ${NOW_ISO_SQL}, ${NOW_ISO_SQL})
`);

const _stmtUpdate = db.prepare(`
  UPDATE ai_profiles
     SET name = @name, provider = @provider, model = @model, host = @host,
         api_key = @api_key, cloud = @cloud, temperature = @temperature,
         context_window = @context_window, max_tokens_out = @max_tokens_out,
         repeat_penalty = @repeat_penalty, think = @think,
         max_parallel = @max_parallel, tiers_json = @tiers_json, notes = @notes,
         updated_at = ${NOW_ISO_SQL}
   WHERE id = @id
`);

function _num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function _int(v) {
  const n = _num(v);
  return n === null ? null : Math.round(n);
}
function _bool(v) {
  if (v === null || v === undefined || v === '') return null;
  return (v === true || v === 1 || v === '1' || v === 'true') ? 1 : 0;
}
function _text(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}

// Rohzeile → Objekt fuer Konsumenten. Der API-Key wird NICHT entschluesselt:
// nur lib/ai/profile.js braucht den Klartext und holt ihn ueber apiKeyOf().
function _shape(row) {
  if (!row) return null;
  return {
    ...row,
    cloud: row.cloud === null ? null : !!row.cloud,
    think: row.think === null ? null : !!row.think,
    tiers: _parseTiers(row.tiers_json),
    tiers_json: undefined,
    has_api_key: !!row.api_key,
    api_key: undefined,
  };
}

function getProfile(id) {
  const n = parseInt(id, 10);
  if (!Number.isInteger(n)) return null;
  return _shape(_stmtGet.get(n));
}

function getProfileByName(name) {
  return _shape(_stmtGetName.get(String(name || '')));
}

function listProfiles() {
  return _stmtList.all().map(_shape);
}

/** Klartext-API-Key eines Profils (oder null). Getrennt von getProfile, damit ein
 *  Key nicht versehentlich in eine Admin-Antwort geraet. */
function apiKeyOf(id) {
  const n = parseInt(id, 10);
  if (!Number.isInteger(n)) return null;
  const row = _stmtGet.get(n);
  if (!row || !row.api_key) return null;
  return isEncrypted(row.api_key) ? decrypt(row.api_key) : row.api_key;
}

// `api_key === '__unchanged__'` laesst den gespeicherten Key stehen (gleiche
// Konvention wie app_settings#set) — die Admin-UI bekommt ihn nie im Klartext
// zu sehen und kann ihn darum auch nicht zuruecksenden.
function _normalize(src, prev) {
  const out = {
    name: _text(src.name),
    provider: _text(src.provider),
    notes: _text(src.notes),
  };
  for (const f of PROFILE_FIELDS) {
    const raw = src[f.key];
    if (f.type === 'secret') {
      if (raw === '__unchanged__') out[f.key] = prev ? prev.api_key : null;
      else {
        const plain = _text(raw);
        out[f.key] = plain === null ? null : encrypt(plain);
      }
    } else if (f.type === 'bool') out[f.key] = _bool(raw);
    else if (f.type === 'int')   out[f.key] = _int(raw);
    else if (f.type === 'real')  out[f.key] = _num(raw);
    else                          out[f.key] = _text(raw);
  }
  out.tiers_json = _tiersJson(src.tiers, out.provider);
  return out;
}

function createProfile(src, createdBy) {
  const p = _normalize(src || {}, null);
  if (!p.name) throw new Error('createProfile: name required');
  if (!p.provider) throw new Error('createProfile: provider required');
  const info = _stmtInsert.run({ ...p, created_by: createdBy || null, owner_email: null });
  return getProfile(info.lastInsertRowid);
}

function updateProfile(id, src) {
  const n = parseInt(id, 10);
  const prev = _stmtGet.get(n);
  if (!prev) return null;
  const tiers = 'tiers' in src ? src.tiers : _parseTiers(prev.tiers_json);
  const p = _normalize({ ...prev, ...src, api_key: src.api_key, tiers }, prev);
  if (!p.name) throw new Error('updateProfile: name required');
  if (!p.provider) throw new Error('updateProfile: provider required');
  _stmtUpdate.run({ ...p, id: n });
  return getProfile(n);
}

/** Loeschen ist erlaubt, auch wenn User daran haengen: der FK setzt deren
 *  `ai_profile_id` auf NULL, sie folgen danach wieder dem globalen Provider.
 *  Die Zahl der betroffenen User kommt mit zurueck, damit die Route sie melden
 *  kann statt sie stillschweigend umzuhaengen. */
function deleteProfile(id) {
  const n = parseInt(id, 10);
  if (!Number.isInteger(n)) return { deleted: false, detachedUsers: 0 };
  const affected = _stmtUsage.get(n)?.n || 0;
  const info = _stmtDelete.run(n);
  return { deleted: info.changes > 0, detachedUsers: affected };
}

// ── Eigener Zugang eines Kontos ─────────────────────────────────────────────
// Der Name ist nur das Pflichtfeld der Tabelle (UNIQUE, NOT NULL) und wird nirgends
// angezeigt; die E-Mail macht ihn eindeutig.
function _ownName(email) { return `own:${email}`; }

/** Eigener Zugang dieses Kontos (oder null). Ohne API-Key, wie getProfile. */
function getOwnProfile(email) {
  if (!email) return null;
  return _shape(_stmtGetOwn.get(String(email).toLowerCase()));
}

/** Legt den eigenen Zugang an oder ersetzt ihn. `api_key: '__unchanged__'` behaelt
 *  den gespeicherten Key — die Profil-Seite bekommt ihn nie im Klartext zurueck. */
function saveOwnProfile(email, src) {
  const owner = String(email || '').toLowerCase();
  if (!owner) throw new Error('saveOwnProfile: email required');
  const prev = _stmtGetOwn.get(owner);
  const p = _normalize({ ...src, name: _ownName(owner) }, prev);
  if (!p.provider) throw new Error('saveOwnProfile: provider required');
  if (prev) {
    _stmtUpdate.run({ ...p, id: prev.id });
  } else {
    _stmtInsert.run({ ...p, created_by: owner, owner_email: owner });
  }
  return getOwnProfile(owner);
}

function deleteOwnProfile(email) {
  if (!email) return false;
  return _stmtDelOwn.run(String(email).toLowerCase()).changes > 0;
}

function profileUsageCount(id) {
  const n = parseInt(id, 10);
  if (!Number.isInteger(n)) return 0;
  return _stmtUsage.get(n)?.n || 0;
}

module.exports = {
  PROFILE_FIELDS, PROFILE_FIELD_KEYS, normalizeTiers,
  getProfile, getProfileByName, listProfiles, apiKeyOf,
  createProfile, updateProfile, deleteProfile, profileUsageCount,
  getOwnProfile, saveOwnProfile, deleteOwnProfile,
};
