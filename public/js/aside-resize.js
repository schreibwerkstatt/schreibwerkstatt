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
// (`--aside-w-min/-max`); die CSS deckelt zusätzlich auf 50vw. Während des
// Ziehens steht die Breite nur am Split (`liveColumn`), danach geht die
// gerenderte nach <html>: über den vw-Deckel hinaus gezogen gilt der Deckel.
import { trackLayout } from './usage-layout.js';
import { bindColumnResize, liveColumn } from './column-resize.js';
import { trackAsideDrop } from './aside-drop.js';
import { lsGet, lsSet, lsRemove } from './safe-storage.js';
import { moveLayout } from './app/layout-move.js';
import { shown } from './app/pane-focus.js';

const KEY = 'aside-width';
const VAR = '--aside-w-user';

const STACK_KEY = 'aside-stack-top';
const STACK_VAR = '--aside-stack-top';
const STACK_MIN = 20;
const STACK_MAX = 75;
// Feste Stufen (⌘/Strg+F6, Menü am Titel): Anteil der oberen Leiste an der Höhe
// ohne den Griff, in der Reihenfolge des Kürzels.
const STACK_LEVELS = { top: 2 / 3, equal: 1 / 2, bottom: 1 / 3 };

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
    trackAsideDrop(split);
    const MIN = token('--aside-w-min');
    const MAX = token('--aside-w-max');
    const live = liveColumn(() => [split]);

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
      apply: (w) => live.set(Math.max(MIN, Math.min(MAX, Math.round(w))) + 'px'),
      persist: () => {
        if (!live.active) return;
        const actual = measure(split);
        if (actual > 0) {
          root().style.setProperty(VAR, actual + 'px');
          lsSet(KEY, String(actual));
        }
        live.clear();
      },
      reset: () => {
        root().style.removeProperty(VAR);
        lsRemove(KEY);
      },
    });
  });
}

// Was gerade zu sehen ist; null = es stehen keine zwei übereinander.
function stackNow() {
  const handle = [...document.querySelectorAll('.aside-stack-handle')].find(shown);
  if (!handle) return null;
  const { top, height } = handle.parentElement.getBoundingClientRect();
  const free = height - handle.offsetHeight;
  if (free <= 0) return null;
  return {
    handle, top: (handle.getBoundingClientRect().top - top) / free, rest: 100 * free / height,
    chatOnTop: !!handle.parentElement.querySelector('.card--chat.aside-split-aside--top'),
  };
}

/** Stufe nach der, die dem Anteil `top` am nächsten liegt. */
export function nextStackLevel(top) {
  const names = Object.keys(STACK_LEVELS);
  const dist = (n) => Math.abs(STACK_LEVELS[n] - top);
  const nearest = names.reduce((a, b) => (dist(b) < dist(a) ? b : a));
  return names[(names.indexOf(nearest) + 1) % names.length];
}

/** Stufe, auf der die beiden Leisten stehen, sonst null (von Hand gezogen, Standard). */
export function stackLevel() {
  const now = stackNow();
  return (now && Object.keys(STACK_LEVELS).find(n => Math.abs(STACK_LEVELS[n] - now.top) < 0.015)) || null;
}

/** Höhe der beiden Leisten auf eine Stufe setzen, ohne Angabe auf die nächste.
 *  false = es stehen keine zwei übereinander. */
export function setStackLevel(level = null) {
  const now = stackNow();
  if (!now) return false;
  const top = STACK_LEVELS[level || nextStackLevel(now.top)] * now.rest;
  const share = Math.round(100 * (now.chatOnTop ? now.rest - top : top)) / 100;
  moveLayout(() => root().style.setProperty(STACK_VAR, share + '%'));
  lsSet(STACK_KEY, String(share));
  now.handle.setAttribute('aria-valuenow', String(Math.round(10 * top) / 10));
  trackLayout('stack-resize');
  return true;
}

// Grenze zwischen zwei Leisten übereinander (`.aside-split-stack`): Anteil der
// oberen in Prozent der gemeinsamen Höhe, damit er auf jedem Bildschirm passt.
// Steht der Chat oben, ist es der Anteil der unteren (aside-split.css).
//   <div class="aside-stack-handle" x-aside-stack-resize></div>
function registerStackResize() {
  const saved = parseFloat(lsGet(STACK_KEY));
  if (Number.isFinite(saved)) root().style.setProperty(STACK_VAR, saved + '%');

  window.Alpine.directive('aside-stack-resize', (handle, _, { evaluateLater, effect }) => {
    const label = evaluateLater("$app.t('aside.stackHandle')");
    const tip = evaluateLater("$app.t('aside.stackTip')");
    effect(() => label(v => handle.setAttribute('aria-label', v)));
    effect(() => tip(v => { handle.dataset.tip = v; }));
    handle.dataset.hotkey = 'asideSplit';
    const splitLabel = evaluateLater("$app.t('aside.split')");
    effect(() => splitLabel(v => { handle.dataset.hotkeyLabel = v; }));
    const box = () => handle.parentElement.getBoundingClientRect();
    const live = liveColumn(() => handle.parentElement.querySelectorAll('.aside-split-aside--top'));
    const chatOnTop = () => !!handle.parentElement.querySelector('.card--chat.aside-split-aside--top');
    let share = 0;
    let rest = null; // Chat oben: was neben dem Griff für beide bleibt, in Prozent
    bindColumnResize(handle, {
      axis: 'y',
      min: STACK_MIN,
      max: STACK_MAX,
      steps: [2, 10],
      scale: () => 100 / (box().height || 1),
      measure: () => Math.round(1000 * (handle.getBoundingClientRect().top - box().top) / (box().height || 1)) / 10,
      apply: (pct) => {
        if (!live.active) rest = chatOnTop() ? 100 - 100 * handle.offsetHeight / (box().height || 1) : null;
        share = Math.max(STACK_MIN, Math.min(STACK_MAX, rest === null ? pct : rest - pct));
        live.set((rest === null ? share : rest - share) + '%');
      },
      persist: () => {
        if (!live.active) return;
        root().style.setProperty(STACK_VAR, share + '%');
        live.clear();
        lsSet(STACK_KEY, String(share));
        trackLayout('stack-resize');
      },
      reset: () => {
        root().style.removeProperty(STACK_VAR);
        lsRemove(STACK_KEY);
      },
    });
  });
}
