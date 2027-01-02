// Breite der Leiste eines `.aside-split` per Griff (layout/aside-split.css).
//
//   <div class="aside-split" x-aside-resize :class="asideSplitClass('…')">
//
// Optionaler Wert = Kürzel-ID für den Hinweis nach dem Ziehen (shortcut-hint.js):
// `x-aside-resize="'asideZoom'"`, nur wo «Leiste kurz gross» gilt (Notebook-Editor, Kapitelbewertung,
// Chat neben Plot-Werkstatt, Ideen-Board und Recherche).
//
// Die Direktive hängt den Griff an das Split-Element; die CSS setzt ihn an die
// Spaltengrenze und zeigt ihn nur, solange die Leiste daneben steht. Eine
// Breite für alle Leisten: der Griff schreibt `--aside-w-user` auf <html>,
// gespeichert am Konto (app/layout-prefs.js, `asideWidth`). Ohne Eintrag gilt die `--aside-w`
// des Splits (Default bzw. `-wide`). Grenzen nur in tokens/spacing.css
// (`--aside-w-min/-max`); die CSS deckelt zusätzlich auf 50vw. Während des
// Ziehens steht die Breite nur am Split (`liveColumn`), danach geht die
// gerenderte nach <html>: über den vw-Deckel hinaus gezogen gilt der Deckel.
import { trackLayout } from './usage-layout.js';
import { bindColumnResize, liveColumn, storedColumnWidth } from './column-resize.js';
import { trackAsideDrop } from './aside-drop.js';
import { setLayoutPref, showLayoutPref } from './app/layout-prefs.js';
import { moveLayout } from './app/layout-move.js';
import { shown } from './app/pane-focus.js';

const STACK_MIN = 20;
const STACK_MAX = 75;
// Feste Stufen (⌘/Strg+F6, Menü im Kopf): Anteil der oberen Leiste an der Höhe
// ohne den Griff, in der Reihenfolge des Kürzels.
const STACK_LEVELS = { top: 2 / 3, equal: 1 / 2, bottom: 1 / 3 };

// Gerenderte Breite der Leistenspalte: letzte Spur des Rasters.
function measure(split) {
  const cols = getComputedStyle(split).gridTemplateColumns.split(' ');
  const w = parseFloat(cols[cols.length - 1]);
  return cols.length > 1 && Number.isFinite(w) ? Math.round(w) : 0;
}

export function registerAsideResize() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  showLayoutPref('asideWidth');
  registerStackResize();

  window.Alpine.directive('aside-resize', (split, { expression }, { evaluateLater, effect }) => {
    if (split.querySelector(':scope > .aside-split-handle')) return;
    trackAsideDrop(split);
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
      ...storedColumnWidth({
        field: 'asideWidth', minVar: '--aside-w-min', maxVar: '--aside-w-max',
        targets: () => [split], measure: () => measure(split),
      }),
      grow: -1,
    });
  });
}

// Steht der Chat oben, gilt der gespeicherte Anteil der unteren (aside-split.css).
const chatOnTop = () => window.__app?.asideTop === 'chat';

// Was gerade zu sehen ist; null = es stehen keine zwei übereinander.
function stackNow() {
  const handle = [...document.querySelectorAll('.aside-stack-handle')].find(shown);
  if (!handle) return null;
  const { top, height } = handle.parentElement.getBoundingClientRect();
  const free = height - handle.offsetHeight;
  if (free <= 0) return null;
  return {
    handle, top: (handle.getBoundingClientRect().top - top) / free, rest: 100 * free / height,
    chatOnTop: chatOnTop(),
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
  moveLayout(() => setLayoutPref('asideStackTop', share));
  now.handle.setAttribute('aria-valuenow', String(Math.round(10 * top) / 10));
  trackLayout('stack-resize');
  return true;
}

// Grenze zwischen zwei Leisten übereinander (`.aside-split-stack`): Anteil der
// oberen in Prozent der gemeinsamen Höhe, damit er auf jedem Bildschirm passt.
// Steht der Chat oben, ist es der Anteil der unteren (aside-split.css).
//   <div class="aside-stack-handle" x-aside-stack-resize></div>
function registerStackResize() {
  showLayoutPref('asideStackTop');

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
        setLayoutPref('asideStackTop', Math.round(100 * share) / 100);
        live.clear();
        trackLayout('stack-resize');
      },
      cancel: () => live.clear(),
      reset: () => setLayoutPref('asideStackTop', null),
    });
  });
}
