// Namens-Autovervollständigung im Notebook-Editor gegen die ECHTE App
// (docs/notebook-editor.md «Namens-Autovervollständigung»).
//
// Warum E2E: die Invarianten hängen an echter Tastatur, Selection und der
// Keydown-Kette der Toolbar — Geister-Text ausserhalb des contenteditable,
// Tab nur bei sichtbarem Vorschlag (sonst Listen-Einzug), Übernahme als ein
// Undo-Schritt, nichts davon im gespeicherten HTML.

const { test, expect } = require('../e2e/_helpers/fixtures');
const { EDIT_SEL, enterNotebookEdit, seedCaret, readHtml } = require('./_helpers/notebook');
const { bootApp } = require('./_helpers/app');

const GHOST = '.name-complete-ghost:not([hidden])';

async function arm(page, { on = true } = {}) {
  await page.evaluate((on) => {
    const A = window.Alpine;
    A.store('catalog').figuren = [
      { id: 'f1', name: 'Leander Brunner', kurzname: null },
      { id: 'f2', name: 'Annabel' },
      { id: 'f3', name: 'Annette' },
    ];
    A.store('catalog').orte = [{ id: 'o1', name: 'Zürichberg' }];
    A.store('shell').nameAutocomplete = on;
  }, on);
}

const ghostText = (page) => page.evaluate((s) => document.querySelector(s)?.textContent ?? null, GHOST);

async function serverHtml(page) {
  return page.evaluate(async () => {
    const srv = await (await fetch(`/content/pages/${window.__app.currentPage.id}?__fresh=1`)).json();
    return srv.html;
  });
}

test.describe('Notebook — Namens-Autovervollständigung', () => {
  let pageId = null;
  test.afterEach(async ({ page }) => {
    if (pageId) await page.evaluate((pid) => window.__app.deletePageById(pid, { confirm: false }), pageId).catch(() => {});
    pageId = null;
  });

  test('Geister-Text am Caret, nichts im Editor oder Save; Tab setzt Katalog-Schreibweise, ein Undo nimmt sie zurück', async ({ page }) => {
    pageId = await enterNotebookEdit(page, { freshPage: 'Namen', onCreated: (id) => { pageId = id; } });
    await arm(page);
    await seedCaret(page, '<p>Dann kam</p>', 'p', 'end');
    await page.keyboard.type(' lea');
    await expect.poll(() => ghostText(page)).toBe('nder');
    // Kein Leck: Editor-DOM trägt nur das Getippte, der Geist liegt ausserhalb.
    expect(await readHtml(page)).toBe('<p>Dann kam lea</p>');
    expect(await page.locator(`${EDIT_SEL} .name-complete-ghost`).count()).toBe(0);

    // Speichern bei sichtbarem Vorschlag: Server bekommt nur das Getippte.
    await page.evaluate(() => window.__app.quickSave());
    const saved = await serverHtml(page);
    expect(saved).toContain('Dann kam lea');
    expect(saved).not.toContain('Leander');

    await page.keyboard.press('Tab');
    expect(await readHtml(page)).toBe('<p>Dann kam Leander</p>');
    await expect(page.locator(GHOST)).toHaveCount(0);
    // Fokus bleibt im Editor (Tab hat nicht weitergesprungen), Weitertippen geht.
    await page.keyboard.type(' lachte.');
    expect(await readHtml(page)).toBe('<p>Dann kam Leander lachte.</p>');

    // Ein Undo nimmt das Getippte danach, ein zweites genau die Übernahme zurück.
    await page.evaluate(() => window.__app.notebookUndo());
    expect(await readHtml(page)).toBe('<p>Dann kam Leander</p>');
    await page.evaluate(() => window.__app.notebookUndo());
    expect(await readHtml(page)).toBe('<p>Dann kam lea</p>');

    await page.evaluate(() => window.__app.notebookRedo());
    await page.evaluate(() => window.__app.quickSave());
    expect(await serverHtml(page)).toContain('Dann kam Leander');
  });

  test('Weitertippen ignoriert, Esc verwirft, unter drei Buchstaben und mehrdeutig kein Vorschlag', async ({ page }) => {
    await enterNotebookEdit(page);
    await arm(page);
    await seedCaret(page, '<p>X</p>', 'p', 'end');
    await page.keyboard.type(' Le');
    await page.waitForTimeout(100);
    await expect(page.locator(GHOST)).toHaveCount(0);
    await page.keyboard.type('a');
    await expect.poll(() => ghostText(page)).toBe('nder');
    await page.keyboard.type('nx');
    await expect(page.locator(GHOST)).toHaveCount(0);
    expect(await readHtml(page)).toBe('<p>X Leanx</p>');

    await page.keyboard.type(' Zür');
    await expect.poll(() => ghostText(page)).toBe('ichberg');
    await page.keyboard.press('Escape');
    await expect(page.locator(GHOST)).toHaveCount(0);
    // Edit-Modus bleibt (Esc hat nur den Vorschlag verworfen).
    expect(await page.evaluate(() => window.__app.editMode)).toBe(true);

    // Annabel/Annette teilen nur «Ann»: kein Vorschlag.
    await page.keyboard.type(' Ann');
    await page.waitForTimeout(100);
    await expect(page.locator(GHOST)).toHaveCount(0);
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('Tab in einer Liste: mit Vorschlag übernimmt er, ohne rückt er ein', async ({ page }) => {
    await enterNotebookEdit(page);
    await arm(page);
    await seedCaret(page, '<ul><li>eins</li><li id="b">Mit</li></ul>', '#b', 'end');
    await page.keyboard.type(' Bru');
    await expect.poll(() => ghostText(page)).toBe('nner');
    await page.keyboard.press('Tab');
    const html = await readHtml(page);
    expect(html).toContain('Mit Brunner');
    expect(html).not.toMatch(/<li[^>]*>\s*<ul/); // nicht eingerückt

    await page.keyboard.type(' und ');
    await page.keyboard.press('Tab'); // kein Vorschlag → Listen-Einzug wie bisher
    // Eingerückt: #b steht jetzt in einer Unterliste unter «eins».
    expect(await page.evaluate((s) => document.querySelector(`${s} #b`)?.parentElement?.parentElement?.tagName, EDIT_SEL)).toBe('LI');
    expect(await readHtml(page)).toContain('Mit Brunner und');
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('ausgeschaltet oder während einer Komposition: kein Vorschlag', async ({ page }) => {
    await enterNotebookEdit(page);
    await arm(page, { on: false });
    await seedCaret(page, '<p>Y</p>', 'p', 'end');
    await page.keyboard.type(' Lea');
    await page.waitForTimeout(100);
    await expect(page.locator(GHOST)).toHaveCount(0);

    await page.evaluate(() => { window.Alpine.store('shell').nameAutocomplete = true; });
    await page.keyboard.type(' Zür');
    await expect.poll(() => ghostText(page)).toBe('ichberg');
    await page.evaluate((s) => document.querySelector(s).dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })), EDIT_SEL);
    await expect(page.locator(GHOST)).toHaveCount(0);
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('Schalter in «Profil & Einstellungen»: aus per Default, Speichern schaltet den Store', async ({ page }) => {
    await bootApp(page);
    await page.evaluate(async () => { if (!window.__app.showUserSettingsCard) await window.__app.toggleUserSettingsCard(); });
    const card = page.locator('[x-data="userSettingsCard"]');
    await expect(card).toBeVisible();
    const sw = card.getByRole('switch', { name: 'Namen vervollständigen' });
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(await page.evaluate(() => window.Alpine.store('shell').nameAutocomplete)).toBe(false);
    await sw.click();
    await card.getByRole('button', { name: 'Speichern' }).click();
    await expect.poll(() => page.evaluate(() => window.Alpine.store('shell').nameAutocomplete)).toBe(true);
    // Zurücksetzen (geteilte Smoke-DB).
    const r = await page.request.patch('/me/settings', { data: { name_autocomplete: false } });
    expect(r.ok()).toBeTruthy();
  });
});
