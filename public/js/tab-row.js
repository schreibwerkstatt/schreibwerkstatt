// x-tab-row — EIN Kern für jede `.tabs`-Reihe (DESIGN.md «Tabs / Modus-Toggle»):
// aktiver Zustand, ARIA, Klick, Pfeiltasten, Mausrad und Mitscrollen.
// `Alpine.data('tabs')` (tabs.js) setzt für Tab+Panel-Sets darauf auf.
//
//   <div class="tabs" :aria-label="$app.t('orte.viewLabel')"
//        x-tab-row="{ value: viewMode, set: m => viewMode = m }">
//     <template x-for="m in ['list','grid']" :key="m">
//       <button type="button" class="tabs-btn" :data-tab="m" x-text="…"></button>
//     </template>
//   </div>
//
// - `value`  aktiver Schlüssel. `null` = keiner aktiv; `''` ist ein gültiger
//            Schlüssel (Filter «Alle»: `data-tab=""`).
// - `set`    bekommt den Schlüssel des gewählten Knopfs (immer String).
// - Reihe ohne Modifier = Ansicht/Reiter: role=tablist, aria-selected, nur der
//   aktive Reiter ist Tab-Stopp, Pfeile/Home/End wechseln.
// - `x-tab-row.filter` = Filter/Umfang derselben Ansicht: role=group,
//   aria-pressed, jeder Knopf bleibt Tab-Stopp. Mit `toggle: true` wählt ein
//   Klick auf den aktiven Knopf ab (`set('')`).
//
// Eine Direktive statt x-data, weil ein eigener Scope `$root` für alles darin
// (Board, Graph) auf die Reihe verböge. Der Name der Reihe (`:aria-label` oder
// `aria-labelledby`) steht im Markup; gegated: tabs-single-place.test.mjs.

import { hasCommandModifier } from './utils/keys.js';

const NAV_KEYS = ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'];
// Rand, der beim Mitscrollen frei bleibt: so ist der Nachbar-Reiter angeschnitten
// zu sehen und der Rand-Schatten (tabs.css) liegt nicht auf dem aktiven.
const REVEAL_MARGIN = 28;

// Ziel-Index einer Pfeil-/Home-/End-Taste, umlaufend. `cur` = -1 ohne aktiven Reiter.
export function nextTabIndex(key, cur, count) {
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (cur < 0) return 0;
  // Hoch/Runter zusätzlich: als senkrechte Leiste (`.tabs--rail`) liegt die
  // Reihe übereinander, und beide Paare zu nehmen erspart das Wissen, welche
  // Ausrichtung das CSS gerade zeigt.
  const step = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1;
  return (cur + step + count) % count;
}

// Neue Scrollposition, damit [left, right] (relativ zum sichtbaren Teil der
// Reihe) ganz zu sehen ist; unverändert, wenn es das schon ist.
export function revealScrollLeft({ scrollLeft, width, left, right }) {
  if (left < 0) return Math.max(0, scrollLeft + left - REVEAL_MARGIN);
  if (right > width) return scrollLeft + right - width + REVEAL_MARGIN;
  return scrollLeft;
}

const buttonsOf = (row) => [...row.querySelectorAll('[data-tab]')];
const isUsable = (btn) => !btn.disabled && btn.style.display !== 'none';

function onKeydown(row, e) {
  // Alt+Pfeil ist «Zurück» im Browser, Cmd+Pfeil Zeilenanfang/-ende.
  if (!NAV_KEYS.includes(e.key) || hasCommandModifier(e)) return;
  const btns = buttonsOf(row).filter(isUsable);
  if (!btns.length) return;
  const next = btns[nextTabIndex(e.key, btns.findIndex((b) => b.getAttribute('aria-selected') === 'true'), btns.length)];
  e.preventDefault();
  next.focus();
  next.click();
}

// Mausrad → horizontal scrollen. Die Reihe scrollt ohne sichtbare Scrollbar
// (tabs.css); ein Rad ohne Shift liefert nur deltaY und käme sonst nie an die
// hinteren Reiter. Am Anschlag scrollt die Seite wie gewohnt weiter.
function onWheel(row, e) {
  const max = row.scrollWidth - row.clientWidth;
  if (max <= 0 || e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
  const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
  if ((dy < 0 && row.scrollLeft <= 0) || (dy > 0 && row.scrollLeft >= max - 1)) return;
  e.preventDefault();
  row.scrollLeft += dy;
}

// Nur die Reihe scrollen, nie die Seite (darum kein scrollIntoView).
function reveal(row) {
  if (row.scrollWidth <= row.clientWidth) return;
  const btn = row.querySelector('.tabs-btn--active');
  if (!btn) return;
  const r = row.getBoundingClientRect();
  const b = btn.getBoundingClientRect();
  row.scrollLeft = revealScrollLeft({
    scrollLeft: row.scrollLeft, width: r.width, left: b.left - r.left, right: b.right - r.left,
  });
}

function setAttr(el, name, value) {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

export function registerTabRow() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.directive('tab-row', (row, { expression, modifiers }, { evaluateLater, effect, cleanup }) => {
    const isFilter = modifiers.includes('filter');
    const read = evaluateLater(expression);
    let spec = {};
    let shown = null;

    const isActive = (btn) => spec.value != null && btn.dataset.tab === String(spec.value);

    // Idempotent: läuft bei jedem Wertwechsel und wenn Knöpfe dazukommen
    // (x-for), gesperrt oder ausgeblendet werden (x-show).
    const sync = () => {
      const btns = buttonsOf(row);
      const active = btns.find(isActive) || null;
      // Tab-Stopp der Tabliste: der aktive Reiter; ist er weg, der erste
      // erreichbare — sonst käme die Tastatur gar nicht mehr in die Reihe.
      const stop = active && isUsable(active) ? active : btns.find(isUsable);
      for (const btn of btns) {
        btn.classList.toggle('tabs-btn--active', btn === active);
        if (isFilter) {
          setAttr(btn, 'aria-pressed', String(btn === active));
        } else {
          setAttr(btn, 'role', 'tab');
          setAttr(btn, 'aria-selected', String(btn === active));
          setAttr(btn, 'tabindex', btn === stop ? '0' : '-1');
        }
      }
      if (active !== shown) { shown = active; reveal(row); }
    };

    row.setAttribute('role', isFilter ? 'group' : 'tablist');

    const onClick = (e) => {
      const btn = e.target.closest?.('[data-tab]');
      if (!btn || !row.contains(btn) || btn.disabled) return;
      spec.set?.(spec.toggle && isActive(btn) ? '' : btn.dataset.tab);
    };
    const keydown = (e) => onKeydown(row, e);
    const wheel = (e) => onWheel(row, e);
    row.addEventListener('click', onClick);
    if (!isFilter) row.addEventListener('keydown', keydown);
    row.addEventListener('wheel', wheel, { passive: false });

    effect(() => read((next) => { spec = next || {}; sync(); }));

    const mutations = new MutationObserver(sync);
    mutations.observe(row, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-tab', 'disabled', 'style'] });
    // Karte wird eingeblendet (Breite 0 → n) oder das Fenster schmaler: der
    // aktive Reiter kann erst jetzt gemessen werden.
    let width = 0;
    const sizes = new ResizeObserver(() => {
      if (row.clientWidth === width) return;
      width = row.clientWidth;
      if (width) reveal(row);
    });
    sizes.observe(row);

    cleanup(() => {
      mutations.disconnect();
      sizes.disconnect();
      row.removeEventListener('click', onClick);
      row.removeEventListener('keydown', keydown);
      row.removeEventListener('wheel', wheel);
    });
  });
}
