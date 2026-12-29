import { DEFAULT_FONT, TIER_COLOR } from './constants.js';
import {
  computeSwimlaneLayout, importanceBorderWidth, presenceAlpha, headerHitColumn, headerStep, isHeaderLabeled, HEADER_TOP, ROW_H,
} from './layout.js';
import { drawPill, fitLabel, pillFontPx, headerFontPx } from './canvas-labels.js';
import { parseColor } from '../graph-kit.js';
import { sameId } from '../chapter-filter.js';

// Figurengraph: Kapitel-Swimlane (deterministisch).
// Layout-Idee (Berechnung in [layout.js](layout.js), hier nur das Zeichnen):
//   X = narrative Kapitel-Achse (Kapitel 1 links, letztes Kapitel rechts);
//       jede Figur landet auf dem gewichteten Mittel ihrer Kapitel-Indizes.
//   Y = Figurentyp-Tier (Hauptfigur oben → Andere unten); innerhalb des Tiers
//       stapelt eine Greedy-Belegung Figuren in Unterreihen, sobald zwei am
//       selben x dichter als MIN_DX beieinanderliegen.
//   Presence-Bar unter jeder Figur zeigt Kapitel-für-Kapitel die Auftrittsdichte.
//   Keine Physics, keine Zufälligkeit – jede Position ist aus den Daten ableitbar.
export const figurengraphMethods = {
  _renderFigurengraph(container) {
    const figuren = this._graphFiguren();
    const chapterOrder = this.figurenKapitelOptionen();
    const N = chapterOrder.length;
    const theme = this._theme();

    const { COL_W, info, tiersUsed, layoutPerTier, tierY: TIER_Y, nodePositions, lastTierY } =
      computeSwimlaneLayout(figuren, chapterOrder, container.offsetWidth);

    const maxImportance = Math.max(0, ...figuren.map(f => info[f.id].importance));

    // Startpositionen deterministisch; Physics bleibt aus, damit Nodes ohne
    // Rückzug dort bleiben, wohin der Nutzer sie zieht.
    // Lokale Rohobjekte erzeugen und erst danach an `this` hängen: über `this._…`
    // gelesen wären es Alpine-Proxys, und vis-network ruft in den Zeichen-Hooks
    // pro Frame getBoundingBox/canvasToDOM — gleiches Muster wie Soziogramm und
    // Familiengraph.
    const nodes = new vis.DataSet(nodePositions.map(({ f, x, y }) => this._withRestore({
      ...this._baseNode(f),
      borderWidth: importanceBorderWidth(info[f.id].importance, maxImportance),
      x, y,
    })));

    const { edgeList } = this._buildEdges(/* soziogrammModus */ false);
    const edges = new vis.DataSet(edgeList);

    const network = new vis.Network(container, { nodes, edges }, {
      physics: false,
      layout: { improvedLayout: false },
      interaction: { hover: true, tooltipDelay: 100, dragNodes: true },
      edges: { smooth: { type: 'curvedCW', roundness: 0.15 } },
    });
    this._figurenNodes = nodes;
    this._figurenEdges = edges;
    this._figurenNetwork = network;

    // Vertikale Ausdehnung für Kapitel-Spalten (genug Luft über/unter den Tier-Bändern)
    const PAD_Y      = 200;
    const Y_TOP      = -PAD_Y;
    const Y_BOT      = lastTierY + PAD_Y;
    // Schriftgrösse und Label-Schritt der Kopfzeile aus dem letzten Frame — der
    // Klick prüft dieselbe Zone und dieselben Spalten.
    let headerFsDrawn = 11;
    let headerStepDrawn = 1;

    network.on('beforeDrawing', ctx => {
      // 1) Kapitel-Spalten (Netzwerk-Koordinaten → skalieren mit Zoom)
      if (N > 0) {
        ctx.save();
        for (let i = 0; i < N; i++) {
          const cx = i * COL_W;
          ctx.fillStyle = (i % 2 === 0) ? theme.stripe : 'rgba(0,0,0,0)';
          ctx.fillRect(cx - COL_W / 2, Y_TOP, COL_W, Y_BOT - Y_TOP);
          ctx.strokeStyle = theme.gridLine;
          ctx.lineWidth   = 0.5;
          ctx.beginPath();
          ctx.moveTo(cx - COL_W / 2, Y_TOP);
          ctx.lineTo(cx - COL_W / 2, Y_BOT);
          ctx.stroke();
        }
        const edgeX = (N - 1) * COL_W + COL_W / 2;
        ctx.beginPath();
        ctx.moveTo(edgeX, Y_TOP); ctx.lineTo(edgeX, Y_BOT); ctx.stroke();
        ctx.restore();
      }

      const dpr = window.devicePixelRatio || 1;
      // Adaptive Schriftgrösse: bei kleinem Container (600 px) bleiben 11/10 px,
      // im Fullscreen (Canvas wächst auf >1000 px Höhe) skalieren Header/Tier
      // proportional bis 18/15 — sonst sind die Kapitel im Vollbild unlesbar.
      const cHeightCss  = ctx.canvas.height / dpr;
      const cWidthCss   = ctx.canvas.width / dpr;
      const headerFs    = headerFontPx(cHeightCss);
      headerFsDrawn = headerFs;
      const tierFs      = pillFontPx(cHeightCss);

      // 2) Kapitel-Header oben (Screen-Koordinaten → feste Lesegrösse, folgen dem Pan).
      // Header-Stride hängt vom aktuellen Zoom ab: bei dichten Spalten (viele Kapitel
      // oder rausgezoomt) wird nur jeder n-te Header gezeichnet, sonst überlappen die
      // Labels. Letzte Spalte immer gezeichnet (Orientierung).
      if (N > 0) {
        const pxPerCol = COL_W * network.getScale();
        const step = headerStep(pxPerCol);
        headerStepDrawn = step;
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.font = `600 ${headerFs * dpr}px ${DEFAULT_FONT.face}`;
        ctx.textAlign    = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle    = theme.headerText;
        // Auf den Platz bis zum Nachbar-Label kürzen; der volle Name steht im Kapitel-Filter.
        const maxW = (step * pxPerCol - 10) * dpr;
        const measure = (t) => ctx.measureText(t).width;
        for (let i = 0; i < N; i++) {
          if (!isHeaderLabeled(i, N, step)) continue;
          const dom = network.canvasToDOM({ x: i * COL_W, y: Y_TOP });
          if (dom.x < -120 || dom.x > cWidthCss + 120) continue;
          // Das Label trägt schon die Kapitelnummer des Buchs («12 · Titel»);
          // die Achse zeigt nur Kapitel mit Figuren, ein eigener Index widerspräche ihr.
          ctx.fillText(fitLabel(chapterOrder[i].label, maxW, measure), dom.x * dpr, HEADER_TOP * dpr);
        }
        ctx.restore();
      }

      // 3) Tier-Labels links am Canvas-Rand (Screen-Koordinaten)
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.font = `600 ${tierFs * dpr}px ${DEFAULT_FONT.face}`;
      ctx.textBaseline = 'middle';
      ctx.textAlign    = 'left';
      for (const t of tiersUsed) {
        const midY = TIER_Y[t] + ((layoutPerTier[t].maxRows - 1) * ROW_H) / 2;
        const dom = network.canvasToDOM({ x: 0, y: midY });
        if (dom.y < -16 || dom.y > cHeightCss + 16) continue;
        drawPill(ctx, {
          text: window.__app.t('figuren.type.' + t), x: 6 * dpr, cY: dom.y * dpr, fs: tierFs, dpr,
          bg: theme.pillBg, color: theme.ink(TIER_COLOR[t] || theme.muted),
        });
      }
      ctx.restore();
    });

    // 4) Presence-Bar unter jeder Node (Netzwerk-Koordinaten, skaliert mit Zoom).
    // Bei vielen Kapiteln (N=37) wären 70 px / Segmentbreite ~1.9 px → unsichtbar;
    // Min-Breite skaliert mit N (min 3 px pro Segment), Cap bei 220 px gegen Overlap.
    if (N > 0) {
      const minBarW = Math.min(220, Math.max(70, N * 3));
      // Konstante Presence-Daten je Figur einmal vorberechnen — afterDrawing feuert
      // bei jedem Pan/Zoom/Redraw; nur die Bounding-Box ist pro Frame variabel (Drag),
      // kapsById + RGB-Parse sind es nicht.
      const presenceData = figuren.map(f => {
        const kapsById = {};
        for (const k of (f.kapitel || [])) if (k.chapter_id != null) kapsById[k.chapter_id] = k.haeufigkeit || 1;
        // Tier-Farbe für den aktuellen Grund lesbar gemacht, dann als RGB-Tripel —
        // die Segment-Alpha wird pro Kapitel darübergelegt.
        const rgb = parseColor(theme.ink(TIER_COLOR[info[f.id].tier])) || [45, 106, 159];
        return { id: f.id, kapsById, rgb };
      });
      const maxKap = Math.max(1, ...presenceData.flatMap(p => Object.values(p.kapsById)));
      network.on('afterDrawing', ctx => {
        ctx.save();
        for (const { id, kapsById, rgb: [r, g, b] } of presenceData) {
          const bb = network.getBoundingBox(id);
          if (!bb) continue;
          const barW    = Math.max(bb.right - bb.left, minBarW);
          const barLeft = (bb.left + bb.right) / 2 - barW / 2;
          const barY    = bb.bottom + 4;
          const barH    = 4;
          const segW    = barW / N;
          // Hintergrund
          ctx.fillStyle = theme.trackBg;
          ctx.fillRect(barLeft, barY, barW, barH);
          // Gefüllte Segmente pro Kapitel mit Auftritt
          for (let i = 0; i < N; i++) {
            const h = kapsById[chapterOrder[i].value];
            if (!h) continue;
            const alpha = presenceAlpha(h, maxKap);
            ctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(2)})`;
            ctx.fillRect(barLeft + i * segW + 0.5, barY, Math.max(0.5, segW - 1), barH);
          }
        }
        ctx.restore();
      });
    }

    // Klick auf Kapitel-Header → Filter setzen
    network.on('click', ({ pointer, event, nodes }) => {
      // Ein Knoten unter der Kopfzeile gehört dem Knoten-Klick (öffnet die Figur).
      if (nodes?.length) return;
      const idx = headerHitColumn(pointer.DOM.y, pointer.canvas.x, COL_W, N, headerFsDrawn, headerStepDrawn);
      if (idx < 0) return;
      const ch = chapterOrder[idx].value;
      this._figurenGraphSetKapitel(sameId(this._figurenKapitelFilter(), ch) ? null : ch);
      event?.preventDefault?.();
    });

    // Einpassen auf die Figuren (Kapitel-Filter wendet core.js#renderFigurGraph
    // zentral für alle Modi an).
    this._fitOnFirstDraw(network, 250);

    this._attachTooltip(container);
  },
};
