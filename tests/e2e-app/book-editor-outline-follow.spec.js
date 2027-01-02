// Inhaltsverzeichnis des Bucheditors beim Scrollen (cards/book-editor/outline.js):
// Markierung und Nachführen der Liste gehören ins selbe Bild. Scrollt die Liste
// erst ein Bild später, hüpft die Markierung bei jedem Abschnitt aus dem Rahmen
// und zurück — bei schnellem Scrollen flackert das Verzeichnis.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');
const { card, openBookEditor } = require('./_helpers/book-editor');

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

// Abschnitte ausserhalb des Bilds tragen nur eine Schätzhöhe (`content-visibility`,
// book-editor-render.css). Bekämen sie ihre echte erst während des sanften
// Scrollens, ruckelte es und der Sprung endete weit neben dem Ziel.
test.describe('Frisch geöffnet', () => {
  test.use({ freshApp: true });

  // Sprung auslösen (`via`: Klick im Verzeichnis oder Suchtreffer) und bis zum
  // Stillstand je Bild die Dokumenthöhe mitschreiben.
  const jump = (page, via, index) => page.evaluate(async ([how, i]) => {
    const rows = [...document.querySelectorAll('[data-outline-row]')];
    const id = rows.at(i).dataset.outlineRow;
    const d = window.Alpine.$data(document.querySelector('.card--bookeditor'));
    let target = document.querySelector(`[data-outline-page-id="${id}"]`);
    if (how === 'outline') rows.at(i).click();
    else {
      d.findOpen = true;
      d.findTerm = target.querySelector('.book-editor-page-body').textContent.match(/\p{L}{5,}/u)[0];
      d.recomputeFindMatches();
      const at = d.findMatches.findIndex((m) => String(m.pageId) === id);
      const m = d.findMatches[at];
      target = document.createRange();
      target.setStart(m.startNode, m.startOffset);
      target.setEnd(m.endNode, m.endOffset);
      d._selectMatch(at);
    }
    const root = document.scrollingElement;
    const heights = new Set();
    let last = null;
    let moved = 0;
    for (let still = 0, n = 0; still < 20 && n < 400; n++) {
      await new Promise((r) => requestAnimationFrame(r));
      heights.add(root.scrollHeight);
      if (root.scrollTop === last) still++;
      else { still = 0; moved++; }
      last = root.scrollTop;
    }
    return { rows: rows.length, heights: heights.size, moved, top: target.getBoundingClientRect().top };
  }, [via, index]);

  // Ein Abschnitt steht oben, ein Suchtreffer in der Bildmitte (Fenster 700 px).
  for (const [via, name, min, max] of [['outline', 'Klick im Verzeichnis', -1, 120], ['find', 'Suchtreffer', 250, 450]]) {
    test(`${name}: Höhen stehen vor dem Gleiten fest, Ziel steht im Bild`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 700 });
      await bootApp(page);
      await selectSeededBook(page);
      // Vor dem Öffnen: ein einmal gerenderter Abschnitt behielte seine gemerkte Höhe.
      // Schätzhöhe über der Vorausschau des Browsers, sonst rendert er das kleine
      // Testbuch gleich beim Öffnen ganz.
      await page.addStyleTag({ content: '.book-editor-page-body { min-height: 7000px !important; } .book-editor-row { contain-intrinsic-block-size: auto 4000px !important; }' });
      await page.evaluate(() => window.__app.toggleBookEditorCard());
      await expect(card(page).locator('.book-editor-page-body').first()).toBeVisible({ timeout: 15000 });
      await page.waitForTimeout(300);

      const down = await jump(page, via, -2);
      const up = await jump(page, via, 0);

      expect(down.rows).toBeGreaterThan(3);
      for (const [dir, r] of Object.entries({ down, up })) {
        expect(r.moved, `${dir}: gleitet statt zu springen`).toBeGreaterThan(5);
        expect(r.heights, `${dir}: Dokumenthöhe wechselt während des Gleitens`).toBe(1);
        // Ganz oben im Dokument kommt ein Treffer nicht bis zur Mitte.
        if (dir === 'down' || via === 'outline') expect(r.top, `${dir}: Ziel im Bild`).toBeGreaterThanOrEqual(min);
        expect(r.top, `${dir}: Ziel im Bild`).toBeLessThan(max);
      }
    });
  }
});
