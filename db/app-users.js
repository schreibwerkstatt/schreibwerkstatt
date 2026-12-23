'use strict';
// Helper-API ueber app_users, user_invites, user_sessions_audit, user_activity.
// Keine direkte SQL aus Konsumenten.
//
// `app_users` ist die SSoT fuer User: Identity (email, display_name, role,
// status), Profil/Settings (language, theme, default_buchtyp/language/region,
// focus_granularity), Login-Spuren (first_seen_at, last_seen_at,
// last_login_at) und Budget/Provider-Overrides.
// Begleittabellen:
//   - `user_sessions_audit`  — Login/Logout/Role-Change-Events
//   - `user_invites`         — Token-basierte Einladungen
//   - `user_activity`        — aktive Sekunden pro (user, Tag)
//
// Default ist Soft-Delete via `status='deleted'`; Hard-Delete via DELETE-Row
// raeumt abhaengige Tabellen via FK CASCADE/SET NULL.

const crypto = require('crypto');
const { db } = require('./connection');
const { NOW_ISO_SQL } = require('./now');
const { esmSync } = require('../lib/esm-bridge');

// Normalisierung der Stilmarkierungs-Einstellung: eine Regel für Browser und Server.
const _styleAnalysis = () => esmSync('public/js/shared/style-analysis.js');
// Kontaktdaten für Einreichungen: eine Regel für Browser und Server.
const _authorContact = () => esmSync('public/js/shared/author-contact.js');

const _stmtFindByEmail = db.prepare(`
  SELECT id, email, display_name, avatar_url, global_role, status, language,
         can_invite_users, first_seen_at, last_seen_at,
         invited_by, invited_at, created_at, last_login_at,
         theme, default_buchtyp, default_language, default_region,
         focus_granularity, daily_goal_minutes,
         monthly_budget_usd, budget_mode, ai_profile_id,
         onboarding_state, changelog_seen_version, ideen_auto_check,
         overview_tools_collapsed, name_autocomplete, style_marks, contact_json
    FROM app_users
   WHERE email = ?
`);

const _stmtInsertUser = db.prepare(`
  INSERT INTO app_users (email, display_name, global_role, status, language,
                         can_invite_users, first_seen_at, invited_by, invited_at,
                         ai_profile_id, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${NOW_ISO_SQL})
`);

const _stmtTouchLogin = db.prepare(`
  UPDATE app_users
     SET last_seen_at  = ${NOW_ISO_SQL},
         last_login_at = ${NOW_ISO_SQL},
         first_seen_at = COALESCE(first_seen_at, ${NOW_ISO_SQL}),
         display_name  = COALESCE(?, display_name)
   WHERE email = ?
`);

const _stmtSetDisplayName = db.prepare(`
  UPDATE app_users SET display_name = ? WHERE email = ?
`);
const _stmtSetOverviewToolsCollapsed = db.prepare(`
  UPDATE app_users SET overview_tools_collapsed = ? WHERE email = ?
`);
const _stmtSetNameAutocomplete = db.prepare(`
  UPDATE app_users SET name_autocomplete = ? WHERE email = ?
`);
const _stmtSetStyleMarks = db.prepare(`
  UPDATE app_users SET style_marks = ? WHERE email = ?
`);
const _stmtSetContact = db.prepare(`
  UPDATE app_users SET contact_json = ? WHERE email = ?
`);
const _stmtContactOf = db.prepare(`
  SELECT contact_json FROM app_users WHERE email = ?
`);

const _stmtTouchLastSeen = db.prepare(`
  UPDATE app_users SET last_seen_at = ? WHERE email = ?
`);

const _stmtUpdateUserSettings = db.prepare(`
  UPDATE app_users
     SET language          = ?,
         theme             = ?,
         default_buchtyp   = ?,
         default_language  = ?,
         default_region    = ?,
         focus_granularity = ?,
         daily_goal_minutes = ?
   WHERE email = ?
`);

const _stmtAddUserActivity = db.prepare(`
  INSERT INTO user_activity (user_email, date, seconds, first_at, last_at)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(user_email, date) DO UPDATE SET
    seconds = seconds + excluded.seconds,
    last_at = excluded.last_at
`);

const _stmtSetStatus = db.prepare(`
  UPDATE app_users SET status = ? WHERE email = ?
`);

const _stmtSetRole = db.prepare(`
  UPDATE app_users SET global_role = ? WHERE email = ?
`);

const _stmtSetInviteFlag = db.prepare(`
  UPDATE app_users SET can_invite_users = ? WHERE email = ?
`);

// `invited_by` traegt die Einladungs-Herkunft des Kontos: wer diesen User ins
// Haus geholt hat. Der Name des Einladenden kommt per JOIN zur Lesezeit (keine
// Snapshot-Spalte) und kann NULL sein — bei Open-Signup, beim ENV-Admin und
// wenn das einladende Konto inzwischen geloescht ist (account-delete anonymisiert
// `app_users.invited_by`, siehe USER_REF_PLAN).
const _LIST_USERS_SELECT = `
  SELECT u.id, u.email, u.display_name, u.global_role, u.status, u.language,
         u.can_invite_users, u.first_seen_at, u.last_seen_at, u.created_at,
         u.invited_by, u.invited_at,
         inv.display_name AS invited_by_name,
         u.monthly_budget_usd, u.budget_mode, u.ai_profile_id,
         p.name     AS ai_profile_name,
         p.provider AS ai_profile_provider,
         own.provider AS own_ai_provider
    FROM app_users u
    LEFT JOIN ai_profiles p ON p.id = u.ai_profile_id
    LEFT JOIN ai_profiles own ON own.owner_email = u.email
    LEFT JOIN app_users inv ON inv.email = u.invited_by COLLATE NOCASE`;
const _stmtListUsers = db.prepare(`${_LIST_USERS_SELECT}
   ORDER BY u.created_at DESC, u.email`);
const _stmtListUserRow = db.prepare(`${_LIST_USERS_SELECT}
   WHERE u.email = ?`);

// Admin weist einem User ein KI-Profil zu. NULL/'' loescht die Zuweisung (User
// folgt dann dem globalen ai.provider samt globaler Parameter). Validierung der
// Existenz in der Route; hier nur Persistenz — der FK faengt eine tote ID ohnehin.
const _stmtSetAiProfile = db.prepare(`
  UPDATE app_users SET ai_profile_id = ? WHERE email = ?
`);
function setAiProfile(email, profileId) {
  const e = _normEmail(email);
  if (!e) throw new Error('setAiProfile: email required');
  const v = (profileId === null || profileId === undefined || profileId === '')
    ? null
    : parseInt(profileId, 10);
  if (v !== null && !Number.isInteger(v)) throw new Error('setAiProfile: profileId must be an integer or null');
  _stmtSetAiProfile.run(v, e);
}

// Onboarding-Fortschritt (persistierter Teil: welcomeDismissed/completed) als
// JSON-Blob. NULL = noch nichts weggeklickt/abgeschlossen. Die Checklisten-
// Schritte selbst werden aus echtem State abgeleitet (db/onboarding.js),
// nicht hier gespeichert.
const _stmtSetOnboarding = db.prepare(`
  UPDATE app_users SET onboarding_state = ? WHERE email = ?
`);
function setOnboardingState(email, state) {
  const e = _normEmail(email);
  if (!e) return;
  _stmtSetOnboarding.run(state == null ? null : JSON.stringify(state), e);
}

// Zuletzt vom User gesehene App-Version (Reiter „Neuigkeiten" der Hilfe-Karte).
// NULL = noch nie geoeffnet → der Neu-Punkt erscheint, sobald ueberhaupt ein
// Changelog vorliegt. Nur vorwaerts: eine aeltere Version darf den Stand nicht
// zurueckdrehen, sonst holt ein Zweitgeraet mit alter Shell den Punkt zurueck.
const _stmtSetChangelogSeen = db.prepare(`
  UPDATE app_users SET changelog_seen_version = ? WHERE email = ?
`);
function setChangelogSeen(email, version) {
  const e = _normEmail(email);
  if (!e) return;
  const v = String(version || '').trim();
  if (!/^\d+\.\d+\.\d+$/.test(v)) return;
  _stmtSetChangelogSeen.run(v, e);
}

const _stmtSetBudget = db.prepare(`
  UPDATE app_users SET monthly_budget_usd = ?, budget_mode = ? WHERE email = ?
`);

const _stmtInsertAudit = db.prepare(`
  INSERT INTO user_sessions_audit (user_email, event, ip, user_agent, meta_json, created_at)
  VALUES (?, ?, ?, ?, ?, ${NOW_ISO_SQL})
`);

const _stmtListAudit = db.prepare(`
  SELECT id, event, ip, user_agent, meta_json, created_at
    FROM user_sessions_audit
   WHERE user_email = ?
   ORDER BY created_at DESC, id DESC
   LIMIT ?
`);

const _stmtInviteFind = db.prepare(`
  SELECT id, email, global_role, invite_token, invited_by, invited_at,
         expires_at, accepted_at, revoked_at,
         last_clicked_at, click_count, last_reminder_at, reminder_count, language
    FROM user_invites
   WHERE invite_token = ?
`);

const _stmtInviteFindById = db.prepare(`
  SELECT id, email, global_role, invite_token, invited_by, invited_at,
         expires_at, accepted_at, revoked_at,
         last_clicked_at, click_count, last_reminder_at, reminder_count, language
    FROM user_invites
   WHERE id = ?
`);

const _stmtInviteMarkClicked = db.prepare(`
  UPDATE user_invites
     SET last_clicked_at = ${NOW_ISO_SQL},
         click_count     = click_count + 1
   WHERE id = ?
`);

const _stmtInviteMarkReminded = db.prepare(`
  UPDATE user_invites
     SET last_reminder_at = ${NOW_ISO_SQL},
         reminder_count   = reminder_count + 1
   WHERE id = ?
`);

const _stmtInviteFindActiveByEmail = db.prepare(`
  SELECT id, invite_token, expires_at, global_role, invited_by FROM user_invites
   WHERE email = ? AND revoked_at IS NULL AND accepted_at IS NULL
`);

const _stmtInviteInsert = db.prepare(`
  INSERT INTO user_invites (email, global_role, invite_token, invited_by, invited_at, expires_at, language)
  VALUES (?, ?, ?, ?, ${NOW_ISO_SQL}, ?, ?)
`);

const _stmtInviteAccept = db.prepare(`
  UPDATE user_invites SET accepted_at = ${NOW_ISO_SQL} WHERE id = ?
`);

const _stmtInviteRevoke = db.prepare(`
  UPDATE user_invites SET revoked_at = ${NOW_ISO_SQL} WHERE id = ? AND accepted_at IS NULL
`);

function _normEmail(email) {
  return (email || '').trim().toLowerCase();
}

function getUser(email) {
  const e = _normEmail(email);
  if (!e) return null;
  return _stmtFindByEmail.get(e) || null;
}

function listUsers() {
  return _stmtListUsers.all();
}

// Eine Zeile in derselben Form wie listUsers() (inkl. JOIN-Feldern
// invited_by_name / ai_profile_* / own_ai_provider) — fuer Antworten, die eine
// einzelne Listenzeile ersetzen (PUT /admin/users/:email).
function getUserListRow(email) {
  const e = _normEmail(email);
  if (!e) return null;
  return _stmtListUserRow.get(e) || null;
}

const _stmtActiveAdminEmails = db.prepare(`
  SELECT email FROM app_users WHERE global_role = 'admin' AND status = 'active'
`);

function getActiveAdminEmails() {
  return _stmtActiveAdminEmails.all().map(r => r.email).filter(Boolean);
}

// KI-Profil eines eingeladenen Kontos: es erbt das Profil des Einladenden.
//
// Why: wer einen Mitautor/Lektor einlaedt, holt ihn in den eigenen Betrieb —
// laeuft das Haus auf einem lokalen Endpunkt oder einem bezahlten Frontier-
// Modell, soll der Neue nicht stumm auf dem globalen `ai.provider` landen, den
// niemand fuer ihn gewaehlt hat. Geerbt wird EINMAL bei der Kontoanlage (eine
// Kopie, keine Verknuepfung): spaetere Profilwechsel des Einladenden duerfen
// den Eingeladenen nicht mitziehen, sonst wechselt sein Modell ohne Anlass.
// Gelesen wird der Stand zur ANNAHME-Zeit, nicht zur Einladungs-Zeit — der
// Einladende ist die SSoT, ein Schnappschuss in `user_invites` waere eine
// zweite Wahrheit ueber dasselbe. NULL bleibt NULL: hat der Einladende selbst
// kein Profil, folgt der Neue wie er dem globalen Provider.
function _inheritedAiProfileId(inviterEmail) {
  if (!inviterEmail) return null;
  const inviter = getUser(inviterEmail);
  return inviter?.ai_profile_id ?? null;
}

// Einladen ist Opt-in: neue Konten duerfen nicht von sich aus weitere Leute
// einladen, der Admin schaltet es pro User frei. Admins laden unabhaengig
// davon immer ein (Gate in routes/usersettings/invite.js).
function createUser({ email, displayName = null, globalRole = 'user', status = 'active', language = 'de', canInviteUsers = 0, invitedBy = null, aiProfileId = undefined, markChangelogSeen = true }) {
  const e = _normEmail(email);
  if (!e) throw new Error('createUser: email required');
  const inviter = invitedBy ? _normEmail(invitedBy) : null;
  const nowIso = new Date().toISOString();
  const profileId = aiProfileId === undefined ? _inheritedAiProfileId(inviter) : (aiProfileId ?? null);
  _stmtInsertUser.run(
    e,
    displayName,
    globalRole,
    status,
    language,
    canInviteUsers ? 1 : 0,
    status === 'active' ? nowIso : null,
    inviter,
    inviter ? nowIso : null,
    profileId,
  );
  // Ein neues Konto hat keine „Neuigkeiten": alles bisher Erschienene ist für
  // es der Ausgangsstand. Ohne Stempel stünde der Ungelesen-Punkt am Hilfe-Knopf,
  // und die Hilfe öffnete auf dem Changelog statt auf dem Funktionsüberblick.
  // `markChangelogSeen: false` nur für das lokale Dev-Konto: dort sollen die
  // Neuigkeiten sichtbar sein (tests/e2e-app/changelog.spec.js baut darauf).
  if (markChangelogSeen) {
    const latest = require('../lib/changelog').getLatestVersion();
    if (latest) setChangelogSeen(e, latest);
  }
  return getUser(e);
}

function touchLogin(email, displayName = null) {
  const e = _normEmail(email);
  if (!e) return;
  _stmtTouchLogin.run(displayName, e);
}

/** Setzt last_seen_at auf nowIso. Throttling macht der Aufrufer. */
function touchUserLastSeen(email, nowIso = new Date().toISOString()) {
  const e = _normEmail(email);
  if (!e) return;
  _stmtTouchLastSeen.run(nowIso, e);
}

/** Partielles Settings-Update. Null-Werte setzen die Spalte zurueck. */
function updateUserSettings(email, settings) {
  const e = _normEmail(email);
  if (!e) return;
  _stmtUpdateUserSettings.run(
    settings.language          ?? null,
    settings.theme             ?? null,
    settings.default_buchtyp   ?? null,
    settings.default_language  ?? null,
    settings.default_region    ?? null,
    settings.focus_granularity ?? null,
    settings.daily_goal_minutes ?? null,
    e,
  );
}

/** Setzt den Anzeigenamen (Validierung beim Aufrufer). */
function setDisplayName(email, name) {
  const e = _normEmail(email);
  if (!e) return;
  _stmtSetDisplayName.run(name, e);
}

/** Werkzeug-Kachel der Buch-Übersicht eingeklappt (true) oder offen (false). */
function setOverviewToolsCollapsed(email, collapsed) {
  const e = _normEmail(email);
  if (!e) return;
  _stmtSetOverviewToolsCollapsed.run(collapsed ? 1 : 0, e);
}

/** Namens-Autovervollständigung im Notebook-Editor an (true) oder aus (false). */
function setNameAutocomplete(email, on) {
  const e = _normEmail(email);
  if (!e) return;
  _stmtSetNameAutocomplete.run(on ? 1 : 0, e);
}

/** Live-Stilmarkierungen im Notebook-Editor: Einstellung des Kontos,
 *  normalisiert (public/js/shared/style-analysis.js#normalizeStyleMarkPrefs —
 *  dieselbe Regel wie im Browser). NULL in der Spalte = Default (aus). */
function styleMarksOf(user) {
  let raw = null;
  try { raw = user?.style_marks ? JSON.parse(user.style_marks) : null; } catch { raw = null; }
  return _styleAnalysis().normalizeStyleMarkPrefs(raw);
}

/** Einstellung der Stilmarkierungen speichern (normalisiert); `null` setzt zurück. */
function setStyleMarks(email, prefs) {
  const e = _normEmail(email);
  if (!e) return;
  _stmtSetStyleMarks.run(prefs == null ? null : JSON.stringify(_styleAnalysis().normalizeStyleMarkPrefs(prefs)), e);
}

/** Kontaktdaten des Kontos für Einreichungen (public/js/shared/author-contact.js),
 *  normalisiert; nie gesetzt = alle Felder leer. Nimmt die User-Zeile oder eine E-Mail. */
function contactOf(userOrEmail) {
  let json = null;
  if (userOrEmail && typeof userOrEmail === 'object') json = userOrEmail.contact_json;
  else {
    const e = _normEmail(userOrEmail);
    json = e ? _stmtContactOf.get(e)?.contact_json : null;
  }
  let raw = null;
  try { raw = json ? JSON.parse(json) : null; } catch { raw = null; }
  return _authorContact().normalizeContact(raw);
}

/** Kontaktdaten speichern (normalisiert); `null` oder lauter leere Felder setzt zurück. */
function setContact(email, contact) {
  const e = _normEmail(email);
  if (!e) return;
  const ac = _authorContact();
  const c = contact == null ? null : ac.normalizeContact(contact);
  _stmtSetContact.run(c && ac.hasContact(c) ? JSON.stringify(c) : null, e);
}

/** Summiert aktive Sekunden fuer (user, Tag) in user_activity. */
function addUserActivity(email, seconds, nowIso = new Date().toISOString()) {
  const e = _normEmail(email);
  if (!e || !(seconds > 0)) return;
  const date = nowIso.slice(0, 10);
  _stmtAddUserActivity.run(e, date, Math.round(seconds), nowIso, nowIso);
}

function setStatus(email, status) {
  _stmtSetStatus.run(status, _normEmail(email));
}

function setGlobalRole(email, role) {
  _stmtSetRole.run(role, _normEmail(email));
}

function setCanInviteUsers(email, flag) {
  _stmtSetInviteFlag.run(flag ? 1 : 0, _normEmail(email));
}

// Admin setzt Monats-Budget. `usd=null` entfernt das numerische
// Limit; `mode='none'` deaktiviert Pruefung komplett.
function setBudget(email, { usd, mode }) {
  const e = _normEmail(email);
  if (!e) throw new Error('setBudget: email required');
  if (mode !== 'none' && mode !== 'soft' && mode !== 'hard') {
    throw new Error("setBudget: mode must be 'none'|'soft'|'hard'");
  }
  const usdVal = (usd === null || usd === undefined || usd === '') ? null : Number(usd);
  if (usdVal !== null && (!Number.isFinite(usdVal) || usdVal < 0)) {
    throw new Error('setBudget: usd must be null or a non-negative number');
  }
  _stmtSetBudget.run(usdVal, mode, e);
}

// Soft-Delete: status='deleted' + anonymize display_name. Email bleibt
// blockiert (UNIQUE-Index verhindert Wiederverwendung).
function softDeleteUser(email) {
  const e = _normEmail(email);
  if (!e) return;
  db.prepare(`
    UPDATE app_users
       SET status        = 'deleted',
           display_name  = 'gelöscht'
     WHERE email = ?
  `).run(e);
}

function recordAuditEvent(email, event, { ip = null, userAgent = null, meta = null } = {}) {
  const e = _normEmail(email);
  if (!e) return;
  const metaJson = meta ? JSON.stringify(meta) : null;
  _stmtInsertAudit.run(e, event, ip || null, userAgent || null, metaJson);
}

function listAuditForUser(email, limit = 50) {
  const e = _normEmail(email);
  if (!e) return [];
  return _stmtListAudit.all(e, Math.max(1, Math.min(500, limit)));
}

// ── Invites ────────────────────────────────────────────────────────────────

function _newToken() {
  return crypto.randomBytes(24).toString('base64url');
}

// `language` (de|en): Mailsprache der Einladung + Startsprache des Kontos, das
// sie beim Annehmen anlegt.
function createInvite({ email, globalRole = 'user', invitedBy, expiresInDays = 14, language = 'de' }) {
  const e = _normEmail(email);
  if (!e) throw new Error('createInvite: email required');
  if (!invitedBy) throw new Error('createInvite: invitedBy required');
  if (globalRole !== 'admin' && globalRole !== 'user') {
    throw new Error('createInvite: globalRole must be admin|user');
  }
  // Bestehende aktive Invite fuer dieselbe Email zuerst revoken — Partial UNIQUE
  // erlaubt sonst keinen zweiten Eintrag.
  const existing = _stmtInviteFindActiveByEmail.get(e);
  if (existing) {
    db.prepare(`UPDATE user_invites SET revoked_at = ${NOW_ISO_SQL} WHERE id = ?`).run(existing.id);
  }
  const token = _newToken();
  const expiresAt = new Date(Date.now() + Math.max(1, expiresInDays) * 86400_000).toISOString();
  const lang = language === 'en' ? 'en' : 'de';
  _stmtInviteInsert.run(e, globalRole, token, _normEmail(invitedBy), expiresAt, lang);
  return findInviteByToken(token);
}

/** Offene (weder widerrufene noch angenommene) Einladung einer Adresse, sonst null.
 *  Abgelaufene zählen mit: die Partial-UNIQUE kennt kein Ablaufdatum. */
function findOpenInviteByEmail(email) {
  const e = _normEmail(email);
  return e ? (_stmtInviteFindActiveByEmail.get(e) || null) : null;
}

function findInviteByToken(token) {
  if (!token || typeof token !== 'string') return null;
  return _stmtInviteFind.get(token) || null;
}

// Status-Auflösung: 'active' (verwendbar), 'expired', 'revoked', 'accepted'.
function inviteStatus(invite) {
  if (!invite) return null;
  if (invite.revoked_at)  return 'revoked';
  if (invite.accepted_at) return 'accepted';
  if (invite.expires_at && new Date(invite.expires_at).getTime() < Date.now()) return 'expired';
  return 'active';
}

function acceptInvite(inviteId) {
  _stmtInviteAccept.run(inviteId);
}

function revokeInvite(inviteId) {
  _stmtInviteRevoke.run(inviteId);
}

function listActiveInvites() {
  return db.prepare(`
    SELECT id, email, global_role, invite_token, invited_by, invited_at,
           expires_at, last_clicked_at, click_count,
           last_reminder_at, reminder_count, language
      FROM user_invites
     WHERE revoked_at IS NULL AND accepted_at IS NULL
     ORDER BY invited_at DESC
  `).all();
}

function findInviteById(id) {
  const n = Number(id);
  if (!Number.isFinite(n) || n <= 0) return null;
  return _stmtInviteFindById.get(n) || null;
}

function markInviteClicked(inviteId) {
  _stmtInviteMarkClicked.run(inviteId);
}

function markInviteReminded(inviteId) {
  _stmtInviteMarkReminded.run(inviteId);
}

// ── Admin-Bootstrap: ENV-getriebener Admin ────────────────────────────────
//
// Beim Server-Start: ADMIN_EMAIL aus ENV liest → wenn vorhanden, app_users-Row
// sicherstellen mit global_role='admin', status='active'. Re-Run-tauglich:
// existiert die Row mit anderer Rolle, wird auf 'admin' upgegradet (ENV ist
// SSoT fuer Admin-Identitaet). Status bleibt unangetastet, falls 'suspended'
// gewuenscht (Admin kann sich selbst sperren).
function ensureAdminFromEnv() {
  const envEmail = _normEmail(process.env.ADMIN_EMAIL);
  if (!envEmail) return null;
  const existing = getUser(envEmail);
  if (!existing) {
    createUser({
      email: envEmail,
      displayName: 'Admin',
      globalRole: 'admin',
      status: 'active',
      canInviteUsers: 1,
    });
    return { email: envEmail, action: 'created' };
  }
  if (existing.global_role !== 'admin') {
    setGlobalRole(envEmail, 'admin');
    return { email: envEmail, action: 'upgraded' };
  }
  return { email: envEmail, action: 'exists' };
}

module.exports = {
  getUser, listUsers, getUserListRow, getActiveAdminEmails, createUser, touchLogin,
  touchUserLastSeen, updateUserSettings, setDisplayName, setOverviewToolsCollapsed, setNameAutocomplete, styleMarksOf, setStyleMarks, contactOf, setContact, addUserActivity,
  setStatus, setGlobalRole, setCanInviteUsers, setBudget, softDeleteUser,
  setAiProfile, setOnboardingState, setChangelogSeen,
  recordAuditEvent, listAuditForUser,
  createInvite, findOpenInviteByEmail, findInviteByToken, findInviteById, inviteStatus,
  acceptInvite, revokeInvite, listActiveInvites,
  markInviteClicked, markInviteReminded,
  ensureAdminFromEnv,
};
