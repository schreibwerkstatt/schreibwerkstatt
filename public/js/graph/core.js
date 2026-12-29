import { ensureVis, graphPlaceholder, graphTheme, zoomNetwork, fitNetwork, CONTROLS_STRIP } from '../graph-kit.js';
import { toggleWrapFullscreen } from '../fullscreen.js';
import { isGraphMode } from './constants.js';
import { BLOOD_TYPES } from './family-layout.js';
import { headerBottom } from './layout.js';
import { headerFontPx } from './canvas-labels.js';
import { normalizeRelationTyp } from '../book/beziehung-typen.js';

// Entry-Points: Mode-Switch, Fullscreen, Render-Dispatcher.
export const coreMethods = {
  setFigurenGraphModus(mode) {
    if (mode === this.figurenGraphModus) return;
    this.figurenGraphModus = mode;
    if (isGraphMode(mode)) this.figurenGraphLetzter = mode;
    this._figurenHash = null;
    this.$nextTick(() => this.renderFigurGraph());
  },

  // Fünf Haupt-Reiter: die drei Graphen teilen sich «Beziehungen» und wechseln
  // darin. `figurenGraphModus` bleibt der eine Zustand (Permalink, Sprünge).
  figurenHauptReiter() {
    return this.figurenIsGraphModus() ? 'beziehungen' : this.figurenGraphModus;
  },

  setFigurenHauptReiter(tab) {
    if (tab !== 'beziehungen') return this.setFigurenGraphModus(tab);
    if (this.figurenIsGraphModus()) return;
    const letzter = this.figurenGraphLetzter;
    this.setFigurenGraphModus(letzter === 'familie' && !this.figurenHasFamilyEdges() ? 'figur' : letzter);
  },

  // Zeichnet der aktuelle Reiter ueberhaupt ein Netz? Das Partial blendet den
  // Graph-Block darueber aus, der Render-Dispatcher steigt darueber aus — eine
  // Frage, eine Quelle (GRAPH_MODES in ./constants.js).
  figurenIsGraphModus() {
    return isGraphMode(this.figurenGraphModus);
  },

  // Memoisiert: das Reiter-Markup liest das Praedikat pro Render (Sperr-Zustand
  // des Familien-Reiters), und der Lauf geht ueber alle Figuren x Beziehungen.
  figurenHasFamilyEdges() {
    const figuren = Alpine.store('catalog').figuren;
    // Nur Kanten, deren Ziel im Graphen steht: der Familiengraph baut seine
    // Kanten ueber _buildEdges, das Ziele ausserhalb (stale/geloescht)
    // ueberspringt. Sonst waere der Reiter aktiv und zeigte nur „keine Familie".
    return this._memo('hasFamilyEdges', [figuren], () => {
      const graphFiguren = this._graphFiguren();
      const ids = new Set(graphFiguren.map(f => String(f.id)));
      for (const f of graphFiguren) {
        for (const bz of (f.beziehungen || [])) {
          // Bereinigter Typ wie in _buildEdges — Alt-Daten mit «vater»/«tochter»
          // zeichnet der Graph, der Reiter darf dann nicht gesperrt sein.
          if (BLOOD_TYPES.includes(normalizeRelationTyp(bz.typ).typ) && ids.has(String(bz.figur_id))) return true;
        }
      }
      return false;
    });
  },

  // Vertrag der Graph-Steuerung (partials/graph-controls.html).
  zoomGraph(faktor) { zoomNetwork(Alpine.raw(this._figurenNetwork), faktor); },

  // Alle Knoten einpassen, unterhalb von Steuerung bzw. Kapitel-Kopfzeile.
  fitGraph(duration = 300) {
    const network = Alpine.raw(this._figurenNetwork);
    const container = document.getElementById('figuren-graph');
    if (!network || !container || !this._figurenNodes) return;
    const top = this.figurenGraphModus === 'figur'
      ? headerBottom(headerFontPx(container.clientHeight)) : CONTROLS_STRIP;
    fitNetwork(network, container, Alpine.raw(this._figurenNodes).getIds(), { top, duration });
  },

  async toggleFigurenGraphFullscreen() {
    const wrap = document.getElementById('figuren-graph')?.closest('.figuren-graph-wrap');
    if (!wrap) return;
    try {
      await toggleWrapFullscreen(wrap);
    } catch {
      this.figurenGraphFullscreen = !this.figurenGraphFullscreen;
      this.$nextTick(() => {
        window.dispatchEvent(new Event('resize'));
        if (this.figurenGraphFullscreen) this.fitGraph(200);
      });
    }
  },

  async renderFigurGraph() {
    // Präsenz-, Alters- und Lebenslauf-Tab sind reine DOM-Ansichten (Heatmap,
    // Tabelle, Matrix — kein vis-network) → nichts rendern, vis-Bundle nicht
    // lazy-laden. Die Blöcke leben separat in ihren Partials; welcher Reiter
    // zeichnet, entscheidet GRAPH_MODES in ./constants.js.
    if (!isGraphMode(this.figurenGraphModus)) return;
    const container = document.getElementById('figuren-graph');
    if (!container) return;
    const figuren = this._graphFiguren();

    if (!await ensureVis(container)) return;

    // Canvas löst keine CSS-Custom-Properties auf → Chrome-Farben (Spalten, Header,
    // Pills, Dim-Zustand) einmal pro Render aus dem DOM auflösen. Die Overlays und
    // der Kapitel-Filter lesen dieselbe Auflösung über this._graphTheme.
    this._graphTheme = graphTheme(container);

    // Render-Signatur deckt ALLE layout-/edge-relevanten Felder ab: typ (Tier),
    // sozialschicht (Soziogramm-Band), Kapitel-IDs (X-Achse + Presence) und Beziehungen
    // inkl. Machtverhältnis (Edges + Macht-Sortierung). Nur Kapitel zu prüfen würde
    // nach einem Beziehungs-/Typ-/Schicht-Edit den alten Stand zeigen (Hash matcht
    // trotz Datenänderung → No-op).
    // Dazu Label-Felder (Name/Kurzname/Geburtstag → nodeLabel) und die
    // Tooltip-Texte (Figuren- und Beziehungsbeschreibung): der Tooltip liest aus
    // einem pro Render gebauten Index — ohne sie bliebe nach einer Re-Analyse,
    // die nur Texte aendert, das alte Label/der alte Tooltip stehen.
    const sig = figuren.map(f => {
      // chapter_id, nicht der Name: Achse, Presence-Bar und Inseln rechnen mit der ID.
      const kap = (f.kapitel || []).map(k => k.chapter_id + ':' + k.haeufigkeit).join(',');
      const bz  = (f.beziehungen || []).map(b =>
        b.figur_id + b.typ + (b.machtverhaltnis ?? '') + '/' + (b.naehe ?? '') + '~' + (b.beschreibung || '')).join(',');
      return [f.id, f.typ || '', f.sozialschicht || '', f.name || '', f.kurzname || '',
        f.geburtstag || '', f.beschreibung || '', kap, bz].join('::');
    }).join('|');
    // Kapitelachse (Reihenfolge + Titel aus dem Baum): Umsortieren oder Umbenennen
    // ändert weder Figuren noch deren Kapitel-Namen, verschiebt aber X-Achse und
    // Kopfzeilen des Figurengraphen.
    const axis = this.figurenKapitelOptionen().map(o => o.value + ':' + o.label).join(',');
    // Theme im Key: die Canvas-Farben hängen am aufgelösten Hell/Dunkel-Stand,
    // ohne diesen Anteil bliebe nach einem Theme-Wechsel das alte Bild stehen.
    // Soziogramm-Schalter: Inseln und Begegnungen ändern das Layout; die Begegnungen
    // hängen am Szenen-Katalog (Besetzung je Szene).
    const sozio = this.figurenGraphModus === 'soziogramm'
      ? [this.soziogrammInseln ? 'i' : '', this.soziogrammBegegnungen
        ? 'b' + (Alpine.store('catalog').szenen || []).map(s => s.id + ':' + (s.fig_ids || []).join(',')).join(';')
        : ''].join('')
      : '';
    const hash = [sig, axis, this.figurenGraphModus, sozio, Alpine.store('shell').uiLocale,
      this._graphTheme.dark ? 'dark' : 'light'].join('|');
    if (this._figurenNetwork && this._figurenHash === hash) return;
    this._figurenHash = hash;

    if (this._figurenNetwork) {
      this._figurenNetwork.destroy();
      this._figurenNetwork = null;
    }
    // DataSets gehören zum alten Netz — ein Platzhalter-Pfad (keine Familie, keine
    // Schicht) soll den Kapitel-Filter nicht auf sie anwenden.
    this._figurenNodes = null;
    this._figurenEdges = null;
    if (!figuren.length) {
      graphPlaceholder(container, window.__app.t('graph.empty.figuren'));
      return;
    }
    if (this.figurenGraphModus === 'soziogramm')      this._renderSoziogramm(container);
    else if (this.figurenGraphModus === 'familie')    this._renderFamiliengraph(container);
    else                                              this._renderFigurengraph(container);

    if (this._figurenKapitelFilter() && this._figurenNodes && this._figurenEdges) {
      requestAnimationFrame(() => this._figurenGraphApplyKapitel());
    }
  },
};
