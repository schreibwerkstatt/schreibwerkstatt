// Kontinuitätsprüfer-Methoden (werden in Alpine.data('kontinuitaetCard')
// gespreadet). Ergebnisse stammen aus der Komplettanalyse (Phase 8) und werden
// via _loadKontinuitaetHistory (GET) angezeigt; Anzeige + Filter + Resolve-Toggle.

import { fetchJson, sendJson, escHtml } from '../utils.js';
import { i18nMarkerKey } from '../i18n.js';
import { startPoll, runningJobStatus, isCancelledJob } from '../cards/job-helpers.js';
import { isSelectedBook } from '../cards/book-guard.js';
import { kontinuitaetIssueMethods } from './kontinuitaet-issue.js';
import { nameGuardMethods } from './kontinuitaet-nameguard.js';
import { kontinuitaetViewMethods } from './kontinuitaet-view.js';

export { KONTINUITAET_SEVERITIES, kontinuitaetSeverity } from './kontinuitaet-view.js';

// Server-Fehlercodes der Start-Routen → Hinweis in der Karte (Rest: generisch).
const START_ERROR_KEYS = {
  CONTINUITY_PROVIDER_UNSUPPORTED: 'kontinuitaet.error.providerUnsupported',
  FACTCHECK_NOT_ENABLED_FOR_BOOK: 'kontinuitaet.faktencheck.hint',
  FACTCHECK_CLAUDE_ONLY: 'kontinuitaet.faktencheck.claudeOnly',
  FACTCHECK_NO_TOOLS: 'kontinuitaet.faktencheck.noTools',
  FACTCHECK_NO_WEBSEARCH: 'kontinuitaet.faktencheck.noWebsearch',
  FACTCHECK_DISABLED: 'kontinuitaet.faktencheck.disabled',
  KOMPLETT_ANALYSIS_RUNNING: 'error.KOMPLETT_ANALYSIS_RUNNING',
};

// Quellen-URL der Faktencheck-Befunde ist KI-Output: nur http(s) wird ein Link.
export function kontinuitaetSafeUrl(url) {
  const u = typeof url === 'string' ? url.trim() : '';
  return /^https?:\/\//i.test(u) ? u : '';
}

export const kontinuitaetMethods = {
  // ── Prüf-Jobs starten ───────────────────────────────────────────────────────
  // Beide Knöpfe der Karte starten einen eigenen KI-Job und teilen Fortschritt,
  // Polling und Fehleranzeige:
  //  - „Nur Kontinuität prüfen" (/jobs/kontinuitaet): P8 ohne die volle
  //    Extraktions-Pipeline, auf dem vorhandenen Katalog.
  //  - Weltfakten-Faktencheck (/jobs/faktencheck): prüft extrahierte Welt-Fakten per
  //    Web-Suche; Ergebnisse (typ='faktenfehler') hängen am neuesten Check. Nur wenn
  //    instanzweit freigeschaltet (Karte zeigt den Button nur dann) UND das Buch
  //    opt-in hat.
  kontinuitaetRun() { return this._kontinuitaetStartJob('kontinuitaet', '/jobs/kontinuitaet', 'kontinuitaet.run.starting'); },
  faktencheckRun() { return this._kontinuitaetStartJob('faktencheck', '/jobs/faktencheck', 'kontinuitaet.faktencheck.starting'); },

  // `kind` ('kontinuitaet' | 'faktencheck') steuert nur die Knopf-Beschriftung:
  // „Welt-Fakten werden geprüft …" darf nicht stehen, während die Kontinuität läuft.
  async _kontinuitaetStartJob(kind, url, startingKey) {
    const root = window.__app;
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || this.kontinuitaetLoading) return;
    this.kontinuitaetLoading = true;
    this.kontinuitaetRunKind = kind;
    this.kontinuitaetProgress = 1;
    this.kontinuitaetWarnings = [];
    this.kontinuitaetStatus = runningJobStatus(root.t, startingKey);
    const clearRunState = () => this._kontinuitaetClearRun();
    const showError = (text) => this._kontinuitaetRunError(text);
    try {
      const data = await sendJson(url, 'POST', { book_id: bookId, book_name: root.selectedBookName || '' });
      // Buchwechsel während des Starts: der Reset (book:changed) hat die Karte
      // schon geleert — nichts mehr hineinschreiben, keinen Poller anhängen.
      if (!isSelectedBook(bookId)) return;
      if (!data?.jobId) { showError(this._kontinuitaetStartErrorText(data)); return; }
      this._kontinuitaetPoll(data.jobId);
    } catch (e) {
      if (!isSelectedBook(bookId)) return;
      // 401 behandelt der globale fetch-Wrapper (Session-Banner).
      if (e.status === 401) { clearRunState(); return; }
      // Abgelehnter Start: karteneigener Hinweis bzw. error.CODE, sonst generisch.
      showError(this._kontinuitaetStartErrorText(e.body));
      if (!e.body) console.error('[_kontinuitaetStartJob]', e);
    }
  },

  _kontinuitaetClearRun() {
    this.kontinuitaetLoading = false;
    this.kontinuitaetRunKind = '';
    this.kontinuitaetProgress = 0;
    this.kontinuitaetStatus = '';
  },

  _kontinuitaetRunError(text) {
    this._kontinuitaetClearRun();
    this.kontinuitaetStatus = `<span class="error-msg">${escHtml(text)}</span>`;
  },

  /** Laufenden Job übernehmen (cards/card-job-runs.js): Neuladen, zurück zum Buch, anderer Tab. */
  _kontinuitaetAttach(kind, job) {
    this.kontinuitaetLoading = true;
    this.kontinuitaetRunKind = kind;
    this.kontinuitaetProgress = job.progress || 1;
    this.kontinuitaetWarnings = [];
    this.kontinuitaetStatus = runningJobStatus(window.__app.t, job.statusText || 'common.analysisRunning',
      0, 0, 0, job.progress, 0, job.statusParams);
    this._kontinuitaetPoll(job.id);
  },

  _kontinuitaetPoll(jobId) {
    const root = window.__app;
    const clearRunState = () => this._kontinuitaetClearRun();
    const showError = (text) => this._kontinuitaetRunError(text);
    startPoll(this, {
      jobId,
      timerProp: '_kontinuitaetPollTimer',
      progressProp: 'kontinuitaetProgress',
      onProgress: (job) => {
        this.kontinuitaetStatus = runningJobStatus(
          root.t, job.statusText, job.tokensIn, job.tokensOut,
          Alpine.store('config').claudeMaxTokens, job.progress, job.tokensPerSec, job.statusParams);
      },
      onDone: async (job) => {
        clearRunState();
        // Teil-Degradierungen (job.warn.*) des Laufs — gleiche Form wie
        // komplett-analyse (`result.warnings: [{ key, params? }]`).
        this.kontinuitaetWarnings = Array.isArray(job?.result?.warnings) ? job.result.warnings : [];
        await this._loadKontinuitaetHistory();
      },
      onError: async (job) => {
        // Abbruch ist kein Fehlschlag: neutrale Statuszeile statt Fehlertext.
        if (isCancelledJob(job)) { clearRunState(); this.kontinuitaetStatus = escHtml(this._kontinuitaetJobErrorText(job)); return; }
        showError(this._kontinuitaetJobErrorText(job));
      },
      onNotFound: () => { clearRunState(); },
    });
  },

  // Fehlertext einer abgelehnten Start-Antwort: karteneigener Hinweis, sonst die
  // übersetzte `error.CODE`-Meldung, sonst generisch.
  _kontinuitaetStartErrorText(data) {
    const t = (k, p) => window.__app.t(k, p);
    const code = data?.error_code;
    if (code && START_ERROR_KEYS[code]) return t(START_ERROR_KEYS[code], data.params || {});
    if (code) {
      const key = 'error.' + code;
      const msg = t(key, data.params || {});
      if (msg !== key) return msg;
    }
    return t('kontinuitaet.error.startFailed');
  },

  // Terminaler Fehlstatus des Jobs: Abbruch ist kein Fehlschlag; ein konkreter
  // Fehler-Key (failJob mit i18nError) wird angehängt, Rohtext nicht.
  _kontinuitaetJobErrorText(job) {
    const t = (k, p) => window.__app.t(k, p);
    if (job?.status === 'cancelled') return t('kontinuitaet.run.cancelled');
    const err = job?.error;
    if (typeof err === 'string' && err && err !== 'job.cancelled') {
      const detail = t(err, job.errorParams || {});
      if (detail !== err) return t('kontinuitaet.error.jobFailedDetail', { detail });
    }
    return t('kontinuitaet.error.jobFailed');
  },

  async _loadKontinuitaetHistory() {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId) return;
    try {
      const data = await fetchJson('/jobs/kontinuitaet/' + bookId);
      if (!isSelectedBook(bookId)) return;
      this._memos = {};
      this.kontinuitaetLoadError = false;
      this.kontinuitaetResult = data;
      // Dasselbe Objekt für Knopf und Leiste am Notebook-Editor: «erledigt» hier
      // zählt dort sofort.
      Alpine.store('kontinuitaet')?.accept(bookId, data);
      // Der Fokus «Nicht mehr gemeldet» ist nur sichtbar, solange es solche Befunde
      // gibt — sonst stünde der Filter auf einer leeren, unsichtbaren Liste.
      const filters = Alpine.store('catalogUi').kontinuitaetFilters;
      if (filters.fokus === 'missing' && !(data?.issues || []).some(i => i.missing_since && !i.resolved && !i.dismissed)) filters.fokus = '';
    } catch (e) {
      if (!isSelectedBook(bookId)) return;
      // Nur ohne angezeigtes Ergebnis zum Fehlerzustand: ein fehlgeschlagener
      // Refresh soll die vorhandene Liste nicht wegwerfen.
      if (!this.kontinuitaetResult) this.kontinuitaetLoadError = true;
      console.error('[_loadKontinuitaetHistory]', e);
    }
  },

  // Zusammenfassung des Checks; der Faktencheck persistiert sie als
  // `__i18n:key__`-Marker → in der Locale des Betrachters auflösen.
  kontinuitaetSummaryText() {
    const s = this.kontinuitaetResult?.summary || '';
    const key = i18nMarkerKey(s);
    return key ? window.__app.t(key) : s;
  },

  kontinuitaetSafeUrl(url) { return kontinuitaetSafeUrl(url); },
  // Zeile auf-/zuklappen (Klick + Enter/Space).
  kontinuitaetToggleIssue(issue, i) {
    const key = this.kontinuitaetIssueKey(issue, i);
    this.selectedKontinuitaetIssueKey = this.selectedKontinuitaetIssueKey === key ? null : key;
  },

  // Suchtext = was Zeile + Detail zeigen (Typ, Text, Empfehlung, Figuren, Stellen, Quelle).
  _kontinuitaetSearchText(i) {
    return [this.kontinuitaetTypLabel(i.typ), i.beschreibung, i.empfehlung, ...(i.figuren || []),
      i.stelle_a, i.stelle_b, i.quelle].filter(Boolean).join('\n').toLowerCase();
  },

  // Selektions-/Render-Key: bevorzugt die DB-Issue-ID (stabil bis zum nächsten
  // Komplettanalyse-Lauf), Fallback auf Komposit für Alt-Antworten ohne ID.
  kontinuitaetIssueKey(issue, i) {
    if (issue?.id != null) return 'id:' + issue.id;
    return (issue.typ || '') + '|' + (issue.stelle_a || '') + '|' + (issue.stelle_b || '') + '|' + i;
  },

  // Anzahl offener Befunde (nicht erledigt, nicht „kein Fehler") im aktuellen Check.
  kontinuitaetOpenCount() {
    return (this.kontinuitaetResult?.issues || []).filter(i => !i.resolved && !i.dismissed).length;
  },

  // Grund eines Verwurfs als Satz (i18n), Rohwert als Fallback.
  kontinuitaetDiscardReasonText(issue) {
    const key = 'kontinuitaet.discard.reason.' + (issue?.discard_reason || '');
    const t = window.__app.t(key);
    return t === key ? (issue?.discard_reason || '') : t;
  },

  // „Doch ein Fehler": Verwurf aufheben → der Befund ist wieder offen (Server setzt
  // dismissed=0 und löscht den Verwurfsgrund). Danach neu laden, weil der Befund von
  // `discarded` nach `issues` wandert.
  async kontinuitaetRestoreDiscarded(issue) {
    if (!issue || issue.id == null || !issue.discarded) return;
    const bookId = Alpine.store('nav').selectedBookId;
    try {
      await fetchJson('/jobs/kontinuitaet/issue/' + issue.id + '/dismissed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dismissed: false }),
      });
      if (!isSelectedBook(bookId)) return;
      await this._loadKontinuitaetHistory();
    } catch (e) {
      this._kontinuitaetTriageFailed();
      console.error('[kontinuitaetRestoreDiscarded]', e);
    }
  },

  kontinuitaetKapitelOptionen() {
    const root = window.__app;
    const issues = this.kontinuitaetAllIssues();
    const chapters = this._kontinuitaetChapters();
    return this._memo('kapOpt', [this.kontinuitaetResult, chapters, Alpine.store('nav').pages, root._chapterLabelMap, root._chapterIdOrderMap], () => {
      const chapterOf = this._kontinuitaetChapterResolver(chapters);
      return root._kapitelOptionen(issues.flatMap(issue => [...chapterOf(issue)])
        .map(key => chapters.byId.get(Number(key))?.id ?? key));
    });
  },

  // Kapitel-IDs (als String) eines Befunds, geteilt von Filter und Filter-Auswahl.
  // Die verankerten Abschnitte (page_a_id/page_b_id) sind massgeblich: ihr Kapitel
  // stammt aus dem Baum, nicht aus dem KI-Text. Das `kapitel`-Feld des Modells
  // fehlt oft und kann einen gleichnamigen Abschnitt für ein Kapitel halten; die
  // Stelle beginnt meist mit dem Abschnitts-, nicht dem Kapitelnamen. Ist eine
  // vorhandene Stelle unverankert, kommen chapter_ids hinzu, ersatzweise ein
  // EINDEUTIGER Kapitelname aus `kapitel` oder vor dem Doppelpunkt der Stelle (ein
  // Name, den zwei Kapitel tragen, löst nicht auf).
  _kontinuitaetChapterResolver(chapters) {
    const pageChapter = new Map();
    for (const p of Alpine.store('nav').pages || []) if (p.chapter_id != null) pageChapter.set(p.id, p.chapter_id);
    const nameIds = new Map();
    for (const c of chapters.list) if (!c.solo) nameIds.set(c.name, nameIds.has(c.name) ? null : c.id);
    const idOfName = (n) => (n ? nameIds.get(String(n).trim()) ?? null : null);
    const fromStelle = (s) => {
      if (!s) return null;
      const ci = s.indexOf(':');
      return idOfName(ci > 0 ? s.substring(0, ci) : s);
    };
    return (issue) => {
      const ids = new Set();
      let allAnchored = true;
      for (const [st, pid] of [[issue.stelle_a, issue.page_a_id], [issue.stelle_b, issue.page_b_id]]) {
        const cid = pid != null ? pageChapter.get(pid) : null;
        if (cid != null && chapters.byId.has(cid)) ids.add(String(cid));
        else if (st) allAnchored = false;
      }
      if (ids.size && allAnchored) return ids;
      const anchored = ids.size;
      for (const id of issue.chapter_ids || []) if (chapters.byId.has(id)) ids.add(String(id));
      if (ids.size > anchored) return ids;
      for (const k of issue.kapitel || []) { const id = idOfName(k); if (id != null) ids.add(String(id)); }
      for (const st of [issue.stelle_a, issue.stelle_b]) { const id = fromStelle(st); if (id != null) ids.add(String(id)); }
      return ids;
    };
  },

  // «Als Pendenz festhalten» (book/idee-capture.js): Idee an Stelle A — am
  // Abschnitt, wenn er sicher aufgelöst ist, sonst an dessen Kapitel bzw. am
  // referenzierten Kapitel; ohne Treffer am Buch. Text: Beschreibung, beide
  // Stellen, Empfehlung. Schlüssel = Issue-ID (stabil bis zum nächsten Lauf).
  kontinuitaetIdeeSpec(issue) {
    const hit = issue?.stelle_a ? this._kontinuitaetResolveStelleDetail(issue.stelle_a, issue, 'a') : null;
    let pageId = null, chapterId = null;
    if (hit) {
      const ch = this._kontinuitaetChapters().list.find(c => (c.pages || []).includes(hit.page));
      if (hit.chapterRef || hit.approx) chapterId = ch?.id ?? null;
      else pageId = hit.page.id;
    }
    const stellen = issue?.stelle_b ? `${issue.stelle_a || ''} ↔ ${issue.stelle_b}` : '';
    return {
      kind: 'continuity',
      ref: issue?.id != null ? `issue:${issue.id}` : null,
      text: [issue?.beschreibung, stellen, issue?.empfehlung].filter(Boolean).join('\n'),
      pageId, chapterId,
    };
  },

  // Namens-/Konsistenz-Waechter (eigenes Modul, gleiche Karte).
  ...nameGuardMethods,
  // Stellen, Typ, Schwere, Triage (geteilt mit der Leiste am Notebook-Editor).
  ...kontinuitaetIssueMethods,
  ...kontinuitaetViewMethods,
};
