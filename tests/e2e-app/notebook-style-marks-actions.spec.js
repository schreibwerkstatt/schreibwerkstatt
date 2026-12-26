// Aktionen und Klick-Verhalten der Stilmarkierungen im Notebook-Editor gegen die
// ECHTE App (docs/notebook-editor.md «Stilmarkierungen»): «Entfernen» über
// Formatgrenzen, Klick im langen Satz, Gegenstück der Wiederholung, Vorrang
// nachgereichter LanguageTool-Befunde, Ignorieren vor dem Laden des Lexikons.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { EDIT_SEL, enterNotebookEdit, seedCaret, readHtml } = require('./_helpers/notebook');

const only = (kind) => Object.fromEntries(['filler', 'weak', 'long', 'repeat'].map(k => [k, k === kind]));

// Global UND wirksam: Speichern je Buch rechnet die wirksamen Werte neu.
async function arm(page, kind) {
  await page.evaluate((cats) => {
    const shell = window.Alpine.store('shell');
    const sm = { ...shell.styleMarks, enabled: true, sentenceMax: 20, repWindow: 50, cats };
    shell.styleMarksGlobal = sm;
    shell.styleMarks = sm;
  }, only(kind));
}

const texts = (page, name) => page.evaluate((n) => [...(CSS.highlights.get(n) || [])].map(r => r.toString()), name);
const popover = (page) => page.locator('.style-popover');

async function wordRect(page, name, i = 0) {
  return page.evaluate(([n, i]) => {
    const r = [...CSS.highlights.get(n)][i].getClientRects()[0];
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left };
  }, [name, i]);
}

async function clickMark(page, name, i = 0) {
  const w = await wordRect(page, name, i);
  await page.mouse.click(w.x, w.y);
  await expect(popover(page)).toBeVisible();
  return popover(page);
}

test.describe('Notebook — Stilmarkierungen: Aktionen', () => {
  test.beforeEach(async ({ page }) => { await enterNotebookEdit(page); });
  test.afterEach(async ({ page }) => { await page.evaluate(() => { window.__app.cancelEdit(); }).catch(() => {}); });

  for (const [name, html, want] of [
    ['fettes Wort', '<p>Er war <strong>wirklich</strong> gut.</p>', 'Er war gut.'],
    ['teils kursives Wort', '<p>Er war <em>wirk</em>lich gut.</p>', 'Er war gut.'],
    ['fetter Satzanfang', '<p><strong>Eigentlich</strong> wollte er gehen.</p>', 'Wollte er gehen.'],
    ['Komma hinter dem Satzanfang', '<p>Natürlich, er kam zu spät.</p>', 'Er kam zu spät.'],
  ]) {
    test(`«Entfernen»: ${name}`, async ({ page }) => {
      await seedCaret(page, html, 'p', 'end');
      await arm(page, 'filler');
      await expect.poll(() => texts(page, 'style-filler')).toHaveLength(1);
      await (await clickMark(page, 'style-filler')).locator('[data-action="remove"]').click();
      const got = await readHtml(page);
      expect(got.replace(/<[^>]+>/g, '').replace(/&nbsp;|\u00a0/g, ' ')).toBe(want);
      expect(got).not.toMatch(/<(strong|b|em|i|span)\b/);
      // Ein Schritt zurück bringt Wort und Format wieder.
      await page.keyboard.press('ControlOrMeta+z');
      expect(await readHtml(page)).toBe(html);
    });
  }

  test('«Entfernen» fehlt, wenn das Wort allein steht', async ({ page }) => {
    await seedCaret(page, '<p>Kommt er? Vielleicht. Mal sehen.</p>', 'p', 'end');
    await arm(page, 'filler');
    await expect.poll(() => texts(page, 'style-filler')).toEqual(['Vielleicht']);
    await expect((await clickMark(page, 'style-filler')).locator('[data-action="remove"]')).toHaveCount(0);
  });

  test('«Entfernen» fehlt auch beim Ein-Wort-Satz nach einem Zitat-Ende', async ({ page }) => {
    await seedCaret(page, '<p>«Er ging.» Vielleicht. Mal sehen.</p>', 'p', 'end');
    await arm(page, 'filler');
    await expect.poll(() => texts(page, 'style-filler')).toEqual(['Vielleicht']);
    await expect((await clickMark(page, 'style-filler')).locator('[data-action="remove"]')).toHaveCount(0);
  });

  test('Langer Satz: Klick setzt nur den Caret, Menü «Markierung am Cursor» erklärt ihn', async ({ page }) => {
    await seedCaret(page, '<p>Er ging am Morgen durch die Stadt und sah die Häuser und die Bäume und die Menschen, die an ihm vorbei zur Arbeit eilten, während er an nichts dachte und weiterging.</p>', 'p', 'end');
    await arm(page, 'long');
    await expect.poll(() => texts(page, 'style-long')).toHaveLength(1);
    const r = await wordRect(page, 'style-long');
    await page.mouse.click(r.left + 80, r.y);
    await page.waitForTimeout(200);
    await expect(popover(page)).toHaveCount(0);
    expect(await page.evaluate(() => getSelection().anchorOffset)).toBeGreaterThan(0);
    await page.evaluate(() => window.__app.styleMarksTipAtCaret());
    await expect(popover(page)).toHaveClass(/style-popover--long/);
  });

  test('Zweitklick ins selbe Wort schliesst auch nach einer Neuberechnung', async ({ page }) => {
    await seedCaret(page, '<p>Das war eigentlich klar.</p>', 'p', 'end');
    await arm(page, 'filler');
    await expect.poll(() => texts(page, 'style-filler')).toHaveLength(1);
    await clickMark(page, 'style-filler');
    // Neuberechnung bei offenem Popover, wie sie ein später LanguageTool-Befund auslöst.
    await page.evaluate(() => new Promise((done) => {
      window.addEventListener('style-marks:updated', done, { once: true });
      window.dispatchEvent(new CustomEvent('spellcheck:marks-changed'));
    }));
    const w = await wordRect(page, 'style-filler');
    await page.mouse.click(w.x + 2, w.y);
    await page.waitForTimeout(200);
    await expect(popover(page)).toHaveCount(0);
  });

  test('Wiederholung: das Gegenstück ist nur bei offenem Popover hervorgehoben', async ({ page }) => {
    await seedCaret(page, '<p>Der Garten lag still, im Garten blühte nichts.</p>', 'p', 'end');
    await arm(page, 'repeat');
    await expect.poll(() => texts(page, 'style-repeat')).toEqual(['Garten', 'Garten']);
    expect(await texts(page, 'style-repeat-other')).toEqual([]);
    await clickMark(page, 'style-repeat', 0);
    const at = await page.evaluate(() => [...CSS.highlights.get('style-repeat-other')].map(r => r.startOffset));
    expect(at).toEqual(['Der Garten lag still, im '.length]);
    await page.keyboard.press('Escape');
    await expect(popover(page)).toHaveCount(0);
    expect(await texts(page, 'style-repeat-other')).toEqual([]);
  });

  test('LanguageTool-Befund kommt später: die Stilmarke weicht', async ({ page }) => {
    let release;
    const gate = new Promise((r) => { release = r; });
    await page.route('**/languagetool/check', async (route) => {
      const text = JSON.parse(route.request().postData() || '{}').text || '';
      const offset = text.indexOf('eigentlich');
      if (offset >= 0) await gate;
      const matches = offset < 0 ? [] : [{
        message: 'Tippfehler', offset, length: 10, replacements: [{ value: 'x' }],
        rule: { id: 'SWISS_GERMAN_SPELLER_RULE', category: { id: 'TYPOS' } },
        context: { text: 'eigentlich', offset: 0, length: 10 },
      }];
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ matches }) });
    });
    await page.evaluate(async () => {
      const c = window.Alpine.store('config');
      c.languagetoolDebounceMs = 200;
      c.languagetoolEnabled = true;
      await window.__app.cancelEdit();
      await window.__app.startEdit();
    });
    await page.waitForSelector(EDIT_SEL);
    await page.waitForTimeout(500);
    await seedCaret(page, '<p>Das war</p>', 'p', 'end');
    await arm(page, 'filler');
    await page.keyboard.type(' eigentlich klar.');
    await expect.poll(() => texts(page, 'style-filler')).toEqual(['eigentlich']);
    await page.waitForTimeout(700);
    release();
    await expect.poll(() => texts(page, 'lt-typo')).toEqual(['eigentlich']);
    await expect.poll(() => texts(page, 'style-filler'), { timeout: 4000 }).toEqual([]);
  });

  test('Ignorieren vor dem Laden des Lexikons gilt danach für die Grundform; schnelle Klicks verlieren nichts', async ({ page }) => {
    const bookId = await page.evaluate(() => window.Alpine.store('nav').selectedBookId);
    let release;
    const gate = new Promise((r) => { release = r; });
    await page.route('**/german-pos-dict*', async (route) => { await gate; await route.continue(); });
    try {
      await seedCaret(page, '<p>Die Häuser standen leer, neben den Häusern lag Schutt, hinter den Häusern Wald.</p>', 'p', 'end');
      await arm(page, 'repeat');
      await expect.poll(() => texts(page, 'style-repeat')).toEqual(['Häusern', 'Häusern']);
      // Der erste Write hängt, der zweite kommt sofort hinterher.
      let first = true;
      await page.route('**/writing-aids', async (route) => {
        if (route.request().method() === 'PATCH' && first) { first = false; await new Promise((r) => setTimeout(r, 800)); }
        await route.continue();
      });
      const saved = await page.evaluate(async (id) => {
        const { setRepeatIgnored } = await import('/js/writing-aids.js');
        const [, last] = await Promise.all([setRepeatIgnored(id, 'Häusern'), setRepeatIgnored(id, 'Board')]);
        return last.repeatIgnore;
      }, bookId);
      expect(saved).toEqual(['Häusern', 'Board']);
      release();
      await page.evaluate(async () => (await import('/js/editor/notebook/style-marks-sources.js')).loadRepetitionKey());
      await page.waitForTimeout(800);
      expect(await texts(page, 'style-repeat')).toEqual([]);
    } finally {
      release();
      await page.evaluate((id) => fetch(`/me/books/${id}/writing-aids`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ writing_aids: null }),
      }), bookId);
    }
  });
});
