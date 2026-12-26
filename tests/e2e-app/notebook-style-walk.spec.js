// «Stil»-Menü der Notebook-Toolbar gegen die ECHTE App: Zahlen für den ganzen
// Abschnitt und Durchgang von Stelle zu Stelle
// (docs/notebook-editor.md «Stellen durchgehen»).

const { test, expect } = require('../e2e/_helpers/fixtures');
const { EDIT_SEL, enterNotebookEdit, seedCaret, readHtml } = require('./_helpers/notebook');

const MENU = '.page-editor-toolbar__style';
const FILL = Array.from({ length: 60 }, (_, i) => `<p>Zeile ${i} steht hier.</p>`).join('');
const HTML = `<p id="a">Das war eigentlich klar.</p>${FILL}<p id="z">Er kam wirklich an.</p>`;

async function arm(page, prefs = {}) {
  await page.evaluate((prefs) => {
    const shell = window.Alpine.store('shell');
    const sm = {
      ...shell.styleMarks, enabled: true, readability: false, sentenceMax: 20, repWindow: 20,
      cats: { filler: true, weak: false, long: false, repeat: false },
      ...prefs,
    };
    // Global mitziehen: die Menü-Schalter speichern auf dessen Grundlage.
    shell.styleMarksGlobal = sm;
    shell.styleMarks = sm;
  }, prefs);
}
const openMenu = (page) => page.locator(`${MENU} button[aria-haspopup="menu"]`).click();
const item = (page, k) => page.locator(`${MENU} [data-walk="${k}"]`);
const pop = (page) => page.locator('.style-popover');
const caretBlock = (page) => page.evaluate((s) => {
  const n = getSelection().focusNode;
  return document.querySelector(s).contains(n) ? (n.parentElement.closest('p')?.id || null) : null;
}, EDIT_SEL);

test.describe('Notebook — Stilmarken durchgehen', () => {
  test.afterEach(async ({ page }) => {
    await page.evaluate(() => { window.__app?.cancelEdit(); }).catch(() => {});
  });

  test('zählt den ganzen Abschnitt und springt mit «Weiter» von Stelle zu Stelle, am Ende von vorn', async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, HTML, '#a', 'start');
    await arm(page);
    await openMenu(page);
    // Die zweite Stelle liegt weit ausserhalb des Sichtbands.
    await expect(item(page, 'filler').locator('.count-badge')).toHaveText('2');
    await expect(item(page, 'all').locator('.count-badge')).toHaveText('2');
    await expect(item(page, 'weak')).toHaveCount(0);
    // Beide Gruppen tragen einen Kopf (DESIGN.md «Context-Menu», Titel-Regel).
    await expect(page.locator(`${MENU} .context-menu-header:visible`)).toHaveCount(2);

    await item(page, 'filler').click();
    await expect(item(page, 'filler')).toBeHidden();
    await expect(pop(page).locator('.word-popover__message')).toContainText('eigentlich');
    await expect(pop(page).locator('.word-popover__title')).toContainText('1');
    await expect(pop(page).locator('[data-action="walk-next"]')).toHaveClass(/is-active/);

    await page.keyboard.press('Enter');
    await expect(pop(page).locator('.word-popover__message')).toContainText('wirklich');
    await expect(pop(page)).toBeInViewport({ ratio: 1 });
    expect(await caretBlock(page)).toBe('z');

    await pop(page).locator('[data-action="walk-next"]').click();
    await expect(pop(page).locator('.word-popover__message')).toContainText('eigentlich');
    await pop(page).locator('[data-action="walk-prev"]').click();
    await expect(pop(page).locator('.word-popover__message')).toContainText('wirklich');
    // Nichts davon ändert den Text (der offene Popover ist eine Insel im Editor-DOM).
    await page.keyboard.press('Escape');
    await expect(pop(page)).toHaveCount(0);
    expect(await readHtml(page)).toBe(HTML);
  });

  test('«Entfernen» im Durchgang geht direkt zur nächsten Stelle; nach der letzten ist Schluss', async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, HTML, '#a', 'start');
    await arm(page);
    await openMenu(page);
    await item(page, 'all').click();
    await pop(page).locator('[data-action="remove"]').click();
    await expect(pop(page).locator('.word-popover__message')).toContainText('wirklich');
    await pop(page).locator('[data-action="remove"]').click();
    await expect(pop(page)).toHaveCount(0);
    const html = await readHtml(page);
    expect(html).toContain('Das war klar.');
    expect(html).toContain('Er kam an.');
  });

  test('Klick auf eine Marke öffnet den Popover ohne Durchgang; Schalter lassen das Menü offen', async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, HTML, '#a', 9);
    await arm(page);
    await expect.poll(() => page.evaluate(() => CSS.highlights.get('style-filler')?.size ?? 0)).toBeGreaterThan(0);
    await page.evaluate(() => window.__app.styleMarksTipAtCaret());
    await expect(pop(page)).toBeVisible();
    await expect(pop(page).locator('[data-action^="walk-"]')).toHaveCount(0);
    await page.keyboard.press('Escape');

    await openMenu(page);
    const weak = page.locator(`${MENU} [role="menuitemcheckbox"]`, { has: page.locator('.style-mark-dot--weak') });
    await weak.click();
    await expect(item(page, 'weak')).toBeVisible();
    await weak.click();
    await expect(item(page, 'weak')).toHaveCount(0);
    // Der Schalter hat die Benutzereinstellung gespeichert: für die Specs danach zurück.
    await page.evaluate(async () => {
      const { saveStyleMarkPrefs } = await import('/js/editor/notebook/style-marks-prefs.js');
      await saveStyleMarkPrefs({ enabled: false, cats: { filler: true, weak: true, long: true, repeat: true } });
    });
  });

  test('schwer lesbare Absätze: Zahl und Sprung ab dem Caret', async ({ page }) => {
    await enterNotebookEdit(page);
    const hard = 'Verwaltungsgerichtliche Zuständigkeitsvereinbarungen berücksichtigen grundsätzlich unterschiedliche Verfahrensvoraussetzungen, Beteiligungsrechte, Kostenentscheidungen, Rechtsmittelbelehrungen, Vollstreckungsmassnahmen, Übergangsbestimmungen, Ausnahmeregelungen, Dokumentationspflichten, Auskunftsansprüche, Fristverlängerungen, Zustellungsnachweise, Verhältnismässigkeitsprüfungen, Ermessensspielräume, Begründungspflichten, Akteneinsichtsrechte, Sachverständigengutachten, Beweiswürdigungen, Verhandlungsprotokolle, Entscheidungsgrundlagen, Zwischenverfügungen, Wiederaufnahmeverfahren, Rechtshängigkeitsfolgen, Prozessvoraussetzungen, Schadenersatzforderungen, Genehmigungsverfahren, Aufsichtsbeschwerden.';
    await seedCaret(page, `<p id="a">Kurz.</p>${FILL}<p id="z">${hard}</p>`, '#a', 'start');
    await arm(page, { enabled: false, readability: true });
    await openMenu(page);
    await expect(item(page, 'all')).toHaveCount(0);
    await expect(item(page, 'weak-paragraph').locator('.count-badge')).toHaveText('1');
    await item(page, 'weak-paragraph').click();
    await expect(page.locator(`${EDIT_SEL} #z`)).toBeInViewport();
    expect(await page.evaluate(() => { const n = getSelection().focusNode; return (n.nodeType === 1 ? n : n.parentElement).closest('p').id; })).toBe('z');
  });

  test('375 px: Leiste bleibt eine Zeile, Menü ganz im Bild', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 740 });
    await enterNotebookEdit(page);
    await arm(page, { readability: true, cats: { filler: true, weak: true, long: true, repeat: true } });
    const tops = await page.evaluate(() => [...document.querySelectorAll('.page-editor-toolbar .icon-btn')]
      .filter(b => b.getClientRects().length).map(b => Math.round(b.getBoundingClientRect().top)));
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(6);
    await openMenu(page);
    // Alpine zeigt das Menü erst mit dem nächsten Bild; vorher ist die Box null.
    const menu = page.locator(`${MENU} .context-menu`);
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(375);
  });

  test('schmale Fenster: bricht die Leiste um, bleiben «Stil»- und «Ansicht»-Menü im Bild', async ({ page }) => {
    await page.setViewportSize({ width: 330, height: 740 });
    await enterNotebookEdit(page);
    await arm(page, { readability: true, cats: { filler: true, weak: true, long: true, repeat: true } });
    for (const width of [320, 330, 342, 360, 374]) {
      await page.setViewportSize({ width, height: 740 });
      for (const wrap of [MENU, '.page-editor-toolbar__view']) {
        const trigger = page.locator(`${wrap} button[aria-haspopup="menu"]`);
        const menu = page.locator(`${wrap} .context-menu`);
        await trigger.click();
        await expect(menu).toBeVisible();
        const box = await menu.boundingBox();
        expect(box.x, `${wrap} bei ${width} px`).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, `${wrap} bei ${width} px`).toBeLessThanOrEqual(width);
        await trigger.click();
        await expect(menu).toBeHidden();
      }
    }
  });
});
