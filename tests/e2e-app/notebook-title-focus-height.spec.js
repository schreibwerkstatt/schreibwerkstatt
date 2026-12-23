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
      w.className = 'lt-field-wrap lt-field-wrap--textarea';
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
