import { escHtml } from '../utils.js';
import { tnRaw } from '../i18n.js';
import { sameId } from '../chapter-filter.js';
import { createGraphTooltip, adaptNodeColor, withHover, graphTheme } from '../graph-kit.js';
import { normalizeRelationTyp, canonicalRelation, naeheOf } from '../book/beziehung-typen.js';
import {
  DEFAULT_FONT,
  TYP_COLOR,
  SCHICHT_COLOR,
  BZ,
  BZ_SOZIO_COLOR,
  BZ_SOZIO_CAT,
  DIRECTED_TYPES,
  nodeLabel,
} from './constants.js';
import { schichtOf } from './soziogramm-layout.js';
import { figurAnzeigeName } from '../book/figur-name.js';

// Gemeinsame Methoden: Typ-Color, Node-Basis, Edge-Bau, Tooltip, Kapitel-Filter.
// Werden in graphMethods gespreaded und nutzen `this`-Refs aus Card.
export const sharedMethods = {
  // Figuren-Quelle für alle Graph-Ansichten: verwaiste (stale) Figuren werden
  // ausgeblendet. Sie stehen nicht mehr im Text und würden sonst als
  // beziehungslose Geister-Knoten den Graph verschmutzen (ihre kapitel-Belege
  // bleiben erhalten). Im Figuren-Katalog bleiben sie — mit Badge — sichtbar.
  _graphFiguren() {
    return (Alpine.store('catalog').figuren || []).filter(f => !f.stale);
  },

  // Aufgelöste Canvas-Farben. renderFigurGraph setzt sie vor dem Dispatch; der
  // Fallback greift nur, wenn eine Methode ausserhalb des Render-Pfads zuerst
  // zieht (Kapitel-Filter aus dem Hash-Router).
  _theme() {
    return (this._graphTheme ||= graphTheme(document.getElementById('figuren-graph')));
  },

  // Figurentyp-Farbe, für den aktuellen Grund nachgeführt (Dark-Mode: getönte
  // Fläche statt Pastell, Border bleibt der Erkennungsanker).
  _figTypColor(typ) {
    return adaptNodeColor(TYP_COLOR[typ] || TYP_COLOR.andere, this._theme());
  },

  // Node-Font: im Dark-Mode trägt die abgemischte Fläche keinen dunklen Text mehr.
  _nodeFont() {
    return { ...DEFAULT_FONT, color: this._theme().text };
  },

  // Gemeinsame vis-Node-Basis. Familiengraph nutzt sie direkt; Figurengraph
  // ergänzt borderWidth + x/y, Soziogramm überschreibt color/font und ergänzt
  // x/y + fixed (spätere Keys gewinnen beim Spread).
  _baseNode(f) {
    return {
      id: f.id,
      label: nodeLabel(f),
      color: this._figTypColor(f.typ),
      font: this._nodeFont(),
      shape: 'box',
      margin: 10,
      widthConstraint: { maximum: 160 },
    };
  },

  // Gezeichnete Farbe am Knoten bzw. an der Kante mitführen: der Kapitel-Filter
  // stellt sie beim Aufheben wieder her, statt die Stilregeln der drei Modi
  // nachzubauen. Jeder Renderer schickt seine Knoten hierdurch; Kanten bekommen
  // `restoreColor` schon in _buildEdges (bzw. mit ihrem eigenen Stil).
  _withRestore(node) {
    return { ...node, restoreColor: node.color, restoreFont: node.font };
  },

  // Nach dem ersten Zeichnen einpassen (vorher hat der Canvas seine endgültige
  // Grösse noch nicht). Bis dahin kann das Netz schon wieder abgebaut sein
  // (Neuaufbau, Wechsel in die Liste) — Einpassen auf
  // einem zerstörten Netz wirft. Vergleich über Alpine.raw: `this._figurenNetwork`
  // liest sich aus dem Karten-State als Proxy und wäre nie identisch.
  _fitOnFirstDraw(network, duration = 0) {
    network.once('afterDrawing', () => {
      if (Alpine.raw(this._figurenNetwork) !== network) return;
      this.fitGraph(duration);
    });
  },

  // Klick in die Kapitel-Kopfzeile. Der Filter ist der der ganzen Karte
  // (catalogUi.figurenFilters); das Umfärben löst der Watcher der Karte aus.
  _figurenGraphSetKapitel(ch) {
    Object.assign(Alpine.store('catalogUi').figurenFilters, { kapitelId: ch || '', seiteId: '' });
  },

  // Netz nach dem wirksamen Kapitel-Filter einfärben. `_figurenKapitelFilter` lässt
  // nur ein angebotenes Kapitel durch — ein veralteter Wert dimmte sonst alle Knoten.
  _figurenGraphApplyKapitel() {
    const ch = this._figurenKapitelFilter() || null;
    if (!this._figurenNodes || !this._figurenEdges) return;

    const activeIds = new Set(
      ch ? this._graphFiguren().filter(f => (f.kapitel || []).some(k => sameId(k.chapter_id, ch))).map(f => f.id)
         : [],
    );
    const isActive = (id) => !ch || activeIds.has(id);
    const theme = this._theme();
    const dimNode = {
      color: withHover({ background: theme.dim.background, border: theme.dim.border,
               highlight: { background: theme.dim.background, border: theme.dim.border } }),
      font: { ...DEFAULT_FONT, color: theme.dim.font },
    };
    const dimEdge = { color: theme.dim.edge, highlight: theme.dim.edge };

    this._figurenNodes.update(this._figurenNodes.get().map(n => (isActive(n.id)
      ? { id: n.id, color: n.restoreColor, font: n.restoreFont }
      : { id: n.id, ...dimNode })));

    // Farbig bleibt nur, was im Kapitel zusammen auftritt: beide Seiten aktiv.
    // Mit «eine Seite reicht» bliebe um jede Hauptfigur das halbe Netz bunt.
    this._figurenEdges.update(this._figurenEdges.get().map(e => ({
      id: e.id,
      color: isActive(e.from) && isActive(e.to) ? e.restoreColor : dimEdge,
    })));
  },

  // Sozialschicht-Node (Soziogramm): Fläche/Border für den Grund nachgeführt.
  // Eigene Font-Wahl der Schicht (weisser Text auf dem dunklen Unterwelt-Band)
  // gewinnt vor der Theme-Textfarbe.
  _schichtNodeColor(schicht) {
    return adaptNodeColor(SCHICHT_COLOR[schicht] || SCHICHT_COLOR.andere, this._theme());
  },
  _schichtNodeFont(schicht) {
    const style = SCHICHT_COLOR[schicht] || SCHICHT_COLOR.andere;
    return style.font || this._nodeFont();
  },

  _buildEdges(soziogrammModus) {
    const figuren = this._graphFiguren();
    const theme = this._theme();
    // id→Figur einmal indizieren (String-Keys: bz.figur_id und f.id sind beide der
    // TEXT-fig_id, die Normalisierung deckt Alt-Daten mit Zahl-IDs mit ab).
    const byId = new Map(figuren.map(f => [String(f.id), f]));
    const edgeList = [];
    const addedPairs = new Set();

    for (const f of figuren) {
      for (const raw of (f.beziehungen || [])) {
        // Ältere Analysen speicherten Typen ausserhalb der Liste («andere|bekannt»,
        // «tante») — gezeichnet wird der Listenwert, sonst fehlen Farbe und Label.
        const targetFigur = byId.get(String(raw.figur_id));
        if (!targetFigur) continue;
        // Gegenläufige Paare (elternteil/kind, mentor/schuetzling, …) auf eine
        // Perspektive bringen — sonst zeichnen beide Seiten derselben Aussage je
        // einen eigenen Bogen.
        const { from, to: toId, typ, flipped } =
          canonicalRelation(f.id, targetFigur.id, normalizeRelationTyp(raw.typ).typ);
        const bz = { ...raw, typ };

        const dedupeKey = DIRECTED_TYPES.includes(bz.typ)
          ? [from, toId, bz.typ].join('|')
          : [[from, toId].sort().join('-'), bz.typ].join('|');
        if (addedPairs.has(dedupeKey)) continue;
        addedPairs.add(dedupeKey);

        if (soziogrammModus) {
          const cat    = BZ_SOZIO_CAT[bz.typ] || 'sozial';
          const color  = theme.ink(BZ_SOZIO_COLOR[cat]);
          // Machtverhältnis ist relativ zu «zu» — nach dem Tausch kehrt es sich um.
          const macht  = (bz.machtverhaltnis ?? 0) * (flipped ? -1 : 1);
          const width  = 1 + Math.abs(macht) * 1.5;
          let arrows = '';
          if (macht > 0)       arrows = 'to';
          else if (macht < 0)  arrows = 'from';
          else if (DIRECTED_TYPES.includes(bz.typ)) arrows = BZ[bz.typ]?.arrows || '';

          edgeList.push({
            from, to: toId,
            label: '',
            typ: bz.typ,
            beschreibung: bz.beschreibung || '',
            naehe: naeheOf(bz),
            color: { color, highlight: color },
            restoreColor: { color, highlight: color },
            arrows,
            dashes: false,
            width,
          });
        } else {
          const s = BZ[bz.typ] || BZ.andere;
          const color = { color: theme.ink(s.color), highlight: theme.ink(s.highlight) };
          edgeList.push({
            from, to: toId,
            label: '',
            typ: bz.typ,
            beschreibung: bz.beschreibung || '',
            color,
            restoreColor: color,
            arrows: s.arrows,
            dashes: s.dashes,
          });
        }
      }
    }
    return { edgeList };
  },

  // Tooltip: HTML aus escHtml()-Atomen — XSS-Escape-Invariante eingehalten.
  // Positionierung/Klemmung liegt im geteilten Graph-Kit.
  _attachTooltip(container) {
    const tip = document.getElementById('figur-tooltip');
    if (!tip) return;
    // id→Figur einmal pro Render indizieren (Hover-Handler statt O(F)-find).
    const byId = new Map(this._graphFiguren().map(f => [f.id, f]));
    const { show: showTipAt, hide: hideTip } = createGraphTooltip(container, tip);

    this._figurenNetwork.on('hoverNode', ({ node, event }) => {
      const f = byId.get(node);
      if (!f) return;
      const schicht = schichtOf(f);
      const schichtLabel = schicht !== 'andere' ? window.__app.t('figuren.schicht.' + schicht) : '';
      const typLabel = f.typ ? window.__app.t('figuren.type.' + f.typ) : '';
      const html = `<strong>${escHtml(f.name)}</strong>`
        + `<em>${escHtml(typLabel)}${schichtLabel ? ', ' + escHtml(schichtLabel) : ''}</em>`
        + (f.beschreibung ? `<p>${escHtml(f.beschreibung)}</p>` : '');
      showTipAt(html, event.clientX, event.clientY);
      container.style.cursor = 'pointer';   // Knoten ist anklickbar (öffnet die Figur)
    });
    this._figurenNetwork.on('blurNode', () => { hideTip(); container.style.cursor = ''; });

    this._figurenNetwork.on('hoverEdge', ({ edge, event }) => {
      const e = this._figurenEdges?.get(edge);
      if (!e) return;
      const fromF = byId.get(e.from);
      const toF   = byId.get(e.to);
      const typLabel = window.__app.t('figuren.bz.' + e.typ);
      const arrow = e.arrows === 'to' ? '→' : e.arrows === 'from' ? '←' : '↔';
      const pair = fromF && toF
        ? `${escHtml(figurAnzeigeName(fromF))} ${arrow} ${escHtml(figurAnzeigeName(toF))}`
        : '';
      const naehe = e.naehe ? window.__app.t(e.naehe.geschaetzt ? 'graph.sozio.naeheTip' : 'graph.sozio.naeheTipTyp',
        { label: window.__app.t('figuren.naehe.' + e.naehe.wert) }) : '';
      const html = `<strong>${escHtml(e.begegnung ? tnRaw('graph.sozio.begegnungTip', e.begegnung) : typLabel)}</strong>`
        + (pair || naehe ? `<em>${[pair, naehe ? escHtml(naehe) : ''].filter(Boolean).join(', ')}</em>` : '')
        + (e.beschreibung ? `<p>${escHtml(e.beschreibung)}</p>` : '');
      showTipAt(html, event.clientX, event.clientY);
    });
    this._figurenNetwork.on('blurEdge', hideTip);
    // Beim Ziehen wegblenden — der Tooltip klebte sonst über der Zugbahn.
    this._figurenNetwork.on('dragStart', hideTip);
    // Klick auf einen Knoten öffnet die Figur im Reiter «Liste». vis feuert
    // `click` nur für einen Tap, nicht nach dem Ziehen eines Knotens.
    this._figurenNetwork.on('click', ({ nodes }) => {
      const f = nodes?.length === 1 ? byId.get(nodes[0]) : null;
      if (!f) return;
      hideTip();
      this._openFigurFromGraph(f.id);
    });
    // Rechtsklick (bzw. Long-Press via `x-long-press` am Container) auf einen
    // Knoten: Aktionsmenue der Figur (book/figuren-pflege.js#figurGraphOpenMenu).
    this._figurenNetwork.on('oncontext', (params) => {
      params.event.preventDefault();
      hideTip();
      this.figurGraphOpenMenu(params.event, this._figurenNetwork?.getNodeAt(params.pointer.DOM));
    });
  },

  // Aus dem Vollbild zuerst heraus: die Liste liegt ausserhalb des Graph-Wraps
  // und wäre hinter dem Vollbild-Element unsichtbar.
  async _openFigurFromGraph(figId) {
    if (this.figurenGraphFullscreen) await this.toggleFigurenGraphFullscreen();
    await window.__app.openFigurById(figId);
  },
};
