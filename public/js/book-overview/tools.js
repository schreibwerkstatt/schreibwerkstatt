// Werkzeug-Kachel der Buch-Übersicht (public/partials/bookoverview-tools.html):
// alle Karten, die die Command-Palette für dieses Buch anbietet, nach den
// Gruppen der Registry, dazu «Zuletzt» wie in der Palette. Dieselben Quellen
// wie dort (feature-registry.js#featureCtx, palette-sections.js#visiblePaletteFeatures
// und #recentFeatures) — die Kachel bietet nie eine Karte an, die die Palette
// nicht kennt, und umgekehrt.
//
// Eingeklappt/offen ist persönlich je Konto (app_users.overview_tools_collapsed,
// Spiegel `$store.shell.overviewToolsCollapsed`), über pending-prefs.js
// geschrieben: lokal sofort, offline nachgereicht.
//
// Zahlen rechts nur aus Daten, die die Übersicht ohnehin lädt — die Kachel holt
// nichts nach.
import {
  FEATURE_GROUPS, GROUP_LABEL_KEY, featureByKey, featureCtx, hasMinRole, isFeatureAvailable, unavailabilityReasonKey,
} from '../cards/feature-registry.js';
import { visiblePaletteFeatures, recentFeatures } from '../cards/palette-sections.js';
import { persistPref } from '../app/pending-prefs.js';

// Die Übersicht selbst und die App-Hilfe gehören nicht in die Werkzeuge des Buchs.
const NOT_IN_TILE = new Set(['overview', 'help', 'onboarding']);

/** Gruppen der Kachel, pur (testbar ohne Alpine). Reihenfolge = FEATURE_GROUPS,
 *  innerhalb der Gruppe die Registry-Reihenfolge; leere Gruppen fallen weg. */
export function toolGroups(features) {
  const out = [];
  for (const group of FEATURE_GROUPS) {
    if (group === 'app') continue;
    const items = features.filter(f => f.group === group && !NOT_IN_TILE.has(f.key));
    if (items.length) out.push({ group, labelKey: GROUP_LABEL_KEY[group], items });
  }
  return out;
}

export const toolsMethods = {
  // Memo-Deps: alles, was featureCtx() liest. Die Kachel steht oben in jeder
  // Übersicht und rendert bei jedem Tile-Update mit.
  _overviewToolsData() {
    const ctx = featureCtx();
    const root = window.__app || {};
    const deps = [
      ctx.selectedBookId, ctx.bookRole, ctx.buchtyp, ctx.cloudModelEffective, ctx.hasBooks,
      (ctx.pages || []).length, ...Object.values(ctx.config),
      root.recentFeatureKeys, Alpine.store('shell').uiLocale,
    ];
    return this._memo('tools', deps, () => {
      const visible = visiblePaletteFeatures(ctx).filter(f => !NOT_IN_TILE.has(f.key));
      const item = (f) => {
        const available = isFeatureAvailable(f, ctx);
        return { feature: f, available, reasonKey: available ? null : unavailabilityReasonKey(f, ctx) };
      };
      return {
        groups: toolGroups(visible).map(g => ({ ...g, items: g.items.map(item) })),
        recent: recentFeatures(root.recentFeatureKeys, visible).map(item),
        count: visible.length,
      };
    });
  },

  overviewToolGroups() { return this._overviewToolsData().groups; },
  overviewRecentTools() { return this._overviewToolsData().recent; },
  overviewToolsCount() { return this._overviewToolsData().count; },

  // Schreibseite von `overviewToolsOpen` (Getter/Setter in book-overview-card.js,
  // an `collapsible` gekoppelt). Unverändert = kein PATCH: x-modelable spiegelt
  // den Wert beim Mount, das ist keine Wahl des Users.
  // Einspaltig (Telefon) gilt der gespeicherte Zustand nicht: die offene Kachel
  // füllte dort den ganzen Schirm vor dem ersten Inhalt. Sie beginnt zu, und
  // Aufklappen merkt sich nur diese Sitzung.
  overviewToolsIsOpen() {
    const shell = Alpine.store('shell');
    return shell.narrowLayout ? !!this._toolsOpenNarrow : !shell.overviewToolsCollapsed;
  },

  setOverviewToolsCollapsed(collapsed) {
    const shell = Alpine.store('shell');
    if (shell.narrowLayout) { this._toolsOpenNarrow = !collapsed; return; }
    if (shell.overviewToolsCollapsed === !!collapsed) return;
    shell.overviewToolsCollapsed = !!collapsed;
    const email = Alpine.store('session')?.currentUser?.email;
    if (email) persistPref(email, 'overview_tools_collapsed', !!collapsed);
  },

  // Goldenes Quadrat: die Karte lebt von der Buchanalyse, die für dieses Buch
  // noch nie gelaufen ist (dieselbe Regel wie das Analyse-Tile).
  overviewToolNeedsAnalysis(feature) {
    return !!feature?.dependsOnKomplett && this.overviewNeedsAnalysis();
  },

  // Zahl rechts neben dem Werkzeug; '' = keine. Während des Buchwechsels
  // stünde hier noch die Zahl des vorigen Buchs.
  overviewToolStatus(feature) {
    if (!feature || this.overviewShowsOtherBook() || this.overviewToolNeedsAnalysis(feature)) return '';
    let n = 0;
    switch (feature.key) {
      case 'figuren':    n = this.overviewFigurenCount(); break;
      case 'orte':       n = this.overviewOrteCount(); break;
      case 'szenen':     n = this.overviewSzenenCount(); break;
      case 'songs':      n = this.overviewSongsCount(); break;
      case 'ideenBoard': n = this.overviewHasIdeen() ? this.overviewIdeenStats().open : 0; break;
      // Fällige: nachfassen oder naher Einsendeschluss.
      case 'submissions': n = this.overviewSubmissions?.due || 0; break;
      default: return '';
    }
    return n > 0 ? String(n) : '';
  },

  // Darf der User die Karte hinter einer Kachel öffnen? Die Übersicht sieht schon
  // ein Betrachter, die meisten Karten verlangen mehr — die Kachel ist dann reine
  // Anzeige (kein `.internal-link`), kein Klick ins Leere. Unbekannte Rolle (lädt
  // noch) sperrt nicht, wie in der Palette.
  overviewCanOpen(key) {
    const feature = featureByKey(key);
    const ctx = featureCtx();
    if (!feature || !isFeatureAvailable(feature, ctx)) return false;
    return !ctx.bookRole || hasMinRole(ctx.bookRole, feature.minRole);
  },

  overviewOpen(key) {
    if (this.overviewCanOpen(key)) return window.__app[featureByKey(key).toggle]();
  },

  openOverviewTool(entry) {
    if (!entry?.available) return;
    const root = window.__app;
    const fn = root?.[entry.feature.toggle];
    if (typeof fn === 'function') fn.call(root);
  },
};
