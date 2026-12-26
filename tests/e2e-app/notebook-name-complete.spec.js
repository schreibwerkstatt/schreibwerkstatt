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

const CHIP = '.name-complete-chip:not([hidden])';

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
    await page.keyboard.type(' LEa');
    await expect.poll(() => ghostText(page)).toBe('nder');
    // Kein Leck: Editor-DOM trägt nur das Getippte, der Geist liegt ausserhalb.
    expect(await readHtml(page)).toBe('<p>Dann kam LEa</p>');
    expect(await page.locator(`${EDIT_SEL} .name-complete-ghost`).count()).toBe(0);

    // Speichern bei sichtbarem Vorschlag: Server bekommt nur das Getippte.
    await page.evaluate(() => window.__app.quickSave());
    const saved = await serverHtml(page);
    expect(saved).toContain('Dann kam LEa');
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
    expect(await readHtml(page)).toBe('<p>Dann kam LEa</p>');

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

  test('mitten im Text: Schild über dem Wort statt Geister-Text über dem Folgetext', async ({ page }) => {
    await enterNotebookEdit(page);
    await arm(page);
    // Folgetext in einem anderen Inline-Element zählt auch.
    for (const html of ['<p>Dann kam herein.</p>', '<p>Dann kam<em> herein.</em></p>']) {
      await seedCaret(page, html, 'p', 8);
      await page.keyboard.type(' Lea');
      await expect(page.locator(`${CHIP} .name-complete-chip-name`)).toHaveText('Leander');
      await expect(page.locator(GHOST)).toHaveCount(0);
      const g = await page.evaluate(({ chip, s }) => {
        const c = document.querySelector(chip).getBoundingClientRect();
        const sel = document.getSelection();
        const r = document.createRange();
        r.setStart(sel.anchorNode, sel.anchorOffset - 3);
        r.setEnd(sel.anchorNode, sel.anchorOffset);
        const w = r.getBoundingClientRect();
        return { chipBottom: c.bottom, chipLeft: c.left, wordTop: w.top, wordLeft: w.left, inEditor: !!document.querySelector(`${s} .name-complete-chip`) };
      }, { chip: CHIP, s: EDIT_SEL });
      // Über dem Wort: der Folgetext (gleiche und nächste Zeile) bleibt lesbar.
      expect(g.chipBottom).toBeLessThanOrEqual(g.wordTop);
      expect(Math.abs(g.chipLeft - g.wordLeft)).toBeLessThanOrEqual(1);
      expect(g.inEditor).toBe(false);
      await page.keyboard.press('Tab');
      expect(await page.evaluate((s) => document.querySelector(s).textContent, EDIT_SEL)).toBe('Dann kam Leander herein.');
      await expect(page.locator(CHIP)).toHaveCount(0);
    }
    // Weicher Umbruch direkt dahinter: rechts ist frei, also Geister-Text.
    await seedCaret(page, '<p>Dann kam<br>Sie blieb.</p>', 'p', 8);
    await page.keyboard.type(' Lea');
    await expect.poll(() => ghostText(page)).toBe('nder');
    await expect(page.locator(CHIP)).toHaveCount(0);
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('reicht der Platz bis zum Rand nicht, erscheint das Schild; klein getippt nichts', async ({ page }) => {
    await enterNotebookEdit(page);
    await arm(page);
    const lang = 'Zweifamilienhaus an der Feigelstrasse ' + 'hinten links '.repeat(12) + 'oben';
    await page.evaluate((name) => { window.Alpine.store('catalog').orte = [{ id: 'o1', name }]; }, lang);
    await seedCaret(page, '<p>Das</p>', 'p', 'end');
    await page.keyboard.type(' zwe');
    await page.waitForTimeout(100);
    await expect(page.locator(`${GHOST}, ${CHIP}`)).toHaveCount(0);
    await page.keyboard.type(' Zwe');
    await expect(page.locator(`${CHIP} .name-complete-chip-name`)).toHaveText(lang);
    await expect(page.locator(GHOST)).toHaveCount(0);
    const { right, width } = await page.evaluate((s) => ({ right: document.querySelector(s).getBoundingClientRect().right, width: document.documentElement.clientWidth }), CHIP);
    expect(right).toBeLessThanOrEqual(width);
    await page.keyboard.press('Escape');
    await expect(page.locator(CHIP)).toHaveCount(0);
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('aus dem Editor gescrollt: Vorschlag weg statt über der Toolbar', async ({ page }) => {
    await enterNotebookEdit(page);
    await arm(page);
    await seedCaret(page, `<p id="a">Dann kam herein.</p>${'<p>Fülltext.</p>'.repeat(120)}`, '#a', 8);
    await page.keyboard.type(' Lea');
    await expect(page.locator(CHIP)).toHaveCount(1);
    await page.evaluate((s) => {
      const el = document.querySelector(s);
      el.scrollTop = 1500;
      window.scrollBy(0, 1500);
    }, EDIT_SEL);
    await expect(page.locator(CHIP)).toHaveCount(0);
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  // In kleinen Schritten über den oberen Rand: der Vorschlag ragt nie aus dem
  // Editor (Toolbar, Hinweiszeile), auch nicht, solange die Zeile angeschnitten ist.
  for (const [art, zeile, overlay] of [['Geister-Text', 'Dann kam', GHOST], ['Schild', 'Dann kam herein.', CHIP]]) {
    test(`${art} bleibt beim Scrollen im Editor`, async ({ page }) => {
      await enterNotebookEdit(page);
      await arm(page);
      await seedCaret(page, `${'<p>Vorher.</p>'.repeat(12)}<p id="a">${zeile}</p>${'<p>Fülltext.</p>'.repeat(120)}`, '#a', 8);
      await page.keyboard.type(' Lea');
      await expect(page.locator(overlay)).toHaveCount(1);
      const steps = await page.evaluate(async ({ s, overlay }) => {
        const el = document.querySelector(s);
        const frame = () => new Promise((r) => requestAnimationFrame(r));
        const sel = document.getSelection();
        const word = document.createRange();
        word.setStart(sel.anchorNode, sel.anchorOffset - 3);
        word.setEnd(sel.anchorNode, sel.anchorOffset);
        const out = [];
        for (let i = 0; i < 200; i++) {
          const o = document.querySelector(overlay);
          if (!o) break;
          const r = o.getBoundingClientRect();
          const w = word.getBoundingClientRect();
          out.push({ over: el.getBoundingClientRect().top - r.top, above: r.bottom <= w.top });
          el.scrollTop += 4;
          for (let f = 0; f < 3; f++) await frame();
        }
        return out;
      }, { s: EDIT_SEL, overlay });
      expect(steps.length).toBeGreaterThan(5);
      expect(steps.length).toBeLessThan(200);
      expect(Math.max(...steps.map((x) => x.over))).toBeLessThanOrEqual(1);
      // Mit Platz darüber steht das Schild über dem Wort.
      if (overlay === CHIP) expect(steps[0].above).toBe(true);
      await page.evaluate(() => { window.__app.cancelEdit(); });
    });
  }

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

// Touch: keine Tab-Taste, darum immer das Schild, und Antippen übernimmt.
// `isMobile` stellt in Chromium auch `(hover: none) and (pointer: coarse)`.
test.describe('Notebook — Namens-Autovervollständigung auf Touch-Geräten', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'isMobile gibt es nur in Chromium');
  test.use({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });

  test('Antippen übernimmt, Fokus und Caret bleiben, ein Undo-Schritt', async ({ page }) => {
    await enterNotebookEdit(page);
    await arm(page);
    // Am Zeilenende stünde am Desktop der Geister-Text.
    await seedCaret(page, '<p>Dann kam</p>', 'p', 'end');
    await page.keyboard.type(' Lea');
    const chip = page.locator(CHIP);
    await expect(chip).toContainText('Leander');
    await expect(page.locator(GHOST)).toHaveCount(0);
    await expect(chip.locator('kbd')).toBeHidden();
    expect((await chip.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await chip.tap();
    expect(await readHtml(page)).toBe('<p>Dann kam Leander</p>');
    await expect(chip).toHaveCount(0);
    await page.keyboard.type(' lachte.');
    expect(await readHtml(page)).toBe('<p>Dann kam Leander lachte.</p>');
    await page.evaluate(() => { window.__app.notebookUndo(); window.__app.notebookUndo(); });
    expect(await readHtml(page)).toBe('<p>Dann kam Lea</p>');
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  // Android-Tastaturen halten auch gewöhnliche Wörter als Komposition offen.
  test('auch während einer offenen Komposition: Schild erscheint, Antippen ersetzt das Wort', async ({ page }) => {
    await enterNotebookEdit(page);
    await arm(page);
    await seedCaret(page, '<p>Dann kam herein.</p>', 'p', 8);
    await page.keyboard.type(' ');
    const cdp = await page.context().newCDPSession(page);
    for (const text of ['L', 'Le', 'Lea']) {
      await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
    }
    const chip = page.locator(CHIP);
    await expect(chip).toContainText('Leander');
    await chip.tap();
    const text = () => page.evaluate((s) => document.querySelector(s).textContent, EDIT_SEL);
    expect(await text()).toBe('Dann kam Leander herein.');
    await cdp.send('Input.insertText', { text: 'X' });
    expect(await text()).toBe('Dann kam LeanderX herein.');
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });
});
