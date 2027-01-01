// Fachmodul der Quellen-Karte (Quellenverzeichnis): Laden, Filtern, CRUD,
// Fundstellen-Panel. Wird in Alpine.data('sourcesCard') gespreadet
// (public/js/cards/sources-card.js); Root-Zugriffe laufen ueber window.__app.
//
// Rein kuratierend: die Karte verwaltet die Quelle, nie den Buchtext. Wo eine
// Quelle belegt wird, entscheidet allein der Quellen-Marker im Seiten-HTML —
// `source_citations` ist dessen Ableitung und hier nur Lesestoff („n× zitiert").
//
// Nach JEDER Mutation geht `EVT.SOURCES_CHANGED` raus (`_sourcesChanged` →
// source-cache.js#notifySourcesChanged): Beleg-Picker und Quellen-Popover cachen
// die Quellenliste je Buch und verwerfen sie darauf. Ohne das Event zeigen sie
// die alte Liste bis zum Buchwechsel.

import { jumpToRow } from '../utils/scroll-when-ready.js';
import { afterUnsaved, settleUnsaved, unsavedBlocks } from '../unsaved.js';
import { fetchJson, sendJson } from '../utils.js';
import { tFetchError } from '../i18n.js';
import { isSelectedBook, loadToken, selectedBookId } from '../cards/book-guard.js';
import { sameData } from '../utils/same-data.js';
import { markJumpFilter } from '../filter-persist.js';
import { formatFull } from './format.js';
import { notifySourcesChanged } from './source-cache.js';
import { filterSources, primaryPersonLabel } from './search.js';
import {
  SOURCE_TYPES, DEFAULT_SOURCE_TYPE,
  fieldsForType, draftFromSource, draftToPayload, draftHasIdentity, otonBlocking,
} from './fields.js';
import { memoMethods } from '../cards/card-memo.js';
import { rankByQuery } from '../search-rank.js';
import { numberFormat } from '../utils/format.js';

const SAVED_FLASH_MS = 2500;

export const sourcesMethods = {
  // ── Laden ──────────────────────────────────────────────────────────────────
  /** `silent`: Hintergrund-Abgleich (Tab-Rueckkehr, Lifecycle-`wake`) — kein
   *  Dimmen der Tabelle, und unveraenderte Daten werden nicht neu zugewiesen,
   *  sonst blinkt die Karte bei jedem Tab-Wechsel, ohne dass sich etwas tut. */
  async loadSources({ silent = false } = {}) {
    const bookId = selectedBookId();
    if (!bookId) return;
    const first = this.sources.length === 0;
    if (first) this.sourcesLoading = true;
    else if (!silent) this.sourcesRefreshing = true;
    if (!silent) {
      this.sourcesError = '';
      this._memos = {};
    }
    const isCurrent = loadToken(this, '_sourcesLoadSeq', bookId);
    try {
      // Archivierte kommen immer mit; das Ausblenden passiert clientseitig, damit
      // der Archiv-Schalter kein Roundtrip ist und die Zaehler stimmen.
      const list = await fetchJson(`/sources?book_id=${encodeURIComponent(bookId)}&archived=1`);
      if (!isCurrent()) return;
      const next = Array.isArray(list) ? list : [];
      if (!silent || !sameData(next, this.sources)) {
        this.sources = next;
        this._memos = {};
      }
    } catch (e) {
      if (!isCurrent()) return;
      if (!silent) this.sourcesError = window.__app.t('sources.loadError');
      console.error('[sources] Laden fehlgeschlagen:', e);
      return false;
    } finally {
      if (isCurrent.latest()) {
        this.sourcesLoading = false;
        this.sourcesRefreshing = false;
      }
    }
    // Kennzahlen hinterher und ohne await auf den Listenpfad: sie sind ein
    // Nebenwert, ihr Fehlschlag darf die Tabelle nicht blockieren.
    this.loadQuoteStats({ silent });
    // Deep-Link-Ziel (#…/quellen/<sourceId>), das vor dem Load ankam, jetzt
    // fokussieren — die Quelle existiert erst nach diesem Load in `sources`.
    if (this._pendingFocusSourceId != null) this._focusSourceById(this._pendingFocusSourceId);
  },

  /** Deep-Link-Ziel (#book/X/quellen/<sourceId>) aus dem Quellen-Tab des
   *  Referenz-Slots: Zeile ins Bild holen, kurz hervorheben und ihre Fundstellen
   *  aufklappen — der Sprung kam aus „hier wird belegt", die Fundstellen sind die
   *  Fortsetzung derselben Frage. Noch nicht geladene Liste → ID merken,
   *  loadSources ruft uns danach erneut auf.
   *
   *  Filter werden zurueckgesetzt, sonst zeigt der Permalink auf eine Zeile, die
   *  hinter Textfilter, Typfilter oder dem Archiv-Schalter verborgen bleibt.
   *
   *  Sprungziel ist `[data-source-id]` an der Tabellenzeile in
   *  public/partials/sources.html — das Attribut existiert nur dafuer. */
  _focusSourceById(rawId) {
    const id = parseInt(rawId, 10);
    this._pendingFocusSourceId = null;
    if (!Number.isInteger(id)) return;
    const s = (this.sources || []).find(x => x.id === id);
    if (!s) { this._pendingFocusSourceId = id; return; }

    this.srcFilterText = '';
    this.srcFilterType = '';
    this.srcFilterTag = '';
    if (s.archived) this.srcShowArchived = true;
    markJumpFilter('sources', this);
    if (s.cite_count > 0 && this.srcCitationsId !== s.id) this.openSourceCitations(s);

    const root = this._srcRootEl || this.$root;
    // Im Tick nach dem Karten-Scroll (_scrollToCardByKey): der verwirft einen wartenden Sprung.
    this.$nextTick(() => jumpToRow(() => root?.querySelector(`[data-source-id="${id}"]`), 'sources-row--flash'));
  },

  /** Zitat-Kennzahlen des Buchs (Zitat-Anteil + woertlich/Paraphrase).
   *  Fehler bleiben still — die Zahlen sind Zusatzinformation, kein Inhalt. */
  async loadQuoteStats({ silent = false } = {}) {
    const bookId = selectedBookId();
    if (!bookId) { this.quoteStats = null; return; }
    try {
      const s = await fetchJson(`/sources/stats?book_id=${encodeURIComponent(bookId)}`);
      if (!isSelectedBook(bookId)) return;
      const next = s && typeof s === 'object' ? s : null;
      if (!silent || !sameData(next, this.quoteStats)) this.quoteStats = next;
    } catch (e) {
      if (!isSelectedBook(bookId)) return;
      if (!silent) this.quoteStats = null;
      console.error('[sources] Zitat-Kennzahlen fehlgeschlagen:', e);
    }
  },

  /** Zitat-Anteil als Prozent-String, oder '' wenn er nicht aussagekräftig ist.
   *
   *  Der Nenner kommt aus `page_stats`; ist noch keine Seite synchronisiert
   *  (`stat_pages === 0`), gäbe es einen Anteil ohne Grundgesamtheit — dann lieber
   *  nichts anzeigen als eine erfundene Quote. */
  quoteSharePercent() {
    const s = this.quoteStats;
    if (!s || !s.stat_pages || s.quote_share == null) return '';
    const pct = s.quote_share * 100;
    return `${numberFormat(this._uiLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(pct)} %`;
  },

  /** Ganzzahl im Zahlformat der UI-Sprache + Region (Zitat-Statistik). */
  srcNum(n) {
    return numberFormat(this._uiLocale()).format(Number(n) || 0);
  },

  // ── Filter + Tabelle ───────────────────────────────────────────────────────
  // Cache hit nur, wenn alle Deps identisch sind. `sources` steht drin, damit
  // ein Reload neu rechnet, die drei Filterwerte, weil sie das Ergebnis formen,
  // und die UI-Locale, weil die Zeilen lokalisierte Typ-Labels backen.
  ...memoMethods,

  _uiLocale() {
    return window.Alpine?.store('shell')?.uiLocale || 'de';
  },

  /** Tabellenzeilen: die Quelle plus die abgeleiteten Sortier-/Anzeigewerte.
   *  `_author` und `_typeLabel` muessen flache Strings auf der Zeile sein —
   *  sortableTable sortiert ueber Row-Properties, nicht ueber Methodenaufrufe. */
  _computeSourceRows(list) {
    return list.map(s => ({
      ...s,
      _author: primaryPersonLabel(s),
      _typeLabel: this.sourceTypeLabel(s.csl_type),
    }));
  },

  _rankSources(rows, query) {
    return rankByQuery(rows, query, s => [[s.title, s._author, s.citekey], [s.container_title, s.publisher, s.place, s.year]]);
  },

  sourceRows() {
    // `_uiLocale()` in den Deps, weil die Zeilen ein lokalisiertes Typ-Label
    // backen — ohne den Dep bleibt es nach einem Sprachwechsel stehen.
    return this._memo('rows', [
      this.sources, this.srcFilterText, this.srcFilterType, this.srcFilterTag,
      this.srcShowArchived, this._uiLocale(),
    ], () => {
      const type = this.srcFilterType || '';
      let list = this.sources;
      if (!this.srcShowArchived) list = list.filter(s => !s.archived);
      if (type) list = list.filter(s => s.csl_type === type);
      if (this.srcFilterTag) list = list.filter(s => this.srcMatchesTag(s, this.srcFilterTag));
      return this._rankSources(this._computeSourceRows(filterSources(list, this.srcFilterText)), this.srcFilterText);
    });
  },

  /** Sichtbare Gesamtzahl fuer die Filter-Bar (ohne Filter, aber mit
   *  Archiv-Schalter — sonst zeigt „3 / 12" mehr an, als die Liste je zeigt). */
  sourcesVisibleTotal() {
    return this.srcShowArchived
      ? this.sources.length
      : this.sources.filter(s => !s.archived).length;
  },

  // Ansichts-Menü der Filterleiste (view-menu.html, Vertrag in view-menu.js).
  // Der Archiv-Schalter erscheint nur, wenn es Archiviertes gibt (oder er noch
  // steht) — ohne Eintrag blendet das Partial den Knopf ganz aus.
  viewMenuSpec() {
    const t = (k, p) => window.__app.t(k, p);
    const items = [];
    const n = this.sources.filter(s => s.archived).length;
    if (this.srcShowArchived || n > 0) {
      items.push({ kind: 'toggle', key: 'archived', on: this.srcShowArchived, label: t('sources.showArchived', { n }),
        toggle: () => { this.srcShowArchived = !this.srcShowArchived; } });
    }
    return { tip: t('sources.view.tip'), items };
  },

  sourceTypeLabel(cslType) {
    const t = SOURCE_TYPES.includes(cslType) ? cslType : DEFAULT_SOURCE_TYPE;
    return window.__app.t(`sources.type.${t}`);
  },

  sourceTypeOptions() {
    return SOURCE_TYPES.map(t => ({ value: t, label: this.sourceTypeLabel(t) }));
  },

  /** Badge-Text der Zitier-Spalte. `cite_count` ist die Summe der Belege,
   *  `cite_pages` die Zahl der Seiten — die Karte zeigt die Belege, weil das die
   *  Zahl ist, die beim Loeschen weh tut. */
  sourceCiteLabel(s) {
    const n = s?.cite_count || 0;
    return n > 0
      ? window.__app.t('sources.citedN', { n })
      : window.__app.t('sources.notCited');
  },

  // ── Formular ───────────────────────────────────────────────────────────────
  startCreateSource() {
    return afterUnsaved(() => {
      this._clearPdfDraft();
      this.srcEditingId = 'new';
      this.srcEditingReadonly = false;
      this.srcDraft = draftFromSource(null);
      this.srcFormError = '';
      this.closeSourceCitations();
      this.closeSourceExport();
      this.closeSourceImport();
    });
  },

  startEditSource(s) {
    if (s?.id && s.id === this.srcEditingId) return this._srcReveal('.sources-form');
    return afterUnsaved(() => {
      if (!s?.id) return;
      // Das Speichern davor kann die Zeile erneuert haben.
      s = this.sources.find(x => x.id === s.id) || s;
      this._clearPdfDraft();
      this.srcEditingId = s.id;
      // Fremder Bibliothekseintrag (Co-Autor): ansehen ja, aendern nein — der
      // Server lehnt PUT und PDF-Anhang mit 403 NOT_SOURCE_OWNER ab.
      this.srcEditingReadonly = !this.srcIsOwner(s);
      this.srcDraft = draftFromSource(s);
      this.srcFormError = '';
      this.closeSourceExport();
      this.closeSourceImport();
      this._srcReveal('.sources-form');
    });
  },

  cancelSourceEdit() {
    this._clearPdfDraft();
    this.srcEditingId = null;
    this.srcEditingReadonly = false;
    this.srcDraft = draftFromSource(null);
    this.srcFormError = '';
  },

  /** Sichtbare Felder des gewaehlten Typs. Memoized, weil das Template die
   *  Liste im x-for liest und der Typ sich nur per Combobox aendert. */
  srcVisibleFields() {
    return this._memo('fields', [this.srcDraft.csl_type, this._uiLocale()],
      () => fieldsForType(this.srcDraft.csl_type));
  },

  /** Traegt dieser O-Ton einen Autorisierungsstand, der ihn im Text blockiert?
   *  Pure Weiterreichung an fields.js — das Template braucht die Funktion im
   *  Karten-Scope. */
  otonBlocking(s) { return otonBlocking(s); },

  srcCanSave() {
    return !this.sourcesBusy && !this.srcEditingReadonly && draftHasIdentity(this.srcDraft);
  },

  /** Live-Vorschau des Verzeichniseintrags im Buch-Zitierstil. Klartext (kein
   *  x-html): der Formatter liefert zwar escapetes HTML, aber ein `x-html`-Sink
   *  fuer User-Eingaben braucht es hier nicht — die Kursivierung ist in der
   *  Vorschau verzichtbar. */
  srcPreview() {
    const app = window.__app;
    return formatFull(draftToPayload(this.srcDraft), {
      style: app?.citationStyleForCurrentBook || 'apa7',
      lang: app?.citationLangForCurrentBook || 'de',
    });
  },

  addSourcePerson(kind) {
    const rows = this.srcDraft[kind];
    if (Array.isArray(rows)) rows.push({ family: '', given: '', literal: '' });
  },

  removeSourcePerson(kind, i) {
    this.srcDraft[kind]?.splice(i, 1);
  },

  async saveSource() {
    const bookId = selectedBookId();
    if (!bookId || !this.srcCanSave()) return;
    this.sourcesBusy = true;
    this.srcFormError = '';
    try {
      const payload = draftToPayload(this.srcDraft);
      let attachError = '';
      if (this.srcEditingId === 'new') {
        const created = await sendJson('/sources', 'POST', { book_id: Number(bookId), ...payload });
        // Entwurf aus einem PDF (sources/pdf-draft.js): das PDF erst jetzt
        // anhaengen, wo es die Quelle gibt.
        attachError = await this._attachPendingPdf(created?.id);
      } else {
        await sendJson(`/sources/${this.srcEditingId}`, 'PUT', payload);
      }
      this.cancelSourceEdit();
      await this.loadSources();
      this.loadSourceTags();
      this._sourcesChanged();
      // Erst nach loadSources (das `sourcesError` leert); ein gescheiterter
      // Anhang ist kein Erfolg, also auch keine «gespeichert»-Meldung.
      if (attachError) this.sourcesError = attachError;
      else this._flashSourcesSaved();
    } catch (e) {
      this.srcFormError = tFetchError(e);
    } finally {
      this.sourcesBusy = false;
    }
  },

  /** Archivieren statt Loeschen: der Verzeichniseintrag verschwindet aus der
   *  Liste und aus dem Beleg-Picker, bestehende Quellenangaben im Text behalten aber
   *  ihr Ziel. Der richtige Weg fuer „brauche ich nicht mehr". */
  async toggleSourceArchived(s) {
    if (!s?.id || this.sourcesBusy) return;
    this.sourcesBusy = true;
    this.sourcesError = '';
    try {
      await sendJson(`/sources/${s.id}`, 'PUT', { archived: s.archived ? 0 : 1 });
      await this.loadSources();
      if (this.srcEditingId === s.id) this.srcDraft.archived = s.archived ? 0 : 1;
      this._sourcesChanged();
    } catch (e) {
      this.sourcesError = tFetchError(e);
    } finally {
      this.sourcesBusy = false;
    }
  },

  // ── Bibliothek (Pool) ──────────────────────────────────────────────────────
  // Die Quelle gehoert dem User, nicht dem Buch. Der Picker zeigt darum, was in
  // der eigenen Bibliothek liegt und diesem Buch noch NICHT zugeordnet ist —
  // eine Zeile, deren Auswahl nichts bewirkt, gehoert nicht in die Liste.

  async toggleSourcePicker() {
    if (this.srcPickerOpen) { this.closeSourcePicker(); return; }
    if (unsavedBlocks() && !(await settleUnsaved())) return;
    this.cancelSourceEdit();
    this.closeSourceCitations();
    // Die Panels sitzen an derselben Stelle unter der Toolbar — nebeneinander
    // offen wuerden sie den Blick auf die Tabelle verstellen.
    this.closeSourceDetect();
    this.closeSourceExport();
    this.closeSourceImport();
    this.srcPickerOpen = true;
    await this.loadSourcePool();
  },

  closeSourcePicker() {
    this.srcPickerOpen = false;
    this.srcPool = [];
    this.srcPoolFilter = '';
    this.srcPoolTag = '';
    this.srcPoolError = '';
    this._memos = {};
  },

  async loadSourcePool() {
    const bookId = selectedBookId();
    if (!bookId) return;
    this.srcPoolLoading = true;
    this.srcPoolError = '';
    try {
      const list = await fetchJson(
        `/sources/pool?exclude_book_id=${encodeURIComponent(bookId)}`
      );
      if (!isSelectedBook(bookId)) return;
      this.srcPool = Array.isArray(list) ? list : [];
      this._memos = {};
    } catch (e) {
      if (!isSelectedBook(bookId)) return;
      this.srcPoolError = window.__app.t('sources.picker.loadError');
      console.error('[sources] Bibliothek laden fehlgeschlagen:', e);
    } finally {
      this.srcPoolLoading = false;
    }
  },

  srcPoolRows() {
    return this._memo('pool', [this.srcPool, this.srcPoolFilter, this.srcPoolTag, this._uiLocale()],
      () => this._rankSources(this._computeSourceRows(filterSources(
        this.srcPool.filter(s => this.srcMatchesTag(s, this.srcPoolTag)), this.srcPoolFilter)), this.srcPoolFilter));
  },

  /** Quelle aus der Bibliothek diesem Buch zuordnen. Kein Kopieren: beide
   *  Arbeiten zeigen danach auf denselben Eintrag, eine Korrektur wirkt in
   *  beiden. */
  async addSourceFromLibrary(s) {
    const bookId = selectedBookId();
    if (!s?.id || !bookId || this.sourcesBusy) return;
    this.sourcesBusy = true;
    this.srcPoolError = '';
    try {
      await sendJson(`/sources/${s.id}/link`, 'POST', { book_id: Number(bookId) });
      this.srcPool = this.srcPool.filter(p => p.id !== s.id);
      this._memos = {};
      await this.loadSources();
      this._sourcesChanged();
      this.sourcesNotice = window.__app.t('sources.picker.added', {
        title: s.title || window.__app.t('sources.untitled'),
      });
      this._flashSourcesNotice();
    } catch (e) {
      this.srcPoolError = tFetchError(e);
    } finally {
      this.sourcesBusy = false;
    }
  },

  /** Aus DIESER Arbeit entfernen — der Bibliothekseintrag bleibt und ist ueber
   *  den Picker jederzeit wieder zuordenbar. Der Gegenpol zu deleteSource, das
   *  in allen Arbeiten wirkt. */
  async unlinkSourceFromBook(s) {
    const bookId = selectedBookId();
    if (!s?.id || !bookId || this.sourcesBusy) return;
    const app = window.__app;
    const n = s.cite_count || 0;
    const title = s.title || app.t('sources.untitled');
    const ok = await app.appConfirm({
      message: n > 0
        ? app.t('sources.remove.confirmCited', { n, title })
        : app.t('sources.remove.confirm', { title }),
      confirmLabel: app.t('sources.remove.action'),
      danger: n > 0,
    });
    if (!ok) return;

    this.sourcesBusy = true;
    this.sourcesError = '';
    try {
      const res = await sendJson(`/sources/${s.id}/link?book_id=${encodeURIComponent(bookId)}`, 'DELETE');
      if (this.srcEditingId === s.id) this.cancelSourceEdit();
      if (this.srcCitationsId === s.id) this.closeSourceCitations();
      await this.loadSources();
      if (this.srcPickerOpen) await this.loadSourcePool();
      this._sourcesChanged();
      const orphaned = res?.orphaned_citations || 0;
      this.sourcesNotice = orphaned > 0
        ? app.tn('sources.removedOrphaned', orphaned)
        : app.t('sources.removed');
      this._flashSourcesNotice();
    } catch (e) {
      this.sourcesError = tFetchError(e);
    } finally {
      this.sourcesBusy = false;
    }
  },

  /** Nur der Besitzer darf den Bibliothekseintrag aendern oder loeschen — er
   *  liegt in dessen anderen Arbeiten mit drin. Ein Co-Autor nimmt die Quelle
   *  stattdessen aus dem Buch (unlinkSourceFromBook) oder legt eine eigene an;
   *  der Server setzt dieselbe Grenze (403 NOT_SOURCE_OWNER). */
  srcIsOwner(s) {
    const me = window.Alpine?.store('session')?.currentUser?.email || '';
    return !!me && s?.owner_email === me;
  },

  /** Aus der Bibliothek loeschen — wirkt in ALLEN Arbeiten. Die Fundstellen
   *  verschwinden per FK-CASCADE, die Quellen-Marker im Seiten-HTML bleiben
   *  stehen und werden zu Quellenangaben ohne Ziel. Der Dialog warnt darum mit
   *  der Zahl der Belege UND, wenn die Quelle in mehreren Arbeiten liegt, mit
   *  deren Anzahl — sonst loescht man aus Buch A und merkt in Buch B nichts. */
  async deleteSource(s) {
    if (!s?.id || this.sourcesBusy) return;
    const app = window.__app;
    const n = s.cite_count || 0;
    const title = s.title || app.t('sources.untitled');

    // Die Buchliste kennt nur der Besitzer (Server-403 fuer alle anderen) — sie
    // ist Zusatzinfo, keine Vorbedingung fuer den Dialog.
    let books = 0;
    try {
      const rows = await fetchJson(`/sources/${s.id}/books`);
      books = Array.isArray(rows) ? rows.length : 0;
    } catch { /* ohne die Zahl fragt der Dialog eben nur nach den Belegen */ }

    const message = books > 1
      ? app.t('sources.delete.confirmBooks', { n: books, title })
      : (n > 0
        ? app.t('sources.delete.confirmCited', { n, title })
        : app.t('sources.delete.confirm', { title }));
    const ok = await app.appConfirm({
      message,
      confirmLabel: app.t('common.delete'),
      danger: true,
    });
    if (!ok) return;

    this.sourcesBusy = true;
    this.sourcesError = '';
    try {
      const res = await sendJson(`/sources/${s.id}`, 'DELETE');
      if (this.srcEditingId === s.id) this.cancelSourceEdit();
      if (this.srcCitationsId === s.id) this.closeSourceCitations();
      await this.loadSources();
      this._sourcesChanged();
      const orphaned = res?.orphaned_citations || 0;
      this.sourcesNotice = orphaned > 0
        ? app.tn('sources.deletedOrphaned', orphaned)
        : app.t('sources.deleted');
      this._flashSourcesNotice();
    } catch (e) {
      this.sourcesError = tFetchError(e);
    } finally {
      this.sourcesBusy = false;
    }
  },

  // ── Fundstellen ────────────────────────────────────────────────────────────
  async openSourceCitations(s) {
    if (!s?.id) return;
    if (this.srcCitationsId === s.id) { this.closeSourceCitations(); return; }
    this.srcCitationsId = s.id;
    this.srcCitations = [];
    this.srcCitationsError = '';
    this.srcCitationsLoading = true;
    this._srcReveal('.sources-citations');
    try {
      // `book_id` ist Pflicht, nicht Kosmetik: die Karte ist buchweit, und die
      // Fundstellen einer anderen Arbeit gehoeren hier nicht in die Liste. Ohne
      // den Parameter antwortet die Route buchuebergreifend und laesst dann nur
      // den Besitzer der Quelle durch — ein Mitarbeiter am Buch bekaeme 403.
      const bookId = selectedBookId();
      if (!bookId) { this.srcCitations = []; return; }
      const rows = await fetchJson(`/sources/${s.id}/citations?book_id=${encodeURIComponent(bookId)}`);
      // Nach dem await gegenpruefen: der User kann in der Zwischenzeit eine
      // andere Zeile aufgeklappt haben.
      if (this.srcCitationsId !== s.id) return;
      this.srcCitations = Array.isArray(rows) ? rows : [];
    } catch (e) {
      if (this.srcCitationsId !== s.id) return;
      this.srcCitationsError = window.__app.t('sources.citations.loadError');
      console.error('[sources] Fundstellen laden fehlgeschlagen:', e);
    } finally {
      if (this.srcCitationsId === s.id) this.srcCitationsLoading = false;
    }
  },

  /** Quelle, deren Fundstellen offen sind — fuer die Panel-Ueberschrift. */
  srcCitationsSource() {
    if (this.srcCitationsId == null) return null;
    return this.sources.find(s => s.id === this.srcCitationsId) || null;
  },

  closeSourceCitations() {
    this.srcCitationsId = null;
    this.srcCitations = [];
    this.srcCitationsError = '';
    this.srcCitationsLoading = false;
  },

  // ── Intern ─────────────────────────────────────────────────────────────────
  _sourcesChanged() {
    notifySourcesChanged(selectedBookId());
  },

  _flashSourcesSaved() {
    this.sourcesSaved = true;
    if (this._sourcesSavedTimer) clearTimeout(this._sourcesSavedTimer);
    this._sourcesSavedTimer = setTimeout(() => {
      this.sourcesSaved = false;
      this._sourcesSavedTimer = null;
    }, SAVED_FLASH_MS);
  },

  _flashSourcesNotice() {
    if (this._sourcesNoticeTimer) clearTimeout(this._sourcesNoticeTimer);
    this._sourcesNoticeTimer = setTimeout(() => {
      this.sourcesNotice = '';
      this._sourcesNoticeTimer = null;
    }, SAVED_FLASH_MS * 2);
  },
};
