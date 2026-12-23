// Alpine.data('myBooksCard') — Sub-Komponente „Meine Buecher": das persoenliche
// Buecherregal. Ueber ALLE fuer den User sichtbaren Buecher (nicht nur eigene),
// mit Kennzahlen pro Buch und den drei Schaltern Anheften / Archivieren /
// Fertig. User-bound, nicht buch-bound — `showMyBooksCard` +
// `toggleMyBooksCard` leben im Root (generiert aus EXCLUSIVE_CARDS).
//
// Drei Schreibwege, bewusst getrennt:
//   • Pin + Archiv → `PUT /me/books/:id` (persoenlich, ab Rolle `viewer`).
//   • Fertig       → `PUT /booksettings/:id/finished` (buchweit, ab `editor`).
//     `is_finished` geht in die Prompts und in den Publikations-Meilenstein
//     (Auto-Fassung) — es bleibt EIN Schalter, hier nur eine zweite Bedienung.
//   • Umbenennen/Loeschen → gibt es hier NICHT. Das ist der Buchorganizer bzw.
//     die Buch-Einstellungen; ein zweiter Loeschpfad neben dem mit Bestaetigung
//     waere die gefaehrlichste Kopie im Haus.
//
// Buchnamen kommen aus `$store.nav.books` (Content-Store-Regel), Kennzahlen aus
// `/me/books` — zusammengefuehrt in my-books-compute.js.

import { setupCardLifecycle } from './card-lifecycle.js';
import { actionMenuState, actionMenuMethods } from '../action-menu.js';
import { memoMethods } from './card-memo.js';
import { CARD_REQUEST } from './card-request.js';
import { sameData } from '../utils/same-data.js';
import { localeTag, fmtDateTime, formatIsoDay, CHARS_PER_NORMSEITE, fetchJson, sendJson } from '../utils.js';
import { tFetchError } from '../i18n.js';
import {
  SHELF_TABS, mergeShelfRows, filterShelfRows, pinnedFirst, shelfTotals, mayToggleFinished, goalPercent,
} from './my-books-compute.js';

export function registerMyBooksCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('myBooksCard', () => ({
    myBooksRows: [],
    myBooksTab: 'aktiv',
    myBooksQuery: '',
    myBooksLoading: false,
    myBooksError: '',
    myBooksBusyId: null, // Buch, dessen Schalter gerade schreibt (Doppelklick-Guard)
    myBooksTabs: SHELF_TABS,
    ...actionMenuState(),
    _memos: {},
    _lifecycle: null,

    init() {
      // Buchübergreifend: kein Reset bei book:changed/view:reset, Refresh ohne Buch.
      this._lifecycle = setupCardLifecycle(this, {
        name: 'myBooks',
        refreshNeedsBookId: false,
        showFlag: 'showMyBooksCard',
        showNeedsBookId: false,
        onShow: () => this.loadMyBooks(),
        tabRequest: { key: CARD_REQUEST.MY_BOOKS_TAB, apply: (tab) => { this.myBooksTab = tab; }, current: () => this.myBooksTab },
        onCardRefresh: () => this.loadMyBooks(),
        wake: () => this.loadMyBooks({ silent: true }),
      });
    },

    destroy() {
      this.closeActionMenu();
      this._lifecycle?.destroy();
    },

    /** `silent`: Tab-Rueckkehr — Tabelle bleibt stehen (kein Lade-Tausch per
     *  `x-if`), gleiche Zeilen werden verworfen, ein Fehler aendert nichts. */
    async loadMyBooks({ silent = false } = {}) {
      if (!silent) {
        this.myBooksLoading = true;
        this.myBooksError = '';
      }
      try {
        const data = await fetchJson('/me/books', { credentials: 'same-origin' });
        const rows = mergeShelfRows(
          data.books || [],
          window.__app.$store.nav.books || [],
          this._categoryNames(),
        );
        if (!silent || !sameData(rows, this.myBooksRows)) {
          this.myBooksRows = rows;
          this._memos = {};
        }
      } catch (e) {
        if (silent) return;
        this.myBooksError = window.__app.t('common.errorColon') + tFetchError(e);
        this.myBooksRows = [];
      } finally {
        if (!silent) this.myBooksLoading = false;
      }
    },

    _categoryNames() {
      const pool = window.__app.bookFilterCategoryPool || [];
      return new Map(pool.map(c => [String(c.id), c.name]));
    },

    // ── Ableitungen fuers Template ─────────────────────────────────────────
    // Das Template ruft Filter und Summen je Render ein Dutzend Mal → memoized
    // (cards/CLAUDE.md, Memo-Pattern). Die Schalter aendern Zeilen IN PLACE;
    // die Deps sehen das nicht, darum leert `_touchRows()` den Speicher.
    myBooksFiltered() {
      return this._memo('filtered', [this.myBooksRows, this.myBooksTab, this.myBooksQuery],
        () => filterShelfRows(this.myBooksRows, { tab: this.myBooksTab, query: this.myBooksQuery }));
    },

    // Angeheftete bleiben oben, auch wenn die Tabelle nach einer Spalte sortiert.
    // Geordnet wird die GANZE sortierte Liste, gekuerzt erst danach auf das
    // Fenster der Tabelle — sonst bliebe ein Pin jenseits des Fensters unten.
    myBooksOrdered(sortedAll, limit) {
      return pinnedFirst(sortedAll, limit);
    },

    myBooksTotals() {
      return this._memo('totals', [this.myBooksFiltered()], () => shelfTotals(this.myBooksFiltered()));
    },

    myBooksTabCount(tab) {
      return this._memo('tabCount:' + tab, [this.myBooksRows, this.myBooksQuery],
        () => filterShelfRows(this.myBooksRows, { tab, query: this.myBooksQuery }).length);
    },

    _touchRows() { this._memos = {}; },

    ...memoMethods,

    get myBooksIsEmpty() {
      return !this.myBooksLoading && !this.myBooksError && this.myBooksRows.length === 0;
    },

    myBooksMayFinish(row) {
      return mayToggleFinished(row?.role);
    },

    // ── Schalter ───────────────────────────────────────────────────────────
    async myBooksTogglePin(row) {
      await this._patchShelf(row, { pinned: !row.pinned });
    },

    async myBooksToggleArchive(row) {
      await this._patchShelf(row, { archived: !row.archived });
    },

    async _patchShelf(row, patch) {
      if (this.myBooksBusyId) return;
      this.myBooksBusyId = row.book_id;
      this.myBooksError = ''; // eine alte Meldung gilt nach dem naechsten Versuch nicht mehr
      try {
        const next = await sendJson('/me/books/' + row.book_id, 'PUT', patch);
        row.pinned = !!next.pinned;
        row.archived = !!next.archived;
        row.pinned_at = next.pinned_at || null;
        row.archived_at = next.archived_at || null;
        this._touchRows();
        // Buchwahl-Combobox liest `pinned`/`archived` aus der Buchliste — ohne
        // Mitschreiben zeigt sie bis zum naechsten Reload die alte Ordnung.
        this._mirrorToNavBooks(row);
      } catch (e) {
        this.myBooksError = window.__app.t('common.errorColon') + tFetchError(e);
      } finally {
        this.myBooksBusyId = null;
      }
    },

    async myBooksToggleFinished(row) {
      if (this.myBooksBusyId || !this.myBooksMayFinish(row)) return;
      this.myBooksBusyId = row.book_id;
      this.myBooksError = '';
      try {
        const next = await sendJson('/booksettings/' + row.book_id + '/finished', 'PUT', { is_finished: !row.is_finished });
        row.is_finished = !!next.is_finished;
        this._touchRows();
        // Zweiter Schreibpfad auf /booksettings neben dem Einstellungs-Formular:
        // den geteilten Rohstand ebenso verwerfen, sonst zeigt die Uebersicht
        // des Buchs weiter „nicht abgeschlossen".
        if (String(window.__app.$store.nav.selectedBookId) === String(row.book_id)) {
          window.__app.invalidateBookSettingsCache?.();
          window.__app.$store.progress.dailyProgressIsFinished = row.is_finished;
        }
        // Der 0→1-Uebergang haelt serverseitig eine Fassung fest; die Zahl in
        // der Spalte stimmt danach nicht mehr. Ehrlicher als eine geschaetzte
        // Erhoehung: einmal frisch laden — still, damit die Tabelle stehen
        // bleibt statt gegen das Lade-Skelett zu tauschen.
        if (row.is_finished) this.loadMyBooks({ silent: true });
      } catch (e) {
        this.myBooksError = window.__app.t('common.errorColon') + tFetchError(e);
      } finally {
        this.myBooksBusyId = null;
      }
    },

    _mirrorToNavBooks(row) {
      const books = window.__app.$store.nav.books || [];
      const b = books.find(x => String(x.id) === String(row.book_id));
      if (b) { b.pinned = row.pinned; b.archived = row.archived; }
    },

    // ── Aktionsmenue einer Zeile (⋯, Rechtsklick, Long-Press) ──────────────
    // Ziel = book_id, live aus den Zeilen aufgeloest (ein Reload ersetzt die
    // Objekte). Markup: my-books-menu.html.
    myBooksOpenMenu(ev, row) {
      if (!row?.book_id) return;
      this.openActionMenu(ev, `book:${row.book_id}`, row.book_id);
    },

    myBooksMenuRow() {
      return this.myBooksRows.find(r => String(r.book_id) === String(this.actionMenuTarget)) || null;
    },

    ...actionMenuMethods,

    // ── Navigation ─────────────────────────────────────────────────────────
    // Buch oeffnen = auswaehlen + Uebersicht zeigen. Genau der Weg, den die
    // Buchwahl-Combobox nimmt (resetView danach), damit kein zweiter
    // Buchwechsel-Pfad entsteht.
    myBooksOpen(row) {
      const root = window.__app;
      root.showMyBooksCard = false;
      root.$store.nav.selectedBookId = String(row.book_id);
      root.resetView();
    },

    // ── Formatierung ───────────────────────────────────────────────────────
    _myBooksFmt(n) {
      const loc = localeTag(window.Alpine.store('shell').uiLocale);
      return Number(n || 0).toLocaleString(loc);
    },

    myBooksNormpages(chars) {
      return this._myBooksFmt(Math.round((chars || 0) / CHARS_PER_NORMSEITE));
    },

    myBooksGoalPercent(row) {
      return goalPercent(row);
    },

    myBooksGoalTip(row) {
      const t = window.__app.t;
      const target = t('mybooks.goalTip', { n: this._myBooksFmt(row.goal_target_chars) });
      return row.goal_deadline
        ? target + ' · ' + t('overview.goal.deadline', { date: this.myBooksDate(row.goal_deadline) })
        : target;
    },

    myBooksDuration(seconds) {
      const total = Math.max(0, Math.round((seconds || 0) / 60));
      const h = Math.floor(total / 60);
      const m = total % 60;
      const t = window.__app.t;
      return h > 0 ? t('mystats.hm', { h: this._myBooksFmt(h), m }) : t('mystats.m', { m });
    },

    // Datum ohne Uhrzeit: die Quelle ist teils tagesgenau (Zeit-Tracker liefert
    // `date`), teils ein Zeitstempel — eine Uhrzeit waere bei der Haelfte der
    // Zeilen erfunden.
    myBooksDate(value) {
      if (!value) return '–';
      const opts = { year: 'numeric', month: '2-digit', day: '2-digit' };
      const uiLocale = window.Alpine.store('shell').uiLocale;
      // Reiner Kalendertag: genau dieser Tag, ohne TZ-Umrechnung.
      if (value.length === 10) return formatIsoDay(value, uiLocale, opts) || '–';
      if (Number.isNaN(new Date(value).getTime())) return '–';
      return fmtDateTime(value, uiLocale, opts);
    },
  }));
}
