// Root-Lifecycle der `lektorat`-Komponente: init() (Bootstrap-Sequenz) +
// destroy() (Teardown). Als Methoden-Modul in die Root gespreadet (app.js);
// `this` ist zur Laufzeit die fertige Root-Komponente, daher greifen alle
// gespreadeten Methoden/Getter/State-Felder ganz normal.
import { installShortcutHints } from '../shortcut-hint.js';
import { installFilterSearchHotkey } from '../filter-search-hotkey.js';
import { fetchJson, configureTokenEstimate, configureAppTimezone, configureLocaleRegion, effectiveRegion, localeTag } from '../utils.js';
import { pendingPrefs, flushPendingPrefs } from './pending-prefs.js';
import { initLayoutPrefs } from './layout-prefs.js';
import { configurePrompts } from '../prompts.js';
import { dropJumpFiltersOf, watchFilterScopes } from '../filter-persist.js';
import { watchFilterUsage } from '../filter-usage.js';
import { configureI18n, getSupportedLocales, setUnitTerm } from '../i18n.js';
import { unitTermFor } from '../i18n-unit-term.js';
import { setupSpellcheckDispatch } from '../cards/editor-spellcheck/dispatch.js';
import { FILTER_SCOPES } from './app-view.js';
import { EVT } from '../events.js';
import { reconcileSessionCaches } from './boot/session-change.js';
import { startDayWatch } from './boot/day-watch.js';
import { isOffline, onConnectivityChange, onReconnect } from './boot/reachability.js';
import { installContentUpdatedBridge } from './boot/content-updated.js';
import { setDraftOwner, whenDraftsReady, listDraftPageIds } from '../editor/draft-storage.js';
import { setIdeenQueueOwner } from '../repo/ideen-queue.js';
import { setUsageEventOwner, flushUsageEventQueue } from '../usage-event.js';
import { setOfflineRevisionsOwner, setOfflineRevisionsPendingCheck, flushOfflineRevisions } from '../repo/offline-revisions.js';
import { setStructureOwner, whenStructureQueueReady } from '../repo/structure-queue.js';
import { installFileLaunch } from './boot/file-launch.js';
import { sweepStaleJobKeys } from '../storage-sweep.js';
import { SHELL_PROTOCOL } from '../shell-protocol.js';
import { lockHash, unlockHash } from './nav-intent.js';
import { isUpdateRequired, isBuildStale } from './boot/update-policy.js';
import { detectMac } from '../kbd-format.js';
import { initErrorTracking } from '../error-tracking.js';
import { setGlobalWritingPrefs, startWritingAidsSync } from '../writing-aids.js';

export const appInitMethods = {
  // AbortController `_abortCtrl` (initialisiert via app-state.js) hält alle
  // globalen Listener dieser Komponente. `destroy()` (Alpine-Hook) ruft abort()
  // → alle Listener werden automatisch entfernt. Schützt vor doppelter
  // Registrierung bei Re-Init.
  destroy() {
    this._abortCtrl?.abort();
    if (this.$store.jobs._jobQueueTimer) clearInterval(this.$store.jobs._jobQueueTimer);
    if (this._statusTimer) clearTimeout(this._statusTimer);
    for (const t of Object.values(this._checkPollTimers || {})) if (t) clearInterval(t);
    if (this._treeCatchUpTimer) { clearTimeout(this._treeCatchUpTimer); this._treeCatchUpTimer = null; }
    if (typeof this._teardownStatsObserver === 'function') this._teardownStatsObserver();
  },

  // ── Initialisierung ──────────────────────────────────────────────────────
  async init() {
    // Referenz für $app-Magic (siehe register-cards.js).
    window.__app = this;
    // Boot erfolgreich → Watchdog-Flag (failsafe-reveal.js) zurücksetzen,
    // damit ein künftiger echter Boot-Fehler wieder einmalig reloaden darf
    // und späte Lazy-Load-Fehler keinen Reload mehr auslösen.
    try { sessionStorage.removeItem('bootReloadDone'); } catch (_) {}
    // Ebenso das Heal-Flag des Generations-Watchdogs: dieser Boot hat eine
    // kohärente Shell gesehen, ein künftiger Skew darf wieder einmal heilen.
    try { sessionStorage.removeItem('bootHealDone'); } catch (_) {}
    this._abortCtrl?.abort();
    this._abortCtrl = new AbortController();
    const signal = this._abortCtrl.signal;
    // Tracking-Watcher früh registrieren, damit auch Karten-Öffnungen
    // während der initialen Hash-Anwendung erfasst werden.
    this.setupFeatureUsageWatchers();
    installShortcutHints();
    installFilterSearchHotkey(this, signal);
    setupSpellcheckDispatch(this);
    // Gliederungseinheit folgt dem Buchtyp des offenen Buchs (Blog/Journalismus:
    // Beitrag, Tagebuch: Eintrag). Erst das Modul (tRaw), dann der Store — der
    // Store-Wechsel lässt die t()-Bindings neu rendern.
    window.Alpine.effect(() => {
      const unit = unitTermFor(this.currentBuchtyp?.());
      setUnitTerm(unit);
      if (this.$store.shell.unitTerm !== unit) this.$store.shell.unitTerm = unit;
    });
    // Plattform-Detect für Tasten-Hints (⌘ vs. Strg), siehe kbd-format.js.
    this.$store.shell.isMac = detectMac();
    this.$store.shell.themePref = window.__themePref || 'auto';
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (this.$store.shell.themePref === 'auto') this._applyTheme();
    }, { signal });
    window.addEventListener(EVT.SESSION_EXPIRED, () => { this.$store.session.sessionExpired = true; }, { signal });
    // Offline-Zustand (Browser offline ODER Server unerreichbar,
    // boot/reachability.js) an den Session-Store koppeln → speist den
    // Offline-Banner (index.html, gegated gegen sessionExpired/serverOffline).
    // Rein informativ: gated keinen Save-Pfad. Initialwert sofort setzen,
    // damit ein Boot ohne Netz den Banner nicht erst beim naechsten Wechsel zeigt.
    const syncOffline = () => { this.$store.session.isOffline = isOffline(); };
    syncOffline();
    onConnectivityChange(syncOffline, { signal });
    // Reconnect-Outbox: flusht ALLE offline gesicherten Notebook-Drafts (nicht
    // nur die offene Seite) beim Wiederverbinden + speist den Pending-Zähler.
    this._installOutbox(signal);
    this._installOfflineRescue(signal);
    // „Buch offline halten": SW-Meldungen + Re-Sync beim Wiederverbinden.
    this._installOfflineBooks(signal);
    window.addEventListener(EVT.JOB_FINISHED, (e) => this._onJobFinished(e.detail), { signal });
    // Zweite Haelfte von Stale-While-Revalidate: der SW meldet, wenn seine
    // Hintergrund-Revalidierung von dem abweicht, was er ausgeliefert hat —
    // sonst wird der Seitenbaum erst beim ZWEITEN Reload aktuell (book/tree/catchup.js).
    installContentUpdatedBridge(signal);
    window.addEventListener(EVT.CONTENT_UPDATED, (e) => this._onContentUpdated(e.detail), { signal });
    // Eigener Struktur-Write → Strukturstand des Baums veraltet (book/tree/catchup.js).
    window.addEventListener(EVT.STRUCTURE_WRITTEN, (e) => this._onStructureWritten(e.detail), { signal });
    // Passage in diesem Tab abgelegt/gelöscht; andere Tabs und Geräte: app-collab-stream.js.
    window.addEventListener(EVT.ABLAGE_CHANGED, () => this.refreshAblageCount(), { signal });
    this._initSttDictation?.(signal);
    this._initTtsProof?.(signal);
    // Sleep/Wake-Recovery: bei längerer Hide-Phase (>30 s) Daten neu laden,
    // sonst bleiben Listen leer (in-flight Fetches sterben mit TCP-Socket).
    // Im Hintergrund gestartet (Deploy-Reload, «In neuem Tab öffnen»): kein
    // `hidden`-Ereignis, das erste Anzeigen muss trotzdem abgleichen.
    let _hiddenAt = document.visibilityState === 'hidden' ? Date.now() : 0;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') { _hiddenAt = Date.now(); return; }
      if (!_hiddenAt) return;
      const delta = Date.now() - _hiddenAt;
      _hiddenAt = 0;
      // Sichtbar geworden = dieses Buch habe ich jetzt vor mir. Der Stempel
      // haengt NICHT an der 30-s-Schwelle darunter: die entscheidet ueber einen
      // Daten-Refresh, waehrend hier bloss die Reihenfolge der Tabs gemessen
      // wird — gedrosselt im Helfer, damit Alt-Tab-Wechseln nichts kostet.
      this._touchBookOpened(this.$store.nav.selectedBookId);
      if (delta < 30_000) return;
      this._refreshAfterWake();
    }, { signal });
    startDayWatch(this, signal);
    // Zwei Fenster nebeneinander bleiben BEIDE sichtbar — `visibilitychange`
    // feuert dort nie, obwohl der Wechsel derselbe ist. Darum zusaetzlich am
    // Fenster-Fokus stempeln (im Helfer gedrosselt, also hoechstens ein Write
    // pro Minute und Buch).
    window.addEventListener('focus', () => {
      this._touchBookOpened(this.$store.nav.selectedBookId);
    }, { signal });
    window.addEventListener('beforeunload', (e) => {
      if (this.editMode && this.editDirty) { e.preventDefault(); e.returnValue = ''; }
    }, { signal });
    // Freigaben erst, wenn die Seite wirklich geht: nach «Bleiben» in der
    // Rückfrage schreibt der User weiter und braucht Sperre und Anwesenheit.
    window.addEventListener('pagehide', () => {
      // Best-Effort: eigenen Soft-Lock + Presence-Eintrag freigeben, damit
      // andere User nicht 30 Min auf einen verwaisten „X editiert"-Hinweis
      // schauen. fetch + keepalive:true ueberlebt den Unload.
      if (this.editMode && this.currentPage?.id) {
        this._beaconReleaseEditLock?.(this.currentPage.id);
        this._sendPresenceLeave?.(this.currentPage.id);
      }
      // Buch-Level-Geraete-Ping freigeben, damit das eigene Zweit-Geraet nicht
      // 90s lang einen verwaisten „auch hier offen"-Hinweis sieht.
      const bdpb = this.$store.collab._bookDevicePingBookId;
      if (bdpb) this._sendBookDeviceLeave?.(bdpb);
    }, { signal });
    // Kapitel-Stats werden bei jeder tokEsts-Aenderung neu berechnet. Alpines
    // `$watch` liest den Wert tief (JSON.stringify im Effect) und feuert bei
    // Objekten bedingungslos — ein Index-Assign (`tokEsts[id] = …`) loest den
    // Callback also mit aus, nicht nur eine Reassignment.
    // Trotzdem ist Reassignment die Konvention fuer schreibende Pfade: der
    // `tokTotals`-Memo in app/app-root-getters.js haengt an der Identitaet von
    // `tokEsts`, nicht an diesem Watcher.
    // Kein $watch('tree') — refresh mutiert item.stats und würde sich rekursiv
    // selbst triggern (Alpine-Deep-Reactivity → Browser-Freeze).
    this.$watch('tokEsts', () => this._refreshChapterStats());
    // Seitenwechsel → page-scoped Presence neu melden (welche Seite dieses
    // Geraet jetzt offen hat). Steuert, ob der teure Collab-Poll laeuft.
    this.$watch(() => this.currentPage?.id, () => this._pingDevicePresenceNow?.());
    // Seitenwechsel → Seite im Seitenbaum aufdecken (Kapitel aufklappen, in den
    // Scrollbereich holen), egal woher der Wechsel kam (book/tree/keyboard.js).
    this.$watch(() => this.currentPage?.id, (id) => { if (id != null) this._revealPageInTree(id); });
    // Seitenbaum-Suche: bei jedem (debounced) pageSearch-Write Index auf
    // ersten Treffer und kbd-aktive Page-ID neu setzen.
    this.$watch('pageSearch', () => {
      this.pageSearchActiveIndex = 0;
      this._recomputePageSearchActiveId();
    });
    // Shell zuerst aufbauen: i18n + Partials brauchen nur statische Assets
    // (Service Worker cacht sie). /config kann danach scheitern, ohne dass
    // das UI leer bleibt – Offline-Banner erscheint stattdessen.
    //
    // Reveal-Gate: `html[data-app-loading]` versteckt Body bis kompletter
    // Boot durch. Attribut wird ausschliesslich im finally entfernt — egal
    // ob i18n scheitert, /config offline ist oder Bootstrap durchläuft.
    // Ergebnis: ein einziger Reveal-Frame, kein Pop-In zwischen
    // i18n-Ready → currentUser-Ready → Books-Ready.
    const browserLoc = (navigator.language || 'de').slice(0, 2);
    const supported  = getSupportedLocales();
    const fallbackLocale = supported.includes(browserLoc) ? browserLoc : 'de';
    try {
    // Sitzungs-Abgleich PARALLEL zum Shell-Aufbau anstossen, awaited erst unten.
    // Er wirft CONTENT_CACHE + CONFIG_CACHE weg, wenn eine andere Sitzung laeuft
    // als die, zu der sie gehoeren; der Shell-Aufbau darunter fasst
    // ausschliesslich den SHELL_CACHE an (Partials, i18n) und kann dem nicht in
    // die Quere kommen. In Serie lag die Wartezeit auf die SW-Quittung (bis 1,5 s,
    // wenn der Worker aus dem Leerlauf hochfaehrt) vor dem ersten `/config` — hier
    // verschwindet sie hinter Arbeit, die ohnehin anfaellt.
    const sessionCachesReconciled = reconcileSessionCaches();
    try {
      await configureI18n(fallbackLocale);
      this.$store.shell.uiLocale = fallbackLocale;
      this.contentLocale = fallbackLocale;
      document.documentElement.setAttribute('lang', fallbackLocale);
      await this._loadEssentialPartials();
      this._initSidebarResize();
      this._initLayoutMq();
      this._initSidebarDrawer();
      this._initSidebarScrollFade();
    } catch (e) {
      console.error('[init:shell]', e);
    }

    // Hier awaiten, und zwar VOR dem ersten gecachten Read: laeuft eine andere
    // Sitzung als die, zu der die SW-Caches gehoeren, sind sie dann weg. Sonst
    // rendert der Seitenbaum (und `/config`) aus einer beliebig alten Kopie, weil
    // Stale-While-Revalidate den Cache-Hit sofort ausliefert und die Netzantwort
    // nur noch den Cache fuellt, nicht die gerenderte Ansicht.
    // Faelle + Begruendung: boot/session-change.js.
    const bootstrapOpts = await sessionCachesReconciled;

    let cfg = null;
    try {
      cfg = await fetchJson('/config');
    } catch (e) {
      console.error('[init:config]', e);
      this.$store.session.serverOffline = true;
      return;
    }
    // Fehler-Tracking (GlitchTip/Sentry) nur bei DSN vom Server, nicht awaitet.
    initErrorTracking(cfg.errorTracking);

    try {
      // Ausstehende Theme-/Sprachwahl (PATCH gescheitert) gewinnt gegen den
      // Serverwert und wird unten erneut geschickt (pending-prefs.js).
      const pending = pendingPrefs(cfg.user?.email);
      const preferred = pending.locale || cfg.userSettings?.locale || browserLoc || 'de';
      const locale = supported.includes(preferred) ? preferred : 'de';
      // Roh-Wert an configureLocaleRegion: leer = aus der Sprache ableiten,
      // auch nach jedem späteren Sprachwechsel. Abgeleitet nur im Store.
      configureLocaleRegion(cfg.userSettings?.default_region || '');
      this.$store.shell.defaultRegion = effectiveRegion(locale);
      this.$store.shell.defaultBuchtyp = cfg.userSettings?.default_buchtyp || '';
      this.$store.shell.defaultBookLanguage = cfg.userSettings?.default_language || '';
      if (locale !== this.$store.shell.uiLocale) {
        await configureI18n(locale);
        this.$store.shell.uiLocale = locale;
      }
      this.contentLocale = locale;
      document.documentElement.setAttribute('lang', localeTag(locale));
      if (cfg.claudeModel) this.$store.config.claudeModel = cfg.claudeModel;
      if (cfg.claudeMaxTokens) this.$store.config.claudeMaxTokens = cfg.claudeMaxTokens;
      if (cfg.apiProvider) this.$store.config.apiProvider = cfg.apiProvider;
      if (cfg.effectiveProvider) this.$store.config.effectiveProvider = cfg.effectiveProvider;
      if (cfg.effectiveProviderClass) this.$store.config.effectiveProviderClass = cfg.effectiveProviderClass;
      if (cfg.ollamaModel) this.$store.config.ollamaModel = cfg.ollamaModel;
      if (cfg.openaiCompatModel) this.$store.config.openaiCompatModel = cfg.openaiCompatModel;
      this.$store.session.currentUser = cfg.user || null;
      // Entwürfe gehören dem angemeldeten User — der Pending-Zähler, der beim
      // Boot noch ungefiltert lief, wird danach neu gerechnet.
      setDraftOwner(cfg.user?.email);
      setIdeenQueueOwner(cfg.user?.email);
      // Offline gepufferte Nutzungs-Events gehören ebenfalls dem Konto.
      setUsageEventOwner(cfg.user?.email);
      // Offline geschriebene Zwischenstände (Revisionsliste) ebenso.
      setOfflineRevisionsOwner(cfg.user?.email);
      // Zwischenstände eines Abschnitts erst nach seinem ausstehenden Save
      // (Entwurf vorhanden = Stand noch nicht auf dem Server).
      setOfflineRevisionsPendingCheck(async (pageId) => {
        await whenDraftsReady();
        return listDraftPageIds().includes(Number(pageId));
      });
      if (cfg.user) setTimeout(() => { flushUsageEventQueue(); flushOfflineRevisions(); }, 3000);
      setStructureOwner(cfg.user?.email);
      // Entwürfe liegen in IndexedDB (asynchron gelesen): erst danach darf ein
      // Abschnitt öffnen, sonst fehlt ihm sein Entwurf.
      await whenDraftsReady();
      // Ebenso die offline vorgemerkten Strukturänderungen (repo/structure-queue.js):
      // der Baum legt sie über, der Zähler zählt sie.
      await whenStructureQueueReady();
      this._refreshPendingSyncCount();
      // Offline gehaltene Bücher sind ebenfalls pro Konto gemerkt.
      this._initOfflineBooksForUser();
      // Mit der installierten App geöffnete .swbook → Import-Karte.
      if (cfg.user) installFileLaunch();
      // Verwaiste Job-Merker räumen — abseits des Boot-Pfads, ein Request.
      if (cfg.user) setTimeout(() => sweepStaleJobKeys(() => fetchJson('/jobs/queue')), 5000);
      // First-Login-Willkommens-Banner („Erste Schritte"): non-blocking laden,
      // sobald ein User da ist. Serverseitig gemerkt (welcomeDismissed).
      if (cfg.user) this._loadOnboardingWelcome?.();
      this.$store.session.devMode = !!cfg.devMode;
      this.$store.shell.promptConfig = cfg.promptConfig || {};
      const themeWanted = pending.theme || cfg.userSettings?.theme;
      if (themeWanted && themeWanted !== this.$store.shell.themePref) {
        this.$store.shell.themePref = themeWanted;
        try { localStorage.setItem('theme', this.$store.shell.themePref); } catch (e) {}
        this._applyTheme();
      }
      if (cfg.user) {
        const email = cfg.user.email;
        // Vor dem Nachreichen: die Übernahme merkt Werte dieses Browsers vor.
        if (initLayoutPrefs(email, cfg.userSettings?.layout)) this.syncSidebarHidden();
        flushPendingPrefs(email);
        onReconnect(() => flushPendingPrefs(email));
        onReconnect(() => flushOfflineRevisions());
      }
      this.$store.shell.overviewToolsCollapsed = typeof pending.overview_tools_collapsed === 'boolean'
        ? pending.overview_tools_collapsed
        : !!cfg.userSettings?.overview_tools_collapsed;
      setGlobalWritingPrefs({
        nameAutocomplete: cfg.userSettings?.name_autocomplete === true,
        styleMarks: cfg.userSettings?.style_marks,
      });
      startWritingAidsSync();
      const fg = cfg.userSettings?.focus_granularity;
      if (fg === 'paragraph' || fg === 'sentence' || fg === 'window-3' || fg === 'typewriter-only') {
        this.focusGranularity = fg;
      }
      configurePrompts(cfg.promptConfig, cfg.apiProvider || 'claude');
      configureTokenEstimate(cfg.charsPerToken);
      configureAppTimezone(cfg.appTimezone);
      if (cfg.appTimezone) this.$store.shell.appTimezone = cfg.appTimezone;
      if (cfg.appName) {
        this.$store.shell.appName = cfg.appName;
        document.title = cfg.appName;
        const meta = document.querySelector('meta[name="apple-mobile-web-app-title"]');
        if (meta) meta.setAttribute('content', cfg.appName);
      }
      if (cfg.appVersion) this.$store.shell.appVersion = cfg.appVersion;
      // Neuigkeiten: nur die beiden Versionen (die Liste holt der Reiter lazy).
      this.$store.shell.changelogLatest = cfg.changelogLatest || '';
      this.$store.shell.changelogSeen = cfg.changelogSeen || '';
      // Build-Guard: window.__SHELL_BUILD ist der Build, mit dem DIESE Shell
      // ausgeliefert wurde (aus dem gecachten /sw-manifest.js); cfg.shellBuild
      // ist der aktuelle Server-Build. Weichen sie ab, ist eine neue Generation
      // deployt, während die SPA-Shell noch die alte ist (SWR liefert sie
      // 0-Latenz) → in eine kohärente Generation reloaden, statt auf den
      // 60-s-Update-Timer zu warten. Greift nur online + ausserhalb Editier-/
      // Fokusmodus (requestCoherentReload entscheidet).
      // Ein Mismatch wird erst gegen ein FRISCHES /config bestätigt: `/config`
      // ist SWR, und direkt nach dem Generationswechsel trägt die gecachte Kopie
      // noch den Build von vorher — ohne Bestätigung folgte jedem Update ein
      // zweiter Reload bzw. (innerhalb der 30-s-Sperre) erneut das Banner.
      if (isBuildStale(cfg.shellBuild, window.__SHELL_BUILD)) {
        const loaded = window.__SHELL_BUILD;
        fetchJson('/config?__fresh=1').then((fresh) => {
          if (isBuildStale(fresh?.shellBuild, loaded)) window.__requestCoherentReload?.();
          else if (fresh?.shellBuild) { try { sessionStorage.removeItem('sw-update-attempts'); } catch {} }
        }).catch(() => {});
      } else if (cfg.shellBuild && window.__SHELL_BUILD) {
        // Generation stimmt → Loop-Breaker-Zähler des Update-Banners zurücksetzen.
        try { sessionStorage.removeItem('sw-update-attempts'); } catch {}
      }
      // Pflicht-Update: der Server spricht ein neueres Shell-Protokoll, als diese
      // Shell kennt (shell-protocol.js). Ein stale /config kann hier nur einen
      // ÄLTEREN Stand melden, also kein Fehlalarm ohne Frisch-Bestätigung.
      if (isUpdateRequired(cfg.shellProtocol, SHELL_PROTOCOL)) {
        this.$store.shell.updateRequired = true;
        if (window.__requireUpdate) window.__requireUpdate();
        else window.__updateRequiredPending = true;
      }
      this.$store.config.languagetoolEnabled = !!cfg.languagetool?.enabled;
      if (Number.isFinite(cfg.languagetool?.debounceMs)) {
        this.$store.config.languagetoolDebounceMs = cfg.languagetool.debounceMs;
      }
      this.$store.stt.enabled = !!cfg.stt?.enabled;
      if (cfg.stt?.vad) {
        this.$store.stt.vad = {
          silenceMs:   Number(cfg.stt.vad.silenceMs)   || this.$store.stt.vad.silenceMs,
          threshold:   Number(cfg.stt.vad.threshold)   || this.$store.stt.vad.threshold,
          maxSegmentS: Number(cfg.stt.vad.maxSegmentS) || this.$store.stt.vad.maxSegmentS,
        };
      }
      this.$store.tts.enabled = !!cfg.tts?.enabled;
      this.$store.config.researchChatEnabled = !!cfg.researchChat?.enabled;
      this.$store.config.userAiAccessEnabled = !!cfg.userAiAccess?.enabled;
      this.$store.config.semanticSearchEnabled = !!cfg.semanticSearch?.enabled;
      this.$store.config.semanticHybrid = !!cfg.semanticSearch?.hybrid;
      this.$store.config.semanticRerank = !!cfg.semanticSearch?.rerank;
      if (Number(cfg.pdfUpload?.maxBytes) > 0) {
        this.$store.config.pdfMaxBytes = Number(cfg.pdfUpload.maxBytes);
      }
      if (cfg.redundancy) {
        const d = this.$store.config.redundancyThresholds;
        this.$store.config.redundancyThresholds = {
          strict: Number(cfg.redundancy.thresholdStrict) || d.strict,
          medium: Number(cfg.redundancy.thresholdMedium) || d.medium,
          loose:  Number(cfg.redundancy.thresholdLoose)  || d.loose,
        };
      }
      this.$store.config.factcheckEnabled = !!cfg.komplett?.factcheck;
      if (cfg.tts?.pause) {
        const frag = Number(cfg.tts.pause.fragmentMs);
        const para = Number(cfg.tts.pause.paragraphMs);
        this.$store.tts.pause = {
          fragmentMs:  Number.isFinite(frag) ? frag : this.$store.tts.pause.fragmentMs,
          paragraphMs: Number.isFinite(para) ? para : this.$store.tts.pause.paragraphMs,
        };
      }
      if (cfg.mapTiles?.url) {
        this.$store.config.mapTiles = {
          url: cfg.mapTiles.url,
          attribution: cfg.mapTiles.attribution || '',
          satellite: cfg.mapTiles.satellite?.url ? cfg.mapTiles.satellite : null,
        };
      }

      // Hash vorab auswerten, damit loadBooks das gewünschte Buch wählt.
      // Während der Initialisierung schreibt niemand die URL.
      lockHash(this);
      const hashParts = (location.hash || '').replace(/^#/, '').split('/').filter(Boolean);
      if (!this.isAdminOnly && hashParts[0] === 'book' && hashParts[1]) {
        this.$store.nav.selectedBookId = hashParts[1];
      }
      // Admin-only-View überspringt Buch-Bootstrap: kein Seitenbaum, keine
      // Buchwahl, Landing sind die Admin-Tiles (admin-home-Partial).
      if (this.isAdminOnly) {
        await this._ensurePartial('admin-home');
      } else {
        await this.loadBooks(bootstrapOpts);
        // Top-3 Recency-Features für Quick-Pills laden (best-effort).
        this.loadRecentFeatures();
        if (this.$store.nav.selectedBookId) this.loadRecentPages(this.$store.nav.selectedBookId);
        if (this.$store.nav.selectedBookId) this.loadDailyProgress(this.$store.nav.selectedBookId);
        // Gespeicherte Filter pro Buch anwenden, bevor Hash-Router das
        // initiale View setzt (Filter-Restore + Hash-getriebene Argumente
        // koexistieren so deterministisch).
        if (this.$store.nav.selectedBookId) this._restoreBookPrefs(this.$store.nav.selectedBookId);
      }
      // Filter-Persistenz: deep-watch jeden Filter-Scope, schreibt bei jeder
      // Mutation in localStorage. Restore beim Buchwechsel passiert in
      // `_restoreBookPrefs`. Vor dem ersten `_applyHash`: ein Link auf einen
      // Eintrag setzt dort einen Sprungfilter, und `markJumpFilter` kennt nur
      // registrierte Leisten — sonst gälte er als eigener Filter des Users.
      // Getter-Watch (Store statt Root); Alpine.watch JSON.stringifyt den Wert,
      // feuert also auch bei verschachtelten Mutationen.
      watchFilterScopes(this, () => this.$store.catalogUi, FILTER_SCOPES, {
        email: () => this.$store.session.currentUser?.email,
        bookId: () => this.$store.nav.selectedBookId,
      });
      // Eine unlesbare Adresse (abgeschnittener Link) darf den Rest des Starts
      // nicht mitreissen — Routing, Buchwechsel und Job-Poll hängen dahinter.
      const applyHash = () => this._applyHash().catch(e => console.error('[init:hash]', e));
      const appliedHash = location.hash;
      await applyHash();
      if (!this.isAdminOnly && this.$store.nav.selectedBookId) this._loadBookRole(this.$store.nav.selectedBookId);
      if (!this.isAdminOnly && this.$store.nav.selectedBookId) this._loadBookFlagsForCurrentBook(this.$store.nav.selectedBookId);
      if (!this.isAdminOnly) await this._maybeOpenBookOverview();
      // Vor `_syncUrlNow`: das überschriebe ein Ziel, das seither dazukam.
      await this._applyHashChangesSince(appliedHash, applyHash);
      this._syncUrlNow();
      this._enteredBookId = this.$store.nav.selectedBookId || null;
      unlockHash(this);
      // Startbuch als „zuletzt offen" melden. Ohne `force`: hat `_applyHash`
      // schon eine Seite geoeffnet, hat `selectPage` dieses Buch eben gestempelt,
      // und die Drossel verhindert den zweiten PUT. Den Schutz vor versteckten
      // Tabs (Deploy-Reload aller Tabs) haelt der Helfer selbst.
      if (this.$store.nav.selectedBookId) {
        this._touchBookOpened(this.$store.nav.selectedBookId);
      }
      this._setupHashRouting();
      // Der Durchgang aus `_installOutbox` lief ohne Konto und sah keine Entwürfe.
      // Erst jetzt: nachgesendete Strukturänderungen laden den Baum neu, und das
      // überholte vorher das erste Laden samt dem Ziel aus der Adresse.
      this.settleDrafts();
      // Buchwechsel (Combobox, Hash-Nav oder programmatisch) → Seiten/Tree neu laden.
      // _resetBookScopedState() räumt buchspezifische Daten/Caches ab, damit
      // keine Figuren/Orte/Chats/Stats des alten Buchs im UI stehenbleiben.
      watchFilterUsage(this, this, [{ scope: 'tree', defaults: { treeEditFilter: false } }]);
      // Katalog-Karte zu: Sprung-Filter zurücknehmen (filter-persist.js#markJumpFilter).
      for (const spec of FILTER_SCOPES.filter(s => s.flag)) {
        this.$watch(() => this[spec.flag], (visible) => {
          if (!visible) dropJumpFiltersOf(spec.flag);
        });
      }

      this.$watch('entityPanelOpen', (val) => {
        try { localStorage.setItem('sw:entityPanelOpen', val ? '1' : '0'); } catch (_) {}
      });
      this.$watch(() => this.$store.nav.selectedBookId, (id) => this._onSelectedBookChanged(id));
      this._startJobQueuePoll();
      if (this.$store.nav.selectedBookId) this._startCollabPoll(this.$store.nav.selectedBookId);
      this._setupWritingTime();
      this._setupLektoratTime();
      this._setupLektoratLive();
      this._setupSttTime();
      // _setupNotebookRestore lebt jetzt in editor-notebook-card.js#init.
    } catch (e) {
      console.error('[init]', e);
      this.setStatus(this.t('app.configLoadError'));
    }
    } finally {
      document.documentElement.removeAttribute('data-app-loading');
      this.$store.shell.appReady = true;
    }
  },
};
