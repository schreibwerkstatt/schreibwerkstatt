// Abstand Reiterleiste → Inhalt gegen die ECHTE App: innerhalb einer Karte beginnt
// der erste sichtbare Inhalt in jedem Reiter gleich weit unter der Leiste (bei der
// senkrechten Leiste: gleich weit unter ihrer Oberkante), sonst springt er beim
// Umschalten. Am gerenderten Bild, weil der Abstand aus Leiste, Panel, Reiterkopf
// und erstem Element entsteht — keine einzelne CSS-Regel zeigt ihn.
//
// Karten mit Leiste ÜBER einer festen Werkzeugzeile (Szenen, Orte, Plot, Motive …)
// fehlen: dort wechselt nur, was unter der Zeile steht.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootSeededBook, json } = require('./_helpers/app');

const KARTEN = [
  { name: 'Figuren', toggle: 'toggleFiguresCard', bar: '.card--figuren .tabs--fullwidth', mind: 5 },
  { name: 'PDF-Export', toggle: 'togglePdfExportCard', bar: '.pdf-export-card .export-tabs', mind: 5 },
  { name: 'EPUB-Export', toggle: 'toggleEpubExportCard', bar: '.epub-export-card .export-tabs', mind: 3 },
  { name: 'Word-Export', toggle: 'toggleDocxExportCard', bar: '.docx-export-card .export-tabs', mind: 3 },
  { name: 'Bucheinstellungen', toggle: 'toggleBookSettingsCard', bar: '.card--book-settings .tabs--rail', mind: 8 },
  { name: 'Profil', toggle: 'toggleUserSettingsCard', bar: '.card--settings-tabs:not(.card--book-settings) .tabs--rail', mind: 5 },
  { name: 'Admin-Einstellungen', toggle: 'toggleAdminSettingsCard', bar: '.card--admin-settings .tabs--rail', mind: 12 },
  { name: 'Nutzung', toggle: 'toggleAdminUsageCard', bar: '.card--admin-usage .tabs--scrollable', mind: 5 },
];

// Abstände je Reiter in px. Gezählt werden Text, Eingabefelder und sichtbare
// Rahmen/Flächen; die unsichtbare Klickfläche eines rahmenlosen Knopfs nicht.
const messen = (bar) => {
  const card = bar.closest('.card');
  const B = bar.getBoundingClientRect();
  const rail = getComputedStyle(bar).flexDirection === 'column';
  let min = Infinity; let was = '';
  for (const e of card.querySelectorAll('*')) {
    if (bar.contains(e) || e.closest('svg') || !(bar.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
    if (!e.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
    const r = e.getBoundingClientRect();
    if (r.height < 2 || r.width < 2 || (rail && r.left < B.right)) continue;
    const c = getComputedStyle(e);
    const sichtbar = (parseFloat(c.borderTopWidth) > 0 && !/, 0\)$/.test(c.borderTopColor))
      || c.backgroundColor !== 'rgba(0, 0, 0, 0)';
    const text = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    // Innenabstand oben zählt mit: Text mit eigenem Padding sieht tiefer aus.
    const top = r.top + (sichtbar ? 0 : parseFloat(c.paddingTop) || 0);
    if ((sichtbar || text || e.matches('input')) && top < min) { min = top; was = `${e.tagName.toLowerCase()}.${[...e.classList].join('.')}`; }
  }
  return { px: Math.round(min - (rail ? B.top : B.bottom)), was };
};

for (const width of [1280, 390]) {
  test(`gleicher Abstand unter der Reiterleiste in jedem Reiter (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const bookId = await bootSeededBook(page);
    const before = await page.evaluate(async (id) => {
      const existing = (await (await fetch(`/figures/${id}`)).json())?.figuren || [];
      await fetch(`/figures/${id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ figuren: [...existing,
          { id: 'fig_tabgap_a', name: 'Tabgap Anna', typ: 'hauptfigur', geburtstag: '1985', beziehungen: [], kapitel: [], eigenschaften: [] }] }),
      });
      return existing;
    }, bookId);
    // Alters-Index mit Lauf: die Stand-Angabe steht dann neben dem Knopf im Reiterkopf.
    await page.route('**/figures/*/alter', json({ figuren: [], scan: { scanned_at: '2026-12-01T10:00:00.000Z' } }));

    const befunde = [];
    try {
      for (const karte of KARTEN) {
        await page.evaluate((t) => { window.__app._closeOtherMainCards?.(null); return window.__app[t](); }, karte.toggle);
        const bar = page.locator(karte.bar).first();
        await expect(bar, karte.name).toBeVisible();
        const tabs = bar.locator('.tabs-btn:visible');
        const n = await tabs.count();
        expect(n, `${karte.name}: Reiter`).toBeGreaterThanOrEqual(karte.mind);
        const werte = [];
        for (let i = 0; i < n; i++) {
          await tabs.nth(i).evaluate((b) => b.click());
          await expect(tabs.nth(i)).toHaveClass(/tabs-btn--active/);
          // Ladezustände und Aufklapp-Übergänge abwarten: zwei gleiche Messungen.
          let m; let vorher;
          await expect.poll(async () => { vorher = m?.px; m = await bar.evaluate(messen); return m.px === vorher; },
            { intervals: [150] }).toBe(true);
          werte.push({ reiter: (await tabs.nth(i).textContent()).trim().replace(/\s+/g, ' '), ...m });
        }
        // Häufigster Wert = Soll der Karte; 1 px aus Schrift-Rundung ist kein Befund.
        const haeufig = (v) => werte.filter((w) => w.px === v).length;
        const soll = werte.map((w) => w.px).sort((a, b) => haeufig(b) - haeufig(a) || a - b)[0];
        for (const w of werte) {
          if (Math.abs(w.px - soll) > 1) befunde.push(`${karte.name} / ${w.reiter}: ${w.px} statt ${soll} px (${w.was})`);
        }
      }
      expect(befunde).toEqual([]);
    } finally {
      await page.evaluate(async ({ id, before }) => {
        await fetch(`/figures/${id}`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ figuren: before, allow_empty: true }),
        });
      }, { id: bookId, before });
    }
  });
}
