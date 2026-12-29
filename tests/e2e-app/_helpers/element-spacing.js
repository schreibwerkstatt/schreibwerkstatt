// Mindestabstand zwischen Nachbar-Elementen — Prüfung je geöffneter Karte samt
// ihren Reitern, aufgerufen aus der Karten-Schleife von smoke.spec.js.
//
// Warum am gerenderten Bild: spacing-scale.test.mjs prüft nur, DASS ein Abstand
// aus der Token-Skala kommt, nicht ob er passt. `gap: var(--space-2xs)` (2 px)
// zwischen Eingabefeld und Knopf ist dort grün. Die Zwischenstufen tragen
// Pixel-Namen (`--space-3` = 3 px, nicht die dritte Stufe) — wer sie als
// 4-px-Raster liest, schreibt einen Abstand, der praktisch keiner ist.
//
// Geprüft werden nur Paare, bei denen Kleben immer falsch ist:
//   1. zwei umrandete Bedienelemente nebeneinander (Segment-Gruppen ausgenommen)
//   2. Beschriftung über ihrem Feld
//   3. Hinweistext und der nächste sichtbare Block
// Bewusst nicht: Chip-Reihen, Ghost-Icons, zweizeilige Zellen, Diagramme.
//
// Grenze: der Seed ist klein; Formulare und Dialoge hinter einem Klick sieht der
// Rundgang nicht.

const MIN_GAP = 4;

function measure(min) {
  const out = { checked: 0, bad: [] };
  const name = (e) => `${e.tagName.toLowerCase()}${[...e.classList].slice(0, 3).map((c) => '.' + c).join('')}`;
  const CONTROL = 'button, input:not([type=checkbox]):not([type=radio]):not([type=file]), textarea, .combobox-wrap, .seg-toggle';
  // Reihen, deren Knöpfe absichtlich aneinanderstossen.
  const SEGMENT = '.seg-toggle, .tabs, .btn-group, .combobox-wrap, .entity-ref-group';
  const HINT = '.card-hint, .card-form-hint, .card-form-field-note';
  const shown = (e) => e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().height > 1;
  const inFlow = (e) => !['absolute', 'fixed'].includes(getComputedStyle(e).position);
  const bordered = (e) => {
    const c = getComputedStyle(e.matches('.combobox-wrap') ? (e.querySelector('.combobox-trigger') || e) : e);
    return e.matches('.seg-toggle')
      || (parseFloat(c.borderRightWidth) > 0 && !/, 0\)$|transparent/.test(c.borderRightColor));
  };
  const textRect = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
  const check = (gap, a, b, what) => {
    out.checked++;
    // Halbe Pixel aus Schrift-Rundung sind kein Befund.
    if (gap < min - 0.6) out.bad.push(`${what}: ${name(a)} / ${name(b)} in ${name(a.parentElement)} — ${gap.toFixed(1)} px`);
  };

  for (const a of document.querySelectorAll('.layout-main .card *')) {
    if (a.closest('svg, table, [contenteditable=true], .page-content-view') || !shown(a) || !inFlow(a)) continue;
    let b = a.nextElementSibling;
    while (b && (!shown(b) || !inFlow(b))) b = b.nextElementSibling;
    if (!b) continue;
    const A = a.getBoundingClientRect(); const B = b.getBoundingClientRect();
    const sideBySide = B.left >= A.right - 1 && Math.min(A.bottom, B.bottom) - Math.max(A.top, B.top) > 4;
    const stacked = B.top >= A.top + 3 && !sideBySide;

    if (sideBySide && a.matches(CONTROL) && b.matches(CONTROL) && !a.parentElement.closest(SEGMENT)
        && bordered(a) && bordered(b)) check(B.left - A.right, a, b, 'Bedienelemente');
    else if (stacked && a.matches('span, label') && a.textContent.trim()
        && b.matches('input, textarea, .combobox-wrap')) check(B.top - textRect(a).bottom, a, b, 'Beschriftung');
    else if (stacked && a.matches(HINT) && !a.matches('span')) check(B.top - A.bottom + (parseFloat(getComputedStyle(b).paddingTop) || 0), a, b, 'Hinweis');
  }
  return out;
}

// Liefert { checked, bad: string[] } über den Grundzustand und jeden Reiter.
async function checkElementSpacing(page) {
  const total = { checked: 0, bad: [] };
  const run = async (tab) => {
    const r = await page.evaluate(measure, MIN_GAP);
    total.checked += r.checked;
    total.bad.push(...r.bad.map((b) => (tab ? `[${tab}] ${b}` : b)));
  };
  await run('');
  const tabs = await page.evaluate(() => [...document.querySelectorAll('.layout-main .card .tabs')]
    .filter((t) => t.checkVisibility())[0]?.querySelectorAll('.tabs-btn').length || 0);
  for (let i = 0; i < tabs; i++) {
    const label = await page.evaluate((n) => {
      const row = [...document.querySelectorAll('.layout-main .card .tabs')].filter((t) => t.checkVisibility())[0];
      const btn = row?.querySelectorAll('.tabs-btn')[n];
      if (!btn || btn.disabled) return null;
      btn.click();
      return btn.textContent.trim() || String(n);
    }, i);
    if (label === null) continue;
    await page.waitForTimeout(150);
    await run(label);
  }
  return total;
}

module.exports = { checkElementSpacing };
