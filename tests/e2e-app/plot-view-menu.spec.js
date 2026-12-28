// Ansichts-Menue der Plot-Filterleiste (view-menu.html): die
// Schalter des Arbeitsmodus stehen in einem Menue statt als Haken in der
// Leiste. Gegen die echte App, weil `menu()` und die per User persistierten
// Schalter erst in der gebooteten Karte zusammenspielen.
const { test, expect } = require('../e2e/_helpers/fixtures');

test('plot: Ansichts-Menue schaltet, bleibt dabei offen und zaehlt Abweichungen am Knopf', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  const bookId = await page.evaluate(() => window.Alpine.store('nav').selectedBookId);

  const ids = await page.evaluate(async (bookId) => {
    const post = (url, body) => fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then(r => r.json());
    const act = await post('/plot/acts', { book_id: bookId, name: 'Ansichts-Akt' });
    const beat = await post('/plot/beats', { book_id: bookId, act_id: act.id, titel: 'Ansichts-Beat' });
    const weg = await post('/plot/beats', { book_id: bookId, act_id: act.id, titel: 'Verworfen-Beat', verworfen: 1 });
    return { actId: act.id, beatId: beat.id, wegId: weg.id };
  }, bookId);

  // Geteilter Seed-Stand der App-Suite: Akt samt Beat fallen am Ende wieder weg,
  // die Schalter gehen auf die Grundansicht zurueck (per User persistiert).
  try {
    await page.evaluate(() => window.__app.togglePlotCard());
    const card = page.locator('.card--plot');
    const toggle = card.locator('.view-menu-toggle');
    const panel = card.locator('.view-menu-panel');
    const item = (label) => panel.locator('[role="menuitemcheckbox"]', { hasText: label });
    await expect(toggle).toBeVisible();
    // Die Haken stehen nicht mehr einzeln in der Leiste.
    await expect(card.locator('.filter-bar input[type="checkbox"]')).toHaveCount(0);
    await expect(toggle.locator('.count-badge')).toBeHidden();

    // Auge, Text und Zahl stehen mit gleichem Abstand; der Knopf bleibt so hoch wie seine Nachbarn.
    const geo = await toggle.evaluate((el) => {
      const [icon, text, badge] = [...el.children];
      const shown = badge.style.display;
      badge.style.display = '';
      const r = [icon, text, badge].map(n => n.getBoundingClientRect());
      const out = { gaps: [r[1].left - r[0].right, r[2].left - r[1].right].map(Math.round), h: el.getBoundingClientRect().height,
        bar: el.closest('.filter-bar').querySelector('.combobox-trigger').getBoundingClientRect().height };
      badge.style.display = shown;
      return out;
    });
    expect(geo.gaps).toEqual([6, 6]);
    expect(geo.h).toBeCloseTo(geo.bar, 0);

    await toggle.click();
    await expect(panel).toBeVisible();
    // Ohne archivierte Akte bietet das Menue das Archiv nicht an.
    await expect(item('Archiv')).toBeHidden();

    await item('Nur Titel').click();
    await expect(item('Nur Titel')).toHaveAttribute('aria-checked', 'true');
    await expect(card).toHaveClass(/plot--compact/);
    // Schalter halten das Menue offen — der naechste ist einen Klick entfernt.
    await expect(panel).toBeVisible();
    await item('«im Buch» ausblenden').click();
    await expect(item('«im Buch» ausblenden')).toHaveAttribute('aria-checked', 'true');
    await expect(toggle.locator('.count-badge')).toHaveText('2');

    // Verworfene ausblenden nimmt auch die «N verworfen»-Zeile der Spalte weg.
    const wegToggle = card.locator('.plot-column', { hasText: 'Ansichts-Akt' }).locator('.plot-verworfen-toggle');
    await expect(wegToggle).toBeVisible();
    await item('Verworfene ausblenden').click();
    await expect(wegToggle).toBeHidden();
    await expect(toggle.locator('.count-badge')).toHaveText('3');

    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    // Geschlossen sagt die Zahl am Knopf, dass die Ansicht abweicht.
    await expect(toggle.locator('.count-badge')).toHaveText('3');
  } finally {
    await page.evaluate(async (ids) => {
      const plot = window.Alpine.$data(document.querySelector('.card--plot'));
      plot.setPlotDensity(false);
      plot.plotHideImBuch = false;
      plot.plotHideVerworfen = false;
      await fetch(`/plot/beats/${ids.wegId}`, { method: 'DELETE' });
      await fetch(`/plot/beats/${ids.beatId}`, { method: 'DELETE' });
      await fetch(`/plot/acts/${ids.actId}`, { method: 'DELETE' });
    }, ids);
  }
});
