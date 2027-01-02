// Tab «Verhalten» der Admin-Usage-Karte (docs/usage-events.md).
// Wird im adminUsageCard-Scope gespreadet. Liest GET /admin/usage/behavior:
// aktive User je Woche, Funktions-Nutzung (inkl. nie geoeffneter Karten),
// KI-Ergebnisse (Jobs, Chat-Vorschlaege, Lektorat), Editor-Sitzungen, Kohorten,
// Verweildauern (Karten, Werkzeuge am Abschnitt, Abschnitts-Besuche) und Reibung.
// Privacy wie der Rest der Karte: keine Inhalte, keine Buchtitel.

import { barDataset, categoryAxis, chartOptions, chartPalette, valueAxis } from '../cards/chart-style.js';
import { FEATURES, CARD_ONLY_USAGE } from '../cards/feature-registry.js';
import { formatIsoDay } from '../utils.js';
import { _adminUsagePreloadChart } from './admin-usage-charts.js';

// Abgeleitete Zeilen ausserhalb des reaktiven Karten-States memoisieren
// (Muster _matrixMemo in admin-usage.js): Schluessel ist das Report-Objekt,
// je Eintrag zusaetzlich die UI-Sprache — die Zeilen tragen uebersetzte Labels.
// Das Lesen von uiLocale hier haengt den lesenden Effekt an den Sprachwechsel.
const _memo = new WeakMap();
function _derive(report, key, fn) {
  if (!report) return [];
  const k = `${key}|${Alpine.store('shell').uiLocale}`;
  let m = _memo.get(report);
  if (!m) { m = {}; _memo.set(report, m); }
  if (!(k in m)) m[k] = fn();
  return m[k];
}

// Quellen der Karten-Oeffnung (lib/usage-events.js#SOURCES), die als Spalte
// «via …» erscheinen. `other` und Altdaten ohne Quelle fehlen bewusst — die
// Spalten summieren sich darum nicht immer zu «Geöffnet».
const ADMIN_SOURCE_COLS = Object.freeze(['palette', 'tools', 'sidebar', 'tile', 'header', 'card', 'shortcut', 'auto']);
function sourceCounts(sources) {
  return Object.fromEntries(ADMIN_SOURCE_COLS.map(k => [k, sources?.[k] || 0]));
}

function _rate(part, whole) {
  return whole > 0 ? part / whole : null;
}

export const adminUsageBehaviorMethods = {
  // Chart.js parallel zum Fetch laden — wie adminUsageLoadSummary.
  async adminUsageLoadBehavior() {
    _adminUsagePreloadChart();
    await this._adminUsageRun('behavior', () => this._adminUsageFetch('/admin/usage/behavior'), (data) => {
      this.adminUsageBehavior = data;
    });
    if (this.adminUsageBehavior) this.$nextTick(() => this._adminUsageRenderBehaviorCharts(this.adminUsageBehavior));
  },

  // Datum (adminUsageDate) und Prozent (adminUsagePct) kommen aus admin-usage.js.

  // Alle Karten der Registry, auch die ohne eine einzige Oeffnung im Zeitraum —
  // genau die Zeilen mit 0 beantworten «welche Funktionen nutzt niemand?».
  adminUsageBehaviorFeatures() {
    const b = this.adminUsageBehavior;
    return _derive(b, 'features', () => {
      const t = window.__app.t.bind(window.__app);
      const byKey = new Map((b.features || []).map(f => [f.feature, f]));
      // Palette-Karten plus Karten ohne Palette-Eintrag (Avatar-Menu, Seitenbaum, Admin).
      const cards = [...FEATURES.filter(f => f.flag), ...CARD_ONLY_USAGE.filter(c => c.labelKey)];
      const rows = cards.map(f => {
        const hit = byKey.get(f.key);
        byKey.delete(f.key);
        return { feature: f.key, label: t(f.labelKey), opens: hit?.opens || 0, users: hit?.users || 0, lastAt: hit?.lastAt || null,
          ...sourceCounts(hit?.sources),
          medianSec: hit?.medianSec ?? null, totalSec: hit?.totalSec || 0 };
      });
      // Keys, die es in der Registry nicht mehr gibt, bleiben sichtbar statt zu verschwinden.
      for (const f of byKey.values()) rows.push({ feature: f.feature, label: f.feature, opens: f.opens, users: f.users, lastAt: f.lastAt,
        ...sourceCounts(f.sources),
        medianSec: f.medianSec ?? null, totalSec: f.totalSec || 0 });
      return rows;
    });
  },

  // Spalten «via …» der Funktionstabelle, in Anzeige-Reihenfolge.
  adminUsageSourceCols() { return ADMIN_SOURCE_COLS; },

  adminUsageBehaviorUnusedCount() {
    return this.adminUsageBehaviorFeatures().filter(f => !f.opens).length;
  },

  adminUsageBehaviorJobs() {
    const b = this.adminUsageBehavior;
    return _derive(b, 'jobs', () => (b.jobs || []).map(j => ({
      ...j,
      label: this._adminUsageTypeLabel(j.type),
      successRate: _rate(j.done, j.done + j.error + j.cancelled),
    })));
  },

  adminUsageBehaviorProposals() {
    const b = this.adminUsageBehavior;
    const t = window.__app.t.bind(window.__app);
    return _derive(b, 'proposals', () => (b.proposals || []).map(p => ({
      ...p,
      chatLabel: t(`admin.usage.behavior.chat.${p.chat}`),
      kindLabel: this.adminUsageProposalKindLabel(p.kind),
      // Annahmequote: uebernommen gegen (uebernommen + verworfen). Offen gelassene
      // Vorschlaege kennt der Client nicht — die Quote misst nur Entscheidungen.
      acceptRate: _rate(p.applied, p.applied + p.discarded),
    })));
  },

  adminUsageBehaviorLektoratRate() {
    const l = this.adminUsageBehavior?.lektorat;
    return l ? _rate(l.selected, l.shown) : null;
  },

  adminUsageBehaviorEditors() {
    const b = this.adminUsageBehavior;
    const t = window.__app.t.bind(window.__app);
    return _derive(b, 'editors', () => (b.editors || []).map(e => ({ ...e, label: t(`admin.usage.behavior.editor.${e.editor}`) })));
  },

  // Schreibzeit aus der Zeiterfassung (Web und native Apps), Server:
  // db/usage-events/index.js#_writing. Nicht mit der Editor-Tabelle addieren —
  // die enthält nur die Web-App, deren Zeit hier schon drinsteckt.
  adminUsageBehaviorWritingTiles() {
    const w = this.adminUsageBehavior?.writing || {};
    const t = window.__app.t.bind(window.__app);
    return [
      { key: 'total', label: t('admin.usage.behavior.writingTime.total'), value: this.adminUsageHhmm(w.totalSec) },
      { key: 'users', label: t('admin.usage.behavior.writingTime.users'), value: this.adminUsageInt(w.users) },
      { key: 'sessions', label: t('admin.usage.behavior.writingTime.sessions'), value: this.adminUsageInt(w.sessions) },
      { key: 'median', label: t('admin.usage.behavior.writingTime.medianSession'), value: w.medianSessionSec == null ? '—' : this.adminUsageHhmm(w.medianSessionSec) },
    ];
  },

  adminUsageBehaviorTools() {
    const b = this.adminUsageBehavior;
    const t = window.__app.t.bind(window.__app);
    return _derive(b, 'tools', () => (b.tools || []).map(x => ({ ...x, label: t(`admin.usage.behavior.tool.${x.event}`) })));
  },

  adminUsageBehaviorCohorts() {
    return this.adminUsageBehavior?.cohorts || [];
  },

  // Chat-Runden (ein Job je Runde), davon fertige mit und ohne Vorschlag
  // (Server zaehlt beides, db/usage-events/index.js#_chatTurns).
  adminUsageBehaviorChatTurns() {
    const b = this.adminUsageBehavior;
    const t = window.__app.t.bind(window.__app);
    return _derive(b, 'chatTurns', () => (b.chatTurns || []).map(c => ({
      ...c,
      chatLabel: t(`admin.usage.behavior.chat.${c.chat}`),
    })));
  },

  // Im Buch angelegt: Quelle, Idee, Beat, Abschnitt, Kapitel, Figur-Entwurf.
  adminUsageBehaviorCreation() {
    const b = this.adminUsageBehavior;
    const t = window.__app.t.bind(window.__app);
    return _derive(b, 'creation', () => (b.creation || []).map(c => ({
      ...c, label: t(`admin.usage.behavior.created.${c.kind}`),
    })));
  },

  // Geteilt: Share-Links und die Aktionen an den Kommentaren der Leser:innen.
  adminUsageBehaviorSharing() {
    const b = this.adminUsageBehavior;
    const t = window.__app.t.bind(window.__app);
    return _derive(b, 'sharing', () => (b.sharing || []).map(s => ({
      ...s, label: t(`admin.usage.behavior.sharing.${s.key}`),
    })));
  },

  // Abschnitts-Revisionen: Viewer, Vergleich, Wiederherstellen nach Alter, Anheften.
  // Feste Reihenfolge der Kennzahlen (Server), darum ohne Sortierung.
  adminUsageBehaviorRevisions() {
    const b = this.adminUsageBehavior;
    const t = window.__app.t.bind(window.__app);
    return _derive(b, 'revisions', () => (b.revisions || []).map(r => ({
      ...r, label: t(`admin.usage.behavior.revision.${r.key}`),
    })));
  },

  // Exporte je Ausgabe: Job-Start, Schnell-Export, Fassung (db/usage-events/index.js#_exports).
  // Feste Reihenfolge mit Nullzeilen (Server), Default ohne Sortierung.
  adminUsageBehaviorExports() {
    const b = this.adminUsageBehavior;
    const t = window.__app.t.bind(window.__app);
    return _derive(b, 'exports', () => (b.exports || []).map(r => ({
      ...r, label: t(`admin.usage.behavior.export.${r.key}`),
    })));
  },

  // Leseaktivitaet je Person (kumuliert, nicht periodisch).
  adminUsageBehaviorReading() {
    return this.adminUsageBehavior?.reading?.perUser || [];
  },

  // Werkzeuge am Abschnitt je Editor (panel.open/panel.close).
  adminUsageBehaviorPanels() {
    const b = this.adminUsageBehavior;
    const t = window.__app.t.bind(window.__app);
    return _derive(b, 'panels', () => (b.panels || []).map(p => ({
      ...p,
      label: [p.panel, ...(p.combo ? [p.combo.split('.').map(s => t(`admin.usage.behavior.panelName.${s}`)).join(' + ')] : [])]
        .map((s, i) => (i ? s : t(`admin.usage.behavior.panelName.${s}`))).join(': '),
      editorLabel: p.editor ? t(`admin.usage.behavior.editor.${p.editor}`) : '—',
    })));
  },

  // Abschnitts-Besuche je Person (page.view), Lese- und Schreibzeit getrennt.
  adminUsageBehaviorPageViews() {
    return this.adminUsageBehavior?.pageViews?.perUser || [];
  },

  // Reibung: feste Kennzahlen in Server-Reihenfolge, auch bei 0.
  adminUsageBehaviorFriction() {
    const b = this.adminUsageBehavior;
    const t = window.__app.t.bind(window.__app);
    return _derive(b, 'friction', () => (b.friction || []).map(r => ({
      ...r, label: t(`admin.usage.behavior.frictionRow.${r.key}`),
    })));
  },

  async _adminUsageRenderBehaviorCharts(data) {
    const pal = chartPalette();
    const t = window.__app.t.bind(window.__app);
    const locale = Alpine.store('shell').uiLocale;
    // Stehende Balken; `title` liefert die Tooltip-Ueberschrift zum Index,
    // `series` den Namen der Reihe vor dem Wert.
    const bar = (labels, values, color, series, title) => {
      const o = chartOptions(pal);
      o.plugins.tooltip.callbacks = { title: items => title(items[0]?.dataIndex ?? 0) };
      o.scales = {
        x: categoryAxis(pal),
        y: valueAxis(pal, { beginAtZero: true, ticks: { precision: 0 } }),
      };
      return { type: 'bar', data: { labels, datasets: [barDataset(pal, color, { label: series, data: values })] }, options: o };
    };
    const weekly = data.activity?.weekly || [];
    const hours = data.hours || [];
    const hh = h => String(h % 24).padStart(2, '0');
    const r = this.$refs || {};
    await this._adminUsageDrawCharts('behavior', [
      // Achse: Wochenbeginn kurz (dd.mm.), Tooltip: volles Datum.
      { key: 'behaviorWeekly', el: r.chartBehaviorWeekly, config: weekly.length
        ? bar(weekly.map(w => formatIsoDay(w.week, locale, { day: '2-digit', month: '2-digit' }) || w.week),
          weekly.map(w => w.activeUsers), pal.primary, t('admin.usage.behavior.weeklySeries'),
          i => t('admin.usage.behavior.weekOf', { date: this.adminUsageDate(weekly[i]?.week) }))
        : null },
      { key: 'behaviorHours', el: r.chartBehaviorHours, config: hours.some(Boolean)
        ? bar(hours.map((_, h) => hh(h)), hours, pal.accent, t('admin.usage.behavior.hoursSeries'),
          i => t('admin.usage.behavior.hourRange', { from: hh(i), to: hh(i + 1) }))
        : null },
    ]);
  },
};
