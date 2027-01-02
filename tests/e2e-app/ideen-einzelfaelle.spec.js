// Einzelfaelle aus «ideen-*», je Thema ein describe: zusammen in einer Datei, weil sie
// sich so einen App-Start teilen (_helpers/warm-app).
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook, postJson } = require('./_helpers/app');

test.describe('ideen-cross-feature', () => {
  // Ideen in den anderen Ansichten, gegen die ECHTE App.
  //
  // WARUM DIESE SCHICHT: alle drei Stellen entstehen erst im gebooteten Template-Baum
  // (String-Includes in x-for, Partial-Platzhalter der Buchübersicht) — der Smoke
  // öffnet die Karten, klappt aber weder einen Strang noch eine Werkstatt-Figur auf
  // und legt keine Ideen an.
  //
  // Geprüfte Invarianten:
  //   1. Buchübersicht: Kachel „Ideen" zählt die offenen Ideen.
  //   2. Plot-Grid: eine Idee am Strang erscheint als Referenz im Strang-Kopf.
  //   3. Figuren-Werkstatt: eine Idee an der Werkstatt-Figur erscheint in der Titelzeile.

  const IDEE_STRANG = 'Strang-Pendenz: Wendepunkt fehlt';
  const IDEE_FIGUR = 'Figur-Pendenz: Bogen klären';

  test('Ideen erscheinen in Buchübersicht, Strang-Kopf und Werkstatt-Figur', async ({ page }) => {
    await bootApp(page);
    const bookId = await selectSeededBook(page);

    const act = await postJson(page, '/plot/acts', { book_id: bookId, name: 'Ideen-Akt' });
    const thread = await postJson(page, '/plot/threads', { book_id: bookId, name: 'Ideen-Strang' });
    await postJson(page, '/plot/beats', { book_id: bookId, act_id: act.id, thread_id: thread.id, titel: 'Beat im Strang' });
    const draft = await postJson(page, `/draft-figures/${bookId}`, { name: 'Ideen-Figur' });
    const i1 = await postJson(page, '/ideen', { book_id: bookId, content: IDEE_STRANG });
    const i2 = await postJson(page, '/ideen', { book_id: bookId, content: IDEE_FIGUR });
    expect(thread.id && draft.id && i1.id && i2.id).toBeTruthy();
    await postJson(page, `/ideen/${i1.id}/links`, { target_kind: 'thread', target_id: thread.id });
    await postJson(page, `/ideen/${i2.id}/links`, { target_kind: 'draft', target_id: draft.id });

    // Die App-Suite teilt EIN Seed-Buch: ein liegengebliebener Strang schaltet die
    // Plot-Werkstatt auf das Grid um, und spaetere Specs (plot-beat-actions) suchen
    // ihren Beat im dann ausgeblendeten flachen Board.
    try {
      // 1. Buchübersicht
      await page.evaluate(async () => { await window.__app.toggleBookOverviewCard(); });
      const tile = page.locator('.overview-tile', { has: page.locator('.overview-tile-label', { hasText: /^Ideen$/ }) });
      await expect(tile).toBeVisible({ timeout: 15000 });
      await expect(tile.locator('.overview-fig-count')).not.toHaveText('0');

      // 2. Plot-Grid: Strang-Kopf
      await page.evaluate(async () => { await window.__app.togglePlotCard(); });
      const laneIdea = page.locator('.plot-swim-lane-text .idee-backlinks .entity-ref', { hasText: 'Wendepunkt fehlt' });
      await expect(laneIdea).toBeVisible({ timeout: 15000 });

      // 3. Figuren-Werkstatt: Titelzeile
      await page.evaluate(async (id) => { await window.__app.openWerkstattDraftById(id); }, draft.id);
      const draftIdea = page.locator('.werkstatt-detail-titlebar .idee-backlinks .entity-ref', { hasText: 'Bogen klären' });
      await expect(draftIdea).toBeVisible({ timeout: 15000 });
    } finally {
      await page.evaluate(async (ids) => {
        const del = (u) => fetch(u, { method: 'DELETE' }).catch(() => {});
        await del(`/ideen/${ids.i1}`);
        await del(`/ideen/${ids.i2}`);
        await del(`/plot/acts/${ids.act}`);
        await del(`/plot/threads/${ids.thread}`);
        await del(`/draft-figures/${ids.draft}`);
      }, { i1: i1.id, i2: i2.id, act: act.id, thread: thread.id, draft: draft.id });
    }
  });
});

test.describe('ideen-due', () => {
  // Fälligkeit im Ideen-Board gegen die ECHTE App: Aktionsmenü → Picker-Popover
  // → Plakette auf der Karte, «überfällig» samt Chip, Spalte «Fällig» in der
  // Liste. Nichts gestubbt — der Termin geht durch PATCH /ideen/:id und steht
  // danach in der DB. Räumt seine Ideen wieder weg (siehe ideen-board.spec.js:
  // spätere Specs zählen Spalten).
  const made = [];

  test.afterEach(async ({ page }) => {
    if (!made.length) return;
    await page.evaluate((ids) => Promise.all(ids.map(id => fetch(`/ideen/${id}`, { method: 'DELETE' }))), made.splice(0));
  });

  test('ideen-due: Termin setzen im Board, überfällig markiert und filterbar, Liste sortiert', async ({ page }) => {
    await bootApp(page);
    const bookId = await selectSeededBook(page);

    const ids = await page.evaluate(async (id) => {
      const tree = await fetch(`/content/books/${id}/tree`).then(r => r.json());
      const pageId = tree.chapters?.[0]?.pages?.[0]?.id;
      const post = (payload) => fetch('/ideen', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: id, page_id: pageId, ...payload }),
      }).then(r => r.json());
      const a = await post({ content: 'Fälligkeit über das Menü setzen' });
      const b = await post({ content: 'Längst überfällige Pendenz', due_date: '2020-01-15' });
      return { a: a.id, b: b.id, pageId };
    }, bookId);
    made.push(ids.a, ids.b);
    expect(ids.pageId, 'Seed-Buch braucht eine Seite in einem Kapitel').toBeTruthy();

    await page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId);
    const card = page.locator('#ideen-board-card');
    await expect(card).toBeVisible();

    // ── Überfällig: Plakette rot, Chip zählt und filtert ────────────────────
    const cardB = card.locator(`[data-idee-card-id="${ids.b}"]`);
    await expect(cardB.locator('.idee-due.idee-due--overdue')).toBeVisible();
    const chip = card.locator('.ideen-board-overdue-filter');
    await expect(chip).toContainText('1');
    await chip.click();
    await expect(card.locator(`[data-idee-card-id="${ids.a}"]`)).toHaveCount(0);
    await expect(cardB).toBeVisible();
    await chip.click();

    // ── Setzen über das Aktionsmenü → Picker-Popover ────────────────────────
    const cardA = card.locator(`[data-idee-card-id="${ids.a}"]`);
    await expect(cardA.locator('.idee-due')).toBeHidden();
    await cardA.hover();
    await cardA.getByRole('button', { name: 'Aktionen' }).click();
    await page.locator('.context-menu:visible').getByRole('menuitem', { name: /Fälligkeit setzen/ }).click();
    const pop = page.locator('.idee-due-popover');
    await expect(pop).toBeVisible();
    await pop.locator('input[type="date"]').fill('2099-06-30');
    await pop.getByRole('button', { name: 'Speichern' }).click();
    await expect(pop).toBeHidden();
    await expect(cardA.locator('.idee-due')).toBeVisible();
    await expect(cardA.locator('.idee-due')).not.toHaveClass(/idee-due--overdue/);

    const persisted = await page.evaluate(async (id) => {
      const data = await fetch(`/ideen/board?book_id=${id}`).then(r => r.json());
      return Object.fromEntries(data.ideen.map(i => [i.id, i.due_date]));
    }, bookId);
    expect(persisted[ids.a]).toBe('2099-06-30');

    // ── Liste: Spalte «Fällig», aufsteigend → überfällige zuerst ────────────
    await card.getByRole('tab', { name: 'Liste' }).click();
    const head = card.locator('.ideen-list th', { hasText: 'Fällig' });
    await head.click();
    const order = await card.locator('.ideen-list tbody tr').evaluateAll(
      (rows) => rows.map(r => Number(r.dataset.ideeRowId)));
    expect(order.indexOf(ids.b)).toBeLessThan(order.indexOf(ids.a));
    await expect(card.locator(`tr[data-idee-row-id="${ids.b}"] .idee-due--overdue`)).toBeVisible();

    // ── Entfernen über die Plakette ─────────────────────────────────────────
    await card.locator(`tr[data-idee-row-id="${ids.a}"] .idee-due`).click();
    await expect(pop).toBeVisible();
    await pop.getByRole('button', { name: 'Entfernen' }).click();
    await expect(card.locator(`tr[data-idee-row-id="${ids.a}"] .idee-due`)).toBeHidden();
    await card.getByRole('tab', { name: 'Raster' }).click();
  });
});

test.describe('ideen-edit-autosize', () => {
  // Edit-Feld einer Idee gegen die ECHTE App, auf beiden Oberflaechen (Ideen-Board
  // und Ideen-Karte neben dem Editor): beim Wechsel in den Edit-Modus bleibt eine
  // lange Idee lesbar — das Feld waechst mit dem Inhalt statt den Text auf drei
  // Zeilen zu stauchen, und der Cursor steht schon darin.
  //
  // Geometrie haengt am vollen CSS (`field-sizing` bzw. JS-Fallback, Spaltenbreite
  // des Boards) — darum hier und nicht im Fixture-Harness.
  const LONG = [
    'Im dritten Kapitel muss klarer werden, warum Anna den Brief nicht sofort öffnet. Bisher wirkt es wie Zufall – eigentlich sollte die Angst vor der Nachricht ihres Vaters spürbar sein.',
    'Idee: eine kurze Rückblende an den Tag, an dem er gegangen ist, ca. eine halbe Seite. Dabei auf den Geruch von Tabak achten (Motiv aus Kap. 1) und den Regen nicht schon wieder bemühen.',
    'Offene Frage: weiss Lukas zu diesem Zeitpunkt schon von dem Brief?',
  ].join('\n\n');

  // Das Feld zeigt den ganzen Text ohne inneres Scrollen und ist mindestens so
  // hoch wie der Lesetext vorher (kleine Toleranz fuer Rand/Innenabstand).
  async function expectGrownAndFocused(input, readHeight) {
    await expect(input).toBeFocused();
    const m = await input.evaluate(el => ({ h: el.getBoundingClientRect().height, sh: el.scrollHeight, ch: el.clientHeight }));
    expect(m.sh).toBeLessThanOrEqual(m.ch + 1);
    expect(m.h).toBeGreaterThanOrEqual(readHeight * 0.9);
  }

  let createdId = null;

  test.afterEach(async ({ page }) => {
    if (createdId) await page.evaluate((id) => fetch(`/ideen/${id}`, { method: 'DELETE' }), createdId);
    createdId = null;
  });

  test('ideen: Edit-Feld waechst mit langer Idee — Board und Karte', async ({ page }) => {
    await bootApp(page);
    const bookId = await selectSeededBook(page);
    const made = await page.evaluate(async ({ id, content }) => {
      const tree = await fetch(`/content/books/${id}/tree`).then(r => r.json());
      const pageId = tree.chapters[0].pages[0].id;
      const row = await fetch('/ideen', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: id, page_id: pageId, content }),
      }).then(r => r.json());
      return { pageId, ideeId: row.id };
    }, { id: bookId, content: LONG });
    createdId = made.ideeId;

    // ── Ideen-Board ─────────────────────────────────────────────────────────
    await page.evaluate((id) => { location.hash = `#book/${id}/ideen`; }, bookId);
    const boardCard = page.locator(`#ideen-board-card [data-idee-card-id="${made.ideeId}"]`);
    await expect(boardCard).toBeVisible();
    const boardRead = await boardCard.locator('.idee-board-text').evaluate(el => el.getBoundingClientRect().height);
    await boardCard.locator('.idee-board-text').click();
    await expectGrownAndFocused(boardCard.locator('.idee-edit-input'), boardRead);
    // Waehrend des Bearbeitens weicht der Menue-Knopf neben dem Feld.
    await expect(boardCard.locator('.idee-board-card-menu')).toBeHidden();
    await page.keyboard.press('Escape');

    // ── Ideen-Karte neben dem Editor ────────────────────────────────────────
    await page.evaluate(async (pid) => {
      await window.__app.selectPage(window.Alpine.store('nav').pages.find(p => p.id === pid));
    }, made.pageId);
    await page.evaluate(() => window.__app.toggleIdeenCard());
    const item = page.locator(`#ideen-card [data-idee-id="${made.ideeId}"]`);
    await expect(item).toBeVisible();
    const cardRead = await item.locator('.idee-content').evaluate(el => el.getBoundingClientRect().height);
    await item.locator('.idee-menu button[aria-haspopup="menu"]').click();
    await page.getByRole('menuitem', { name: 'Bearbeiten' }).click();
    await expectGrownAndFocused(item.locator('.idee-edit-input'), cardRead);
  });
});
