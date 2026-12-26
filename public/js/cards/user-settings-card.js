// Alpine.data('userSettingsCard') — Sub-Komponente von «Profil & Einstellungen».
// Reiter wie die Bucheinstellungen: Allgemein · Geräte · KI-Zugang · Wörterbuch
// · Regeln · Lernstand · Gefahrenzone (Liste: URL_TABS.userSettings in card-request.js). Fachlicher
// State lebt hier, `showUserSettingsCard` + `toggleUserSettingsCard` im Root.
// Daten werden beim Öffnen geladen (user-bound, nicht buch-bound) — kein
// book:changed-Hook nötig.

import { userSettingsMethods } from '../user-settings.js';
import { aiAccessState, aiAccessMethods } from '../user-settings-ai-access.js';
import { dictState, dictMethods } from '../user-settings-dict.js';
import { rulesMethods } from '../user-settings-rules.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { CARD_REQUEST } from './card-request.js';
import { registerBusySource } from '../app/boot/update-policy.js';
import { fmtDateTime, sendJson } from '../utils.js';
import { tFetchError } from '../i18n.js';
import { normalizeStyleMarkPrefs } from '../shared/style-analysis.js';
import { normalizeContact } from '../shared/author-contact.js';

export function registerUserSettingsCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('userSettingsCard', () => ({
    userSettingsTab: 'general',
    // Erst nach dem vollständigen Laden steht fest, welche Reiter es gibt
    // (KI-Zugang hängt an /me/ai-access) — vorher fiele ein Deep-Link auf
    // `#profil/ai` auf «Allgemein» zurück.
    _tabsReady: false,
    // Ungespeichertes in «Allgemein» (user-settings.js#userSettingsDirty).
    _generalBaseline: null,
    // Speichern beim Schliessen scheiterte: nächstes Öffnen behält die Eingaben.
    _keepUnsavedGeneral: false,
    _settling: null,
    _unregisterBusy: null,
    userSettingsProfile: null,
    // Bearbeitbarer Anzeigename (nur lokale Konten, profile.nameEditable)
    userSettingsDisplayName: '',
    userSettingsDefaultLanguage: '',
    userSettingsDefaultRegion: '',
    userSettingsDefaultBuchtyp: '',
    userSettingsFocusGranularity: 'paragraph',
    userSettingsNameAutocomplete: false,
    // Auto-Erledigt-Check der Ideen (app_users.ideen_auto_check, Default an).
    userSettingsIdeenAutoCheck: true,
    userSettingsShortcutHints: true,
    userSettingsStyleMarks: normalizeStyleMarkPrefs(null),
    // Bücher, in denen Schreibhilfen übersteuert sind (GET /me/books/writing-aids):
    // [{ book_id, writing_aids }].
    userSettingsWritingAids: [],
    // Kontaktdaten für Einreichungen (public/js/shared/author-contact.js)
    userSettingsContact: normalizeContact(null),
    userSettingsDailyGoal: 0,
    userSettingsLoading: false,
    userSettingsSaving: false,
    userSettingsSaved: false,
    userSettingsError: '',
    // Abgeschaltete LanguageTool-Regeln (routes/languagetool.js#/rules)
    ltRuleEntries: [],
    // Device-Tokens (native Clients, z.B. Mac-Focus-Writer)
    deviceTokensList: [],
    deviceTokensLoading: false,
    deviceTokensCreating: false,
    deviceTokensError: '',
    deviceTokensNewName: '',
    // 'device' = native Clients (volle Rechte), 'capture' = Browser-Erweiterung
    // (darf nur erfassen). Serverseitige Wahrheit: lib/device-scopes.js.
    deviceTokensNewKind: 'device',
    deviceTokensJustCreated: null,
    // Konto-Selbstloeschung (DELETE /me/account, Guideline 5.1.1(v))
    accountDeleting: false,
    accountDeleteError: '',
    // macOS-App (schreibwerkstatt-focuseditor): storeUrl = Mac App Store
    // (einziger Installationsweg), available/version = freigegebene Store-Version
    macRelease: { available: false, storeUrl: '' },
    // Android-App-Download (schreibwerkstatt-mobile)
    androidRelease: { available: false },
    // Chrome-Erweiterung (schreibwerkstatt-browser-extension): storeUrl = Chrome
    // Web Store (regulaerer Weg), available/zip = ZIP-Release als Zweitweg
    extensionRelease: { available: false, storeUrl: '' },
    // Eigener KI-Zugang (routes/me-ai-access.js)
    ...aiAccessState(),
    // Eigenes Wörterbuch (user-settings-dict.js)
    ...dictState(),
    _savedAtTimer: null,

    // Buchname zum Woerterbuch-/Regel-Eintrag mit Buch-Scope.
    ltScopeLabel(bookId) {
      if (!bookId) return this.$app.t('spellcheck.dict.scope_global');
      const b = (this.$store.nav.books || []).find(x => String(x.id) === String(bookId));
      return b ? b.name : this.$app.t('spellcheck.dict.scope_book');
    },

    // Zeitpunkt, an dem ein Wort ins Wörterbuch kam bzw. eine Regel aus ging.
    ltEntryDate(iso) {
      return fmtDateTime(iso, this.$store.shell.uiLocale);
    },

    _onViewReset: null,
    _lifecycle: null,

    init() {
      this._onViewReset = () => {
        this.userSettingsSaved = false;
        this.userSettingsError = '';
      };
      // Benutzerbezogen, nicht buchbezogen: kein Reset/Reload beim Buchwechsel.
      // Reiter-Wunsch (Palette, Permalink `#profil/<reiter>`) holt der Lifecycle.
      this._lifecycle = setupCardLifecycle(this, {
        showFlag: 'showUserSettingsCard',
        showNeedsBookId: false,
        onShow: async () => {
          this._tabsReady = false;
          try { await this._loadAll(); } finally { this._tabsReady = true; }
          this._ensureTabAvailable();
        },
        onHide: () => {
          // Klartext-Token nur bis zum Schliessen: die Karte bleibt warm, sonst
          // stünde er beim nächsten Öffnen (und im DOM) wieder da.
          this.deviceTokensJustCreated = null;
          return this._settleUnsavedGeneral();
        },
        onViewReset: () => this._onViewReset(),
        tabRequest: { key: CARD_REQUEST.USER_SETTINGS_TAB, apply: (tab) => { this.userSettingsTab = tab; }, current: () => this.userSettingsTab },
        extraListeners: [{
          // Reload/Tab-Close mit Ungespeichertem: native Rückfrage
          // (appConfirm geht in beforeunload nicht — der Browser blockt Modals).
          type: 'beforeunload',
          handler: (e) => {
            if (!window.__app?.showUserSettingsCard || !this.userSettingsDirty()) return;
            e.preventDefault();
            e.returnValue = '';
          },
        }],
      });
      // Ungespeichertes zählt als ungespeicherte Arbeit: ein Pflicht-Update der
      // Shell lädt den Tab dann nicht neu.
      this._unregisterBusy = registerBusySource(() => this.userSettingsDirty() || this.userSettingsSaving);
      // Reiter, dessen Knopf mit der Admin-Freigabe verschwindet, darf nicht
      // aktiv bleiben — sonst stünde sein Panel ohne Reiter da.
      this.$watch(() => [this.userSettingsTab, this.aiAccessEnabled, this.aiAccessStored,
        this.$store.config.languagetoolEnabled], () => this._ensureTabAvailable());
    },

    // Unabhängige Requests parallel: _tabsReady (und damit ein Deep-Link wie
    // `#profil/ai`) wartet so nur auf den langsamsten, nicht auf die Summe.
    async _loadAll() {
      await Promise.all([
        this.loadUserSettings(),
        this.loadWritingAidsOverrides(),
        this.loadDictEntries(),
        this.loadLtRules(),
        this.loadAiAccess(),
        this.loadDeviceTokens(),
        this.loadMacRelease(),
        this.loadAndroidRelease(),
        this.loadExtensionRelease(),
      ]);
    },

    // KI-Zugang: offen, solange der Admin das Feature freigibt oder noch ein
    // Zugang liegt, den der User entfernen können soll. Wörterbuch: immer —
    // auch das KI-Lektorat liest es, nicht nur LanguageTool.
    _tabAvailable(tab) {
      if (tab === 'ai') return !!(this.aiAccessEnabled || this.aiAccessStored);
      return true;
    },

    _ensureTabAvailable() {
      if (!this._tabsReady) return;
      if (!this._tabAvailable(this.userSettingsTab)) this.userSettingsTab = 'general';
    },

    // Ein Ladefehler sieht sonst aus wie eine leere Liste: Hinweis im Kartenkopf.
    _reportLoadError(e) {
      this.userSettingsError = this.$app.t('profile.loadFailed', { msg: tFetchError(e) });
    },

    // Löschen eines Wörterbuch-/Regel-Eintrags; ein Fehlschlag erscheint im
    // Kartenkopf (userSettingsError) statt still zu verschwinden.
    async _deleteLtEntry(url, body) {
      this.userSettingsError = '';
      try {
        await sendJson(url, 'DELETE', body);
      } catch (e) {
        this.userSettingsError = this.$app.t('profile.entryDeleteFailed', { msg: tFetchError(e) });
      }
    },

    destroy() {
      if (this._savedAtTimer) { clearTimeout(this._savedAtTimer); this._savedAtTimer = null; }
      this._unregisterBusy?.();
      this._lifecycle?.destroy();
    },

    ...userSettingsMethods,
    ...aiAccessMethods,
    ...dictMethods,
    ...rulesMethods,
  }));
}
