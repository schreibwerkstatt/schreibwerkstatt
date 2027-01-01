// Breite der Leiste eines `.aside-split` per Griff (layout/aside-split.css).
//
//   <div class="aside-split" x-aside-resize :class="{ 'aside-split--on': offen }">
//
// Optionaler Wert = Kürzel-ID für den Hinweis nach dem Ziehen (shortcut-hint.js):
// `x-aside-resize="'asideZoom'"`, nur wo «Leiste kurz gross» gilt (Notebook-Editor,
// Chat neben Plot-Werkstatt, Ideen-Board und Recherche).
//
// Die Direktive hängt den Griff an das Split-Element; die CSS setzt ihn an die
// Spaltengrenze und zeigt ihn nur, solange die Leiste daneben steht. Eine
// Breite für alle Leisten: der Griff schreibt `--aside-w-user` auf <html>,
// gespeichert in localStorage('aside-width'). Ohne Eintrag gilt die `--aside-w`
// des Splits (Default bzw. `-wide`). Grenzen nur in tokens/spacing.css
// (`--aside-w-min/-max`); die CSS deckelt zusätzlich auf 50vw. Wie beim
// Seitenbaum wird nach jedem Setzen die gerenderte Breite zurückgeschrieben,
// sonst hätte der Rückweg über den vw-Deckel hinaus eine tote Zone.
import { trackLayout } from './usage-layout.js';
import { bindColumnResize } from './column-resize.js';
import { lsGet, lsSet, lsRemove } from './safe-storage.js';

const KEY = 'aside-width';
const VAR = '--aside-w-user';

const STACK_KEY = 'aside-stack-top';
const STACK_VAR = '--aside-stack-top';
const STACK_MIN = 20;
const STACK_MAX = 75;

const root = () => document.documentElement;
const token = (name) => parseFloat(getComputedStyle(root()).getPropertyValue(name));

// Gerenderte Breite der Leistenspalte: letzte Spur des Rasters.
function measure(split) {
  const cols = getComputedStyle(split).gridTemplateColumns.split(' ');
  const w = parseFloat(cols[cols.length - 1]);
  return cols.length > 1 && Number.isFinite(w) ? Math.round(w) : 0;
}

export function registerAsideResize() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  const saved = parseInt(lsGet(KEY), 10);
  if (Number.isFinite(saved)) root().style.setProperty(VAR, saved + 'px');
  registerStackResize();

  window.Alpine.directive('aside-resize', (split, { expression }, { evaluateLater, effect }) => {
    if (split.querySelector(':scope > .aside-split-handle')) return;
    const MIN = token('--aside-w-min');
    const MAX = token('--aside-w-max');
    const set = (w) => root().style.setProperty(VAR, Math.max(MIN, Math.min(MAX, Math.round(w))) + 'px');

    const handle = document.createElement('div');
    handle.className = 'aside-split-handle';
    // Reaktiv: index.html initialisiert die Direktive vor dem Laden der Locale.
    const label = evaluateLater("$app.t('aside.resizeHandle')");
    const tip = evaluateLater("$app.t('colResize.tip')");
    effect(() => label(v => handle.setAttribute('aria-label', v)));
    effect(() => tip(v => { handle.dataset.tip = v; }));
    if (expression) {
      evaluateLater(expression)(id => { handle.dataset.hotkey = id; });
      const zoomLabel = evaluateLater("$app.t('palette.action.asideZoom')");
      effect(() => zoomLabel(v => { handle.dataset.hotkeyLabel = v; }));
    }
    split.appendChild(handle);

    bindColumnResize(handle, {
      min: MIN,
      max: MAX,
      grow: -1,
      measure: () => measure(split),
      apply: (w) => {
        set(w);
        const actual = measure(split);
        if (actual > 0) root().style.setProperty(VAR, actual + 'px');
      },
      persist: () => {
        const cur = parseInt(root().style.getPropertyValue(VAR), 10);
        if (Number.isFinite(cur)) lsSet(KEY, String(cur));
      },
      reset: () => {
        root().style.removeProperty(VAR);
        lsRemove(KEY);
      },
    });
  });
}

// Grenze zwischen zwei Leisten übereinander (`.aside-split-stack`): Anteil der
// oberen in Prozent der gemeinsamen Höhe, damit er auf jedem Bildschirm passt.
//   <div class="aside-stack-handle" x-aside-stack-resize></div>
function registerStackResize() {
  const saved = parseFloat(lsGet(STACK_KEY));
  if (Number.isFinite(saved)) root().style.setProperty(STACK_VAR, saved + '%');

  window.Alpine.directive('aside-stack-resize', (handle, _, { evaluateLater, effect }) => {
    const label = evaluateLater("$app.t('aside.stackHandle')");
    const tip = evaluateLater("$app.t('aside.stackTip')");
    effect(() => label(v => handle.setAttribute('aria-label', v)));
    effect(() => tip(v => { handle.dataset.tip = v; }));
    const box = () => handle.parentElement.getBoundingClientRect();
    bindColumnResize(handle, {
      axis: 'y',
      min: STACK_MIN,
      max: STACK_MAX,
      steps: [2, 10],
      scale: () => 100 / (box().height || 1),
      measure: () => Math.round(1000 * (handle.getBoundingClientRect().top - box().top) / (box().height || 1)) / 10,
      apply: (pct) => root().style.setProperty(STACK_VAR, Math.max(STACK_MIN, Math.min(STACK_MAX, pct)) + '%'),
      persist: () => {
        lsSet(STACK_KEY, String(parseFloat(root().style.getPropertyValue(STACK_VAR))));
        trackLayout('stack-resize');
      },
      reset: () => {
        root().style.removeProperty(STACK_VAR);
        lsRemove(STACK_KEY);
      },
    });
  });
}
