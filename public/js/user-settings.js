// Benutzer-Einstellungen (Profil, Default-Sprache/Region/Buchtyp).
// Methoden werden in Alpine.data('userSettingsCard') gespreadet;
// Root-Zugriffe via window.__app.

import { fetchJson, sendJson, fmtBytes, fmtDateTime, localeTag, configureLocaleRegion, effectiveRegion } from './utils.js';
import { tFetchError, compareText } from './i18n.js';
import { normalizeStyleMarkPrefs } from './shared/style-analysis.js';
import { normalizeContact, CONTACT_FIELDS } from './shared/author-contact.js';
import { setGlobalWritingPrefs, recheckSpelling } from './writing-aids.js';
import { hasWritingAids } from './shared/writing-aids.js';
import { refreshConfigCopy } from './app/pending-prefs.js';
import { shortcutHintsEnabled, setShortcutHintsEnabled } from './shortcut-hint.js';

// Protokollwert von DELETE /me/account. Bewusst NICHT lokalisiert und bewusst
// derselbe String, den der native macOS-Client sendet — der Server kennt genau
// diesen einen Wert (routes/usersettings.js).
const ACCOUNT_DELETE_CONFIRM = 'DELETE';
// Wie routes/usersettings.js#DISPLAY_NAME_MAX (und maxlength am Feld).
const DISPLAY_NAME_MAX = 80;

export const userSettingsMethods = {
  async loadUserSettings() {
    this.userSettingsLoading = true;
    this.userSettingsShortcutHints = shortcutHintsEnabled();
    try {
      const data = await fetchJson('/me/settings');
      this.userSettingsProfile          = { email: data.email, name: data.display_name, created_at: data.created_at, last_login_at: data.last_login_at, nameEditable: !!data.display_name_editable };
      // Beim Schliessen gescheitertes Speichern: die Eingaben bleiben stehen
      // (offen + Speichern-Knopf aktiv), statt vom Server-Stand überschrieben zu werden.
      if (this._keepUnsavedGeneral) {
        this._keepUnsavedGeneral = false;
        if (this.userSettingsDirty()) return;
      }
      this.userSettingsDisplayName      = data.display_name || '';
      this.userSettingsDefaultLanguage  = data.default_language  || '';
      this.userSettingsDefaultRegion    = data.default_region    || '';
      this.userSettingsDefaultBuchtyp   = data.default_buchtyp   || '';
      this.userSettingsFocusGranularity = data.focus_granularity || 'paragraph';
      this.userSettingsNameAutocomplete = data.name_autocomplete === true;
      this.userSettingsIdeenAutoCheck   = data.ideen_auto_check !== false;
      this.userSettingsStyleMarks       = normalizeStyleMarkPrefs(data.style_marks);
      this.userSettingsContact          = normalizeContact(data.contact);
      this.userSettingsDailyGoal        = data.daily_goal_minutes || 0;
      this._markGeneralClean();
    } catch (e) {
      console.error('[user-settings] Laden fehlgeschlagen:', e);
      this.userSettingsError = window.__app.t('profile.loadFailed', { msg: tFetchError(e) });
    } finally {
      this.userSettingsLoading = false;
    }
  },

  // Sofort wirksam, nicht Teil des Formulars (localStorage, je Gerät).
  setUserSettingsShortcutHints(on) { setShortcutHintsEnabled(on); },

  async saveUserSettings() {
    if (this.userSettingsNameInvalid()) {
      this.userSettingsError = window.__app.t('error.INVALID_DISPLAY_NAME', { max: DISPLAY_NAME_MAX });
      return;
    }
    this.userSettingsSaving = true;
    this.userSettingsSaved  = false;
    this.userSettingsError  = '';
    // Anzeigename nur bei lokalen Konten und nur, wenn geändert (Server: 403
    // für OIDC-Konten, deren Name jede Anmeldung überschreibt).
    const nameChanged = !!this.userSettingsProfile?.nameEditable
      && (this.userSettingsDisplayName || '').trim() !== (this.userSettingsProfile?.name || '');
    try {
      const data = await sendJson('/me/settings', 'PATCH', {
        ...(nameChanged ? { display_name: (this.userSettingsDisplayName || '').trim() } : {}),
        default_language:  this.userSettingsDefaultLanguage  || null,
        default_region:    this.userSettingsDefaultRegion    || null,
        default_buchtyp:   this.userSettingsDefaultBuchtyp   || null,
        focus_granularity: this.userSettingsFocusGranularity || 'paragraph',
        name_autocomplete: !!this.userSettingsNameAutocomplete,
        ideen_auto_check:  !!this.userSettingsIdeenAutoCheck,
        style_marks:       normalizeStyleMarkPrefs(this.userSettingsStyleMarks),
        contact:           normalizeContact(this.userSettingsContact),
        daily_goal_minutes: Math.max(0, Math.min(1440, Math.round(Number(this.userSettingsDailyGoal) || 0))),
      });
      refreshConfigCopy();
      window.__app.focusGranularity = this.userSettingsFocusGranularity || 'paragraph';
      setGlobalWritingPrefs({ nameAutocomplete: data?.name_autocomplete === true, styleMarks: data?.style_marks });
      recheckSpelling();
      this.userSettingsStyleMarks = normalizeStyleMarkPrefs(data?.style_marks);
      this.userSettingsContact = normalizeContact(data?.contact);
      if (nameChanged && data?.display_name) {
        this.userSettingsProfile = { ...this.userSettingsProfile, name: data.display_name };
        this.userSettingsDisplayName = data.display_name;
        const cu = Alpine.store('session').currentUser;
        if (cu) cu.name = data.display_name;
        // Namen in Revisionen, Fassungen, Präsenz kommen aus /me/users-light.
        window.__app.refreshUsersLight?.();
      }
      // Roh-Wert an configureLocaleRegion (leer = aus der Sprache ableiten),
      // abgeleitet nur im Store — sonst friert die Ableitung beim Sprachwechsel ein.
      configureLocaleRegion(this.userSettingsDefaultRegion || '');
      Alpine.store('shell').defaultRegion = effectiveRegion(Alpine.store('shell').uiLocale);
      Alpine.store('shell').defaultBuchtyp = this.userSettingsDefaultBuchtyp || '';
      Alpine.store('shell').defaultBookLanguage = this.userSettingsDefaultLanguage || '';
      document.documentElement.setAttribute('lang', localeTag(Alpine.store('shell').uiLocale));
      this._markGeneralClean();
      this.userSettingsSaved = true;
      if (this._savedAtTimer) clearTimeout(this._savedAtTimer);
      this._savedAtTimer = setTimeout(() => { this.userSettingsSaved = false; this._savedAtTimer = null; }, 2500);
    } catch (e) {
      this.userSettingsError = tFetchError(e);
    } finally {
      this.userSettingsSaving = false;
    }
  },

  // ── Ungespeichertes im Reiter «Allgemein» ─────────────────────────────────
  // Gleiches Verhalten wie die Bucheinstellungen (book-settings/save-paths.js):
  // Speichern-Knopf nur auf dem Formular-Reiter oder solange etwas offen ist,
  // aktiv nur mit Änderung; beim Schliessen der Karte Rückfrage speichern/
  // verwerfen. Verwerfen markiert nur sauber — onShow lädt beim nächsten
  // Öffnen ohnehin neu vom Server.
  _generalSnapshot() {
    return JSON.stringify([
      (this.userSettingsDisplayName || '').trim(),
      this.userSettingsDefaultLanguage || '', this.userSettingsDefaultRegion || '',
      this.userSettingsDefaultBuchtyp || '', this.userSettingsFocusGranularity || 'paragraph',
      !!this.userSettingsNameAutocomplete, !!this.userSettingsIdeenAutoCheck,
      normalizeStyleMarkPrefs(this.userSettingsStyleMarks),
      normalizeContact(this.userSettingsContact),
      Math.round(Number(this.userSettingsDailyGoal) || 0),
    ]);
  },

  /** Bücher mit eigenen Schreibhilfen (Bucheinstellungen → Schreibhilfen) —
   *  für den Hinweis unter den globalen Schaltern und die ausgeblendeten
   *  Stilmarkierungen und ignorierten Wörter je Buch im Reiter «Ausgeschaltete Regeln». */
  async loadWritingAidsOverrides() {
    try {
      const data = await fetchJson('/me/books/writing-aids');
      this.userSettingsWritingAids = Array.isArray(data?.overrides) ? data.overrides : [];
    } catch {
      this.userSettingsWritingAids = [];
    }
  },
  /** Namen der Bücher, die eine globale Schreibhilfe übersteuern (Buchliste
   *  aus dem nav-Store), sortiert. Nur eine Ignorier-Liste übersteuert nichts. */
  userSettingsWritingAidsBooks() {
    const ids = new Set((this.userSettingsWritingAids || [])
      .filter(o => hasWritingAids(o.writing_aids))
      .map(o => String(o.book_id)));
    return (Alpine.store('nav').books || [])
      .filter(b => ids.has(String(b.id)))
      .map(b => b.name)
      .sort(compareText);
  },
  /** Felder des Kontaktblocks (Schlüssel + Längendeckel) fürs Formular. */
  userSettingsContactFields() { return CONTACT_FIELDS; },

  _markGeneralClean() { this._generalBaseline = this._generalSnapshot(); },

  userSettingsDirty() {
    return this._generalBaseline != null && this._generalSnapshot() !== this._generalBaseline;
  },

  userSettingsSaveDisabled() {
    return this.userSettingsSaving || this.userSettingsLoading || !this.userSettingsDirty()
      || this.userSettingsNameInvalid();
  },

  // Lokales Konto: der Anzeigename darf nicht leer sein (Server: 400
  // INVALID_DISPLAY_NAME, und mit ihm schlüge das ganze Speichern fehl).
  userSettingsNameInvalid() {
    if (!this.userSettingsProfile?.nameEditable) return false;
    const n = (this.userSettingsDisplayName || '').trim();
    return !n || n.length > DISPLAY_NAME_MAX;
  },

  // Cmd/Ctrl+S der Karte: auf «KI-Zugang» speichert es dessen Formular (eigener
  // Knopf, gleiche Bedingung wie dort: freigegeben + nicht beschäftigt), sonst
  // «Allgemein» — dessen Knopf ist auf jedem Reiter erreichbar, solange etwas
  // offen ist.
  userSettingsSaveShortcut() {
    if (this.userSettingsTab === 'ai') {
      if (this.aiAccessEnabled && !this.aiAccessBusy) return this.aiAccessSave();
      return;
    }
    if (!this.userSettingsSaveDisabled()) return this.saveUserSettings();
  },

  async _settleUnsavedGeneral() {
    if (this._settling) return this._settling;
    if (!this.userSettingsDirty()) return;
    const app = window.__app;
    this._settling = (async () => {
      const save = await app.appConfirm({
        message: app.t('profile.unsaved.message'),
        confirmLabel: app.t('common.save'),
        cancelLabel: app.t('profile.unsaved.discard'),
      });
      // Esc (null) ist keine Entscheidung fürs Verwerfen — dann speichern.
      if (save !== false) {
        await this.saveUserSettings();
        if (this.userSettingsError || this.userSettingsDirty()) {
          app.setStatus(app.t('profile.unsaved.saveFailed', { msg: this.userSettingsError }), false, 8000);
          // Nicht verwerfen: beim nächsten Öffnen stehen die Eingaben noch da.
          this._keepUnsavedGeneral = true;
          return;
        }
      }
      this._markGeneralClean();
    })().finally(() => { this._settling = null; });
    return this._settling;
  },

  // Sprachwechsel der Vorgabe: Region auf den Default der Sprache, Buchtyp nur
  // verwerfen, wenn es ihn in der neuen Sprache nicht gibt.
  onUserSettingsDefaultLanguageChange(lang) {
    this.userSettingsDefaultRegion = lang === 'de' ? 'CH' : (lang === 'en' ? 'US' : '');
    const bt = this.userSettingsDefaultBuchtyp;
    // Sprache explizit: x-model zieht den neuen Wert evtl. erst nach dem Event nach.
    if (bt && !this.userSettingsBuchtypOptions(lang).some(o => o.value === bt)) {
      this.userSettingsDefaultBuchtyp = '';
    }
  },

  /** Buchtyp-Liste abhängig von der gewählten Default-Sprache (fallback: de). */
  userSettingsBuchtypen(language = this.userSettingsDefaultLanguage) {
    const lang = language || 'de';
    const typen = Alpine.store('shell').promptConfig?.buchtypen?.[lang] || {};
    return Object.entries(typen).map(([key, val]) => ({ key, label: val.label }));
  },

  userSettingsBuchtypOptions(language = this.userSettingsDefaultLanguage) {
    return this.userSettingsBuchtypen(language).map(t => ({ value: t.key, label: t.label }));
  },

  userSettingsUiLangOptions() {
    const app = window.__app;
    return [
      { value: 'de', label: app.t('lang.de') },
      { value: 'en', label: app.t('lang.en') },
    ];
  },

  userSettingsDefaultLangOptions() {
    const app = window.__app;
    return [
      { value: '',   label: app.t('common.notSet') },
      { value: 'de', label: app.t('lang.de') },
      { value: 'en', label: app.t('lang.en') },
    ];
  },
  // Region-Optionen werden inline im x-effect gebaut (reaktiv auf
  // userSettingsDefaultLanguage) — Method-Indirection trackt das nicht
  // zuverlässig, siehe DESIGN.md „Reaktivität bei Datenquelle aus Karten-Scope".

  userSettingsFocusOptions() {
    const app = window.__app;
    return [
      { value: 'paragraph',       label: app.t('profile.focus.paragraph') },
      { value: 'sentence',        label: app.t('profile.focus.sentence') },
      { value: 'window-3',        label: app.t('profile.focus.window3') },
      { value: 'typewriter-only', label: app.t('profile.focus.typewriterOnly') },
    ];
  },

  // ── Device-Tokens (native Clients, z.B. Mac-Focus-Writer) ───────────────────
  // Plain-Token kommt vom Server NUR einmal nach POST und bleibt in
  // `deviceTokensJustCreated`, bis der User ihn wegklickt. DB haelt nur den Hash.

  async loadDeviceTokens() {
    this.deviceTokensLoading = true;
    this.deviceTokensError = '';
    try {
      const data = await fetchJson('/me/device-tokens');
      this.deviceTokensList = Array.isArray(data.tokens) ? data.tokens : [];
    } catch (e) {
      this.deviceTokensError = tFetchError(e);
    } finally {
      this.deviceTokensLoading = false;
    }
  },

  async deviceTokensCreate() {
    const name = (this.deviceTokensNewName || '').trim();
    if (!name) { this.deviceTokensError = window.__app.t('profile.devices.errorNameRequired'); return; }
    this.deviceTokensCreating = true;
    this.deviceTokensError = '';
    try {
      const j = await sendJson('/me/device-tokens', 'POST', { device_name: name, kind: this.deviceTokensNewKind || 'device' });
      this.deviceTokensJustCreated = j.token;
      this.deviceTokensNewName = '';
      await this.loadDeviceTokens();
    } catch (e) {
      this.deviceTokensError = tFetchError(e);
    } finally {
      this.deviceTokensCreating = false;
    }
  },

  async deviceTokensRevoke(id) {
    if (!await window.__app.appConfirm({ message: window.__app.t('profile.devices.confirmRevoke'), danger: true })) return;
    try {
      await sendJson(`/me/device-tokens/${id}/revoke`, 'POST');
      await this.loadDeviceTokens();
    } catch (e) { this.deviceTokensError = tFetchError(e); }
  },

  async deviceTokensDelete(id) {
    if (!await window.__app.appConfirm({ message: window.__app.t('profile.devices.confirmDelete'), danger: true })) return;
    try {
      await sendJson(`/me/device-tokens/${id}`, 'DELETE');
      await this.loadDeviceTokens();
    } catch (e) { this.deviceTokensError = tFetchError(e); }
  },

  deviceTokensDismissPlain() {
    this.deviceTokensJustCreated = null;
  },

  // 'revoked' | 'expired' | 'active' — Badge-Farbe, Text und welcher Knopf
  // erscheint (abgelaufen lässt sich direkt löschen, Widerrufen wäre sinnlos).
  deviceTokenStatus(t) {
    if (t?.revoked_at) return 'revoked';
    if (t?.expires_at && Date.parse(t.expires_at) < Date.now()) return 'expired';
    return 'active';
  },

  deviceTokenStatusBadge(t) {
    return { revoked: 'badge-err', expired: 'badge-warn', active: 'badge-ok' }[this.deviceTokenStatus(t)];
  },

  deviceTokenLastUsed(t) {
    return t?.last_used_at
      ? fmtDateTime(t.last_used_at, Alpine.store('shell').uiLocale)
      : window.__app.t('profile.devices.never');
  },

  // Rechteumfang eines bestehenden Tokens fuer die Liste. Gelesen wird der
  // Scope-String vom Server, nicht die beim Anlegen gewaehlte Art — ein Token,
  // dessen Scopes nicht mehr zu einer der beiden Arten passen, soll als solches
  // sichtbar sein und nicht stillschweigend als „Gerät" durchgehen.
  deviceTokenScopeLabel(t) {
    const app = window.__app;
    const scopes = String(t?.scopes || '').split(',').map(s => s.trim());
    if (scopes.includes('content:write')) return app.t('profile.devices.kind.device');
    if (scopes.includes('capture:write')) return app.t('profile.devices.kind.capture');
    return app.t('profile.devices.kind.none');
  },

  // ── Konto-Selbstloeschung ───────────────────────────────────────────────────
  // Gleicher Endpunkt wie im nativen macOS-Client (DELETE /me/account,
  // App-Store-Guideline 5.1.1(v)). Zwei Stufen: Warnung bestaetigen, dann das
  // Protokollwort tippen — ein einzelner Klick darf ein Manuskript nicht loeschen.
  async deleteAccount() {
    const app = window.__app;
    this.accountDeleteError = '';

    if (!await app.appConfirm({
      message: app.t('profile.deleteAccount.confirm'),
      confirmLabel: app.t('profile.deleteAccount.button'),
      danger: true,
    })) return;

    const typed = await app.appPrompt({
      message: app.t('profile.deleteAccount.typeToConfirm', { word: ACCOUNT_DELETE_CONFIRM }),
      placeholder: ACCOUNT_DELETE_CONFIRM,
      confirmLabel: app.t('profile.deleteAccount.button'),
    });
    if (typed === null) return;                       // abgebrochen — still
    if (String(typed).trim().toUpperCase() !== ACCOUNT_DELETE_CONFIRM) {
      this.accountDeleteError = app.t('profile.deleteAccount.confirmMismatch');
      return;
    }

    this.accountDeleting = true;
    try {
      // Roher fetch: die Antwort wird tolerant geparst (Session ist danach weg).
      const r = await fetch('/me/account', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ confirm: ACCOUNT_DELETE_CONFIRM }),
      });
      let j = null;
      try { j = await r.json(); } catch (_) {}
      if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status, body: j });

      // Demo-Zugang: das Konto besteht weiter, die Inhalte sind neu gesaet
      // (Begruendung in lib/account-delete.js#resetDemoAccount). Kein Logout —
      // stattdessen die Buchliste neu ziehen, damit die neuen Buecher erscheinen.
      if (j?.demo_reset) {
        app.setStatus(app.t('profile.deleteAccount.demoReset'), false, 8000);
        Alpine.store('nav').selectedBookId = '';
        app.resetView({ force: true });
        await app.loadBooks();
        return;
      }

      // Session ist serverseitig zerstoert, Geraete-Tokens sind weg: harter
      // Reload auf die Anmeldeseite statt SPA-Navigation, damit kein Karten-State
      // eines nicht mehr existierenden Kontos weiterlebt.
      window.location.href = '/login';
    } catch (e) {
      this.accountDeleteError = tFetchError(e);
    } finally {
      this.accountDeleting = false;
    }
  },

  // ── macOS-App (schreibwerkstatt-focuseditor, Mac App Store) ─────────────────
  // Installationsweg + freigegebene Store-Version vom Server. Wirft nie.
  // `storeUrl` ist der Installationsweg und kommt immer mit — auch wenn der
  // Versions-Lookup nichts liefert; darum wird bei available:false nur der
  // Versions-Teil verworfen, nicht die Store-URL. Ohne beides bleibt der
  // Abschnitt leer und wird nicht gerendert.
  async loadMacRelease() {
    try {
      const data = await fetchJson('/content/macclient/release.json');
      this.macRelease = data && data.available
        ? data
        : { available: false, storeUrl: data?.storeUrl || '' };
    } catch (e) {
      console.error('[user-settings] Mac-Release laden fehlgeschlagen:', e);
      this.macRelease = { available: false, storeUrl: '' };
    }
  },

  /** Download-Grösse mit Einheit, locale-formatiert ('' ohne Grösse). */
  macReleaseSizeLabel() {
    const bytes = this.macRelease?.sizeBytes || 0;
    return bytes ? fmtBytes(bytes, Alpine.store('shell').uiLocale) : '';
  },

  /** Dezent erkennen, ob der Besucher auf macOS ist (nur für einen Hinweis). */
  macReleaseIsMacPlatform() {
    return /Mac/i.test(navigator.platform || navigator.userAgent || '');
  },

  // ── Android-App-Download (schreibwerkstatt-mobile) ──────────────────────────
  // latest-Release-Metadaten vom Server (GitHub-Public-API-Proxy). Wirft nie;
  // bei { available:false } wird der Abschnitt schlicht nicht gerendert.
  async loadAndroidRelease() {
    try {
      const data = await fetchJson('/content/android/release.json');
      this.androidRelease = data && data.available ? data : { available: false };
    } catch (e) {
      console.error('[user-settings] Android-Release laden fehlgeschlagen:', e);
      this.androidRelease = { available: false };
    }
  },

  /** Download-Grösse mit Einheit, locale-formatiert ('' ohne Grösse). */
  androidReleaseSizeLabel() {
    const bytes = this.androidRelease?.apk?.sizeBytes || 0;
    return bytes ? fmtBytes(bytes, Alpine.store('shell').uiLocale) : '';
  },

  /** Dezent erkennen, ob der Besucher auf Android ist (nur für einen Hinweis). */
  androidReleaseIsAndroidPlatform() {
    return /Android/i.test(navigator.userAgent || '');
  },

  // ── Chrome-Erweiterung (schreibwerkstatt-browser-extension) ─────────────────
  // Installationswege vom Server. Wirft nie. `storeUrl` (Chrome Web Store) ist
  // der regulaere Weg und kommt immer mit — auch wenn der GitHub-Fetch des
  // ZIP-Releases nichts liefert; darum wird bei available:false nur der Release-
  // Teil verworfen, nicht die Store-URL. Ohne beides bleibt der Abschnitt leer
  // und wird nicht gerendert.
  async loadExtensionRelease() {
    try {
      const data = await fetchJson('/content/extension/release.json');
      this.extensionRelease = data && data.available
        ? data
        : { available: false, storeUrl: data?.storeUrl || '' };
    } catch (e) {
      console.error('[user-settings] Extension-Release laden fehlgeschlagen:', e);
      this.extensionRelease = { available: false, storeUrl: '' };
    }
  },

  /** Download-Grösse mit Einheit, locale-formatiert ('' ohne Grösse). */
  extensionReleaseSizeLabel() {
    const bytes = this.extensionRelease?.zip?.sizeBytes || 0;
    return bytes ? fmtBytes(bytes, Alpine.store('shell').uiLocale) : '';
  },
};
