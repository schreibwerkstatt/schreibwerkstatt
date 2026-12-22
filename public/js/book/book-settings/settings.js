// Teil von bookSettingsMethods (siehe Facade book-settings.js).
// Reiter «Buch» und «Kontext»: book_settings (/booksettings/:id) samt Buchname,
// Stilprofil und Kategorie. Speichern läuft über save-paths.js.
import { EVT, contentRepo, countryOptions, fetchJson, sendJson } from './_shared.js';
import { DEFAULT_DAILY_GOAL_CHARS } from '../../utils.js';
import { tFetchError } from '../../i18n.js';
import { startPoll, runningJobStatus, isCancelledJob } from '../../cards/job-helpers.js';
import { diffParts } from '../../diff/diff-parts.js';

export const settingsMethods = {
  async loadBookSettings(bookId = this._selectedBookId()) {
    if (!bookId) return;
    this.bookSettingsLoading = true;
    try {
      const data = await fetchJson(`/booksettings/${bookId}`);
      if (!this._isFormBook(bookId)) return;
      const book = Alpine.store('nav').books.find(b => String(b.id) === String(bookId));
      this.bookSettingsName       = book?.name || '';
      this.bookSettingsLanguage  = data.language    || 'de';
      this.bookSettingsRegion    = data.region      || 'CH';
      this.bookSettingsBuchtyp   = data.buchtyp     || '';
      this.bookSettingsBuchKontext = data.buch_kontext || '';
      this.bookSettingsStilprofil = data.stilprofil || '';
      this.bookSettingsErzaehlperspektive = data.erzaehlperspektive || '';
      this.bookSettingsErzaehlzeit        = data.erzaehlzeit        || '';
      this.bookSettingsIsFinished         = !!data.is_finished;
      this.bookSettingsAllowLektorBookChat = !!data.allow_lektor_book_chat;
      // NULL = nie gesetzt → Default; 0 = bewusst kein Tagesziel → leeres Feld.
      this.bookSettingsDailyGoalChars     = data.daily_goal_chars == null
        ? DEFAULT_DAILY_GOAL_CHARS
        : (Number(data.daily_goal_chars) > 0 ? Number(data.daily_goal_chars) : null);
      this.bookSettingsGoalTargetChars    = data.goal_target_chars != null ? Number(data.goal_target_chars) : 0;
      this.bookSettingsGoalDeadline       = data.goal_deadline || '';
      this.bookSettingsOrteReal           = !!data.orte_real;
      this.bookSettingsSchauplatzLand     = data.schauplatz_land || '';
      this.bookSettingsZeitlinieReal      = !!data.zeitlinie_real;
      this.bookSettingsWeltfaktenRealPruefen = !!data.weltfakten_real_pruefen;
      this.bookSettingsExcludeFromStats   = !!data.exclude_from_stats;
      this.bookSettingsHandlungsjahr      = Number.isInteger(data.handlungsjahr) ? data.handlungsjahr : null;
      this.bookSettingsGenderSchreibweise = data.gender_schreibweise || '';
      this.bookSettingsAnsprache          = data.ansprache || '';
      this.bookSettingsMundartDialoge     = !!data.mundart_dialoge;
      this.bookSettingsLoaded = true;
      this._markClean('settings');
      // Derselbe Response trägt Zitierstil, Recherche-Profil und Schulsystem
      // (kein zweiter Fetch); gespeichert werden sie über ihre eigenen Pfade.
      this._applyCitationSettings(data);
      this._applyResearchSettings(data);
      this._applySchoolSettings(data);
      this._stilprofilReattach(bookId);
      this._loadStilprofilProposal(bookId);
    } catch (e) {
      // Ohne geladenen Stand bleibt `bookSettingsLoaded` false — saveBookSettings
      // schreibt dann nichts, statt das Formular des vorigen Buchs zu speichern.
      if (this._isFormBook(bookId)) this.bookSettingsError = window.__app.t('book.settings.loadFailed');
      console.error('[book-settings] Laden fehlgeschlagen:', e);
    } finally {
      if (this._isFormBook(bookId)) this.bookSettingsLoading = false;
    }
  },

  // Formularstand des Pfads «settings» — Vergleichsbasis UND Request-Body.
  // `allow_lektor_book_chat` fehlt bewusst: die Freigabe speichert der Reiter
  // «Teilen» sofort (saveLektorBookChat), nur der Owner darf sie setzen.
  _settingsSnapshot() {
    const goal = this.bookSettingsDailyGoalChars;
    return {
      name:              (this.bookSettingsName || '').trim(),
      language:          this.bookSettingsLanguage,
      region:            this.bookSettingsRegion,
      buchtyp:           this.bookSettingsBuchtyp              || null,
      buch_kontext:      this.bookSettingsBuchKontext          || null,
      stilprofil:        this.bookSettingsStilprofil           || null,
      erzaehlperspektive: this.bookSettingsErzaehlperspektive  || null,
      erzaehlzeit:       this.bookSettingsErzaehlzeit          || null,
      is_finished:       this.bookSettingsIsFinished ? 1 : 0,
      // Leeres Feld = kein Tagesziel (0); NULL bliebe «Default».
      daily_goal_chars:  goal === '' || goal == null || !Number.isFinite(Number(goal)) ? 0 : Math.round(Number(goal)),
      // Ziel < 1000 (inkl. 0/leer) = kein Ziel → null. Deadline leer → null.
      goal_target_chars: Number(this.bookSettingsGoalTargetChars) >= 1000 ? Math.round(Number(this.bookSettingsGoalTargetChars)) : null,
      goal_deadline:     this.bookSettingsGoalDeadline || null,
      orte_real:         this.bookSettingsOrteReal ? 1 : 0,
      schauplatz_land:   this.bookSettingsSchauplatzLand || null,
      zeitlinie_real:    this.bookSettingsZeitlinieReal ? 1 : 0,
      weltfakten_real_pruefen: this.bookSettingsWeltfaktenRealPruefen ? 1 : 0,
      exclude_from_stats: this.bookSettingsExcludeFromStats ? 1 : 0,
      // numInput liefert eine Zahl oder null (leer).
      handlungsjahr:     Number.isInteger(this.bookSettingsHandlungsjahr) ? this.bookSettingsHandlungsjahr : null,
      gender_schreibweise: this.bookSettingsGenderSchreibweise || null,
      ansprache:         this.bookSettingsAnsprache || null,
      mundart_dialoge:   this.bookSettingsMundartDialoge ? 1 : 0,
    };
  },

  async saveBookSettings(bookId = this._formBookId) {
    if (!bookId || !this.bookSettingsLoaded) return false;
    this.bookSettingsSaving = true;
    this.bookSettingsSaved  = false;
    this.bookSettingsError  = '';
    const sent = this._snapKey('settings');
    try {
      const nav = Alpine.store('nav');
      const currentBook = nav.books.find(b => String(b.id) === String(bookId));
      const { name, ...payload } = this._settingsSnapshot();
      if (!name) throw new Error(window.__app.t('book.create.errorEmpty'));
      const renamed = name !== (currentBook?.name || '');
      if (renamed) await contentRepo.updateBook(bookId, { name });
      await sendJson(`/booksettings/${bookId}`, 'PUT', payload);
      this._settleSave('settings', sent);
      this.bookSettingsSaved = true;
      this._flash('bookSettingsSaved');
      if (this._isSelectedBook(bookId)) this._afterSettingsSaved(payload, currentBook, renamed);
      return true;
    } catch (e) {
      this.bookSettingsError = tFetchError(e);
      return false;
    } finally {
      this.bookSettingsSaving = false;
    }
  },

  // Root-State des gewählten Buchs nachziehen. Nur wenn das gespeicherte Buch
  // noch das gewählte ist — die Rückfrage beim Buchwechsel speichert das alte.
  async _afterSettingsSaved(payload, currentBook, renamed) {
    const app = window.__app;
    const buchtypChanged = (currentBook?.buchtyp ?? null) !== payload.buchtyp;
    if (renamed || buchtypChanged) {
      // Buchtyp-Wechsel MUSS den Pagetree neu laden (skipPages: false), weil
      // nur loadPages den sidebarMode (Tagebuch → Kalender, sonst Tree) aus
      // isTagebuch() ableitet. Reiner Rename bleibt metadaten-only.
      await app.loadBooks?.({ skipPages: !buchtypChanged, fresh: true });
    }
    // Header-Donut liest Abschluss + Tagesziel aus Alpine.store('progress').
    const progress = Alpine.store('progress');
    progress.dailyProgressIsFinished = !!payload.is_finished;
    progress.dailyProgressDailyGoalChars = payload.daily_goal_chars;
    // Belege im Editor formatieren in der Buchsprache.
    app.citationLangForCurrentBook = payload.language;
    // Der rohe /booksettings-Stand im geteilten Store ist überholt.
    app.invalidateBookSettingsCache?.();
  },

  // Owner-Freigabe «Lektoren dürfen den Buch-Chat nutzen» — sofort gespeichert
  // (Reiter «Teilen» hat keinen Kopf-Knopf). Der Server übernimmt das Feld nur
  // vom Owner; bei Fehler springt die Checkbox zurück.
  async saveLektorBookChat(value) {
    const bookId = this._formBookId;
    if (!bookId || !this.bookAccessIsOwner()) return;
    this.bookAccessError = '';
    try {
      await sendJson(`/booksettings/${bookId}`, 'PUT', { allow_lektor_book_chat: value ? 1 : 0 });
      window.__app.invalidateBookSettingsCache?.();
    } catch (e) {
      if (this._isFormBook(bookId)) {
        this.bookSettingsAllowLektorBookChat = !value;
        this.bookAccessError = tFetchError(e);
      }
    }
  },


  // Stilprofil aus dem Buch destillieren (KI-Job). Der Job fasst das Feld nicht
  // an: sein Ergebnis erscheint als Vorschlagskarte unter dem Feld (Wort-Diff
  // gegen den Feldinhalt) und liegt bis zur Entscheidung als offener Vorschlag
  // am Server (/ai-proposals/stilprofil). «Übernehmen» setzt den Feldwert wie
  // eine Handeingabe — der Pfad «settings» wird dirty, gespeichert wird über den
  // Kopf-Knopf.
  async generateStilprofil() {
    const bookId = this._formBookId;
    if (!bookId || this.stilprofilGenerating) return;
    this.stilprofilGenerating = true;
    this.stilprofilError = '';
    this.stilprofilSuggestion = null;
    this.stilprofilProgress = 0;
    this.stilprofilStatus = '';
    try {
      const data = await sendJson('/jobs/stilprofil', 'POST', { book_id: Number(bookId) });
      window.dispatchEvent(new CustomEvent(EVT.JOB_ENQUEUED, { detail: { type: 'stilprofil', jobId: data.jobId } }));
      this._stilprofilPoll(data.jobId, bookId);
    } catch (e) {
      this.stilprofilGenerating = false;
      this.stilprofilError = tFetchError(e);
    }
  },

  _stilprofilPoll(jobId, bookId) {
    const app = window.__app;
    startPoll(this, {
      timerProp: '_stilprofilPollTimer',
      jobId,
      progressProp: 'stilprofilProgress',
      onProgress: (job) => {
        this.stilprofilStatus = runningJobStatus((k, p) => app.t(k, p),
          job.statusText, job.tokensIn, job.tokensOut, job.maxTokensOut,
          job.progress, job.tokensPerSec, job.statusParams);
      },
      onDone: (job) => this._stilprofilFinish(job, bookId),
      onError: (job) => this._stilprofilFinish(job, bookId),
      onNotFound: () => this._stilprofilIdle(),
    });
  },

  // Laufender Lauf nach Reload/Kartenwechsel: Fortschritt wieder anhängen
  // (aus der Job-Queue des Stores; ein schon beendeter Lauf kommt über
  // job:finished → onStilprofilJobFinished).
  _stilprofilReattach(bookId) {
    if (this.stilprofilGenerating || this._stilprofilPollTimer) return;
    const queued = window.Alpine?.store('jobs')?.jobQueueItems || [];
    const job = queued.find(j => j.type === 'stilprofil' && String(j.bookId) === String(bookId));
    if (!job) return;
    this.stilprofilGenerating = true;
    this.stilprofilProgress = job.progress || 0;
    this._stilprofilPoll(job.id, bookId);
  },

  _stilprofilIdle() {
    if (this._stilprofilPollTimer) { clearInterval(this._stilprofilPollTimer); this._stilprofilPollTimer = null; }
    this.stilprofilGenerating = false;
    this.stilprofilProgress = 0;
    this.stilprofilStatus = '';
  },

  _stilprofilFinish(job, bookId) {
    if (!this._isFormBook(bookId)) return;
    this._stilprofilIdle();
    if (!job || isCancelledJob(job)) return;
    if (job.status === 'error') {
      this.stilprofilError = window.__app.t('book.settings.stilprofil.genError');
      return;
    }
    this._setStilprofilSuggestion(job.result?.stilprofil);
  },

  _setStilprofilSuggestion(text) {
    if (!text) return;
    this.stilprofilSuggestion = { text, diff: diffParts(this.bookSettingsStilprofil || '', text) };
  },

  // Offener Vorschlag eines Laufs, dessen Ende die Karte nicht gesehen hat (App
  // zu, Neustart). Ohne Editor-Rolle antwortet der Server 403 — dann gibt es
  // eben keinen Vorschlag zu zeigen.
  async _loadStilprofilProposal(bookId) {
    if (this.stilprofilSuggestion || this.stilprofilGenerating) return;
    try {
      const open = await fetchJson(`/ai-proposals/stilprofil?book_id=${Number(bookId)}`);
      if (!this._isFormBook(bookId) || this.stilprofilSuggestion) return;
      this._setStilprofilSuggestion(open?.proposal?.payload?.stilprofil);
    } catch { /* kein Vorschlag sichtbar */ }
  },

  // Übernehmen und Verwerfen erledigen beide den offenen Vorschlag am Server:
  // übernommen steht der Text im Feld, verworfen soll er nicht wiederkommen.
  _dropStilprofilProposal() {
    const bookId = this._formBookId;
    if (!bookId) return;
    fetchJson(`/ai-proposals/stilprofil?book_id=${Number(bookId)}`, { method: 'DELETE' })
      .catch((e) => { this.stilprofilError = tFetchError(e); });
  },

  applyStilprofilSuggestion() {
    if (!this.stilprofilSuggestion) return;
    this.bookSettingsStilprofil = this.stilprofilSuggestion.text;
    this.stilprofilSuggestion = null;
    this._dropStilprofilProposal();
  },

  discardStilprofilSuggestion() {
    this.stilprofilSuggestion = null;
    this._dropStilprofilProposal();
  },

  // job:finished (Handler in der Karte): fängt den Lauf ab, dessen Ende kein
  // eigener Poller sah (Reload, anderer Tab).
  onStilprofilJobFinished(detail) {
    if (!this._isFormBook(detail?.bookId)) return;
    if (this._stilprofilPollTimer) return; // der eigene Poller meldet selbst
    this._stilprofilFinish(detail.job, detail.bookId);
  },


  // Autorenprofil in dieses Buch übernehmen. Füllt NUR das Formularfeld — der
  // User sieht den Text und speichert selbst. Kein zweiter Schreibpfad auf
  // book_settings.stilprofil, und kein stilles Überschreiben dessen, was im
  // Feld schon steht: der Klick ist die Entscheidung, das Speichern die zweite.
  //
  // Neu angelegte Bücher bekommen den Text bereits bei der Anlage
  // (lib/content-store/index.js) — dieser Knopf ist der Weg für Bücher, die es
  // damals noch nicht gab.
  async adoptAuthorProfile() {
    if (this.stilprofilAdopting) return;
    this.stilprofilAdopting = true;
    this.stilprofilError = '';
    try {
      const data = await fetchJson('/me/author-profile');
      const text = (data?.profile?.profil_text || '').trim();
      if (!text) {
        this.stilprofilError = window.__app.t('book.settings.stilprofil.noAuthorProfile');
        return;
      }
      this.bookSettingsStilprofil = text;
    } catch (e) {
      this.stilprofilError = tFetchError(e);
    } finally {
      this.stilprofilAdopting = false;
    }
  },


  // Kategorie. Pool global; pro Buch eine Kategorie (optional). Speichert sofort
  // bei Auswahl (saveBookCategory), nicht über den Kopf-Knopf.
  async loadBookCategory(bookId = this._selectedBookId()) {
    if (!bookId) return;
    try {
      const [pool, categoryRes] = await Promise.all([
        fetchJson('/local/categories'),
        fetchJson(`/books/${bookId}/category`),
      ]);
      if (!this._isFormBook(bookId)) return;
      this.categoryPool = pool.categories || [];
      this.bookCategoryId = categoryRes.category?.id || '';
    } catch (e) {
      console.error('[book-settings] Kategorie laden fehlgeschlagen:', e);
    }
  },


  bookCategoryOptions() {
    return (this.categoryPool || []).map(c => ({ value: String(c.id), label: c.name }));
  },


  async saveBookCategory(value) {
    const bookId = this._formBookId;
    if (!bookId) return;
    // value aus combobox-change-Event-Detail; x-modelable-Sync zu bookCategoryId
    // ist beim Dispatch noch nicht propagiert (stale read).
    const raw = value !== undefined ? value : this.bookCategoryId;
    const cid = raw === '' || raw === null || raw === undefined ? null : parseInt(raw, 10);
    try {
      await sendJson(`/books/${bookId}/category`, 'PUT', { category_id: cid });
      // Eine zuvor gemeldete «Kategorie fehlt» ist mit der Auswahl erledigt.
      if (cid && this.bookSettingsError === window.__app.t('book.category.required')) this.bookSettingsError = '';
      await window.__app.loadBooks({ skipPages: true });
    } catch (e) {
      this.bookSettingsError = tFetchError(e);
    }
  },


  /** Gibt die Buchtyp-Liste einer Sprache zurück (Default: die gewählte; aus promptConfig). */
  bookSettingsBuchtypen(lang = this.bookSettingsLanguage || 'de') {
    const typen = Alpine.store('shell').promptConfig?.buchtypen?.[lang] || {};
    return Object.entries(typen).map(([key, val]) => ({ key, label: val.label }));
  },


  bookSettingsBuchtypOptions() {
    return this.bookSettingsBuchtypen().map(t => ({ value: t.key, label: t.label }));
  },


  // Gate für den Sync-Reiter: liest den im Formular gewählten Buchtyp (nicht
  // den gespeicherten Nav-Wert), damit der Reiter live auf die Combobox-Auswahl
  // reagiert. SSoT für das 'blog'-Literal im Settings-Scope.
  bookSettingsIsBlog() {
    return this.bookSettingsBuchtyp === 'blog';
  },

  // PDF-/EPUB-Export gibt es für Journalismus nicht (feature-registry
  // `hiddenForBuchtyp`) — die Sprung-Knöpfe im Reiter «Publikation» auch nicht.
  bookSettingsHasBookExport() {
    return this.bookSettingsBuchtyp !== 'journalismus';
  },


  // Sprachwechsel: Region auf den Default der Sprache, Buchtyp nur verwerfen,
  // wenn es ihn in der neuen Sprache nicht gibt (Muster
  // user-settings.js#onUserSettingsDefaultLanguageChange) — die Buchtyp-Keys
  // sind sprachübergreifend dieselben, ein Blog bleibt also ein Blog.
  onBookSettingsLanguageChange(lang) {
    this.bookSettingsRegion = lang === 'de' ? 'CH' : 'US';
    const bt = this.bookSettingsBuchtyp;
    // Sprache explizit: x-model zieht den neuen Wert evtl. erst nach dem Event nach.
    if (bt && !this.bookSettingsBuchtypen(lang).some(t => t.key === bt)) {
      this.bookSettingsBuchtyp = '';
    }
  },


  bookSettingsLangOptions() {
    const app = window.__app;
    return [
      { value: 'de', label: app.t('lang.de') },
      { value: 'en', label: app.t('lang.en') },
    ];
  },

  // Region-Optionen werden inline im x-effect gebaut (reaktiv auf
  // bookSettingsLanguage) — Method-Indirection trackt das nicht zuverlässig,
  // siehe DESIGN.md „Reaktivität bei Datenquelle aus Karten-Scope".

  bookSettingsPovOptions() {
    const app = window.__app;
    return [
      { value: 'ich',                label: app.t('book.settings.pov.ich') },
      { value: 'er_sie_personal',    label: app.t('book.settings.pov.er_personal') },
      { value: 'er_sie_auktorial',   label: app.t('book.settings.pov.er_auktorial') },
      { value: 'du',                 label: app.t('book.settings.pov.du') },
      { value: 'wir',                label: app.t('book.settings.pov.wir') },
      { value: 'gemischt',           label: app.t('book.settings.pov.gemischt') },
    ];
  },


  // Haupt-Schauplatzland: ISO-3166-1-alpha-2-Liste, lokalisierte Labels.
  // emptyLabel-Option ('') = „nicht festgelegt", via Combobox-emptyLabel ergänzt.
  bookSettingsLandOptions() {
    const lang = this.bookSettingsLanguage || 'de';
    return countryOptions(lang);
  },


  // Gender-Schreibweise / Anrede: Keys wie lib/book-settings-values.js
  // (VALID_GENDER, VALID_ANSPRACHE); leer = nicht vorgegeben (Combobox-emptyLabel).
  bookSettingsGenderOptions() {
    const t = window.__app.t;
    return ['stern', 'doppelpunkt', 'paarform', 'neutral', 'maskulinum']
      .map(value => ({ value, label: t(`book.settings.gender.${value}`) }));
  },


  bookSettingsAnspracheOptions() {
    const t = window.__app.t;
    return ['du', 'sie'].map(value => ({ value, label: t(`book.settings.ansprache.${value}`) }));
  },


  bookSettingsTempusOptions() {
    const app = window.__app;
    return [
      { value: 'praeteritum', label: app.t('book.settings.tempus.praeteritum') },
      { value: 'praesens',    label: app.t('book.settings.tempus.praesens') },
      { value: 'gemischt',    label: app.t('book.settings.tempus.gemischt') },
    ];
  },
};
