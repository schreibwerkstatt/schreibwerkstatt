// Abschnittstitel im Notebook-Editor (`.card-title--input` in editor-notebook.html):
// beim Klick hinein darf das Feld keinen Text abschneiden. Zwei Dinge ändern
// beim Fokus das Polster, ohne dass die Breite des Feldes sich ändert:
//   - `:focus` setzt vertikales Padding (card-shell.css);
//   - der LanguageTool-Dispatcher wickelt das Feld im capture-`focusin` in
//     `.lt-field-wrap`, das rechts Platz für den Badge reserviert — ein Titel
//     knapp an der Zeilenbreite umbricht dann auf eine zweite Zeile.
// Ohne neue Höhenmessung scrollt die Textarea (overflow:hidden) ihren Inhalt
// weg und wirkt niedriger. Nur mit vollem CSS + echtem Template prüfbar.
const { test, expect } = require('@playwright/test');
const { bootApp, selectSeededBook } = require('./_helpers/app.js');

test('Notebook-Titel: Fokus + LanguageTool-Wrap schneiden keinen Text ab', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => {
    await window.__app.selectPage(window.Alpine.store('nav').pages[0]);
  });
  const title = page.locator('#editor-card .card-title--input');
  await expect(title).toBeVisible();
  await expect(title).toBeEnabled();

  // Titel so lang wählen, dass er unfokussiert gerade noch einzeilig ist.
  // Nur lokal am currentPage-Objekt, kein Speichern.
  await page.evaluate(async () => {
    const app = window.__app;
    const el = document.querySelector('#editor-card .card-title--input');
    const tick = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const lineH = parseFloat(getComputedStyle(el).lineHeight);
    let name = 'Abschnitt';
    for (let i = 0; i < 200; i++) {
      app.currentPage.name = name + ' wort';
      await tick();
      if (el.scrollHeight > lineH * 1.5) break;
      name += ' wort';
    }
    app.currentPage.name = name;
    await tick();
  });

  // Wrap so einsetzen wie der Dispatcher: capture-focusin am document,
  // Feld verschieben (blur) und wieder fokussieren. LanguageTool ist im Test aus.
  await page.evaluate(() => {
    document.addEventListener('focusin', (e) => {
      const el = e.target;
      if (!el.matches?.('.card-title--input') || el.parentNode.classList.contains('lt-field-wrap')) return;
      const w = document.createElement('span');
      w.className = 'lt-field-wrap';
      el.before(w);
      w.append(el);
      el.focus({ preventScroll: true });
    }, true);
  });

  const measure = () => title.evaluate((el) => ({
    scrollH: el.scrollHeight, clientH: el.clientHeight, scrollTop: el.scrollTop,
  }));
  const unfocused = await measure();
  expect(unfocused.scrollH, 'unfokussiert passt der Titel').toBeLessThanOrEqual(unfocused.clientH);

  await title.click();
  await expect(title).toBeFocused();
  const focused = await measure();
  expect(focused.scrollTop, 'kein weggescrollter Text').toBe(0);
  expect(focused.scrollH, 'fokussiert passt der Titel ins Feld').toBeLessThanOrEqual(focused.clientH);

  await page.locator('#editor-card .card-subline').click();
  await expect(title).not.toBeFocused();
  const blurred = await measure();
  expect(blurred.scrollTop).toBe(0);
  expect(blurred.scrollH, 'nach dem Blur passt der Titel weiterhin').toBeLessThanOrEqual(blurred.clientH);
});

// Die Höhe ist gemessen, nicht gerechnet: wird das Feld nach der Messung
// schmaler (Gerät gedreht, Knöpfe im Kopf kommen dazu) oder die Schrift lädt
// nach, umbricht ein langer Titel neu — auch ohne Fokus muss er ganz dastehen.
test('Notebook-Titel: langer Titel ist auf Mobile ohne Fokus ganz lesbar', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await bootApp(page);
  await selectSeededBook(page);
  await page.evaluate(async () => {
    const p = window.Alpine.store('nav').pages[0];
    p.name = 'Der erste und letzte Besuch im alten Haus';
    await window.__app.selectPage(p);
  });
  const title = page.locator('#editor-card .card-title--input');
  await expect(title).toHaveValue(/letzte Besuch/);
  const hidden = () => title.evaluate(el => el.scrollHeight - el.clientHeight);
  const lines = () => title.evaluate(el => Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)));
  await expect.poll(hidden).toBeLessThanOrEqual(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(hidden, 'nach dem Drehen ist nichts abgeschnitten').toBeLessThanOrEqual(0);
  await expect(title).not.toBeFocused();
  expect(await lines(), 'der Titel braucht hier mehrere Zeilen').toBeGreaterThan(1);

  // Nachgeladene Schrift: breitere Zeichen bei gleicher Feldbreite.
  await title.evaluate((el) => {
    el.style.letterSpacing = '0.3em';
    document.fonts.dispatchEvent(new Event('loadingdone'));
  });
  await expect.poll(hidden, 'nach dem Schriftwechsel ist nichts abgeschnitten').toBeLessThanOrEqual(0);
});
