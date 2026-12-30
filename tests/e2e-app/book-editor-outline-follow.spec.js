// Inhaltsverzeichnis des Bucheditors beim Scrollen (cards/book-editor/outline.js):
// Markierung und Nachführen der Liste gehören ins selbe Bild. Scrollt die Liste
// erst ein Bild später, hüpft die Markierung bei jedem Abschnitt aus dem Rahmen
// und zurück — bei schnellem Scrollen flackert das Verzeichnis.
const { test, expect } = require('./_helpers/warm-app');
const { openBookEditor } = require('./_helpers/book-editor');

test('Markierter Eintrag steht im sichtbaren Teil, sobald er markiert ist', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 500 });
  await openBookEditor(page);
  // Niedriges Verzeichnis: auch das kleine Testbuch läuft darin über.
  const style = await page.addStyleTag({ content: '.book-editor-outline { max-height: 110px !important; }' });

  const seen = await page.evaluate(async () => {
    const outline = document.querySelector('.book-editor-outline');
    const cards = [...document.querySelectorAll('.book-editor-page-card')];
    const out = [];
    // Microtask nach dem Umsetzen der Klasse, also vor dem Malen dieses Bilds.
    const mo = new MutationObserver(() => {
      const row = outline.querySelector('.book-editor-outline-page--active');
      if (!row) return;
      const o = outline.getBoundingClientRect();
      const r = row.getBoundingClientRect();
      out.push({ name: row.textContent.trim(), inside: r.top >= o.top && r.bottom <= o.bottom });
    });
    mo.observe(outline, { subtree: true, attributes: true, attributeFilter: ['class'] });
    for (const c of cards) {
      c.scrollIntoView({ block: 'start', behavior: 'instant' });
      await new Promise((r) => setTimeout(r, 80));
    }
    mo.disconnect();
    return { out, moved: outline.scrollTop };
  });
  await style.evaluate((el) => el.remove());

  expect(seen.moved, 'das Verzeichnis musste nachführen').toBeGreaterThan(0);
  expect(seen.out.length).toBeGreaterThan(2);
  expect(seen.out.filter((s) => !s.inside), 'markiert, aber ausserhalb').toEqual([]);
});
