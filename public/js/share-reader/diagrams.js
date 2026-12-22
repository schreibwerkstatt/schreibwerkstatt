// Diagramme in der oeffentlichen Leseansicht rendern — RUECKFALL, nicht der
// Normalweg.
//
// Normalweg ist die SSR-Antwort: routes/share/reader.js loest Diagramme vor dem
// Ausliefern serverseitig auf (lib/diagram-export.js, `mode: 'screen'`, beide
// Themes im Markup). Dann steht hier kein `pre.mermaid` mehr und dieses Modul
// kehrt sofort zurueck — der anonyme Leser laedt die 3,4-MB-Lib nicht.
//
// Gefunden wird also nur, was der Server NICHT rendern konnte: Chromium fehlt im
// Container, Rendering abgeschaltet, oder der Quelltext ist ungueltig. Genau
// dafuer bleibt dieser Pfad bestehen.
//
// BEWUSSTE KOPIE des Kerns aus public/js/diagram/mermaid-view.js: der Reader
// ist ein eigenstaendiger, schlanker Modulgraph und darf nur aus
// /js/share-reader/ importieren — ein Import aus /js/diagram/ zoege dem anonymen
// Leser das App-Bundle in die Leseansicht. Dieselbe Lage wie READER_BLOCK_SEL in
// share-reader/tts.js. Gegen Drift gesichert durch
// tests/unit/mermaid-drift.test.mjs.
//
// Eigenstaendiges Modul (wie tts.js/dwell.js): liest #share-config selbst und
// wird von share.html direkt geladen.
//
// Faellt mermaid aus (Ladefehler, offline), bleibt der Quelltext im `<pre>`
// stehen. Das ist der Grund, warum der Traeger ein `<pre>` ist.

import { mermaidThemeConfig } from './mermaid-theme.js';

const DIAGRAM_SEL = 'pre.mermaid';
const RENDER_CLASS = 'mermaid-render';
const VENDOR_SRC = '/vendor/mermaid-12.4.1.min.js';

let _libPromise = null;

function loadLib() {
  if (window.mermaid) return Promise.resolve(window.mermaid);
  if (!_libPromise) {
    _libPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = VENDOR_SRC;
      s.async = true;
      s.onload = () => resolve(window.mermaid);
      s.onerror = () => reject(new Error('mermaid load failed'));
      document.head.appendChild(s);
    }).catch(err => { _libPromise = null; throw err; });
  }
  return _libPromise;
}

function readerTheme() {
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'dark') return 'dark';
  if (attr === 'light') return 'default';
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'default';
}

/** Alle Diagramme im Artikel rendern, beim Laden und nach jedem Themewechsel
 *  des Lesers (Theme-Wahl im ⋯-Menü setzt `data-theme`, bei «auto» folgt die
 *  Ansicht dem System). Der Server-Render trägt beide Themes im Markup; der
 *  Rückfall rendert nur eines und muss deshalb neu zeichnen. */
export async function setupDiagrams(root) {
  const article = root || document.querySelector('.share-content');
  if (!article) return;
  const blocks = [...article.querySelectorAll(DIAGRAM_SEL)]
    .filter(el => (el.textContent || '').trim());
  if (!blocks.length) return;

  let mermaid;
  try {
    mermaid = await loadLib();
  } catch {
    return; // Quelltext bleibt stehen.
  }

  let drawn = null; // Theme des letzten Durchgangs
  let running = null;
  async function draw() {
    const theme = readerTheme();
    if (theme === drawn) return;
    drawn = theme;
    // `htmlLabels: false` ist Pflicht, nicht Geschmack: mit HTML-Labels steckt
    // mermaid <foreignObject> ins SVG, und das rendert kein E-Book-Reader und kein
    // Rasterizer. `securityLevel: 'strict'` schaltet Klick-Handler und rohes HTML
    // in Labels ab — der Diagramm-Code stammt aus dem Manuskript. Farben aus der
    // App-Palette, dieselbe wie im Server-Render.
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      htmlLabels: false,
      flowchart: { htmlLabels: false, useMaxWidth: true },
      ...mermaidThemeConfig(theme),
      fontFamily: 'inherit',
    });

    let i = 0;
    for (const el of blocks) {
      const code = (el.textContent || '').trim();
      try {
        const { svg } = await mermaid.render(`share-mmd-${theme}-${i++}`, code);
        let host = el.nextElementSibling;
        if (!host || !host.classList.contains(RENDER_CLASS)) {
          host = document.createElement('div');
          host.className = RENDER_CLASS;
          el.insertAdjacentElement('afterend', host);
        }
        host.innerHTML = svg;
        el.classList.add('mermaid--rendered');
      } catch {
        // Ungueltiges Diagramm: Quelltext stehen lassen, naechstes versuchen.
      }
    }
  }
  // Durchgänge nacheinander: ein Wechsel während des Renderns zeichnet danach neu.
  const redraw = () => { running = (running || Promise.resolve()).then(draw, draw); return running; };

  new MutationObserver(redraw).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', redraw);
  await redraw();
}

setupDiagrams();
