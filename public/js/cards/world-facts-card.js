// Alpine.data('worldFactsCard') — Welt-Fakten/Weltregeln-Karte.
//
// Selbstständige Karte: hält eigenen State + fetcht /world-facts/:bookId. Daten
// stammen aus der Komplettanalyse; der Autor kann Fakten anlegen, ändern und
// löschen (POST/PATCH/DELETE /world-facts/:bookId). Angelegte/geänderte Fakten
// sind «gepflegt» (manually_edited) — die nächste Analyse lässt sie stehen; gelöschte
// oder umformulierte Analyse-Aussagen bleiben verworfen (Liste «ausgeblendet»,
// wiederherstellbar). Je prüfbarem Fakt zeigt die Karte das Faktencheck-Urteil samt
// Beleg und startet auf Wunsch eine Einzelprüfung (POST /jobs/faktencheck mit fact_id).
// Gruppierung nach Kategorie; Filter über Suche, Kapitel und Kategorie.
import { setupCardLifecycle } from './card-lifecycle.js';
import { fetchJson, sendJson } from '../utils.js';
import { tFetchError } from '../i18n.js';
import { sameData } from '../utils/same-data.js';
import { memoMethods } from './card-memo.js';
import { activeFilterId, hasId } from '../chapter-filter.js';
import { startPoll, isCancelledJob } from './job-helpers.js';
import { isSelectedBook, loadToken } from './book-guard.js';
import { listWindowState, listWindowMethods } from '../list-window.js';
import { actionMenuState, actionMenuMethods } from '../action-menu.js';
import { isRowBodyClick } from '../row-click.js';

// Harte Kategorie-Gruppierung — SSoT für Reihenfolge + Icon je Key. Spiegelt die
// Whitelist FAKT_KATEGORIE_WL (db/schema.js) und das Prompt-Enum
// (prompts/komplett/schema-strings.js#FAKTEN_SCHEMA). Labels via i18n
// weltfakten.kategorie.<key>. Unbekannte/leere Werte → 'sonstiges'.
export const KAT_ORDER = [
  'figur', 'ort', 'objekt', 'organisation', 'technik', 'regel',
  'kultur', 'historie', 'zeit', 'soziolekt', 'ereignis', 'sonstiges',
];
const KAT_ICON = {
  figur:        'user',
  ort:          'map-pin',
  objekt:       'package',
  organisation: 'landmark',
  technik:      'cpu',
  regel:        'scale',
  kultur:       'book-open',
  historie:     'scroll',
  zeit:         'calendar',
  soziolekt:    'quote',
  ereignis:     'zap',
  sonstiges:    'more-horizontal',
};
// Filterleiste pro Buch im localStorage (siehe public/js/filter-persist.js).
// `defaults` ist zugleich die SSoT der Feldliste — `wfFilters` gehört damit dem
// Persistenz-Layer und wird in `resetState` nicht mehr mitgesetzt.
const WF_FILTER_SCOPES = [
  { scope: 'wfFilters', key: 'wfFilters', defaults: { suche: '', kategorie: '', kapitelId: '', widerlegt: false } },
];

// Ablehnungs-Codes der Start-Route → vorhandene Hinweistexte der Faktencheck-Sektion.
const FC_START_ERROR_KEYS = {
  FACTCHECK_NOT_ENABLED_FOR_BOOK: 'weltfakten.factcheck.notEnabled',
  FACTCHECK_CLAUDE_ONLY: 'kontinuitaet.faktencheck.claudeOnly',
  FACTCHECK_NO_TOOLS: 'kontinuitaet.faktencheck.noTools',
  FACTCHECK_NO_WEBSEARCH: 'kontinuitaet.faktencheck.noWebsearch',
  FACTCHECK_DISABLED: 'kontinuitaet.faktencheck.disabled',
};

const _emptyEdit = () => ({ mode: null, id: null, draft: { kategorie: 'sonstiges', subjekt: '', fakt: '', chapter_ids: [] }, busy: false, error: '', rescued: false, orig: null });

const faktDraft = (f) => ({
  kategorie: _normKat(f.kategorie), subjekt: f.subjekt || '', fakt: f.fakt || '',
  chapter_ids: (f.chapter_refs || []).filter(r => r.manual).map(r => r.chapter_id),
});

const _katRank = new Map(KAT_ORDER.map((k, i) => [k, i]));
// Pure: Fakten zum selben Subjekt beisammen, Subjekte in der Reihenfolge ihres
// ersten Fakts, Fakten ohne Subjekt am Schluss. Der Lauf «Nur Änderungen» hängt neue
// Fakten hinten an — ohne diese Folge stünden sie weit weg von ihren Nachbarn.
export function nachSubjekt(fakten) {
  const gruppen = new Map(), ohne = [];
  for (const f of fakten) {
    const s = (f.subjekt || '').trim().toLowerCase();
    if (!s) { ohne.push(f); continue; }
    if (!gruppen.has(s)) gruppen.set(s, []);
    gruppen.get(s).push(f);
  }
  return [...gruppen.values(), ohne].flat();
}

// Pure: IDs der Fakten, deren Vorgänger dasselbe Subjekt hat (Liste aus nachSubjekt).
// Diese Zeilen nennen das Subjekt nicht noch einmal.
export function subjektFolgen(fakten) {
  const out = new Set();
  let vor = '';
  for (const f of fakten) {
    const s = (f.subjekt || '').trim().toLowerCase();
    if (s && s === vor) out.add(f.id);
    vor = s;
  }
  return out;
}

// Pure: Kapitel-Verweise der Zeile. Ein belegter Abschnitt trägt sein Kapitel schon im
// Tooltip; daneben steht nur, was der Autor selbst als Kapitel gesetzt hat.
export function faktKapitelRefs(f) {
  const refs = f.chapter_refs || [];
  return f.page_ids?.length ? refs.filter(r => r.manual) : refs;
}

function _normKat(k) {
  return _katRank.has(k) ? k : 'sonstiges';
}

// Zeilen je Kategorie, bevor «Weitere anzeigen» nachlädt — klein genug, dass die
// aufgeklappten Gruppen eines grossen Buchs nicht Hunderte Zeilen auf einmal bauen.
const WF_GROUP_STEP = 40;
// Fenster über die Gruppen hinweg (Schlüssel in listWindowSizes, keine Kategorie).
const WF_GROUPS_KEY = '*';

/** Stilles Neuladen (Tab-Rückkehr): bringt die Antwort nichts, was die Karte anders
 *  zeigen würde? Vergleicht jedes angezeigte Feld — Fakten, Stand, Scan, Faktencheck-
 *  Opt-in und die Liste «ausgeblendet». Pure, getestet. */
export function wfSameResponse(data, st) {
  return sameData(data?.fakten || [], st.fakten)
    && (data?.updated_at || null) === st.wfUpdatedAt
    && !!data?.scanned === st.wfScanned
    && !!data?.factcheck?.bookOptIn === st.wfFactcheck.bookOptIn
    && sameData(Array.isArray(data?.ausgeblendet) ? data.ausgeblendet : [], st.wfAusgeblendet || []);
}

export function registerWorldFactsCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('worldFactsCard', () => ({
    fakten: [],
    wfUpdatedAt: null,
    // Lief die Komplettanalyse schon? Trennt „nie analysiert" von „analysiert,
    // nichts gefunden" — sonst fordert der Leer-Zustand einen Lauf, der lief.
    wfScanned: false,
    wfFilters: { suche: '', kategorie: '', kapitelId: '', widerlegt: false },
    wfOpenGroups: {},
    // Faktencheck-Sektion: Buch-Opt-in (vom Server) + Laufzustand + Ergebnis des letzten Laufs.
    wfFactcheck: { bookOptIn: false, kategorien: [] },
    // Verworfene Analyse-Aussagen (gelöscht/ersetzt), wiederherstellbar.
    wfAusgeblendet: [],
    wfLoadError: '',
    // world_facts.id der laufenden Einzelprüfung (null = Gesamtlauf oder keiner).
    wfFcFactId: null,
    wfFcRunning: false,
    wfFcProgress: 0,
    wfFcStatusKey: '',
    wfFcStatusParams: null,
    wfFcResult: null,
    wfFcError: '',
    _wfFcPollTimer: null,
    // Pflegeformular: mode null | 'new' | 'edit' (id = world_facts.id).
    wfEdit: _emptyEdit(),
    // Aufgeklappter Fakt (world_facts.id): Detail mit Prüfung + Aktionen.
    wfOpenId: null,
    // Gruppen rendern schrittweise (list-window.js), ein Fenster je Kategorie.
    ...listWindowState(WF_GROUP_STEP),
    // Aktionsmenü je Fakt (action-menu.js); Ziel = world_facts.id.
    ...actionMenuState(),
    _lifecycle: null,
    // Lade-Token (book-guard.js#loadToken) für loadWorldFacts.
    _wfLoadSeq: 0,
    // _memos: nicht-reaktiver Memo-Cache (lazy via _memo, Reset in loadWorldFacts) —
    // bewusst nicht im reaktiven Initial-State, analog book-overview/load.js.

    init() {
      this._lifecycle = setupCardLifecycle(this, {
        name: 'weltfakten',
        showFlag: 'showWorldFactsCard',
        timerKeys: ['_wfFcPollTimer'],
        resetState: {
          fakten: [], wfUpdatedAt: null, wfScanned: false, wfOpenGroups: {},
          wfFactcheck: { bookOptIn: false, kategorien: [] }, wfAusgeblendet: [], wfLoadError: '', wfFcFactId: null,
          wfFcRunning: false, wfFcProgress: 0,
          wfFcStatusKey: '', wfFcStatusParams: null, wfFcResult: null, wfFcError: '',
          wfEdit: _emptyEdit(), wfOpenId: null, ...listWindowState(WF_GROUP_STEP),
        },
        filterScopes: WF_FILTER_SCOPES,
        load: () => this.loadWorldFacts(),
        wake: () => this.loadWorldFacts({ silent: true }),
      });
    },

    destroy() {
      this.closeActionMenu();
      this._lifecycle?.destroy();
    },

    // Im Pflegeformular bleibt der native Rechtsklick (Textfeld), kein Menü.
    wfOpenMenu(ev, f) {
      if (this.wfEdit.mode === 'edit' && this.wfEdit.id === f.id) return;
      this.openActionMenu(ev, 'fakt:' + f.id, f.id);
    },
    // Zeile (DESIGN.md «Listen-Anriss»): Chevron und übriger Zeilenkörper klappen
    // das Detail auf/zu, die Aussage (Titel-Knopf) öffnet das Bearbeiten. Eine
    // Zeile im Bearbeiten klappt nicht zu; ein offenes Formular eines anderen
    // Fakts wird vorher gespeichert, nie still verworfen.
    async wfToggleOpen(f) {
      if (this.wfEdit.mode === 'edit' && this.wfEdit.id === f.id) return;
      if (!await this._wfCommitOther(f)) return;
      this.wfOpenId = this.wfOpenId === f.id ? null : f.id;
    },
    wfRowBodyClick(f, ev) {
      if (isRowBodyClick(ev)) this.wfToggleOpen(f);
    },
    async wfOpenEdit(f) {
      if (this.wfEdit.mode === 'new') return;
      if (this.wfEdit.mode === 'edit' && this.wfEdit.id === f.id) return;
      if (!await this._wfCommitOther(f)) return;
      this.wfStartEdit(f);
    },
    // false = Speichern gescheitert, das offene Formular bleibt stehen.
    async _wfCommitOther(f) {
      if (this.wfEdit.mode !== 'edit' || this.wfEdit.id === f.id) return true;
      const openId = this.wfEdit.id;
      await this.wfCommitEdit();
      return !(this.wfEdit.mode === 'edit' && this.wfEdit.id === openId);
    },
    // Klick daneben (Inline-Edit, public/CLAUDE.md «Edit-Formulare») — nur beim
    // Bearbeiten, nicht bei der Neuanlage: kein Request läuft, leere Aussage
    // verwirft.
    async wfCommitEdit() {
      const e = this.wfEdit;
      if (e.mode !== 'edit' || e.busy) return;
      if (!e.draft.fakt.trim()) { this.wfCancelEdit(); return; }
      await this.wfSaveEdit();
    },
    wfMenuFakt() {
      return this.fakten.find(f => f.id === this.actionMenuTarget) || null;
    },

    /** `silent`: Tab-Rueckkehr — gleiche Daten aendern nichts; neue behalten
     *  den Auf-/Zuklappzustand der bekannten Gruppen (neue Gruppen offen). */
    async loadWorldFacts({ silent = false } = {}) {
      const bookId = Alpine.store('nav').selectedBookId;
      if (!bookId) return;
      const isCurrent = loadToken(this, '_wfLoadSeq', bookId);
      try {
        const data = await fetchJson('/world-facts/' + bookId);
        if (!isCurrent()) return;
        this.wfLoadError = '';
        if (silent && wfSameResponse(data, this)) return;
        const prevOpen = silent ? this.wfOpenGroups : {};
        this.fakten = data?.fakten || [];
        this.wfUpdatedAt = data?.updated_at || null;
        this.wfScanned = !!data?.scanned;
        this.wfFactcheck = {
          bookOptIn: !!data?.factcheck?.bookOptIn,
          kategorien: Array.isArray(data?.factcheck?.kategorien) ? data.factcheck.kategorien : [],
        };
        this.wfAusgeblendet = Array.isArray(data?.ausgeblendet) ? data.ausgeblendet : [];
        this._memos = {};
        this._wfSettleGoneEdit();
        // Glossar startet aufgeklappt — reine Nachschlage-Ansicht, alle Gruppen offen.
        const open = {};
        for (const k of this.wfKategorieListe) open[k] = prevOpen[k] ?? true;
        this.wfOpenGroups = open;
      } catch (e) {
        console.error('[loadWorldFacts]', e);
        if (isCurrent() && !silent) this.wfLoadError = tFetchError(e);
      }
    },

    // Der Fakt im offenen Formular ist weg (Analyse, zweiter Tab): Unverändertes
    // schliesst, Getipptes bleibt als neuer Fakt stehen. `rescued` hält ihn ungespeichert
    // (x-unsaved nähme den Entwurf sonst als Ausgangsstand des neuen Formulars).
    _wfSettleGoneEdit() {
      const e = this.wfEdit;
      if (e.mode !== 'edit' || e.busy || this.fakten.some(f => f.id === e.id)) return;
      const same = sameData(e.orig, e.draft);
      this.wfEdit = same ? _emptyEdit()
        : { ...e, mode: 'new', id: null, rescued: true, error: window.__app.t('weltfakten.edit.gone') };
    },

    // Memo-Helper (cards/card-memo.js); Reset bei Reload.
    ...memoMethods,
    ...listWindowMethods,
    ...actionMenuMethods,

    // Einmal pro fakten-Satz: Counts je Kategorie + vorhandene Kategorien (kanonisch sortiert).
    get _wfIndex() {
      return this._memo('index', [this.fakten], () => {
        const counts = {};
        for (const f of this.fakten) {
          const k = _normKat(f.kategorie);
          counts[k] = (counts[k] || 0) + 1;
        }
        return { counts, present: KAT_ORDER.filter(k => counts[k]) };
      });
    },

    // Vorhandene Kategorien in kanonischer Reihenfolge (KAT_ORDER), nicht alphabetisch.
    get wfKategorieListe() {
      return this._wfIndex.present;
    },

    // Filter-Optionen: vorhandene Kategorien mit Anzahl.
    get wfKategorieOptionen() {
      return this._memo('katOpt', [this.fakten, Alpine.store('shell').uiLocale],
        () => this.wfKategorieListe.map(k => ({ value: k, label: `${this.wfKatLabel(k)} (${this.wfKatCount(k)})` })));
    },

    wfKapitelRefs: faktKapitelRefs,

    // i18n-Label + Lucide-Icon je Kategorie-Key (für Gruppen-Köpfe).
    // Geschützte Felder als lesbare Liste fürs Abzeichen («Aussage, Subjekt»).
    wfManualLabel(f) {
      return (f.manual_fields || []).map(k => window.__app.t('weltfakten.edit.' + k)).join(', ');
    },

    wfKatLabel(key) {
      return window.__app.t('weltfakten.kategorie.' + _normKat(key));
    },
    wfKatIcon(key) {
      return KAT_ICON[_normKat(key)] || KAT_ICON.sonstiges;
    },
    wfKatCount(key) {
      return this._wfIndex.counts[_normKat(key)] || 0;
    },

    // Gruppen klappen über collapsible() (Zustand in wfOpenGroups, x-modelable).
    // Zwangsoffen bei aktiver Suche/Kapitel-/Widerlegt-Filter (Treffer müssen
    // sichtbar sein) und bei gewählter Kategorie (Gruppen-Kopf ist dort aus).
    wfGroupForced() {
      return !!(this.wfFilters.kategorie || this._wfKapitelFilter() || this.wfFilters.widerlegt || this.wfFilters.suche.trim());
    },

    // Kapitel der Fakten als Filter-Optionen (ID + Label, Buchreihenfolge).
    get wfKapitelOptionen() {
      const root = window.__app;
      return this._memo('kapOpt', [this.fakten, root._chapterLabelMap, root._chapterIdOrderMap],
        () => root._kapitelOptionen(this.fakten.flatMap(f => f.chapter_ids || [])));
    },
    // Wirksamer Kapitel-Filter (nur ein angebotener Wert, chapter-filter.js#activeFilterId).
    _wfKapitelFilter() {
      return activeFilterId(this.wfFilters.kapitelId, this.wfKapitelOptionen);
    },

    // Als real widerlegt belegte Fakten (Faktencheck mit Quelle, nicht vom Autor verworfen).
    get wfRefutedCount() {
      return this._memo('refuted', [this.fakten], () => this.fakten.filter(f => f.widerlegt).length);
    },

    get wfFiltered() {
      const { suche, kategorie, widerlegt } = this.wfFilters;
      const kapitelId = this._wfKapitelFilter();
      const locale = Alpine.store('shell').uiLocale;
      return this._memo('filtered', [this.fakten, suche, kategorie, kapitelId, widerlegt, locale], () => {
        const q = suche.trim().toLowerCase();
        return this.fakten.filter(f => {
          if (widerlegt && !f.widerlegt) return false;
          if (kategorie && _normKat(f.kategorie) !== kategorie) return false;
          if (kapitelId && !hasId(f.chapter_ids, kapitelId)) return false;
          if (!q) return true;
          return (f.fakt || '').toLowerCase().includes(q)
            || (f.subjekt || '').toLowerCase().includes(q)
            || (f.seite || '').toLowerCase().includes(q)
            || (f.kapitel || []).some(k => k.toLowerCase().includes(q))
            || this.wfKatLabel(f.kategorie).toLowerCase().includes(q);
        });
      });
    },

    // Kann dieser Fakt einzeln (neu) geprüft werden? Instanz-Freigabe, Buch-Opt-in und
    // eine der prüfbaren Kategorien (Server-SSoT lib/factcheck-gate.js#factCheckCategories).
    wfCanRecheck(f) {
      return !!Alpine.store('config').factcheckEnabled && this.wfFactcheck.bookOptIn
        && this.wfFactcheck.kategorien.includes(_normKat(f.kategorie));
    },

    // Faktencheck aus der Karte starten (dieselbe Route wie in der Kontinuitäts-Karte;
    // Befunde landen dort als typ='faktenfehler', hier als Markierung am Fakt).
    // Mit `factId` nur dieser Fakt — auch wenn er schon ein Urteil trägt.
    async wfFactcheckRun(factId = null) {
      const bookId = Alpine.store('nav').selectedBookId;
      if (!bookId || this.wfFcRunning) return;
      this.wfFcRunning = true;
      this.wfFcFactId = factId;
      this.wfFcProgress = 1;
      this.wfFcError = '';
      this.wfFcResult = null;
      this.wfFcStatusKey = 'weltfakten.factcheck.starting';
      this.wfFcStatusParams = null;
      try {
        const resp = await fetch('/jobs/faktencheck', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            book_id: bookId, book_name: window.__app.selectedBookName || '',
            ...(factId != null ? { fact_id: factId } : {}),
          }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!isSelectedBook(bookId)) return;
        if (!resp.ok || !data.jobId) {
          // 401 behandelt der globale fetch-Wrapper (Session-Banner).
          this._wfFcStop(resp.status === 401 ? '' : this._wfFcErrorText(data?.error_code, data?.params));
          return;
        }
        startPoll(this, {
          jobId: data.jobId,
          timerProp: '_wfFcPollTimer',
          progressProp: 'wfFcProgress',
          onProgress: (job) => {
            this.wfFcStatusKey = job.statusText || 'weltfakten.factcheck.starting';
            this.wfFcStatusParams = job.statusParams || null;
          },
          onDone: async (job) => {
            this._wfFcStop('');
            const r = job?.result || {};
            // Einzelprüfung: das Urteil steht nach dem Neuladen am Fakt selbst.
            if (r.factId != null) { await this.loadWorldFacts(); return; }
            this.wfFcResult = {
              checked: r.checked || 0, count: r.count || 0, remaining: r.remaining || 0,
              warnings: Array.isArray(r.warnings) ? r.warnings : [],
            };
            await this.loadWorldFacts();
          },
          onError: (job) => {
            if (isCancelledJob(job)) { this._wfFcStop(''); this.wfFcStatusKey = 'job.cancelled'; return; }
            this._wfFcStop(this._wfFcErrorText(job?.error, job?.errorParams, true));
          },
          onNotFound: () => this._wfFcStop(''),
        });
      } catch (e) {
        if (!isSelectedBook(bookId)) return;
        this._wfFcStop(window.__app.t('weltfakten.factcheck.failed'));
        console.error('[wfFactcheckRun]', e);
      }
    },

    _wfFcStop(errorText) {
      this.wfFcRunning = false;
      this.wfFcFactId = null;
      this.wfFcProgress = 0;
      this.wfFcStatusKey = '';
      this.wfFcStatusParams = null;
      this.wfFcError = errorText || '';
    },

    // Fehlercode der Start-Antwort (`error.CODE`) bzw. Fehler-Key des Jobs → Text; sonst generisch.
    _wfFcErrorText(code, params, isKey = false) {
      const t = (k, p) => window.__app.t(k, p || {});
      const key = code ? (isKey ? code : (FC_START_ERROR_KEYS[code] || 'error.' + code)) : '';
      const msg = key ? t(key, params) : key;
      return key && msg !== key ? msg : t('weltfakten.factcheck.failed');
    },

    // ── Pflege ──────────────────────────────────────────────────────────────
    wfKatOptions() {
      return KAT_ORDER.map(k => ({ value: k, label: this.wfKatLabel(k) }));
    },

    wfStartCreate() {
      this.wfEdit = { ..._emptyEdit(), mode: 'new' };
    },

    wfStartEdit(f) {
      // Das Formular lebt im Detail — Bearbeiten aus dem Menü klappt den Fakt auf.
      this.wfOpenId = f.id;
      this.wfEdit = {
        ..._emptyEdit(), mode: 'edit', id: f.id,
        draft: faktDraft(f), orig: faktDraft(f),
      };
    },

    // Alle Kapitel des Buchs als Auswahl für den Kapitel-Bezug des Autors (Buchreihenfolge).
    get wfKapitelAuswahl() {
      const root = window.__app;
      return this._memo('kapAll', [root._chapterLabelMap, root._chapterIdOrderMap],
        () => root._kapitelOptionen([...(root._chapterIdOrderMap?.keys() || [])]));
    },

    wfCancelEdit() {
      this.wfEdit = _emptyEdit();
    },

    async wfSaveEdit() {
      const bookId = Alpine.store('nav').selectedBookId;
      const e = this.wfEdit;
      if (!bookId || !e.mode || e.busy || !e.draft.fakt.trim()) return;
      // Nur Geändertes senden: ein unberührtes Feld kann ein zweiter Tab inzwischen
      // geändert haben, der alte Wert von hier setzte es zurück.
      const felder = Object.keys(e.draft).filter(k => e.mode === 'new' || !sameData(e.draft[k], e.orig[k]));
      if (!felder.length) { this.wfEdit = _emptyEdit(); return; }
      const body = Object.fromEntries(felder.map(k => [k, k === 'chapter_ids' ? (e.draft[k] || []).map(Number) : e.draft[k]]));
      e.busy = true;
      e.error = '';
      try {
        const url = e.mode === 'new' ? `/world-facts/${bookId}` : `/world-facts/${bookId}/${e.id}`;
        await sendJson(url, e.mode === 'new' ? 'POST' : 'PATCH', body);
        if (!isSelectedBook(bookId)) return;
        this.wfEdit = _emptyEdit();
        await this.loadWorldFacts();
      } catch (err) {
        if (isSelectedBook(bookId)) { this.wfEdit.error = tFetchError(err); this.wfEdit.busy = false; }
      }
    },

    async wfDelete(f) {
      const bookId = Alpine.store('nav').selectedBookId;
      if (!bookId) return;
      if (!await window.__app.appConfirm({
        message: window.__app.t(f.manuell ? 'weltfakten.edit.deleteConfirm' : 'weltfakten.edit.deleteConfirmKi'),
        confirmLabel: window.__app.t('common.delete'),
        danger: true,
      })) return;
      try {
        await fetchJson(`/world-facts/${bookId}/${f.id}`, { method: 'DELETE' });
      } catch (err) {
        this._wfAlertError(bookId, err);
        return;
      }
      if (!isSelectedBook(bookId)) return;
      // Stand das Formular dieses Fakts offen, gehört es zu keiner Zeile mehr.
      if (this.wfEdit.id === f.id) this.wfCancelEdit();
      await this.loadWorldFacts();
    },

    // Fehler einer Pflege-Aktion als Hinweis — nicht nach Buchwechsel und nicht
    // bei 401 (den behandelt der globale fetch-Wrapper per Session-Banner).
    _wfAlertError(bookId, err) {
      if (!isSelectedBook(bookId) || err?.status === 401) return;
      window.__app.appAlert({ message: tFetchError(err) });
    },

    // Verworfene Analyse-Aussage wieder zulassen: die nächste Analyse darf sie anlegen.
    async wfRestore(s) {
      const bookId = Alpine.store('nav').selectedBookId;
      if (!bookId) return;
      try {
        await fetchJson(`/world-facts/${bookId}/suppressions/${s.id}`, { method: 'DELETE' });
      } catch (err) {
        this._wfAlertError(bookId, err);
        return;
      }
      if (isSelectedBook(bookId)) this.wfAusgeblendet = this.wfAusgeblendet.filter(x => x.id !== s.id);
    },

    // Beleg-Link des Faktenchecks: nur http(s) (der Server speichert nichts anderes).
    wfQuelleUrl(f) {
      const q = String(f?.pruefung?.quelle || '').trim();
      return /^https?:\/\//i.test(q) ? q : '';
    },

    // Gefilterte Fakten nach Kategorie gruppiert, in kanonischer Reihenfolge:
    // [{ kategorie (Key), fakten[] }], je Kategorie nach Subjekt gebündelt.
    get wfGrouped() {
      const filtered = this.wfFiltered;
      return this._memo('grouped', [filtered], () => {
        const groups = new Map();
        for (const f of filtered) {
          const k = _normKat(f.kategorie);
          if (!groups.has(k)) groups.set(k, []);
          groups.get(k).push(f);
        }
        return KAT_ORDER
          .filter(k => groups.has(k))
          .map(k => {
            const fakten = nachSubjekt(groups.get(k));
            return { kategorie: k, fakten, folgen: subjektFolgen(fakten) };
          });
      });
    },

    // Gerenderte Gruppen: eine Gruppe steht, sobald die Startzeilen der Gruppen
    // vor ihr ins Fenster passen. Gemessen an der Start-, nicht an der gewachsenen
    // Zeilenzahl — sonst blendete Nachladen oben eine Gruppe unten wieder aus.
    get wfGroupsShown() {
      const groups = this.wfGrouped;
      const size = this.listWindowSize(WF_GROUPS_KEY);
      return this._memo('groupsShown', [groups, size], () => {
        let before = 0;
        return groups.filter(g => {
          const shown = before < size;
          before += Math.min(g.fakten.length, WF_GROUP_STEP);
          return shown;
        });
      });
    },
    // Fakten in den noch nicht gerenderten Gruppen.
    get wfGroupsRest() {
      return this.wfGrouped.slice(this.wfGroupsShown.length).reduce((n, g) => n + g.fakten.length, 0);
    },
    wfGroupsMore() { this.listWindowMore(WF_GROUPS_KEY); },
  }));
}
