// Zeitgrafik der Ereignisse-Karte: zwei Ansichten desselben (gefilterten) Bestands,
// Figurenspuren (spuren.js) und «Ereigniszeit und Textstellen» (erzaehlt.js). Beide liefern
// dieselbe Form (Bänder, Zeilen, Punkte, Linien in px), zeichnen.js zeichnet sie.
// Hier: Zustand und Methoden, die die Karte (../ereignisse-card.js) spreadet.
import { buildSpuren, erstesKapitel } from './spuren.js';
import { buildErzaehlt } from './erzaehlt.js';
import { zeichneGrafik, markiereAuswahl } from './zeichnen.js';
import { eventGruppe, EVENT_GRUPPEN } from './subtyp.js';
import { eventZeit } from './zeit.js';
import { chapterGroupLabel } from '../../chapter-groups.js';
import { dateTimeFormat } from '../../utils.js';
import { lsGet, lsSet } from '../../safe-storage.js';
import { scrollMotion } from '../../utils/glide.js';

export const GRAFIK_ANSICHTEN = ['spuren', 'erzaehlt'];
const VIEW_KEY = 'ereignisse.viewMode';
const ZOOM = [1, 2, 4, 8];
const FALLBACK_VIEW_PX = 800; // Breite noch nicht gemessen

export const grafikState = () => ({
  grafikZoom: 0,       // Index in ZOOM
  grafikAlleFiguren: false,
  grafikVolleAchse: false,
});
export const grafikView = () => (lsGet(VIEW_KEY) === 'erzaehlt' ? 'erzaehlt' : 'spuren');

export const grafikMethods = {
  setGrafikView(view) {
    if (!GRAFIK_ANSICHTEN.includes(view) || view === this.grafikAnsicht) return;
    this.grafikAnsicht = view;
    lsSet(VIEW_KEY, view);
    this._nachZoom(0);
  },

  // Abschnitte in Buchreihenfolge mit Kapitel und Umfang (Waagrechte von «erzählt»).
  _grafikPages() {
    const root = window.__app;
    const pages = root.$store.nav?.pages, chars = root.tokEsts;
    return this._memo('grafikPages', [pages, chars, root._chapterLabelMap], () => (pages || []).map(p => ({
      id: p.id, chapterId: p.chapter_id ?? null, chars: chars?.[p.id]?.chars ?? null,
      label: root._kapitelLabel?.(p.chapter_id) || p.name || '', num: root._kapitelNummer?.(p.chapter_id) || '',
    })));
  },

  grafikModel() {
    const list = this.filteredEreignisse(), pageList = this._grafikPages();
    const view = this.grafikAnsicht, zoom = ZOOM[this.grafikZoom] || 1, all = this.grafikAlleFiguren;
    const fullRange = this.grafikVolleAchse;
    const viewPx = this._grafikPx || FALLBACK_VIEW_PX;
    const root = window.__app, figuren = Alpine.store('catalog').figuren;
    // Deps nie roh: der Memo-Speicher ist reaktiv und gibt sie als Proxy zurück, ein
    // roher Vergleich träfe nie und die beiden Zeichen-Effekte weckten sich endlos.
    return this._memo('grafik', [list, view, zoom, all, fullRange, viewPx, pageList, figuren, root._chapterLabelMap, root._chapterIdOrderMap], () => {
      const events = Alpine.raw(list), pages = Alpine.raw(pageList);
      // Eingefroren: Alpine legt um das Modell sonst einen Proxy und überwacht jeden Punkt.
      if (view === 'erzaehlt') return Object.freeze(buildErzaehlt(events, pages, { viewPx, zoom, fullRange }));
      const pos = new Map(pages.map((p, i) => [String(p.id), i]));
      const firstOfChapter = new Map();
      pages.forEach((p, i) => { const k = String(p.chapterId); if (!firstOfChapter.has(k)) firstOfChapter.set(k, i); });
      // Auftritte aus dem Figuren-Katalog, nicht aus den Ereignissen: so wechselt eine
      // Figur ihr Kapitel nicht, wenn ein Filter Ereignisse ausblendet.
      const auftritte = new Map((Alpine.raw(figuren) || []).map(f => [String(f.id), (f.kapitel || []).map(k => k.chapter_id)]));
      const kapitelBezug = { labelOf: id => root._kapitelLabel(id), idxOf: id => root._chapterIdIdx(Number(id)) };
      return Object.freeze(buildSpuren(events, {
        viewPx, zoom, all,
        posOf: ev => pos.get(String(ev.page_ids?.[0])) ?? firstOfChapter.get(String(ev.chapter_ids?.[0])) ?? pages.length,
        chapterOf: ev => ev.chapter_ids?.[0] ?? null,
        kapitelOf: f => erstesKapitel(auftritte.get(String(f.id)), kapitelBezug),
      }));
    });
  },

  // Aus x-effect: neu zeichnen bei neuem Modell oder neuer UI-Sprache …
  zeichneGrafik(track) {
    const events = Alpine.raw(this.filteredEreignisse());
    zeichneGrafik(track, this.grafikModel(), {
      bandLabel: b => ({
        text: this.grafikBandLabel(b),
        tip: b.kind === 'chapter' ? b.label : b.kind === 'year' ? window.__app.t('events.grafik.nurJahr', { jahr: b.value }) : '',
      }),
      describe: it => ({
        cls: `gz-ev--${eventGruppe(events[it.id])}${events[it.id].datum_unsicher ? ' gz-ev--unsicher' : ''}${it.estimated ? ' gz-ev--jahresplatz' : ''}`,
        label: this.grafikEventLabel(events[it.id]),
      }),
    });
  },
  // … und danach die Auswahl. Eigener Effekt: ein Klick zeichnet nichts neu.
  markiereGrafikAuswahl(track) {
    this.grafikModel();
    markiereAuswahl(track, this.selectedEventIndex());
  },

  // ── Zoom: die Spur wird breiter, die Grafik scrollt seitlich ──────────────
  grafikZoomMax: () => ZOOM.length - 1,
  setGrafikZoom(index) {
    const next = Math.min(Math.max(index, 0), ZOOM.length - 1);
    if (next === this.grafikZoom) return;
    const el = this.$refs.grafikScroll, span = this._grafikInhalt();
    let ratio = null;
    if (el && span && span.max > span.min) {
      const center = el.scrollLeft + el.clientWidth / 2;
      ratio = Math.min(1, Math.max(0, (center - span.min) / (span.max - span.min)));
    }
    this.grafikZoom = next;
    this._nachZoom(ratio);
  },
  // Nach dem Neuzeichnen: Auswahl ins Bild, sonst denselben Anteil des belegten Bereichs.
  _nachZoom(ratio) {
    const el = this.$refs.grafikScroll;
    this.$nextTick(() => {
      if (!el) return;
      let x = this._grafikX(this.selectedEventIndex());
      if (x == null) {
        const span = this._grafikInhalt();
        x = span ? span.min + (span.max - span.min) * (ratio ?? 0.5) : el.scrollWidth / 2;
      }
      el.scrollLeft = Math.max(0, x - el.clientWidth / 2);
    });
  },
  _grafikInhalt() {
    let min = Infinity, max = -Infinity;
    for (const it of this.grafikModel().items) {
      for (const d of it.dots) { min = Math.min(min, d.x); max = Math.max(max, d.x); }
    }
    return Number.isFinite(min) ? { min, max } : null;
  },
  _grafikX(id) {
    return id == null ? null : this.grafikModel().items.find(it => it.id === id)?.dots?.[0]?.x ?? null;
  },
  grafikScrollToEvent(id, el = this.$refs.grafikScroll) {
    const x = this._grafikX(id);
    if (el && x != null) el.scrollTo({ left: x - el.clientWidth / 2, behavior: scrollMotion() });
  },

  // ── Beschriftungen ────────────────────────────────────────────────────────
  grafikBandLabel(b) {
    const app = window.__app;
    if (!b.showLabel) return '';
    if (b.kind === 'chapter') return b.w >= 60 ? b.label : b.num;
    if (b.kind === 'tag') return app.t('events.storyDay', { n: b.value });
    return b.kind === 'none' ? app.t('events.unknownDate') : String(b.value);
  },
  grafikRowLabel(l) {
    const app = window.__app;
    if (l.kind === 'rest') return app.t('events.grafik.uebrige');
    if (l.kind === 'kapitel') return chapterGroupLabel(l.gruppe, k => app.t(k));
    if (l.kind === 'none') return app.t('events.unknownDate');
    if (l.kind === 'before') return app.t('events.grafik.vor', { jahr: l.value });
    if (l.kind === 'after') return app.t('events.grafik.nach', { jahr: l.value });
    if (l.kind === 'month') {
      const label = dateTimeFormat(Alpine.store('shell')?.uiLocale, { month: 'short', timeZone: 'UTC' })
        .format(new Date(Date.UTC(2000, l.value - 1, 1)));
      return l.value === 1 && l.year != null ? `${label} ${l.year}` : label;
    }
    return l.text;
  },
  grafikGruppen() {
    const events = this.filteredEreignisse();
    return this._memo('grafikGruppen', [events], () => {
      const used = new Set(events.map(eventGruppe));
      return {
        gruppen: EVENT_GRUPPEN.filter(g => used.has(g)),
        unsicher: events.some(ev => ev.datum_unsicher),
        platzschaetzung: events.some(ev => { const z = eventZeit(ev); return !!z && !z.monat; }),
      };
    });
  },
  // Punkt-Tooltip: Datum, Ereignis, Beteiligte.
  grafikEventLabel(ev) {
    const wer = (ev.figuren || []).map(f => f.name).filter(Boolean).join(', ');
    return `${this.formatEventDate(ev)}: ${ev.ereignis || ''}${wer ? ` (${wer})` : ''}`;
  },

  // ── Bedienung ─────────────────────────────────────────────────────────────
  onGrafikClick(e) {
    const year = e.target.closest('[data-year]');
    if (year) { this.zoomToYear(Number(year.dataset.year)); return; }
    const hit = e.target.closest('.gz-ev');
    if (!hit) return;
    const id = Number(hit.dataset.evIndex);
    this._selectEventAt(id);
  },
  grafikZeigeInListe() {
    const i = this.selectedEventIndex();
    if (i != null) this.scrollToEventIndex(i);
  },
  // Jahreszahl über den Spuren: Grafik und Liste auf dieses Jahr einschränken.
  zoomToYear(year) {
    const f = Alpine.store('catalogUi').ereignisseFilters;
    const same = String(f.jahrVon) === String(year) && String(f.jahrBis) === String(year);
    f.jahrVon = same ? '' : year;
    f.jahrBis = same ? '' : year;
  },
  // Pfeile gehen vom Tab-Stopp der Grafik zum Nachbarn.
  onGrafikKey(e) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
    const all = [...e.currentTarget.querySelectorAll('.gz-ev')];
    const next = all[all.indexOf(e.target.closest('.gz-ev')) + step];
    if (!next || !e.target.closest('.gz-ev')) return;
    e.preventDefault();
    next.focus();
  },
};
