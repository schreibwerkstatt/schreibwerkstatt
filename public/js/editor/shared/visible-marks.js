// Highlight-Marken eines Editors nur im sichtbaren Band registrieren.
//
// WARUM: Chromium prüft und malt bei JEDER Textänderung alle Ranges neu, die in
// `CSS.highlights` stehen — auch die ausserhalb des Bildschirms. 132 Namens-
// Marken auf einem 33K-Abschnitt kosteten so ~15 ms je Taste (CPU 4× gedrosselt).
// Hier liegen alle Marken des Abschnitts als Ranges vor (Klick-Tests, Zähler und
// Popover der Aufrufer arbeiten damit weiter), registriert ist nur, was der
// Bildschirm ± eine Bandhöhe zeigt; Scroll und Grössenänderung führen nach.
//
// Konsumenten: Figuren/Orte (notebook/entities.js, nur Edit-Modus) und
// LanguageTool in Notebook, Focus und Android-Client (cards/editor-spellcheck/
// visible-buckets.js). Das Lektorat (lektorat-live.js, stabilisiert) hat dieselbe
// Regel als eigene Fassung.

// Erst in der Tipp-Pause, nicht je Taste: das Nachführen misst jede Marke.
const INPUT_DEBOUNCE_MS = 350;

/**
 * @param {Element} root  Edit-Container (scrollt selbst oder mit einem Vorfahren).
 * @param {{ add(key: string, range: Range): void, remove(key: string, range: Range): void }} sink
 *   Trägt eine Range in ihr Highlight ein bzw. nimmt sie heraus.
 */
export function createVisibleMarks(root, sink) {
  const marks = new Map(); // Range → key
  const shown = new Set();
  let abort = null;
  let resizeObs = null;
  let attrObs = null;
  let raf = 0;
  let inputTimer = 0;
  let origin = 0; // Lage des Inhalts im Fenster beim letzten vollen Durchgang
  let win = null; // Band des laufenden Durchgangs, gilt bis zum nächsten Frame

  // null = noch ohne Layout (Edit-Modus gerade erst eingeblendet): jede Stelle
  // läge bei 0. Der ResizeObserver zieht nach, sobald der Editor steht.
  function measureBand() {
    const box = root.getBoundingClientRect();
    if (!box.height) return null;
    const top = Math.max(box.top, 0);
    const bottom = Math.min(box.bottom, window.innerHeight);
    const band = Math.max(bottom - top, window.innerHeight / 2);
    return { lo: top - band, hi: bottom + band };
  }

  function sync(range, key) {
    let on = false;
    if (win) {
      const r = range.getBoundingClientRect();
      on = r.bottom >= win.lo && r.top <= win.hi;
    }
    if (on === shown.has(range)) return;
    if (on) { shown.add(range); sink.add(key, range); } else { shown.delete(range); sink.remove(key, range); }
  }

  const contentTop = () => root.getBoundingClientRect().top - root.scrollTop;

  function update() {
    raf = 0;
    win = measureBand();
    origin = contentTop();
    for (const [range, key] of marks) sync(range, key);
    win = null;
  }

  function schedule() {
    if (!raf) raf = requestAnimationFrame(update);
  }

  // Scroll: das Band reicht je eine Bandhöhe über den Bildschirm hinaus, neu
  // gemessen wird darum erst nach einer halben. Die Schreiblinie des Focus-
  // Editors scrollt bei jedem Zeilenwechsel — ohne Schwelle mässe jeder Frame
  // alle Marken.
  function onScroll() {
    const visible = Math.min(root.clientHeight, window.innerHeight);
    if (Math.abs(contentTop() - origin) >= visible / 2) schedule();
  }

  function start() {
    if (abort) return;
    origin = contentTop();
    abort = new AbortController();
    const { signal } = abort;
    // Capture: erreicht auch den Scroll des Editors selbst und der Vollbild-Karte.
    window.addEventListener('scroll', onScroll, { capture: true, passive: true, signal });
    window.addEventListener('resize', schedule, { passive: true, signal });
    // Umbau über dem Band (Löschen, Einfügen) holt Marken ins Bild, bevor der
    // Aufrufer nach der Tipp-Pause neu rechnet.
    root.addEventListener('input', () => {
      clearTimeout(inputTimer);
      inputTimer = setTimeout(schedule, INPUT_DEBOUNCE_MS);
    }, { signal });
    if (typeof ResizeObserver !== 'undefined') {
      resizeObs = new ResizeObserver(schedule);
      resizeObs.observe(root);
    }
    // Schrift-Zoom und Breitenanpassung brechen den Text neu um, ohne dass sich
    // die Editor-Box (max-height) ändern muss.
    attrObs = new MutationObserver(schedule);
    attrObs.observe(root, { attributes: true, attributeFilter: ['style', 'class'] });
  }

  function stop() {
    abort?.abort();
    abort = null;
    resizeObs?.disconnect();
    resizeObs = null;
    attrObs?.disconnect();
    attrObs = null;
    clearTimeout(inputTimer);
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  function remove(range) {
    const key = marks.get(range);
    if (key === undefined) return;
    marks.delete(range);
    if (shown.delete(range)) sink.remove(key, range);
    if (!marks.size) stop();
  }

  return {
    /** Mehrere Marken `[key, range]` auf einmal: das Band wird einmal vermessen. */
    addAll(entries) {
      if (!entries.length) return;
      start();
      win = measureBand();
      for (const [key, range] of entries) { marks.set(range, key); sync(range, key); }
      win = null;
    },
    remove,
    clear() {
      for (const range of shown) sink.remove(marks.get(range), range);
      marks.clear();
      shown.clear();
      stop();
    },
    get size() { return marks.size; },
  };
}
