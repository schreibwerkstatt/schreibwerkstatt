// Beat-Karte: wo die Aktionen liegen und was die Karte NICHT überdecken darf.
//
// Die Aktionen liegen im Aktionsmenü (⋯ am Ende der Kopfzeile, Rechtsklick,
// Long-Press — plot-actions-menu.html) und im Beat-Edit, nie als Hover-Overlay
// auf der Karte: als Overlay lagen sie genau auf den Badges der Kopfzeile
// (Textstellen-Chip, Konflikt-Warnung) — der Klick aufs Chip traf dann das
// Löschen-Icon. Der ⋯-Knopf steht darum im Fluss der Zeile. Gegen die echte App,
// weil die Mechanik am vollen CSS hängt (components/hover-reveal.css + plot/board.css).
const { test, expect } = require('./_helpers/warm-app');

// Akt + Beat anlegen; der Akt fällt am Ende wieder weg (seine Beats per CASCADE).
async function seedBeat(page, titel, status = 'geplant') {
  const bookId = await page.evaluate(() => window.Alpine.store('nav').selectedBookId);
  return page.evaluate(async ({ bookId, titel, status }) => {
    const post = (url, body) => fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then(r => r.json());
    const act = await post('/plot/acts', { book_id: bookId, name: 'Aktionen-Akt' });
    const beat = await post('/plot/beats', { book_id: bookId, act_id: act.id, titel, status });
    return { actId: act.id, beatId: beat.id };
  }, { bookId, titel, status });
}

// Der Beat kann im flachen Board ODER im Akte×Stränge-Grid stehen (die Suite
// teilt einen Seed-Stand, in dem ein Strang liegen bleiben kann) — deshalb wird
// die SICHTBARE Karte genommen, nicht die erste im DOM.
async function openPlotCard(page, beatId) {
  await page.evaluate(() => window.__app.togglePlotCard());
  const card = page.locator(`.card--plot .plot-beat[data-beat-id="${beatId}"]:visible`).first();
  await expect(card).toBeVisible();
  return card;
}

test('plot: Die Beat-Karte trägt nur den ⋯-Knopf, das Menü bietet Bearbeiten zuerst und Löschen zuletzt', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  const ids = await seedBeat(page, 'Aktionen-Beat');

  // Die App-Suite teilt EINEN Seed-Stand: der Akt fällt am Ende wieder weg (seine
  // Beats per CASCADE), sonst schiebt er spätere Board-Specs (plot-dnd) aus dem Bild.
  try {
    const card = await openPlotCard(page, ids.beatId);
    // Kein Overlay: genau ein Icon-Knopf in der Ansicht, der Menü-Trigger.
    await expect(card.locator('.plot-beat-actions')).toHaveCount(0);
    await expect(card.locator('.plot-beat-view .icon-btn')).toHaveCount(1);
    const trigger = card.locator('.plot-beat-menu-btn');
    await card.hover();
    await trigger.click();
    const menu = page.locator('.card--plot .context-menu[x-ref="actionMenu"]');
    await expect(menu).toBeVisible();
    const items = menu.locator('.context-menu-item:visible');
    await expect(items.first()).toContainText(/Bearbeiten|Edit/);
    await expect(items.last()).toHaveClass(/context-menu-item--danger/);
    // «Bearbeiten» öffnet den Beat-Edit.
    await items.first().click();
    await expect(card.locator('.plot-beat-edit')).toBeVisible();
    // Im Bearbeiten-Modus kein Menü (nativer Rechtsklick des Textfelds).
    await card.locator('.plot-beat-edit-titel').click({ button: 'right' });
    await expect(menu).toBeHidden();
  } finally {
    await page.evaluate((id) => fetch(`/plot/acts/${id}`, { method: 'DELETE' }), ids.actId);
  }
});

test('plot: Verwerfen und Löschen stehen im Beat-Edit', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  const ids = await seedBeat(page, 'Aktionen-Beat');
  const bookId = await page.evaluate(() => window.Alpine.store('nav').selectedBookId);

  try {
    const card = await openPlotCard(page, ids.beatId);
    await card.locator('.plot-beat-title').first().click();
    const edit = card.locator('.plot-beat-edit');
    await expect(edit).toBeVisible();
    await expect(edit.locator('.plot-beat-discard')).toBeVisible();
    await expect(edit.locator('.plot-beat-delete')).toBeVisible();

    // Ungespeicherte Änderung im Edit: Verwerfen schliesst das Panel und muss
    // sie vorher speichern, sonst ginge sie mit dem Panel verloren.
    await edit.locator('.plot-beat-edit-titel').fill('Aktionen-Beat geändert');

    // Verwerfen persistiert das Flag (eigene Achse, kein Status).
    await edit.locator('.plot-beat-discard').click();
    const stored = () => page.evaluate(async ({ beatId, bookId }) => {
      const board = await fetch(`/plot?book_id=${bookId}`).then(r => r.json());
      const b = (board.beats || []).find(x => x.id === beatId);
      return { verworfen: b?.verworfen || 0, titel: b?.titel };
    }, { beatId: ids.beatId, bookId });
    await expect.poll(stored).toEqual({ verworfen: 1, titel: 'Aktionen-Beat geändert' });
    // Ein verworfener Beat verlässt das Board (pro Akt eingeklappt) — und der
    // offene Edit-Zustand geht mit (keine Verfassung ohne Karte).
    await expect(page.locator(`.card--plot .plot-beat[data-beat-id="${ids.beatId}"]:visible`)).toHaveCount(0);
  } finally {
    await page.evaluate((id) => fetch(`/plot/acts/${id}`, { method: 'DELETE' }), ids.actId);
  }
});

test('plot: Der Textstellen-Chip zeigt die Zahl und öffnet das Fundstellen-Popover', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  // Der Beat-Titel steht woertlich im Seed-Text ("Als Gregor Samsa eines Morgens…"),
  // damit der Anker-Lauf (ohne Embedding-Backend: FTS ueber den Titel) eine
  // Fundstelle findet — so bekommt die Karte den Textstellen-Chip.
  const ids = await seedBeat(page, 'Gregor Samsa', 'im_buch');
  const bookId = await page.evaluate(() => window.Alpine.store('nav').selectedBookId);

  try {
    const anchored = await page.evaluate(async (bookId) => {
      const post = (url, body) => fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then(r => r.json());
      const job = await post('/jobs/beat-anchor', { book_id: bookId });
      if (!job.jobId) return { ok: false, reason: 'no job' };
      for (let i = 0; i < 50; i++) {
        await new Promise(r => setTimeout(r, 300));
        const j = await fetch(`/jobs/${job.jobId}`).then(r => r.json());
        if (j.status === 'done') return { ok: true, occurrences: j.result?.occurrences };
        if (j.status === 'error' || j.status === 'cancelled') return { ok: false, reason: j.status, error: j.error };
      }
      return { ok: false, reason: 'timeout' };
    }, bookId);
    expect(anchored.ok, `Anker-Lauf: ${JSON.stringify(anchored)}`).toBe(true);

    const card = await openPlotCard(page, ids.beatId);
    const chip = card.locator('.plot-beat-anchor--confirmed').first();
    await expect(chip).toBeVisible();
    // Die Zahl der Fundstellen steht im Chip.
    await expect(chip).toHaveText(/^[1-9]\d*$/);

    // Der Chip ist frei: nichts liegt ueber ihm, der Klick oeffnet das Popover.
    await chip.scrollIntoViewIfNeeded();
    const covered = await chip.evaluate(el => {
      const b = el.getBoundingClientRect();
      const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
      return top !== el ? (top.className || top.tagName) : '';
    });
    expect(covered).toBe('');

    await chip.click();
    const popover = page.locator('.plot-occ-popover');
    await expect(popover).toBeVisible();
    await expect(popover.locator('.plot-occ-item').first()).toBeVisible();
  } finally {
    await page.evaluate((id) => fetch(`/plot/acts/${id}`, { method: 'DELETE' }), ids.actId);
  }
});

test('plot: Das rote Badge sucht die wahrscheinlichsten Stellen und springt dorthin', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  const ids = await seedBeat(page, 'Xylophonkonzert im Orbit', 'im_buch');
  // Der Testserver hat kein Embedding-Backend: Board-Zustand und Suchantwort gestellt.
  let release;
  const gate = new Promise(r => { release = r; });
  await page.route(`**/plot/beats/${ids.beatId}/candidates`, async (route) => {
    await gate;
    await route.fulfill({ json: { available: true, candidates: [
      { page_id: 1, page_name: 'Erste Stelle', snippet: 'Ein Auszug aus dem Text.' },
      { page_id: 2, page_name: 'Zweite Stelle', snippet: 'Noch ein Auszug.' },
    ] } });
  });
  await page.route('**/plot?book_id=*', async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    json.beatAnchor = { ...json.beatAnchor, ranAt: '2026-01-01T00:00:00.000Z', stale: false };
    await route.fulfill({ response: res, json });
  });

  try {
    const card = await openPlotCard(page, ids.beatId);
    const badge = card.locator('button.plot-beat-anchor--drift');
    await expect(badge).toBeVisible();
    await badge.click();
    const popover = page.locator('.plot-occ-popover');
    await expect(popover).toBeVisible();
    await expect(popover.locator('.plot-occ-candidates')).toHaveAttribute('aria-busy', 'true');
    release();
    await expect(popover.locator('.plot-occ-item')).toHaveCount(2);
    await expect(popover.locator('.plot-occ-item').first()).toBeFocused();
    await expect(badge).toBeVisible(); // Kandidaten sind kein Beleg
    const box = await popover.boundingBox();
    const vp = page.viewportSize();
    expect(box.y + box.height).toBeLessThanOrEqual(vp.height);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await page.evaluate(() => { window.__app.gotoPageById = (id) => { window.__jump = id; }; });
    await popover.locator('.plot-occ-item').first().click();
    await expect(popover).toBeHidden();
    expect(await page.evaluate(() => window.__jump)).toBe(1);
  } finally {
    await page.evaluate((id) => fetch(`/plot/acts/${id}`, { method: 'DELETE' }), ids.actId);
  }
});

test('plot: Beat-Edit hat den Fokus, gibt ihn zurück, und Cmd+Z verwirft keinen offenen Entwurf', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  const ids = await seedBeat(page, 'Fokus-Beat');
  try {
    const card = await openPlotCard(page, ids.beatId);
    const title = card.locator('.plot-beat-title').first();
    const field = card.locator('.plot-beat-edit-titel');
    await title.click();
    await expect(field).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(field).toHaveCount(0);
    await expect(title).toBeFocused();

    // Ein Schritt im Verlauf, dann ein Entwurf ohne Fokus im Panel.
    await title.click();
    await field.fill('Fokus-Beat 2');
    await page.keyboard.press('Enter');
    await expect(title).toHaveText('Fokus-Beat 2');
    await expect(title).toBeFocused();
    await title.click();
    await card.locator('.plot-beat-edit-desc').fill('ungespeichert');
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('ControlOrMeta+z');
    // Den Text selbst nimmt der Browser zurück (natives Undo); das Board bleibt stehen.
    await page.waitForTimeout(300);
    await expect(field).toHaveValue('Fokus-Beat 2');
    await field.press('Escape');
    await expect(title).toHaveText('Fokus-Beat 2');
  } finally {
    await page.evaluate((id) => fetch(`/plot/acts/${id}`, { method: 'DELETE' }), ids.actId);
  }
});

test('plot: Neuer Beat — Drücken auf «Abbrechen» nimmt dem Feld den Fokus nicht, ein Filter meldet Ausgeblendetes', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
  const ids = await seedBeat(page, 'Filter-Beat');
  try {
    const card = await openPlotCard(page, ids.beatId);
    const column = page.locator(`.card--plot .plot-beats[data-act-id="${ids.actId}"]:visible`).first().locator('xpath=..');
    await column.locator('.plot-add-beat-btn').first().click();
    const input = column.locator('.plot-add-beat-input');
    await input.fill('Nicht anlegen');
    // Safari gibt Knöpfen beim Klick keinen Fokus: ein Blur ohne relatedTarget legte den Beat an.
    const cancel = column.locator('.plot-add-beat-actions [data-hotkey="cancel"]');
    await cancel.hover();
    await page.mouse.down();
    await expect(input).toBeFocused();
    await page.mouse.up();
    await expect(input).toHaveCount(0);

    await page.locator('.card--plot .filter-search-input').fill('Filter-Beat');
    await expect(page.locator('.card--plot .filter-count')).toContainText('1 /');
    await column.locator('.plot-add-beat-btn').first().click();
    await input.fill('Versteckter');
    await page.keyboard.press('Enter');
    const hint = page.locator('.card--plot .plot-hidden-new');
    await expect(hint).toContainText('Versteckter');
    await hint.locator('button').click();
    await expect(hint).toBeHidden();
    await expect(column.locator('.plot-beat-title', { hasText: 'Versteckter' })).toBeVisible();
    await expect(card).toBeVisible();
  } finally {
    await page.evaluate((id) => fetch(`/plot/acts/${id}`, { method: 'DELETE' }), ids.actId);
  }
});
