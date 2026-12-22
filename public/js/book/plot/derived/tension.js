// Plot-Werkstatt — abgeleitete Reads (Teil 2): Spannungsbogen + Figuren-Fokus.
// Beats mit Intensität als Kurve (global + pro Strang), optionaler Figur-Fokus.

import { _intensityBottomPct, beatReadingOrder, beatLaneRanker } from '../constants.js';
import { compareText } from '../../../i18n.js';
import { figurAnzeigeName } from '../../figur-name.js';

export const tensionMethods = {
  // ── Spannungsbogen ─────────────────────────────────────────────────────────
  // Beats mit gesetzter Intensität (verworfene zählen nicht — sie formen den
  // Bogen nicht) in Board-Lesereihenfolge (constants.js#beatReadingOrder, die
  // eine Regel für „vorher/nachher") zu einer Kurve. Punkte als Prozent-
  // Koordinaten + Polyline-String für die SVG-Linie.
  //
  // Ohne Stränge: eine Lane, die Punkte verteilen sich gleichmässig über 5–95 %.
  // Mit Strängen: die x-Achse hängt am AKT-RANG der Lane — Akt N jedes Strangs
  // bekommt denselben Abschnitt der Achse (N gleich breite Slots, N = grösste
  // Aktzahl einer Lane), die Beats eines Akts verteilen sich in dessen Slot. So
  // liegen parallele Stränge übereinander statt je über die volle Breite
  // gestreckt (ein Strang mit 2 Beats endete sonst rechts neben dem Finale eines
  // Strangs mit 20).
  tensionCurve() {
    const locale = globalThis.window?.Alpine?.store('shell')?.uiLocale;
    return this._memo('tension', [this.beats, this.acts, this.threads, locale], () => {
      const acts = this.acts || [];
      const threads = this.threads || [];
      const actById = new Map(acts.map(a => [a.id, a]));
      const ordered = beatReadingOrder({ acts, threads, beats: this.beats || [] })
        .filter(b => !b.verworfen && b.intensitaet != null);
      const point = (b, xPct, color) => {
        const bottomPct = +_intensityBottomPct(b.intensitaet).toFixed(2);
        return { beat: b, act: actById.get(b.act_id) || null, color, xPct, bottomPct, xSvg: xPct, ySvg: +(100 - bottomPct).toFixed(2) };
      };
      const polyline = (pts) => pts.map(p => `${p.xSvg},${p.ySvg}`).join(' ');

      // Globale Kurve (alle Beats, Akt-Akzent pro Punkt) — Board ohne Stränge.
      const nAll = ordered.length;
      const points = ordered.map((b, k) => {
        const xPct = nAll === 1 ? 50 : +(5 + (k / (nAll - 1)) * 90).toFixed(2);
        return point(b, xPct, this.actAccent(actById.get(b.act_id) || null));
      });

      // Pro-Strang-Serien (nur wenn Stränge existieren) — je Strang eine eigene
      // farbige Polyline, dazu eine Serie für die „ohne Strang"-Lane (thread
      // null, Karten-Akzent; Beats mit unbekanntem Strang zählen dazu). So deckt
      // die Summe der Serien genau die Punkte von `count` ab — die Sichtbarkeit
      // (count >= 2) passt immer zu dem, was gerendert wird. Leere Serien raus.
      let series = [];
      if (threads.length) {
        const rankOf = beatLaneRanker({ acts, threads });
        const threadList = threads.slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
        const known = new Set(threadList.map(t => t.id));
        const laneOf = (b) => (b.thread_id != null && known.has(b.thread_id) ? b.thread_id : null);
        const ranked = ordered.map(b => ({ b, ...rankOf(b) }));
        // Slots = grösste Aktzahl einer Lane, die Punkte trägt (mindestens 1).
        const slots = Math.max(1, ...ranked.map(r => r.actCount));
        const _line = (subset, color) => {
          const perRank = new Map();
          for (const r of subset) {
            const rank = Math.min(r.rank, slots - 1);
            if (!perRank.has(rank)) perRank.set(rank, []);
            perRank.get(rank).push(r.b);
          }
          const pts = [];
          for (const [rank, list] of [...perRank.entries()].sort((a, b) => a[0] - b[0])) {
            list.forEach((b, j) => {
              const frac = (rank + (j + 1) / (list.length + 1)) / slots;
              pts.push(point(b, +(5 + frac * 90).toFixed(2), color));
            });
          }
          return { points: pts, polyline: polyline(pts), count: pts.length };
        };
        series = [
          ...threadList.map(t => ({
            key: `t${t.id}`, thread: t, label: t.name,
            ..._line(ranked.filter(r => laneOf(r.b) === t.id), this.threadAccent(t)),
          })),
          {
            key: 'tnone', thread: null, label: globalThis.window?.__app?.t('plot.thread.noThread') || '',
            ..._line(ranked.filter(r => laneOf(r.b) == null), this.threadAccent(null)),
          },
        ].filter(s => s.count >= 1);
      }

      return { points, polyline: polyline(points), count: nAll, series };
    });
  },

  // ── Spannungsbogen-Figur-Fokus (Figurenbogen über die Kurve) ────────────────
  // Auswahl-Optionen: jede Figur (Katalog + Werkstatt), die an einem Beat mit
  // Intensität beteiligt ist — explizit ODER über die Strang-Hauptfigur. Wert
  // encodiert `c:<figId>` / `w:<draftId>`, damit beide Quellen in EINER Combobox
  // (plain) leben.
  tensionFigurOptions() {
    // Deps vollständig: Labels kommen aus dem Figuren-Katalog ($store.catalog,
    // via figurenById) und den Werkstatt-Figuren — ohne den Katalog fröre ein
    // vor dem Figuren-Load berechnetes Label als rohe ID ein.
    const catalogFiguren = globalThis.window?.Alpine?.store('catalog')?.figuren;
    return this._memo('tFigOpts', [this.beats, this.threads, this.draftFiguren, catalogFiguren], () => {
      const withInt = (this.beats || []).filter(b => !b.verworfen && b.intensitaet != null);
      const catIds = new Set(); const draftIds = new Set();
      for (const b of withInt) {
        (b.fig_ids || []).forEach(id => catIds.add(id));
        (b.draft_fig_ids || []).forEach(id => draftIds.add(String(id)));
        const t = b.thread_id != null ? this._threadById(b.thread_id) : null;
        if (t) {
          if (t.fig_id) catIds.add(t.fig_id);
          if (t.draft_figure_id != null) draftIds.add(String(t.draft_figure_id));
        }
      }
      const figById = window.__app?.figurenById;
      const opts = [];
      for (const id of catIds) {
        const f = figById?.get(id);
        opts.push({ value: `c:${id}`, label: f ? figurAnzeigeName(f) : String(id) });
      }
      for (const id of draftIds) {
        const d = this.draftFigurenById?.get(parseInt(id));
        opts.push({ value: `w:${id}`, label: d ? d.name : String(id) });
      }
      opts.sort((a, b) => compareText(a.label, b.label));
      return opts;
    });
  },

  tensionFocusActive() { return !!this.tensionFocusFigur; },

  // Gehört ein Beat zur fokussierten Figur (explizit ODER Strang-vererbt)?
  beatHasTensionFigur(beat) {
    const v = this.tensionFocusFigur;
    if (!v) return true;
    const sep = v.indexOf(':');
    const kind = v.slice(0, sep);
    const id = v.slice(sep + 1);
    if (kind === 'c') return this._beatInvolvesCatalog(beat, id);
    if (kind === 'w') return this._beatInvolvesDraft(beat, id);
    return true;
  },

  // Polyline durch NUR die Beats der fokussierten Figur — die „emotionale Reise"
  // dieser Figur über die Gesamtkurve. Nur im strang-losen Modus (eine kohärente
  // Koordinatenfolge); im Strang-Modus signalisieren allein die gedämpften Punkte.
  tensionFocusLine() {
    if (!this.tensionFocusFigur) return '';
    const tc = this.tensionCurve();
    if (tc.series.length) return '';
    return tc.points
      .filter(p => this.beatHasTensionFigur(p.beat))
      .map(p => `${p.xSvg},${p.ySvg}`)
      .join(' ');
  },
};
