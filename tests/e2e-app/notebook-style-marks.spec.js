// Live-Stilmarkierungen im Notebook-Editor gegen die ECHTE App
// (docs/notebook-editor.md «Stilmarkierungen»).
//
// Warum E2E: die harten Anforderungen hängen an der Highlight-API, echter
// Tastatur und der Save-Pipeline — Markierungen nie im gespeicherten HTML, nie
// im Editor-DOM, Tippen über die entprellte Neuberechnung ohne Caret-Sprung.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { EDIT_SEL, enterNotebookEdit, seedCaret, readHtml } = require('./_helpers/notebook');

const LONG = 'Er ging am Morgen durch die Stadt und sah die Häuser und die Bäume und die Menschen, die an ihm vorbei zur Arbeit eilten, während er an nichts dachte und einfach weiterging.';

async function arm(page, prefs = {}) {
  await page.evaluate((prefs) => {
    const shell = window.Alpine.store('shell');
    shell.styleMarks = {
      ...shell.styleMarks, enabled: true, sentenceMax: 20, repWindow: 50,
      cats: { filler: true, weak: true, long: true, repeat: true },
      ...prefs,
    };
  }, prefs);
}

const hlSize = (page, name) => page.evaluate((n) => (CSS.highlights.get(n)?.size ?? 0), name);
const hlTexts = (page, name) => page.evaluate((n) => [...(CSS.highlights.get(n) || [])].map(r => r.toString()), name);

async function serverHtml(page) {
  return page.evaluate(async () => {
    const srv = await (await fetch(`/content/pages/${window.__app.currentPage.id}?__fresh=1`)).json();
    return srv.html;
  });
}

test.describe('Notebook — Stilmarkierungen', () => {
  let pageId = null;
  test.afterEach(async ({ page }) => {
    if (pageId) await page.evaluate((pid) => window.__app.deletePageById(pid, { confirm: false }), pageId).catch(() => {});
    pageId = null;
  });

  test('markiert Füllwort, langen Satz und Wiederholung — nichts davon im Editor-DOM oder im gespeicherten HTML', async ({ page }) => {
    pageId = await enterNotebookEdit(page, { freshPage: 'Stil', onCreated: (id) => { pageId = id; } });
    const html = `<p>Das war eigentlich klar. Der Garten lag still, im Garten blühte nichts.</p><p>${LONG}</p>`;
    await seedCaret(page, html, 'p', 'end');
    await arm(page);
    await expect.poll(() => hlTexts(page, 'style-filler')).toContain('eigentlich');
    expect(await hlTexts(page, 'style-repeat')).toEqual(['Garten', 'Garten']);
    expect(await hlSize(page, 'style-long')).toBe(1);

    // Kein Leck in den Editor-DOM …
    expect(await readHtml(page)).toBe(html);
    // … und keins in die Save-Pipeline.
    await page.keyboard.type(' Ende.');
    await page.evaluate(() => window.__app.quickSave());
    const saved = await serverHtml(page);
    expect(saved).toContain('eigentlich klar');
    expect(saved).not.toMatch(/style-|highlight/);
    expect(await readHtml(page)).toBe(html.replace('nichts.</p>', 'nichts. Ende.</p>'));
  });

  test('Tippen über die Neuberechnung: kein Caret-Sprung, Text bleibt zusammenhängend', async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, `<p>Er war wirklich müde.</p><p id="z">${LONG}</p>`, '#z', 'end');
    await arm(page);
    await expect.poll(() => hlSize(page, 'style-long')).toBe(1);
    for (const chunk of [' Dann', ' kam', ' eigentlich', ' nichts', ' mehr.']) {
      await page.keyboard.type(chunk);
      await page.waitForTimeout(550); // länger als die Entprellung (400 ms) → Neuberechnung dazwischen
    }
    expect(await readHtml(page)).toContain(`${LONG} Dann kam eigentlich nichts mehr.</p>`);
    const caret = await page.evaluate((s) => {
      const sel = getSelection();
      const z = document.querySelector(`${s} #z`);
      return { inZ: z.contains(sel.anchorNode), atEnd: sel.anchorOffset === sel.anchorNode.nodeValue?.length };
    }, EDIT_SEL);
    expect(caret).toEqual({ inZ: true, atEnd: true });
    await expect.poll(() => hlTexts(page, 'style-filler')).toEqual(['wirklich', 'einfach', 'eigentlich']);
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('Abschalten leert alle Marken und meldet leere Blöcke; Kategorie einzeln aus', async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, '<p>Das war eigentlich wirklich klar.</p>', 'p', 'end');
    await arm(page);
    await expect.poll(() => hlSize(page, 'style-filler')).toBe(2);

    await arm(page, { cats: { filler: false, weak: true, long: true, repeat: true } });
    await expect.poll(() => hlSize(page, 'style-filler')).toBe(0);
    // «wirklich» ist auch Adverb — ohne Füllwort-Kategorie zeigt es die Marke
    // der Kategorie Adverb & Passiv.
    await expect.poll(() => hlTexts(page, 'style-weak')).toContain('wirklich');

    const empty = page.evaluate(() => new Promise((res) => {
      window.addEventListener('style-marks:updated', (e) => { if (e.detail.blocks.length === 0) res(true); });
    }));
    await arm(page, { enabled: false });
    expect(await empty).toBe(true);
    await expect.poll(() => hlSize(page, 'style-weak')).toBe(0);
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('Tooltip: Maus auf der Marke und Tastaturweg «Markierung am Cursor»', async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, '<p>Das war eigentlich klar.</p>', 'p', 'end');
    await arm(page);
    await expect.poll(() => hlSize(page, 'style-filler')).toBe(1);
    const r = await page.evaluate(() => {
      const b = [...CSS.highlights.get('style-filler')][0].getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    });
    await page.mouse.move(r.x, r.y);
    const tip = page.locator('.style-tip');
    await expect(tip).toBeVisible();
    await expect(tip).toContainText('eigentlich');
    await page.keyboard.press('Escape');
    await expect(tip).toBeHidden();

    // Caret in das Wort setzen und über das Ansicht-Menü öffnen.
    await page.mouse.move(0, 0);
    await page.evaluate((s) => {
      const t = document.querySelector(`${s} p`).firstChild;
      const i = t.nodeValue.indexOf('eigentlich') + 3;
      getSelection().setBaseAndExtent(t, i, t, i);
    }, EDIT_SEL);
    await page.evaluate(() => window.__app.styleMarksTipAtCaret());
    await expect(tip).toBeVisible();
    await expect(tip.locator('button')).toHaveCount(2); // Alternative + Kategorie ausblenden
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('Vier Kategorien: Adverb und Passiv teilen Marke und Schalter, Tooltip nennt die Regel', async ({ page }) => {
    await enterNotebookEdit(page);
    expect(await page.evaluate(() => window.__app.styleMarkKinds())).toEqual(['filler', 'weak', 'long', 'repeat']);
    await seedCaret(page, '<p>Er ging langsam. Das Haus wurde verkauft.</p>', 'p', 'end');
    await arm(page, { cats: { filler: false, weak: true, long: false, repeat: false } });
    await expect.poll(() => hlTexts(page, 'style-weak')).toEqual(['langsam', 'wurde']);
    expect(await page.evaluate(() => CSS.highlights.has('style-adverb') || CSS.highlights.has('style-passive'))).toBe(false);

    await page.mouse.move(0, 0);
    await page.evaluate((s) => {
      const t = document.querySelector(`${s} p`).firstChild;
      const i = t.nodeValue.indexOf('wurde') + 2;
      getSelection().setBaseAndExtent(t, i, t, i);
    }, EDIT_SEL);
    await page.evaluate(() => window.__app.styleMarksTipAtCaret());
    const tip = page.locator('.style-tip');
    await expect(tip).toBeVisible();
    await expect(tip).toHaveClass(/style-tip--weak/);
    await expect(tip.locator('.style-tip__kind')).toHaveText(await page.evaluate(() => window.__app.t('styleMarks.kind.weak')));
    await expect(tip.locator('.style-tip__text')).toHaveText(await page.evaluate(() => window.__app.t('styleMarks.tip.passive', { word: 'wurde' })));
    await expect(tip.locator('button')).toHaveCount(1); // Passiv: keine Alternative

    // Alte Einzelschalter: beide aus → Kategorie aus.
    await page.keyboard.press('Escape');
    await page.evaluate(async () => {
      const { normalizeStyleMarkPrefs } = await import('/js/shared/style-analysis.js');
      const shell = window.Alpine.store('shell');
      shell.styleMarks = normalizeStyleMarkPrefs({ ...shell.styleMarks, cats: { filler: false, long: false, repeat: false, adverb: false, passive: false } });
    });
    await expect.poll(() => hlSize(page, 'style-weak')).toBe(0);
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });
});
