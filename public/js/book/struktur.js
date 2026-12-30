// Struktur-Werkstatt: Textsorte pro Beitrag setzen und die Form dagegen prüfen.
//
// Zwei Dinge in einer Karte, weil sie dasselbe Objekt betreffen: die Textsorte
// ist das SOLL (was für ein Text soll das sein), der Struktur-Befund das IST
// (hält er die Form ein). Eine Karte, die nur prüft, ohne die Textsorte setzen
// zu lassen, wäre die halbe Bewegung.
//
// Die Karte schreibt nie in den Manuskript-Text — sie stellt Befunde neben ihn.

import { sendJson } from '../utils/net.js';
import { fetchJson } from '../utils.js';
import { startPoll, isCancelledJob } from '../cards/job-helpers.js';
import { isSelectedBook } from '../cards/book-guard.js';
import {
  TEXTSORTEN, TEXTSORTE_KEYS, textsorte as textsorteDef,
  // Schwere-Reihenfolge des Befunds: schlechteste zuerst, damit oben steht, was
  // zu tun ist. Aus der SSoT, nicht hier nachgebaut (prompts/textsorten.js).
  STRUKTUR_URTEIL_RANG, STRUKTUR_STATUS_RANG,
} from '../prompts/textsorten.js';
import { memoMethods } from '../cards/card-memo.js';
import { lsSet } from '../safe-storage.js';
import { bedenkenRows } from '../redaktion/bedenken.js';
import { jobErrorText } from '../i18n.js';

const LS_KEY = (bookId) => `struktur_job_${bookId}`;

export const strukturMethods = {
  get strukturTextsorten() { return TEXTSORTEN; },
  get strukturTextsorteKeys() { return TEXTSORTE_KEYS; },

  /** Combobox-Optionen: die neun Textsorten, plus „ohne" als Leerwert.
   *  Memoisiert auf die UI-Sprache: struktur.html haengt die Combobox PRO
   *  Beitragszeile daran (`x-effect`), und die Liste ist fuer alle Zeilen
   *  dieselbe — ungecacht baut jede Zeile neun Objekte und neun t()-Lookups auf. */
  strukturTextsorteOptions() {
    const locale = window.Alpine?.store('shell')?.uiLocale;
    return this._memo('textsorteOptions', [locale], () =>
      TEXTSORTE_KEYS.map(k => ({ value: k, label: window.__app.t(`textsorte.${k}`) })));
  },

  async loadStruktur() {
    const bookId = window.Alpine?.store('nav')?.selectedBookId;
    if (!bookId) return;
    this.strukturLoadError = false;
    try {
      const data = await fetchJson(`/textsorte/${bookId}`);
      if (!isSelectedBook(bookId)) return;
      this.strukturBookTextsorte = data.book_textsorte || '';
      this.strukturPageMap = data.pages || {};
      const byPage = {};
      for (const c of (data.checks || [])) byPage[String(c.page_id)] = c;
      this.strukturChecks = byPage;
      this._memos = {};
    } catch {
      if (isSelectedBook(bookId)) this.strukturLoadError = true;
    }
    await this.loadStrukturBedenken(bookId);
  },

  /** Freigabe-Bedenken des Buchs. Nicht fatal: ohne sie fehlt nur die Übersicht,
   *  die Textsorten-Tabelle bleibt brauchbar. Nach dem Struktur-Lauf neu geholt,
   *  weil ein neues Urteil ein Bedenken setzen oder aufheben kann. */
  async loadStrukturBedenken(bookId = window.Alpine?.store('nav')?.selectedBookId) {
    if (!bookId) return;
    try {
      const data = await fetchJson(`/redaktion/${bookId}/bedenken`);
      if (!isSelectedBook(bookId)) return;
      this.strukturBedenken = data.pages || {};
    } catch { /* bisheriger Stand bleibt; den Buchwechsel leert der Karten-Reset */ }
  },

  /** Übersicht «vor der Freigabe offen», freigegebene zuerst. */
  strukturBedenkenRows() {
    const pages = window.__app?.$store?.nav?.pages || [];
    const badges = window.Alpine?.store('badges');
    const status = badges?.editStatus || {};
    const done = (badges?.editStatusChain || []).at(-1) || null;
    return this._memo('bedenken', [this.strukturBedenken, pages, status, done],
      () => bedenkenRows(this.strukturBedenken, pages, status, done));
  },

  /**
   * Zeilen der Tabelle: alle Seiten des Buchs mit Textsorte und letztem Befund.
   *
   * Memoisiert, weil das Template die Liste im `x-for` und in drei Kennzahlen
   * der Kopfzeile liest. `_strukturRev` gehört in die Deps: eine gesetzte
   * Textsorte mutiert `strukturPageMap` IN PLACE, die Referenz bliebe also
   * gleich und die Tabelle zeigte den alten Wert.
   */
  strukturRows() {
    const pages = window.__app?.$store?.nav?.pages || [];
    const tree = window.__app?.$store?.nav?.tree || [];
    const deps = [
      pages, tree, this.strukturPageMap, this.strukturChecks,
      this.strukturBookTextsorte, this._strukturRev, window.__app?._treeRev,
    ];
    return this._memo('rows', deps, () => {
      const chapterName = {};
      const walk = (nodes) => {
        for (const n of nodes || []) {
          if (n.type === 'chapter') { chapterName[String(n.id)] = n.name; walk(n.children); }
        }
      };
      walk(tree);
      return pages.map(p => {
        const own = this.strukturPageMap[String(p.id)] || null;
        const eff = own || this.strukturBookTextsorte || null;
        const roh = this.strukturChecks[String(p.id)] || null;
        // Der Befund gilt nur, wenn er zur JETZT eingestellten Textsorte gehoert —
        // sonst zeigt die Karte ein Urteil, das gegen einen anderen Katalog erging.
        const check = (roh && roh.textsorte === eff) ? roh : null;
        return {
          id: p.id,
          name: p.name || '',
          chapter: p.chapter_id ? (chapterName[String(p.chapter_id)] || '') : '',
          chapterId: p.chapter_id || null,
          ownTextsorte: own || '',
          textsorte: eff,
          textsorteLabel: eff ? window.__app.t(`textsorte.${eff}`) : '',
          check,
          urteil: check ? (check.gesamturteil || '') : '',
          _rank: check ? (STRUKTUR_URTEIL_RANG[check.gesamturteil] ?? 3) : 4,
        };
      });
    });
  },

  // Memo-Helper (cards/card-memo.js), gemeinsamer Speicher `this._memos`.
  ...memoMethods,

  /** Regel-Zeilen des offenen Befunds, schlechteste zuerst. */
  strukturDetailRegeln(row) {
    const regeln = row?.check?.result?.regeln || [];
    const def = textsorteDef(row?.textsorte);
    return regeln
      .map(r => ({ ...r, text: def?.regeln?.[r.nr - 1] || '' }))
      .slice()
      .sort((a, b) =>
        (STRUKTUR_STATUS_RANG[a.status] ?? 9) - (STRUKTUR_STATUS_RANG[b.status] ?? 9)
        || a.nr - b.nr);
  },

  /** Beitrag im Editor oeffnen. Geht ueber die Seiten-Liste des Roots, weil
   *  `selectPage` das Seiten-Objekt erwartet, nicht nur die ID. */
  strukturOpenPage(row) {
    const page = (window.__app?.$store?.nav?.pages || []).find(p => String(p.id) === String(row.id));
    if (page) window.__app.selectPage(page);
  },

  strukturOpenRow(row) {
    this.strukturOpenId = this.strukturOpenId === row.id ? null : row.id;
  },

  /** Textsorte einer einzelnen Seite setzen (leer = Buch-Default gilt wieder).
   *
   *  `value` kommt aus `$event.detail`: x-modelable synct `row.ownTextsorte`
   *  erst im Effect-Flush nach dem Event. No-Op-Vergleich darum gegen
   *  `strukturPageMap`, nie gegen die Zeile. */
  async setPageTextsorte(row, value) {
    const v = value || null;
    const gespeichert = this.strukturPageMap[String(row.id)] || '';
    if (gespeichert === (v || '')) return;
    try {
      await sendJson(`/textsorte/page/${row.id}`, 'PUT', { textsorte: v });
      if (v) this.strukturPageMap[String(row.id)] = v;
      else delete this.strukturPageMap[String(row.id)];
      this._strukturRev++;
      // Ein Befund gilt nur zur geltenden Textsorte — die Bedenken verschieben sich mit.
      this.loadStrukturBedenken();
    } catch {
      this.strukturError = window.__app.t('struktur.saveError');
    }
  },

  /** Vorherrschende Textsorte des Buchs (Default fuer Seiten ohne Override). */
  async setBookTextsorte(value) {
    const bookId = window.Alpine?.store('nav')?.selectedBookId;
    if (!bookId) return;
    const v = value || null;
    try {
      await sendJson(`/booksettings/${bookId}/textsorte`, 'PUT', { textsorte: v });
      this.strukturBookTextsorte = v || '';
      this._strukturRev++;
      this.loadStrukturBedenken();
    } catch {
      this.strukturError = window.__app.t('struktur.saveError');
    }
  },

  /** Ganzes Buch prüfen, mit Rückfrage vor dem kostenpflichtigen Lauf. Ohne
   *  Beitrag mit Textsorte ruft der Job die KI nicht auf, dann ohne Rückfrage. */
  async confirmRunStruktur() {
    if (this.strukturRunning) return;
    const app = window.__app;
    const n = this.strukturRows().filter(r => r.textsorte).length;
    if (n && !await app.appConfirm({
      message: app.tn('struktur.confirm', n), confirmLabel: app.t('struktur.confirmStart'),
    })) return;
    return this.runStrukturCheck();
  },

  /** Struktur-Check starten — fuer das ganze Buch oder eine einzelne Seite. */
  async runStrukturCheck(pageId = null) {
    const bookId = window.Alpine?.store('nav')?.selectedBookId;
    if (!bookId || this.strukturRunning) return;
    this.strukturRunning = true;
    this.strukturError = '';
    this.strukturProgress = 0;
    this.strukturStatus = window.__app.t('common.analysisRunning');
    try {
      const body = pageId ? { page_id: pageId } : { book_id: bookId };
      const { jobId } = await sendJson('/jobs/struktur-check', 'POST', body);
      lsSet(LS_KEY(bookId), jobId);
      this._pollStruktur(jobId);
    } catch {
      this._strukturIdle();
      this.strukturError = window.__app.t('struktur.runError');
    }
  },

  _pollStruktur(jobId) {
    const bookId = window.Alpine?.store('nav')?.selectedBookId;
    startPoll(this, {
      timerProp: '_strukturPollTimer',
      jobId,
      lsKey: LS_KEY(bookId),
      progressProp: 'strukturProgress',
      onProgress: (job) => {
        this.strukturStatus = window.__app.t(job.statusText, job.statusParams);
      },
      onDone: async (job) => {
        this._strukturIdle();
        this.strukturLastRun = {
          geprueft: job.result?.geprueft || 0,
          uebersprungen: job.result?.uebersprungen || 0,
          ohneTextsorte: job.result?.ohneTextsorte || 0,
          zuKurz: job.result?.zuKurz || 0,
        };
        await this.loadStruktur();
      },
      onNotFound: () => {
        this._strukturIdle();
        this.strukturError = window.__app.t('struktur.interrupted');
      },
      onError: (job) => {
        this._strukturIdle();
        if (isCancelledJob(job)) { this.strukturStatus = window.__app.t('job.cancelled'); return; }
        this.strukturError = jobErrorText(job);
      },
    });
  },

  /** Reconnect nach Reload (app-jobs-core.js#checkPendingJobs). */
  reconnectStruktur(job, jobId) {
    this.strukturRunning = true;
    this.strukturProgress = job?.progress || 0;
    this.strukturError = '';
    this.strukturStatus = window.__app.t(job?.statusText || 'common.analysisRunning', job?.statusParams);
    this._pollStruktur(jobId);
  },

  _strukturIdle() {
    this.strukturRunning = false;
    this.strukturProgress = 0;
    this.strukturStatus = '';
  },
};
