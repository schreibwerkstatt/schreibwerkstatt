// Alpine-Direktive `x-analysis-stand` — «Stand: heute, 14:41» unter dem Titel jeder Karte aus
// der Komplettanalyse, an einem Ort. Konsument: leeres Element in der `.card-header-titlebar`,
//   <div x-analysis-stand="!cardLoading && $store.jobs.analysisStand.orte"></div>
// In einer Kopfzeile innerhalb der Karte `x-analysis-stand.inline`.
// Wert: { at, model, delta }; ohne `at` bleibt das Element verborgen. Der Tooltip nennt
// genaue Zeit, Modell und ob nur Änderungen gelesen wurden.
//
// «Stand» = wann die KI diesen Bereich zuletzt vollständig ausgewertet hat, nie das
// `updated_at` der Einträge: das setzt auch jede Handänderung (docs/komplett.md «Stand je
// Bereich»). Regel + Gate: DESIGN.md «Stand der Analyse».

import { tRaw } from './i18n.js';
import { fmtDateTime, formatLastRun } from './utils/date.js';

/** { text, tip } zur Anzeige; null = nie ausgewertet. */
export function analysisStandLabel(stand, uiLocale, t = tRaw) {
  const date = formatLastRun(stand?.at, t, uiLocale);
  if (!date) return null;
  const key = 'analysisStand.tip' + (stand.delta ? 'Delta' : '') + (stand.model ? 'Model' : '');
  return { text: t('common.asOf', { date }), tip: t(key, { when: fmtDateTime(stand.at, uiLocale), model: stand.model }) };
}

function render(el, stand, inline) {
  const label = analysisStandLabel(stand, window.Alpine.store('shell')?.uiLocale);
  // Verborgen ohne Klasse: `.card-subline` ist ein Flex-Block und schlüge `hidden`.
  el.classList.toggle('card-subline', !!label && !inline);
  el.hidden = !label;
  if (!label) { el.replaceChildren(); return; }
  const span = document.createElement('span');
  span.className = 'card-timestamp';
  span.textContent = label.text;
  span.setAttribute('data-tip', label.tip);
  el.replaceChildren(span);
}

export function registerAnalysisStand() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.directive('analysis-stand', (el, { expression, modifiers }, { evaluateLater, effect }) => {
    const get = evaluateLater(expression);
    effect(() => { get((stand) => render(el, stand || null, modifiers.includes('inline'))); });
  });
}
