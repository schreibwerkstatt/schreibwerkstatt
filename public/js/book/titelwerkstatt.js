// Titel-Werkstatt: Dachzeile, Titel, Lead und Teaser eines Beitrags.
//
// Die vier sind METADATA der Seite, nicht ihre ersten Absätze — genau das ist
// der Zweck. Als Spalten sind sie adressierbar: der Blog-Sync nimmt Titel und
// Teaser direkt, der Zeichenzähler weiss, wo der Titel aufhört, und keiner der
// vier fällt der Wortschatz-Analyse als Prosa in die Hände.
//
// Die Karte schreibt nie in den Manuskript-Text. Sie schreibt nach
// `page_headline` (geltender Stand) und `page_headline_variants` (Kandidaten).
//
// Zwei Ebenen: die Tabelle zeigt alle Beiträge des Buchs mit ihrem Titelstand,
// eine aufgeklappte Zeile zeigt die vier Felder mit Kanal-Linealen und
// Varianten. Ohne die Tabelle sieht man nie, welcher Beitrag noch keinen Titel
// hat — und das ist die Frage, die eine Redaktion vor Schluss stellt.

import { fetchJson, sendJson } from '../utils/net.js';
import { startPoll, isCancelledJob } from '../cards/job-helpers.js';
import { isSelectedBook, selectedBookId } from '../cards/book-guard.js';
import {
  HEADLINE_FIELDS, HEADLINE_LONG_FIELDS, HEADLINE_CHANNELS,
  channelFit, fieldLen, fillPct, fitState, fieldLabelKey, channelLabelKey,
} from '../headline/channels.js';
import { memoMethods } from '../cards/card-memo.js';
import { afterUnsaved } from '../unsaved.js';
import { isChapterItem } from './tree/chapter-items.js';
import { jobErrorText } from '../i18n.js';


export const titelwerkstattMethods = {
  get twFields() { return HEADLINE_FIELDS; },
  get twChannels() { return HEADLINE_CHANNELS; },

  twIsLong(feld) { return HEADLINE_LONG_FIELDS.includes(feld); },
  twFieldLabel(feld) { return window.__app.t(fieldLabelKey(feld)); },
  twChannelLabel(key) { return window.__app.t(channelLabelKey(key)); },

  // ── Laden ──────────────────────────────────────────────────────────────────

  async loadTitelwerkstatt() {
    const bookId = window.Alpine?.store('nav')?.selectedBookId;
    if (!bookId) return;
    this.twLoadError = false;
    this.twLoading = true;
    try {
      const data = await fetchJson(`/headline/${bookId}`);
      if (!isSelectedBook(bookId)) return;
      this.twEnabled = !!data.enabled;
      this.twPages = data.pages || {};
      this._twRev++;
    } catch {
      if (isSelectedBook(bookId)) this.twLoadError = true;
    } finally {
      if (isSelectedBook(bookId)) this.twLoading = false;
    }
  },

  /**
   * Zeilen der Übersicht: alle Beiträge mit ihrem Titelstand.
   *
   * Memoisiert, weil das Template die Liste im `x-for` UND in der Kopfzeile
   * liest. `_twRev` gehört in die Deps: eine Titeländerung lässt die Zahl der
   * Schlüssel gleich, und ohne den Zähler zeigte die Tabelle den alten Wert.
   */
  twRows() {
    const pages = window.__app?.$store?.nav?.pages || [];
    return this._memo('rows', [pages, this.twPages, this._twRev, window.__app?._treeRev], () => pages.map(p => {
      const h = this.twPages[String(p.id)] || null;
      return {
        id: p.id,
        name: p.name || '',
        dachzeile: h?.dachzeile || '',
        titel: h?.titel || '',
        lead: h?.lead || '',
        teaser: h?.teaser || '',
        // Fuer den Kapitel-Filter: die Seite haengt an genau einem Kapitel-Knoten,
        // das selbst ein Sub-Kapitel sein kann (`nav.tree` ist flach mit
        // `parent_id`, siehe `_twChapterScope`).
        chapterId: p.chapter_id || null,
        // „Wie weit ist der Titelapparat" — die Zahl, nach der man vor Schluss
        // sortiert. Ein Beitrag ohne Titel ist nicht fertig, egal wie gut er ist.
        gesetzt: HEADLINE_FIELDS.filter(f => (h?.[f] || '').trim()).length,
      };
    }));
  },

  // Memo-Helper (cards/card-memo.js); Reset läuft über den Karten-Lifecycle.
  ...memoMethods,

  /** Wie viele Beiträge haben schon einen Titel? Kopfzeile der Karte.
   *
   *  Bewusst über ALLE Zeilen, nicht über die gefilterten: „wie weit ist das
   *  Ressort" ist eine Aussage über das Buch — sie darf sich nicht ändern, weil
   *  jemand die Liste eingeschränkt hat. Den Ausschnitt zählt der Trefferzähler
   *  in der Filter-Leiste. */
  twMitTitel() {
    return this.twRows().filter(r => r.titel).length;
  },

  // ── Filter ─────────────────────────────────────────────────────────────────

  /**
   * Kapitel-Optionen der Filter-Leiste, inklusive Sub-Kapitel.
   *
   * `nav.tree` ist FLACH (Knoten mit `parent_id` + `depth` 1–3, siehe
   * book/tree/load.js) — die Hierarchie steckt in der Reihenfolge plus `depth`,
   * und genau die macht das Einrücken im Label sichtbar. Solo-Knoten (Seiten
   * ohne Kapitel) sind keine Kapitel und gehören nicht in die Liste.
   *
   * Zugriff bewusst über `window.Alpine.store`, nicht über `this` — die
   * Combobox ist eine verschachtelte x-data, und ein Read über `this` wird im
   * `x-effect` nicht zuverlässig getrackt (DESIGN.md „Reaktivität bei
   * Datenquelle aus Karten-Scope").
   */
  twChapterOptions() {
    const tree = window.Alpine?.store('nav')?.tree || [];
    return tree
      .filter(it => isChapterItem(it))
      .map(it => ({
        value: String(it.id),
        label: '— '.repeat(Math.max(0, (it.depth || 1) - 1)) + (it.name || ''),
      }));
  },

  /**
   * Kapitel-IDs, die ein gewähltes Kapitel abdeckt: es selbst plus alle
   * Nachfahren.
   *
   * **Why:** ein Kapitel mit Sub-Kapiteln hat oft selbst keine Seiten. Ohne die
   * Nachfahren wäre die Auswahl des Ober-Kapitels leer — und damit die
   * Hierarchie im Filter wertlos.
   */
  _twChapterScope(chapterId, tree) {
    const ids = new Set([String(chapterId)]);
    let added = true;
    while (added) {
      added = false;
      for (const it of tree) {
        if (!isChapterItem(it)) continue;
        if (ids.has(String(it.parent_id)) && !ids.has(String(it.id))) {
          ids.add(String(it.id));
          added = true;
        }
      }
    }
    return ids;
  },

  /**
   * Die angezeigten Zeilen: `twRows()` durch Kapitel- und Freitext-Filter.
   *
   * Gesucht wird über die drei Spalten, die die Tabelle auch ZEIGT (Beitragsname,
   * Dachzeile, Titel). Lead und Teaser bleiben bewusst draussen: eine Zeile, die
   * wegen eines Treffers in einem eingeklappten Feld erscheint, sieht wie ein
   * Fehltreffer aus.
   */
  twFilteredRows() {
    const rows = this.twRows();
    const tree = window.Alpine?.store('nav')?.tree || [];
    const q = String(this.twFilterSuche || '').trim().toLowerCase();
    const kap = String(this.twFilterKapitel || '');
    return this._memo('filtered', [rows, tree, window.__app?._treeRev, q, kap], () => {
      const scope = kap ? this._twChapterScope(kap, tree) : null;
      return rows.filter((r) => {
        if (scope && !scope.has(String(r.chapterId))) return false;
        if (!q) return true;
        return `${r.name}\n${r.dachzeile}\n${r.titel}`.toLowerCase().includes(q);
      });
    });
  },

  /** Aufgeklappte Zeile schliessen, sobald der Filter sie ausblendet — sonst
   *  bliebe ein Entwurf unsichtbar geöffnet und käme beim Zurücksetzen des
   *  Filters unerwartet wieder hoch. */
  _twCloseHiddenRow() {
    const hidden = () => this.twOpenId != null && !this.twFilteredRows().some(r => r.id === this.twOpenId);
    if (!hidden()) return;
    if (!this._twDraftOpen().length) { this.twOpenId = null; return; }
    // Was sich nicht speichern liess, bleibt im Entwurf und kommt mit der Zeile zurück.
    return this._twSaveDraft().then((ok) => { if (ok && hidden()) this.twOpenId = null; });
  },

  /** Felder der offenen Zeile mit ungespeicherter Eingabe; `variante` = angefangene Variante. */
  _twDraftOpen() {
    const felder = HEADLINE_FIELDS.filter(f => this.twFieldDirty(this.twOpenId, f));
    const variante = Object.values(this.twNewVariant || {}).some(v => String(v || '').trim());
    return variante ? [...felder, 'variante'] : felder;
  },

  /** Ungespeicherte Felder speichern. false = es blieb etwas übrig. */
  async _twSaveDraft() {
    const id = this.twOpenId;
    for (const f of this._twDraftOpen()) await this.twSaveField(id, f);
    return !this._twDraftOpen().length;
  },

  /** Quelle für `registerUnsaved`: der Entwurf einer Zeile, die der Filter
   *  ausgeblendet hat. Mit ihrem Element sind auch die `x-unsaved` ihrer Felder weg. */
  twHiddenDraftSource() {
    return {
      ask: true,
      dirty: () => this.twOpenId != null && this._twDraftOpen().length > 0
        && !this.twFilteredRows().some(r => r.id === this.twOpenId),
      save: async () => {
        await this._twSaveDraft();
        for (const f of HEADLINE_FIELDS) await this.twAddVariant(this.twOpenId, f);
      },
      cancel: () => {
        for (const f of HEADLINE_FIELDS) this.twDiscardField(this.twOpenId, f);
        this.twNewVariant = {};
      },
      busy: () => this.twVariantBusy || Object.keys(this.twSaving).length > 0,
    };
  },

  // ── Eine Zeile öffnen ──────────────────────────────────────────────────────

  // Der Klick auf eine andere Zeile verlässt das Feld und speichert es; scheitert
  // das, fragt afterUnsaved, statt die Eingabe mit der Zeile wegzuräumen.
  twToggleRow(pageId) { return afterUnsaved(() => this._twToggleRow(pageId)); },
  async _twToggleRow(pageId) {
    if (this.twOpenId === pageId) { this.twOpenId = null; return; }
    this.twOpenId = pageId;
    // Die (verworfene) angefangene Variante gehört zur alten Zeile.
    this.twNewVariant = {};
    await this.twLoadRow(pageId);
  },

  /** Titelapparat der offenen Zeile holen; auch «Erneut versuchen». Bis er da
   *  ist, zeigt die Zeile keine Felder: leere sähen aus wie ein leerer Titel. */
  async twLoadRow(pageId) {
    this.twDraft = {};
    this.twVariants = {};
    this.twError = '';
    this.twRowFailed = false;
    // Ladeanzeige der aufgeklappten Zeile; ein schneller Wechsel auf eine
    // andere Zeile verwirft die ältere Antwort.
    this.twRowLoading = true;
    try {
      const data = await fetchJson(`/headline/page/${pageId}`);
      if (this.twOpenId !== pageId) return;
      const h = data.headline || {};
      for (const f of HEADLINE_FIELDS) this.twDraft[f] = h[f] || '';
      this.twVariants = data.varianten || {};
    } catch {
      if (this.twOpenId === pageId) this.twRowFailed = true;
    } finally {
      if (this.twOpenId === pageId) this.twRowLoading = false;
    }
  },

  /**
   * Ein Feld speichern. Gespeichert wird beim Verlassen des Feldes, nicht bei
   * jedem Tastendruck: ein Titel entsteht durch Umformulieren, und jede
   * Zwischenstufe zu persistieren hiesse, `updated_at` im Sekundentakt zu
   * bewegen — woran unter anderem die Stale-Erkennung des Redaktions-Status
   * hängt.
   */
  async twSaveField(pageId, feld) {
    if (!HEADLINE_FIELDS.includes(feld)) return;
    // Nicht geladen (Ladefehler, noch unterwegs) heisst nicht «geleert».
    if (this.twDraft[feld] === undefined) return;
    const val = String(this.twDraft[feld] ?? '');
    if (val === (this.twPages[String(pageId)]?.[feld] || '')) return;
    this.twSaving = { ...this.twSaving, [feld]: true };
    this.twError = '';
    try {
      const r = await sendJson(`/headline/page/${pageId}`, 'PUT', { [feld]: val });
      // Während des Speicherns weitergetippt: die Eingabe steht, nicht die Antwort.
      this._twApplyHeadline(pageId, r.headline, String(this.twDraft[feld] ?? '') === val ? [feld] : []);
    } catch {
      this.twError = window.__app.t('headline.saveError');
    } finally {
      const busy = { ...this.twSaving };
      delete busy[feld];
      this.twSaving = busy;
    }
  },

  // Für x-unsaved: das Feld speichert beim Verlassen, aber Browser-Zurück und
  // Neuladen verlassen es nicht.
  twFieldDirty(pageId, feld) {
    return this.twOpenId === pageId && !this.twRowLoading && this.twDraft?.[feld] !== undefined
      && String(this.twDraft[feld] ?? '') !== (this.twPages[String(pageId)]?.[feld] || '');
  },
  twDiscardField(pageId, feld) { this.twDraft[feld] = this.twPages[String(pageId)]?.[feld] || ''; },

  twVariantDirty(pageId, feld) {
    return this.twOpenId === pageId && !!String(this.twNewVariant[feld] || '').trim();
  },
  twDiscardVariant(feld) { this.twNewVariant = { ...this.twNewVariant, [feld]: '' }; },

  /** Antwort des Servers in Tabelle und Entwurf zurückspiegeln. `felder`: nur
   *  diese in den Entwurf — ein anderes Feld kann seit dem Absenden
   *  weitergetippt sein. */
  _twApplyHeadline(pageId, headline, felder = HEADLINE_FIELDS) {
    const next = { ...this.twPages };
    if (headline) next[String(pageId)] = headline; else delete next[String(pageId)];
    this.twPages = next;
    if (String(this.twOpenId) === String(pageId)) for (const f of felder) this.twDraft[f] = headline?.[f] || '';
    this._twRev++;
  },

  // ── Kanal-Lineal ───────────────────────────────────────────────────────────

  // Reine Weiterreichung an die SSoT der Limits (headline/channels.js) — das
  // Lineal steht auch am Kopf im Notebook-Editor, und zwei Rechnungen für
  // dasselbe Signal driften auseinander.

  /** Je Kanal `{ key, limit, len, fits, over }` für den aktuellen Entwurf. */
  twFit(feld) { return channelFit(feld, this.twDraft[feld]); },

  twLen(feld) { return fieldLen(this.twDraft[feld]); },

  twFillPct(feld) { return fillPct(feld, this.twDraft[feld]); },

  /** 'leer' | 'passt' | 'teilweise' | 'zulang' — passt der Entwurf in ALLE
   *  Kanäle, in einige, in keinen? */
  twFitState(feld) { return fitState(feld, this.twDraft[feld]); },

  // ── Varianten ──────────────────────────────────────────────────────────────

  twVariantsFor(feld) { return this.twVariants[feld] || []; },

  // Inzwischen eine andere Zeile offen: die Antwort gehört nicht hierher.
  _twSetVariants(pageId, varianten) {
    if (varianten && String(this.twOpenId) === String(pageId)) this.twVariants = varianten;
  },

  async twAddVariant(pageId, feld) {
    const text = String(this.twNewVariant[feld] || '').trim();
    if (!text || this.twVariantBusy) return;
    this.twVariantBusy = true;
    try {
      const r = await sendJson(`/headline/page/${pageId}/variants`, 'POST', { feld, text });
      this._twSetVariants(pageId, r.varianten);
      if (this.twOpenId === pageId) this.twNewVariant = { ...this.twNewVariant, [feld]: '' };
    } catch {
      this.twError = window.__app.t('headline.saveError');
    } finally {
      this.twVariantBusy = false;
    }
  },

  /** Variante übernehmen: wird geltender Stand, der bisherige wird als Variante
   *  gesichert (Server-Seite) — jede Übernahme bleibt umkehrbar. */
  async twPromote(variantId) {
    try {
      const r = await sendJson(`/headline/variants/${variantId}/promote`, 'POST');
      this._twSetVariants(r.page_id, r.varianten);
      this._twApplyHeadline(r.page_id, r.headline);
    } catch {
      this.twError = window.__app.t('headline.saveError');
    }
  },

  async twDeleteVariant(variantId) {
    const app = window.__app;
    const ok = await app.appConfirm({ message: app.t('headline.confirmDeleteVariant'), danger: true });
    if (!ok) return;
    try {
      const r = await sendJson(`/headline/variants/${variantId}`, 'DELETE');
      this._twSetVariants(r.page_id, r.varianten);
    } catch {
      this.twError = window.__app.t('headline.saveError');
    }
  },

  // Aktionsmenü einer Variante (action-menu.js): ⋯, Rechtsklick, Long-Press.
  // Ziel = Varianten-ID, aufgelöst über twMenuVariant() (live).
  twOpenVariantMenu(ev, v) {
    if (v) this.openActionMenu(ev, `variant:${v.id}`, v.id);
  },

  twMenuVariant() {
    const id = this.actionMenuTarget;
    if (id == null) return null;
    for (const list of Object.values(this.twVariants || {})) {
      const hit = (list || []).find(v => v.id === id);
      if (hit) return hit;
    }
    return null;
  },

  // ── KI-Vorschläge ──────────────────────────────────────────────────────────

  _twIdle() {
    this.twRunning = false;
    this.twProgress = 0;
    this.twStatus = '';
    this._twJobId = null;
    if (this._twPollTimer) { clearInterval(this._twPollTimer); this._twPollTimer = null; }
  },

  /** Laufenden Vorschlags-Job abbrechen: DELETE /jobs/:id, der Server bricht
   *  den KI-Call ab (AbortError → Status cancelled). Bereits angelegte
   *  Varianten bleiben — sie stehen erst nach dem Lauf in der Liste. */
  async twCancel() {
    const id = this._twJobId;
    if (!id) return;
    await window.__app.cancelJob(id);
    this._twIdle();
  },

  /**
   * Varianten vorschlagen lassen. Läuft immer für GENAU einen Beitrag —
   * Titelarbeit ist Einzelstückarbeit, ein Stapellauf produziert Listen, die
   * niemand durchsieht.
   */
  async twSuggest(pageId) {
    if (this.twRunning) return;
    const bookId = selectedBookId();
    this.twRunning = true;
    this.twError = '';
    this.twProgress = 0;
    this.twStatus = window.__app.t('common.analysisRunning');
    try {
      const { jobId } = await sendJson('/jobs/headline-variants', 'POST', {
        page_id: pageId, felder: this.twSuggestFields.slice(),
      });
      if (!isSelectedBook(bookId)) return;
      this._twJobId = jobId;
      this._twPoll(jobId, pageId);
    } catch {
      if (!isSelectedBook(bookId)) return;
      this._twIdle();
      this.twError = window.__app.t('headline.runError');
    }
  },

  _twPoll(jobId, pageId) {
    startPoll(this, {
      timerProp: '_twPollTimer',
      jobId,
      progressProp: 'twProgress',
      onProgress: (job) => {
        this.twStatus = window.__app.t(job.statusText, job.statusParams);
      },
      onDone: (job) => {
        this._twIdle();
        this.twLastRun = {
          angelegt: job.result?.angelegt || 0,
          verworfen: job.result?.verworfen || 0,
          zuKurz: !!job.result?.zuKurz,
        };
        // Der Job liefert die frische Variantenliste mit — kein zweiter Fetch.
        if (job.result?.varianten && this.twOpenId === pageId) {
          this.twVariants = job.result.varianten;
        }
      },
      onNotFound: () => {
        this._twIdle();
        this.twError = window.__app.t('headline.interrupted');
      },
      onError: (job) => {
        this._twIdle();
        // Abgebrochen ist kein Fehler: neutrale Statuszeile.
        if (isCancelledJob(job)) { this.twStatus = window.__app.t('job.cancelled'); return; }
        this.twError = jobErrorText(job);
      },
    });
  },

  /** Laufenden Job übernehmen (cards/card-job-runs.js): Neuladen, zurück zum Buch, anderer Tab. */
  twAttach(job) {
    const jobId = job.id;
    const pageId = parseInt(String(job.dedupId || '').replace(/^p/, ''), 10) || null;
    this.twRunning = true;
    this._twJobId = jobId;
    this.twStatus = window.__app.t('common.analysisRunning');
    this._twPoll(jobId, pageId);
  },
};
