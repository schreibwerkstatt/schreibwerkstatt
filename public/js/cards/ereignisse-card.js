// Alpine.data('ereignisseCard') — Sub-Komponente der Zeitstrahl-Karte.
//
// Eigener State: Meta-Flags (Loading/Status/Progress/PollTimer) + UI-Helper.
// Geteilt:
//   - `globalZeitstrahl` (Alpine.store('catalog'))
//   - `ereignisseFilters` (Alpine.store('catalogUi') — app-navigation schreibt darauf)
// Root behält:
//   - `_refreshZeitstrahlFallback` (wird aus figuren.js / loadFiguren gerufen)
//   - `_reloadZeitstrahl` (wird aus app-komplett.js gerufen)
//
// Die Sachlogik liegt als reine Module im Subfolder `ereignisse/` (Datum,
// Subtyp, Zeitgrafik, Event-Modell) und wird hier re-exportiert, damit
// Tests und Konsumenten einen Einstieg behalten.
import { setupCardLifecycle } from './card-lifecycle.js';
import { hasEventYear, formatEventDateParts, eventDateInput, eventWording, validYear } from './ereignisse/date.js';
import { subtypIcon, eventSpanYears } from './ereignisse/subtyp.js';
import { grafikState, grafikView, grafikMethods } from './ereignisse/grafik.js';
import { normalizeEvent, normalizeEvents, compareEvents, sortEvents, eventGroupKey } from './ereignisse/model.js';
import { ereignisEditMethods, EVENT_TYPEN } from './ereignisse/edit.js';
import { CARD_REQUEST } from './card-request.js';
import { memoMethods } from './card-memo.js';
import { activeFilterId, hasId, sameId } from '../chapter-filter.js';
import { LIST_WINDOW_STEP_HEAVY, listWindowState, listWindowMethods } from '../list-window.js';
import { actionMenuState, actionMenuMethods } from '../action-menu.js';
import { figurAnzeigeName } from '../book/figur-name.js';
import { isSelectedBook } from './book-guard.js';
import { compareText } from '../i18n.js';
import { scrollToWhenReady } from '../utils/scroll-when-ready.js';
import { scrollMotion } from '../utils/glide.js';

export { hasEventYear, formatEventDateParts };
export { subtypIcon, eventSpanYears };
export { normalizeEvent, normalizeEvents, compareEvents, sortEvents };

// Pure Filter-Logik. Aus dem memoized Wrapper extrahiert, damit sie ohne
// Alpine-Root testbar ist (siehe tests/unit/ereignisse-card-filter.test.mjs).
// Setzt die Kanonform aus `ereignisse/model.js` voraus: Kapitel/Seiten sind
// Arrays, weil beide Produzenten durch `normalizeEvent` laufen.
// `kapitelId`/`seiteId` sind die bereits wirksamen Werte (activeFilterId gegen die
// Optionen); Kapitel und Abschnitte per ID (chapter-filter.js).
// Die Suche liest alles, was die Zeile zeigt: Text, Bedeutung, Datums-Label,
// Figuren-, Kapitel- und Abschnittsnamen — «1987» oder ein Figurenname finden so
// auch Ereignisse, in deren Text sie nicht stehen.
export function eventSearchText(ev) {
  return [
    ev.ereignis, ev.bedeutung, ev.datum_label || ev.datum,
    ...(ev.figuren || []).map(f => f?.name), ...(ev.kapitel || []), ...(ev.seiten || []),
  ].filter(Boolean).join('\n').toLowerCase();
}

// Jahres-Zoom (Klick auf eine Jahreszahl der Figurenspuren): Ereignisse, deren Jahr oder
// Spanne den Zeitraum [jahrVon..jahrBis] berührt. Undatierte fallen dabei weg —
// der Zoom ist eine Frage an die Achse. '' = kein Zoom.
function _inYearRange(ev, von, bis) {
  const y = validYear(ev.datum_year);
  if (y === null) return false;
  const ye = validYear(ev.datum_ende_year);
  const end = ye !== null && ye > y ? ye : y;
  return y <= bis && end >= von;
}

export function applyEreignisseFilters(events, { suche = '', figurId = '', typ = '', subtyp = '', kapitelId = '', seiteId = '', jahrVon = '', jahrBis = '' } = {}) {
  let result = events || [];
  const von = validYear(Number(jahrVon)), bis = validYear(Number(jahrBis));
  if (jahrVon !== '' && jahrBis !== '' && von !== null && bis !== null) {
    result = result.filter(ev => _inYearRange(ev, Math.min(von, bis), Math.max(von, bis)));
  }
  if (suche) {
    const q = suche.toLowerCase();
    result = result.filter(ev => eventSearchText(ev).includes(q));
  }
  if (figurId) result = result.filter(ev => (ev.figuren || []).some(f => f.id === figurId));
  if (typ) result = result.filter(ev => (ev.typ || 'persoenlich') === typ);
  if (subtyp) result = result.filter(ev => (ev.subtyp || 'sonstiges') === subtyp);
  if (kapitelId) result = result.filter(ev => hasId(ev.chapter_ids, kapitelId));
  // Die Abschnitts-Achse ist an ein gewaehltes Kapitel gebunden; die Combobox ist
  // ohne Kapitel deaktiviert.
  if (seiteId && kapitelId) result = result.filter(ev => hasId(ev.page_ids, seiteId));
  return result;
}

export function registerEreignisseCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('ereignisseCard', () => ({
    _lifecycle: null,
    // Ein Memo-Helper pro Modul (CLAUDE.md): filteredEreignisse()/grafikModel()
    // werden im Template mehrfach pro Render gelesen → Cache mit shallow-Array-
    // Deps. Reset bei jedem Daten-Reload via this._memos = {} im load-Pfad.
    _memos: {},
    _grafikRO: null,
    _grafikRaf: 0,
    // Sichtbare Breite der Grafik (px, auf 16er abgerundet gegen Resize-Thrashing);
    // 0 = noch nicht gemessen.
    _grafikPx: 0,
    // Ausgewähltes Ereignis als stabiler Schlüssel (`_eventSelKey`), NICHT als
    // Listen-Index: nach einem Filterwechsel stünde an derselben Position ein
    // anderes Ereignis, und dessen Marker leuchtete. Die Achse rechnet den Index
    // daraus (selectedEventIndex()). Ereignisse mit ID spiegeln die Auswahl
    // zusätzlich in den Store (Deep-Link, Hervorhebung der Listenzeile).
    _selKey: null,
    // Ansicht (gemerkt) und Zoom der Zeitgrafik (ereignisse/grafik.js).
    grafikAnsicht: grafikView(),
    ...grafikState(),
    // Ereignis bearbeiten (ereignisse/edit.js).
    eventEditId: null,
    eventEditKnownIds: [],
    eventEditOrig: null,
    eventEditDraft: {},
    eventEditBusy: false,
    eventEditError: '',
    eventEditMessage: '',
    eventEditMessageError: false,
    _msgTimer: null,
    // Laden gescheitert und nichts anzuzeigen: eigener Zustand mit «Erneut
    // versuchen», nicht «noch keine Analyse» mit dem Knopf für einen teuren Lauf.
    // Chronologie-Banner: nur sicher datierte Ereignisse (Default) oder auch
    // geschätzte («ca.», aus dem Alter abgeleitet).
    chronoEstimated: false,
    // Liste rendert schrittweise (list-window.js): bei ~1000 Ereignissen sonst Sekunden Main-Thread.
    ...listWindowState(LIST_WINDOW_STEP_HEAVY),
    // Aktionsmenü je Ereignis (action-menu.js); Ziel = Index in filteredEreignisse()
    // (der Figuren-Fallback eines unkonsolidierten Buchs trägt keine ID).
    ...actionMenuState(),

    init() {
      this._lifecycle = setupCardLifecycle(this, {
        name: 'ereignisse',
        showFlag: 'showEreignisseCard',
        resetState: {
          _selKey: null,
          ...grafikState(),
          eventEditId: null,
          eventEditOrig: null,
          eventEditDraft: {},
          eventEditBusy: false,
          eventEditError: '',
          eventEditMessage: '',
          eventEditMessageError: false,
          ...listWindowState(LIST_WINDOW_STEP_HEAVY),
        },
        load: () => this.loadEvents(),
        tabRequest: { key: CARD_REQUEST.EREIGNISSE_TAB, apply: (tab) => this.setGrafikView(tab), current: () => this.grafikAnsicht },
        refreshNeedsBookId: false,
      });
      // Auswahl (Store-SSoT, vom Hash-Router/Palette gesetzt) auf den
      // Listen-Index spiegeln, an dem der Punkt der Grafik haengt. Die Listenzeile
      // selbst markiert sich im Template direkt ueber die ID — nur die Achse
      // rechnet in Indizes.
      this.$watch(() => Alpine.store('catalogUi').selectedEreignisId, () => this._syncSelectedEreignis());
      // Ausgewähltes Ereignis (Klick in der Grafik, Deep-Link, Palette) muss im gerenderten
      // Fenster stehen — sonst findet der Sprung zur Zeile nichts.
      this.$watch(() => this.selectedEventIndex() ?? -1, (idx) => this.listWindowReveal(idx));
      // Ist das Ereignis eines offenen Menüs nach einem Nachladen weg, schliesst es.
      this.$watch(() => this.actionMenuTarget != null && !this.eventMenuEvent(), (gone) => { if (gone) this.closeActionMenu(); });
      this.$watch(() => this.eventEditId != null && !this.eventEditBusy
        && !(Alpine.store('catalog').globalZeitstrahl || []).some(e => e.id === this.eventEditId), (gone) => { if (gone) this.dropGoneEventEdit(); });
      // Die Zeitgrafik rechnet in Pixeln und braucht die echte Breite des sichtbaren
      // Ausschnitts (nicht der Spur, die ist gezoomt breiter). Auf 16px abgerundet (aufgerundet scrollte die Grafik um den Rest), damit
      // Sub-Pixel-Resizes nicht jedes Frame ein Re-Layout auslösen. Übernommen erst im
      // nächsten Frame: Neuzeichnen ändert die Höhe des beobachteten Ausschnitts, im
      // Callback weckte sich der Observer damit selbst («ResizeObserver loop»).
      if (typeof ResizeObserver !== 'undefined') {
        this._grafikRO = new ResizeObserver((entries) => {
          const raw = entries[0]?.contentRect?.width || 0;
          const w = Math.floor(raw / 16) * 16;
          cancelAnimationFrame(this._grafikRaf);
          if (w && w !== this._grafikPx) this._grafikRaf = requestAnimationFrame(() => { this._grafikPx = w; });
        });
        this.$nextTick(() => {
          if (this.$refs.grafikScroll) this._grafikRO.observe(this.$refs.grafikScroll);
        });
      }
    },

    destroy() {
      clearTimeout(this._msgTimer);
      this.closeActionMenu();
      this._grafikRO?.disconnect();
      cancelAnimationFrame(this._grafikRaf);
      this._grafikRO = null;
      this._lifecycle?.destroy();
    },

    // Memo-Helper (cards/card-memo.js); Reset über this._memos = {} (load-Pfad).
    ...memoMethods,
    ...ereignisEditMethods,
    ...grafikMethods,
    ...listWindowMethods,
    ...actionMenuMethods,

    async loadEvents() {
      const bookId = Alpine.store('nav').selectedBookId;
      this._memos = {};
      const ok = await window.__app._reloadZeitstrahl();
      if (!isSelectedBook(bookId)) return;
      // Nach dem Laden erneut spiegeln: bei einem Kaltstart (Palette-Klick,
      // Deep-Link) stand die Auswahl schon, bevor die Liste da war.
      this._syncSelectedEreignis();
      return ok;
    },

    // Im Formular bleibt der native Rechtsklick des Textfelds. Das Ziel ist der
    // Auswahl-Schlüssel, nicht die Listenposition: lädt die Liste bei offenem Menü
    // nach, stünde dort ein anderes Ereignis.
    eventOpenMenu(domEvent, ev, i) {
      if (ev.id != null && this.eventEditId === ev.id) return;
      this.openActionMenu(domEvent, 'ev:' + (ev.id ?? 'i' + i), this._eventSelKey(ev));
    },
    eventMenuEvent() {
      const i = this._eventIndexOf(this.actionMenuTarget);
      return i == null ? null : this.filteredEreignisse()[i];
    },

    // Figuren, die in mindestens einem Ereignis vorkommen (Filter-Optionen).
    ereignisseFigurOptionen() {
      const events = Alpine.store('catalog').globalZeitstrahl;
      const figuren = Alpine.store('catalog').figuren;
      return this._memo('figOpt', [events, figuren], () => {
        const ids = new Set();
        for (const ev of (events || [])) for (const f of ev.figuren) if (f.id != null) ids.add(f.id);
        return (figuren || []).filter(f => ids.has(f.id)).map(f => ({ value: f.id, label: figurAnzeigeName(f) }));
      });
    },

    // UI-Helper. Lesen $root-Filter + -Daten.
    ereignisseKapitelOptionen() {
      const events = Alpine.store('catalog').globalZeitstrahl;
      const root = window.__app;
      return this._memo('kapOpt', [events, root._chapterLabelMap, root._chapterIdOrderMap],
        () => root._kapitelOptionen((events || []).flatMap(ev => ev.chapter_ids || [])));
    },

    // Abschnitte des gewählten Kapitels, in denen ein Ereignis verankert ist.
    ereignisseSeitenOptionen() {
      const events = Alpine.store('catalog').globalZeitstrahl;
      const root = window.__app;
      const kapitelId = activeFilterId(Alpine.store('catalogUi').ereignisseFilters.kapitelId, this.ereignisseKapitelOptionen());
      return this._memo('seiteOpt', [events, kapitelId, root._pageIdOrderMap, root.$store.nav.pages], () => {
        if (!kapitelId) return [];
        const pages = root.$store.nav.pages || [];
        const inChapter = new Set(pages.filter(p => sameId(p.chapter_id, kapitelId)).map(p => String(p.id)));
        const ids = (events || []).filter(ev => hasId(ev.chapter_ids, kapitelId))
          .flatMap(ev => ev.page_ids || []).filter(id => inChapter.has(String(id)));
        return root._seitenOptionen(ids);
      });
    },

    // Arten (persönlich / Weltgeschehen), die im Buch vorkommen.
    ereignisseTypListe() {
      const events = Alpine.store('catalog').globalZeitstrahl;
      return this._memo('typOpt', [events],
        () => EVENT_TYPEN.filter(typ => (events || []).some(ev => (ev.typ || 'persoenlich') === typ)));
    },

    // Liste sichtbarer Subtypen im aktuellen Buch — Filter zeigt nur was vorkommt,
    // sortiert nach dem angezeigten Namen.
    ereignisseSubtypListe() {
      const events = Alpine.store('catalog').globalZeitstrahl;
      return this._memo('subtypOpt', [events, Alpine.store('shell')?.uiLocale], () => {
        const label = (s) => window.__app.t('events.subtyp.' + s);
        return [...new Set((events || []).map(ev => ev.subtyp || 'sonstiges'))]
          .sort((a, b) => compareText(label(a), label(b)));
      });
    },

    formatEventDate(ev) {
      return formatEventDateParts(ev, (k, p) => window.__app.t(k, p));
    },

    // Wortlaut neben dem Datum («ca. 07.2005 · Cuxhaven»): nur, wo er mehr sagt und
    // nicht schon Teil des Datums ist (Altersangabe, Ereignis ohne Datum).
    eventWordingShown(ev) {
      return ev.datum_aus_alter || !eventDateInput(ev, () => '-') ? '' : eventWording(ev);
    },

    // Die reinen Module direkt in den Alpine-Scope haengen, statt sie durch
    // gleichnamige Wrapper zu reichen: ein zweiter Name fuer dieselbe Funktion
    // ist die Stelle, an der die beiden auseinanderlaufen.
    //   eventHasYear  — Template-Gate „hat ein Kalenderjahr" (Achsen-Sprung,
    //                   «ca.»-Hinweis, Unbekannt-Klasse der Listenzeile)
    //   eventSpanYears— Spannen-Hoehe in Jahren fuer --span-years (0 = Punkt)
    eventHasYear: hasEventYear,
    subtypIcon,
    eventSpanYears,

    filteredEreignisse() {
      const events = Alpine.store('catalog').globalZeitstrahl;
      const f = Alpine.store('catalogUi').ereignisseFilters;
      const suche = f.suche ?? '';
      // Ein gemerkter Wert, den die Combobox nicht mehr anbietet, wirkt nicht
      // (chapter-filter.js#activeFilterId) — sie zeigt dann «Alle …».
      const figurId = f.figurId ? activeFilterId(f.figurId, this.ereignisseFigurOptionen()) : '';
      const typ = f.typ && this.ereignisseTypListe().includes(f.typ) ? f.typ : '';
      const subtyp = f.subtyp && this.ereignisseSubtypListe().includes(f.subtyp) ? f.subtyp : '';
      const jahrVon = f.jahrVon ?? '', jahrBis = f.jahrBis ?? '';
      const kapitelId = activeFilterId(f.kapitelId, this.ereignisseKapitelOptionen());
      const seiteId = kapitelId ? activeFilterId(f.seiteId, this.ereignisseSeitenOptionen()) : '';
      return this._memo('filtered', [events, suche, figurId, kapitelId, seiteId, typ, subtyp, jahrVon, jahrBis],
        () => applyEreignisseFilters(events, { suche, figurId, kapitelId, seiteId, typ, subtyp, jahrVon, jahrBis }));
    },

    // Jahres-Zoom: Anzeige-Label des aktiven Zeitraums ('' = kein Zoom).
    yearZoomLabel() {
      const f = Alpine.store('catalogUi').ereignisseFilters;
      if (f.jahrVon === '' || f.jahrVon == null || f.jahrBis === '' || f.jahrBis == null) return '';
      return String(f.jahrVon) === String(f.jahrBis)
        ? String(f.jahrVon)
        : window.__app.t('events.span', { start: f.jahrVon, ende: f.jahrBis });
    },
    clearYearZoom() {
      const f = Alpine.store('catalogUi').ereignisseFilters;
      f.jahrVon = ''; f.jahrBis = '';
    },

    // Chronologie des Banners nach Umschalter (sicher / inkl. geschätzter).
    chronology() {
      const c = Alpine.store('catalog');
      return this.chronoEstimated ? (c.zeitstrahlChronologyEstimated || null) : (c.zeitstrahlChronology || null);
    },
    // Der Umschalter lohnt nur, wenn die geschätzten Ereignisse etwas ändern.
    chronologyHasEstimated() {
      const c = Alpine.store('catalog');
      return !!c.zeitstrahlChronologyEstimated
        && JSON.stringify(c.zeitstrahlChronologyEstimated) !== JSON.stringify(c.zeitstrahlChronology);
    },

    // Kurze Meldung am oberen Bildrand der Karte (klebt beim Scrollen);
    // verschwindet nach ein paar Sekunden.
    _flashMessage(msg, isError = false) {
      clearTimeout(this._msgTimer);
      this.eventEditMessage = msg;
      this.eventEditMessageError = isError;
      this._msgTimer = setTimeout(() => { this.eventEditMessage = ''; }, 8000);
    },

    // Auswahl-Schlüssel eines Ereignisses: die DB-ID, im Figuren-Fallback (ohne
    // ID) der Vergleichsschlüssel aus Datum + Text.
    _eventSelKey(ev) {
      return ev?.id != null ? 'i' + ev.id : 'k' + eventGroupKey(ev);
    },

    isEventSelected(ev) {
      return this._selKey != null && this._eventSelKey(ev) === this._selKey;
    },

    // Listen-Index des ausgewählten Ereignisses in der gefilterten Liste (Brücke
    // zum Punkt der Grafik), oder null, wenn es gerade herausgefiltert ist.
    selectedEventIndex() {
      const list = this.filteredEreignisse();
      const key = this._selKey;
      return this._memo('selIdx', [list, key], () => this._eventIndexOf(key));
    },

    // Position des Ereignisses mit diesem Auswahl-Schlüssel in der gefilterten
    // Liste, sonst null.
    _eventIndexOf(key) {
      if (key == null) return null;
      const idx = this.filteredEreignisse().findIndex(ev => this._eventSelKey(ev) === key);
      return idx >= 0 ? idx : null;
    },

    // Ein Ereignis auswählen (Marker- oder Datums-Klick). Mit ID auch im Store,
    // damit Listenzeile, Deep-Link und Achse dasselbe Ereignis zeigen.
    _selectEventAt(index) {
      const ev = this.filteredEreignisse()[index];
      if (!ev) return;
      this._selKey = this._eventSelKey(ev);
      if (ev.id != null) Alpine.store('catalogUi').selectedEreignisId = ev.id;
    },

    // Store-Auswahl (Hash-Router/Palette) → lokaler Schlüssel. Kein Scroll hier:
    // den macht `openEreignisById` ueber das `data-event-id` der Zeile (gleicher
    // Weg wie bei Figur/Ort/Szene), und zwar wartend, bis die Zeile im DOM steht.
    _syncSelectedEreignis() {
      const id = Alpine.store('catalogUi').selectedEreignisId;
      if (id != null) this._selKey = 'i' + id;
      else if (this._selKey?.startsWith('i')) this._selKey = null;
    },

    // Scrollt das Event am Listen-Index ins Sichtfeld (Klick in der Grafik).
    // $root (Karten-Wurzel), nicht $el: aus einem @click-Handler heraus zeigt
    // $el auf das geklickte Kind (Punkt der Grafik), dessen
    // Subtree die Liste nicht enthält — die Suche liefe sonst leer.
    scrollToEventIndex(index) {
      this.listWindowReveal(index);
      this.$nextTick(() => {
        const root = this.$root;
        scrollToWhenReady(() => root?.querySelector(`.global-zeitstrahl-body--card [data-ev-index="${index}"]`));
      });
    },

    // Index des ersten undatierten Events (kein Kalenderjahr) in der gefilterten
    // Liste, oder -1: Basis der Trennlinie «Ohne Jahr». Memoisiert, weil das Template
    // ihn je Zeile liest (sonst O(Ereignisse²)).
    firstUndatedIndex() {
      const list = this.filteredEreignisse();
      return this._memo('firstUndated', [list], () => {
        for (let i = 0; i < list.length; i++) if (!hasEventYear(list[i])) return i;
        return -1;
      });
    },

    // Liste → Grafik: hebt das Ereignis hervor und scrollt es ins Bild.
    selectTimelineEvent(index) {
      this._selectEventAt(index);
      // «Ereigniszeit und Textstellen» hat für ein Ereignis ohne Textstelle keinen Platz, die
      // Figurenspuren zeigen jedes. Die gemerkte Ansicht bleibt.
      if (this._grafikX(index) == null) this.grafikAnsicht = 'spuren';
      // Vor dem Tick holen: aus dem Menü gerufen, ist der Eintrag danach aus dem
      // DOM und `$refs` leer.
      const el = this.$refs.grafikScroll;
      this.$nextTick(() => {
        el?.scrollIntoView({ behavior: scrollMotion(), block: 'nearest' });
        this.grafikScrollToEvent(index, el);
      });
    },

    // Achse/Zeile → Manuskript: öffnet den ersten verknüpften Abschnitt, sonst
    // das erste Kapitel — beides per ID (chapter-filter.js); nur ein Anker ohne ID
    // (Figuren-Fallback) löst über den Namen auf. Liefert true bei Sprungziel.
    openEventText(ev) {
      if (!ev) return false;
      const pageId = ev.page_ids?.find(id => id != null);
      if (pageId != null) { window.__app.gotoPageById(pageId); return true; }
      const chapterId = ev.chapter_ids?.find(id => id != null);
      if (chapterId != null) { window.__app.gotoChapterById(chapterId); return true; }
      const kap = ev.kapitel?.[0];
      if (kap) { window.__app.gotoStelle(kap, null); return true; }
      return false;
    },

    // True, wenn openEventText ein Ziel hätte (steuert .internal-link-Affordance).
    eventHasTarget(ev) {
      return ev?.page_ids?.some(id => id != null) || !!ev?.kapitel?.length;
    },
  }));
}
