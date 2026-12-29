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

  test('Marken in direkter Rede ausblenden: Füllwort und Wiederholung nur noch im Erzähltext', async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, '<p>«Das ist <em>eigentlich</em> klar. Der Garten, ein Garten eben», sagte sie.</p><p>Es war wirklich still.</p>', 'p', 'end');
    await arm(page);
    await expect.poll(() => hlTexts(page, 'style-filler')).toEqual(expect.arrayContaining(['eigentlich', 'wirklich']));
    expect(await hlTexts(page, 'style-repeat')).toEqual(['Garten', 'Garten']);
    await arm(page, { skipDialog: true });
    await expect.poll(() => hlTexts(page, 'style-filler')).toEqual(['wirklich']);
    expect(await hlTexts(page, 'style-repeat')).toEqual([]);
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

  test('Tippen blendet die Marken des Absatzes nicht aus — nur die am Caret entfällt', async ({ page }) => {
    await enterNotebookEdit(page);
    // Ein langer Absatz wie im Manuskript: Marken vorn, getippt wird am Ende.
    await seedCaret(page, `<p id="z">Das war eigentlich klar. Der Garten lag still, im Garten blühte nichts. ${LONG} Am Ende stand er wirklich</p>`, '#z', 'end');
    await arm(page);
    await expect.poll(() => hlTexts(page, 'style-filler')).toEqual(['eigentlich', 'einfach', 'wirklich']);
    expect(await hlTexts(page, 'style-repeat')).toEqual(['Garten', 'Garten']);
    expect(await hlSize(page, 'style-long')).toBe(1);

    // Direkt nach dem Tastendruck, vor der Entprellung: das Wort am Caret
    // («wirklich», wird gerade weitergetippt) verliert die Marke, der Rest bleibt.
    await page.keyboard.type('x');
    expect(await hlTexts(page, 'style-filler')).toEqual(['eigentlich', 'einfach']);
    expect(await hlTexts(page, 'style-repeat')).toEqual(['Garten', 'Garten']);
    expect(await hlSize(page, 'style-long')).toBe(1);

    // Neuberechnung danach: «wirklichx» ist kein Füllwort.
    await page.waitForTimeout(550);
    expect(await hlTexts(page, 'style-filler')).toEqual(['eigentlich', 'einfach']);
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('Wiederholung nach Grundform (Lexikon nachgeladen) und ohne Namen aus dem Benutzer-Wörterbuch', async ({ page }) => {
    const word = 'Gwunderbach';
    await enterNotebookEdit(page);
    await page.evaluate(async (w) => {
      await fetch('/dictionary', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ word: w, bookId: 0, lang: '*' }) });
      window.dispatchEvent(new CustomEvent('user-dictionary:changed'));
    }, word);
    try {
      // «ging»/«gegangen» = gehen, «Hauses»/«Haus» = Haus; «Gwunderbachs» ist
      // Genitiv eines Wörterbuch-Namens und keine Wiederholung.
      await seedCaret(page, `<p>Er ging zum Haus. ${word} stand vor dem Tor des Hauses. ${word}s Hund war gegangen.</p>`, 'p', 'end');
      await arm(page, { cats: { filler: false, weak: false, long: false, repeat: true } });
      // «Haus»/«Hauses» liegen 8 Wörter auseinander (nah), «ging»/«gegangen»
      // 14 (über REP_NEAR, blasse Ebene).
      await expect.poll(() => hlTexts(page, 'style-repeat-far'), { timeout: 15000 }).toEqual(['ging', 'gegangen']);
      expect(await hlTexts(page, 'style-repeat')).toEqual(['Haus', 'Hauses']);
      // Das Lexikon liegt unter vendor/ (Vendor-Cache des Service Workers).
      expect(await page.evaluate(async () => (await fetch('/vendor/german-pos-dict-1.2.4.dict', { method: 'HEAD' })).status)).toBe(200);
    } finally {
      await page.evaluate(async (w) => {
        await fetch('/dictionary', { method: 'DELETE', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ word: w, bookId: 0, lang: '*' }) });
        window.__app.cancelEdit();
      }, word);
    }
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

  // Popover an der Marke: derselbe Wort-Popover-Kern wie der LanguageTool-
  // Befund (js/word-popover/), also Klick und Alt+Enter, kein Hover.
  const markCenter = (page, name) => page.evaluate((n) => {
    const b = [...CSS.highlights.get(n)][0].getBoundingClientRect();
    return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), right: b.right };
  }, name);

  test('Popover: Klick öffnet, Folgeklick ins selbe Wort setzt nur den Caret, Hover öffnet nichts', async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, '<p>Das war eigentlich klar und deutlich zu sehen.</p>', 'p', 'end');
    await arm(page, { cats: { filler: true, weak: false, long: false, repeat: false } });
    await expect.poll(() => hlTexts(page, 'style-filler')).toEqual(['eigentlich']);
    const w = await markCenter(page, 'style-filler');
    const pop = page.locator('.style-popover');

    // Hover allein öffnet nichts mehr.
    await page.mouse.move(w.x, w.y);
    await page.waitForTimeout(600);
    await expect(pop).toHaveCount(0);

    await page.mouse.click(w.x, w.y);
    await expect(pop).toBeVisible();
    await expect(pop).toHaveClass(/word-popover/);
    await expect(pop).toHaveClass(/style-popover--filler/);
    await expect(pop.locator('.word-popover__badge')).toHaveText(await page.evaluate(() => window.__app.t('styleMarks.kind.filler')));
    await expect(pop.locator('.word-popover__message')).toContainText('eigentlich');
    await expect(pop.locator('[data-action]')).toHaveCount(3); // Entfernen + Kategorie ausblenden (hier, überall)
    // Hängt als Insel im Editor (scrollt mit dem Wort), nicht am <body>.
    expect(await page.evaluate((s) => !!document.querySelector(`${s} .style-popover`), EDIT_SEL)).toBe(true);
    // … und landet nicht im gespeicherten HTML (Save-Filter der Pipeline).
    expect(await page.evaluate(async (s) => {
      const { stripLektoratMarks } = await import('/js/editor/shared/html-clean.js');
      return stripLektoratMarks(document.querySelector(s).innerHTML).replace(/ data-bid="[^"]*"/g, '');
    }, EDIT_SEL)).toBe('<p>Das war eigentlich klar und deutlich zu sehen.</p>');

    // Zweiter Klick ins selbe Wort: schliesst und öffnet nicht neu.
    await page.mouse.click(w.x + 2, w.y);
    await expect(pop).toHaveCount(0);

    // Klick in unmarkierten Text öffnet nichts; Klick von dort aufs Wort wieder.
    await page.mouse.click(w.right + 40, w.y);
    await expect(pop).toHaveCount(0);
    await page.mouse.click(w.x, w.y);
    await expect(pop).toBeVisible();
    await page.locator('.style-popover .word-popover__close').click();
    await expect(pop).toHaveCount(0);

    // Nach × oder Esc ist der Popover zu: der nächste Klick ins selbe Wort ist
    // kein Folgeklick, er öffnet wieder.
    await page.mouse.click(w.x, w.y);
    await expect(pop).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(pop).toHaveCount(0);
    await page.mouse.click(w.x + 2, w.y);
    await expect(pop).toBeVisible();
    await page.mouse.click(w.x, w.y);
    await expect(pop).toHaveCount(0);
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('Popover: Alt+Enter im markierten Wort (Tastatur-Modus) und Menü «Markierung am Cursor»', async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, '<p>Das war eigentlich klar.</p>', 'p', 'end');
    await arm(page);
    await expect.poll(() => hlSize(page, 'style-filler')).toBe(1);
    const pop = page.locator('.style-popover');
    const caretIn = (word) => page.evaluate(([s, wd]) => {
      const t = document.querySelector(`${s} p`).firstChild;
      const i = t.nodeValue.indexOf(wd) + 3;
      getSelection().setBaseAndExtent(t, i, t, i);
    }, [EDIT_SEL, word]);

    await caretIn('eigentlich');
    await page.keyboard.press('Alt+Enter');
    await expect(pop).toBeVisible();
    // Fokus bleibt im Editor, der Popover führt die aktive Wahl.
    expect(await page.evaluate((s) => document.activeElement === document.querySelector(s), EDIT_SEL)).toBe(true);
    await expect(pop.locator('[data-action="remove"]')).toHaveClass(/is-active/);
    await page.keyboard.press('ArrowRight');
    await expect(pop.locator('[data-action="hide-kind-here"]')).toHaveClass(/is-active/);
    await page.keyboard.press('ArrowRight');
    await expect(pop.locator('[data-action="hide-kind"]')).toHaveClass(/is-active/);
    await page.keyboard.press('Escape');
    await expect(pop).toHaveCount(0);
    expect(await readHtml(page)).toBe('<p>Das war eigentlich klar.</p>');

    // Menüweg öffnet denselben Popover.
    await page.evaluate(() => window.__app.styleMarksTipAtCaret());
    await expect(pop).toBeVisible();
    await expect(pop.locator('[data-action]')).toHaveCount(3);
    // Erneut öffnen, während er offen ist: die Aktionen wirken auf die Marke.
    await page.evaluate(() => window.__app.styleMarksTipAtCaret());
    await expect(pop).toHaveCount(1);
    await pop.locator('[data-action="remove"]').click();
    await expect(pop).toHaveCount(0);
    await expect.poll(() => readHtml(page)).toBe('<p>Das war klar.</p>');
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('Vier Kategorien: Adverb und Passiv teilen Marke und Schalter, Popover nennt die Regel', async ({ page }) => {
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
    const tip = page.locator('.style-popover');
    await expect(tip).toBeVisible();
    await expect(tip).toHaveClass(/style-popover--weak/);
    await expect(tip.locator('.word-popover__badge')).toHaveText(await page.evaluate(() => window.__app.t('styleMarks.kind.weak')));
    await expect(tip.locator('.word-popover__message')).toHaveText(await page.evaluate(() => window.__app.t('styleMarks.tip.passive', { word: 'wurde' })));
    await expect(tip.locator('[data-action]')).toHaveCount(2); // Passiv: keine Wort-Aktion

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

  test('«Stil»-Menü als Legende: Farbpunkt je Kategorie in der Farbe der Marke', async ({ page }) => {
    await enterNotebookEdit(page);
    await arm(page);
    await page.locator('.page-editor-toolbar__style button[aria-haspopup="menu"]').click();
    const dots = page.locator('.page-editor-toolbar__style .style-mark-dot');
    await expect(dots).toHaveCount(4);
    await expect(dots.first()).toBeVisible();
    const { got, want } = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('i'));
      const want = window.__app.styleMarkKinds().map((k) => {
        probe.style.backgroundColor = `var(--color-stylemark-${k})`;
        return getComputedStyle(probe).backgroundColor;
      });
      probe.remove();
      return { want, got: [...document.querySelectorAll('.page-editor-toolbar__style .style-mark-dot')].map(d => getComputedStyle(d).backgroundColor) };
    });
    expect(got).toEqual(want);
    expect(new Set(got).size).toBe(4);
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  // Popover am Wort `word` per Menüweg öffnen.
  async function tipAt(page, word) {
    await page.mouse.move(0, 0);
    await page.evaluate(([s, w]) => {
      const t = document.querySelector(`${s} p`).firstChild;
      const i = t.nodeValue.indexOf(w) + 2;
      getSelection().setBaseAndExtent(t, i, t, i);
    }, [EDIT_SEL, word]);
    await page.evaluate(() => window.__app.styleMarksTipAtCaret());
    const tip = page.locator('.style-popover');
    await expect(tip).toBeVisible();
    return tip;
  }

  test('Aktionen je Kategorie: Füllwort entfernen (Satzanfang, Undo), Wiederholung öffnet den Picker direkt', async ({ page }) => {
    await page.route('**/openthesaurus/synonyms?*', (route) => route.fulfill({ json: { synonyme: [{ wort: 'Park' }], disabled: false } }));
    await page.route('**/jobs/synonym', (route) => route.fulfill({ json: { jobId: 'syn-sm' } }));
    await page.route('**/jobs/syn-sm', (route) => route.fulfill({
      json: { id: 'syn-sm', type: 'synonym', status: 'done', progress: 100, result: { synonyme: [], model: 'mock' } },
    }));
    await enterNotebookEdit(page);
    const html = '<p>Eigentlich lag der Garten still, im Garten blühte nichts.</p>';
    await seedCaret(page, html, 'p', 'end');
    await arm(page, { cats: { filler: true, weak: false, long: false, repeat: true } });
    await expect.poll(() => hlTexts(page, 'style-filler')).toEqual(['Eigentlich']);

    // Füllwort: nur «Entfernen» + «Kategorie ausblenden».
    let tip = await tipAt(page, 'Eigentlich');
    await expect(tip.locator('[data-action="synonyms"]')).toHaveCount(0);
    await tip.locator('[data-action="remove"]').click();
    await expect(tip).toBeHidden();
    expect(await readHtml(page)).toBe('<p>Lag der Garten still, im Garten blühte nichts.</p>');

    // Eigener Undo-Schritt: der Editor-Stack holt das Wort zurück.
    await page.evaluate(() => window.__app.notebookUndo());
    await expect.poll(() => readHtml(page)).toBe(html);

    // Wiederholung: nur «Synonyme», der Picker lädt ohne Zwischenmenü.
    await expect.poll(() => hlTexts(page, 'style-repeat')).toEqual(['Garten', 'Garten']);
    tip = await tipAt(page, 'Garten');
    await expect(tip.locator('[data-action="remove"]')).toHaveCount(0);
    await tip.locator('[data-action="synonyms"]').click();
    await expect(page.locator('.synonym-menu')).toBeHidden();
    await expect(page.locator('.synonym-picker')).toBeVisible();
    await expect(page.locator('.synonym-picker .synonym-word').first()).toHaveText('Park');
    await page.keyboard.press('Escape');
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('Adverb: «Entfernen» und «Synonyme»; vor Satzzeichen fällt das Leerzeichen davor', async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, '<p>Er ging langsam.</p>', 'p', 'end');
    await arm(page, { cats: { filler: false, weak: true, long: false, repeat: false } });
    await expect.poll(() => hlTexts(page, 'style-weak')).toEqual(['langsam']);
    const tip = await tipAt(page, 'langsam');
    await expect(tip.locator('[data-action="synonyms"]')).toHaveCount(1);
    await tip.locator('[data-action="remove"]').click();
    expect(await readHtml(page)).toBe('<p>Er ging.</p>');
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('Wiederholung: nahe Paare deutlich, entfernte (über 10 Wörter) in der blassen Ebene', async ({ page }) => {
    await enterNotebookEdit(page);
    // «Garten» im Abstand 4, «Brunnen» im Abstand 14.
    const html = '<p>Der Garten lag still, im Garten stand ein Brunnen aus grauem Stein, alt und schief, den niemand mehr pflegte oder ansah, nur der Brunnen.</p>';
    await seedCaret(page, html, 'p', 'end');
    await arm(page, { cats: { filler: false, weak: false, long: false, repeat: true } });
    await expect.poll(() => hlTexts(page, 'style-repeat')).toEqual(['Garten', 'Garten']);
    expect(await hlTexts(page, 'style-repeat-far')).toEqual(['Brunnen', 'Brunnen']);
    // Der Popover einer entfernten Marke ist derselbe (Kategorie Wiederholung).
    const tip = await tipAt(page, 'Brunnen');
    await expect(tip).toHaveClass(/style-popover--repeat/);
    await page.keyboard.press('Escape');
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('Hinweistext nennt das Wort in der Schreibweise des Textes', async ({ page }) => {
    await enterNotebookEdit(page);
    await seedCaret(page, '<p>Eigentlich lag er auf dem Sofa, er blieb auf dem Sofa liegen.</p>', 'p', 'end');
    await arm(page);
    await expect.poll(() => hlTexts(page, 'style-repeat')).toEqual(['Sofa', 'Sofa']);
    const msg = (key, n, word) => page.evaluate(([k, n, w]) => (n ? window.__app.tn(k, n, { word: w }) : window.__app.t(k, { word: w })), [key, n, word]);
    let tip = await tipAt(page, 'Sofa');
    await expect(tip.locator('.word-popover__message')).toHaveText(await msg('styleMarks.tip.repeatAfter', 5, 'Sofa'));
    await page.keyboard.press('Escape');
    tip = await tipAt(page, 'Eigentlich');
    await expect(tip.locator('.word-popover__message')).toHaveText(await msg('styleMarks.tip.filler', 0, 'Eigentlich'));
    await page.keyboard.press('Escape');
    await page.evaluate(() => { window.__app.cancelEdit(); });
  });

  test('Wiederholung «In diesem Buch ignorieren»: Grundform fällt im Buch weg, gespeichert je Buch, «Regeln» schaltet sie wieder ein', async ({ page }) => {
    await enterNotebookEdit(page);
    const bookId = await page.evaluate(() => window.Alpine.store('nav').selectedBookId);
    // Globale Einstellung UND wirksamer Wert: das Speichern der Buch-Liste
    // rechnet die wirksamen Werte aus der globalen Einstellung neu.
    await page.evaluate(() => {
      const shell = window.Alpine.store('shell');
      const sm = { ...shell.styleMarks, enabled: true, repWindow: 50, cats: { filler: false, weak: false, long: false, repeat: true } };
      shell.styleMarksGlobal = sm;
      shell.styleMarks = sm;
    });
    try {
      await seedCaret(page, '<p>Der Garten lag still, im Garten blühte nichts, der Baum war kahl, der Baum war alt.</p>', 'p', 'end');
      await expect.poll(() => hlTexts(page, 'style-repeat')).toEqual(['Garten', 'Garten', 'Baum', 'Baum']);

      // Nur bei der Wiederholung steht der Knopf.
      const tip = await tipAt(page, 'Garten');
      await tip.locator('[data-action="ignore-word"]').click();
      await expect(tip).toBeHidden();
      await expect.poll(() => hlTexts(page, 'style-repeat')).toEqual(['Baum', 'Baum']);
      expect(await page.evaluate(() => [...window.Alpine.store('shell').styleRepeatIgnore])).toEqual(['Garten']);
      const saved = await page.evaluate(async (id) => (await (await fetch(`/me/books/${id}/writing-aids`)).json()).writing_aids, bookId);
      expect(saved.repeatIgnore).toEqual(['Garten']);
      expect(saved.styleMarks).toBeUndefined();

      // Wieder einschalten wie der Reiter «Regeln»: Marke kommt zurück.
      await page.evaluate(async (id) => {
        const { setRepeatIgnored } = await import('/js/writing-aids.js');
        await setRepeatIgnored(id, 'garten', false);
      }, bookId);
      await expect.poll(() => hlTexts(page, 'style-repeat')).toEqual(['Garten', 'Garten', 'Baum', 'Baum']);
    } finally {
      await page.evaluate(async (id) => {
        await fetch(`/me/books/${id}/writing-aids`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ writing_aids: null }) });
        window.__app.cancelEdit();
      }, bookId);
    }
  });
});
