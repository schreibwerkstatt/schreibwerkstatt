// Einzelfaelle aus «plot-*», je Thema ein describe: zusammen in einer Datei, weil sie
// sich so einen App-Start teilen (_helpers/warm-app).
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook, postJson } = require('./_helpers/app');

test.describe('plot-abgleich', () => {
  // «Plan gegen Text» (public/js/book/plot/abgleich.js, partials/plot-abgleich.html): Liste
  // der abweichenden Beats, «so gewollt», Rückfrage vor dem kostenpflichtigen Lauf. Die
  // Prüfungen kommen vom KI-Job — hier in die echte Board-Antwort eingesetzt.
  test('plot: Liste zeigt Abweichungen mit Zitat, «So gewollt» räumt sie weg', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
    const bookId = await page.evaluate(() => window.Alpine.store('nav').selectedBookId);
    const ids = await page.evaluate(async (bookId) => {
      const post = (url, body) => fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }).then(r => r.json());
      const act = await post('/plot/acts', { book_id: bookId, name: 'Abgleich-Akt' });
      const mk = async (titel) => (await post('/plot/beats', { book_id: bookId, act_id: act.id, titel, status: 'im_buch' })).id;
      return { actId: act.id, passt: await mk('Abgleich-passt'), weg: await mk('Abgleich-weg'), anders: await mk('Abgleich-anders') };
    }, bookId);
    const pageId = await page.evaluate(() => window.Alpine.store('nav').pages?.[0]?.id ?? 1);
    const pruefung = {
      [ids.passt]: { ergebnis: 'passt', page_id: pageId, page_name: 'P', satz: null, zitat: 'x' },
      [ids.weg]: { ergebnis: 'nicht_gefunden', page_id: null, page_name: null, satz: null, zitat: null },
      [ids.anders]: { ergebnis: 'abweichung', page_id: pageId, page_name: 'P', satz: 'Geplant war Streit, erzählt wird Schweigen.', zitat: 'Niemand sagte etwas.' },
    };
    await page.route(/\/plot\?book_id=/, async (route) => {
      const res = await route.fetch();
      const json = await res.json();
      json.beats = json.beats.filter(b => pruefung[b.id]).map(b => ({
        ...b, occ_geprueft: pruefung[b.id].ergebnis,
        abgleich: { gewollt: false, veraltet: false, geprueft_at: '2026-01-01T00:00:00.000Z', ...pruefung[b.id] },
      }));
      await route.fulfill({ response: res, json });
    });
    await page.route(/\/plot\/beats\/\d+\/abgleich/, (route) => route.fulfill({ json: { ok: true, gewollt: route.request().postDataJSON().gewollt } }));

    try {
      await page.evaluate(() => window.__app.togglePlotCard());
      await page.locator('.card--plot .plot-view-tabs .tabs-btn').nth(2).click();
      const box = page.locator('.plot-abgleich');
      await expect(box).toBeVisible();
      const stand = box.locator('.plot-check-status');
      await expect(stand).toContainText('2 anders als geplant');
      await box.locator('.collapsible-toggle').click();
      const rows = box.locator('.plot-abgleich-row');
      await expect(rows).toHaveCount(2);
      await expect(rows.nth(0)).toContainText('erzählt wird Schweigen');
      await expect(rows.nth(0).locator('q')).toHaveText('Niemand sagte etwas.');
      await expect(rows.nth(1).locator('.plot-abgleich-beleg')).toBeHidden();
      if (process.env.SHOT) await box.screenshot({ path: process.env.SHOT });

      // Glühbirne: Idee am Abschnitt des Belegs, mit Beat-Titel und Herkunft.
      let idee = null;
      await page.route('**/ideen', (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        idee = route.request().postDataJSON();
        return route.fulfill({ json: { id: 990001, status: 'offen', ...idee } });
      });
      await rows.nth(0).locator('.idee-capture-btn').click();
      await expect(rows.nth(0).locator('.idee-capture-btn')).toHaveClass(/idee-capture-btn--done/);
      expect(idee).toMatchObject({ page_id: pageId, source: { kind: 'plot_abgleich' },
        content: 'Abgleich-anders: Geplant war Streit, erzählt wird Schweigen.\n«Niemand sagte etwas.»' });

      await rows.nth(0).locator('.plot-abgleich-action:visible').click();
      await expect(rows).toHaveCount(1);
      await expect(rows.nth(0)).toContainText('Abgleich-weg');
      await box.locator('.plot-abgleich-more').click();
      await expect(rows).toHaveCount(2);
      await rows.nth(1).locator('.plot-abgleich-action:visible').click();
      await expect(stand).toContainText('2 anders als geplant');

      // Der Lauf kostet Geld: ohne Bestätigung geht kein Request raus.
      let gestartet = false;
      await page.route('**/jobs/plot-abgleich', (route) => { gestartet = true; return route.fulfill({ status: 500, json: {} }); });
      await page.locator('.card--plot .card-header').getByRole('button', { name: /Plan gegen Text|Plan vs. text/ }).click();
      await expect(page.locator('dialog[open]')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      expect(gestartet).toBe(false);
    } finally {
      await page.evaluate((id) => fetch(`/plot/acts/${id}`, { method: 'DELETE' }), ids.actId);
    }
  });

  test('plot: geplante Beats — Rückfrage, Lauf mit eigenem Umfang, Fund auf «im Buch» setzen', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
    const ids = await page.evaluate(async () => {
      const bookId = window.Alpine.store('nav').selectedBookId;
      const post = (url, body) => fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }).then(r => r.json());
      const act = await post('/plot/acts', { book_id: bookId, name: 'Geplant-Akt' });
      const mk = async (titel, status) => (await post('/plot/beats', { book_id: bookId, act_id: act.id, titel, status })).id;
      return { actId: act.id, fund: await mk('Schon-geschrieben', 'geplant'), offen: await mk('Noch-offen', 'geplant'), kahl: await mk('Ohne-Plan', 'im_buch') };
    });
    await page.route(/\/plot\?book_id=/, async (route) => {
      const res = await route.fetch();
      const json = await res.json();
      json.beats = json.beats.filter(b => [ids.fund, ids.offen, ids.kahl].includes(b.id)).map(b => (b.id !== ids.fund ? b : {
        ...b, occ_geprueft: 'passt', occ_count: 1,
        abgleich: { ergebnis: 'passt', page_id: 1, page_name: 'P', satz: null, zitat: 'Da steht es.', gewollt: false, veraltet: false, geprueft_at: '2026-01-01T00:00:00.000Z' },
      }));
      await route.fulfill({ response: res, json });
    });
    try {
      await page.evaluate(() => window.__app.togglePlotCard());
      await page.locator('.card--plot .plot-view-tabs .tabs-btn').nth(2).click();
      const ohne = page.locator('.plot-ohne-plan');
      await page.locator('.plot-abgleich .collapsible-toggle').click();
      await expect(ohne.locator('.card-section-title')).toContainText('1 Beat');
      await expect(ohne.locator('.entity-ref')).toContainText('Ohne-Plan');

      let body = null;
      await page.route('**/jobs/plot-abgleich', (route) => { body = route.request().postDataJSON(); return route.fulfill({ status: 500, json: {} }); });
      const zeile = page.locator('.plot-abgleich-geplant');
      await expect(zeile).toContainText('1');
      await zeile.locator('button').click();
      expect(body).toBeNull();
      await page.locator('dialog[open]').getByRole('button', { name: /Vergleich starten|Start comparison/ }).click();
      await expect.poll(() => body?.geplant).toBe(true);

      const box = page.locator('.plot-abgleich');
      if (!await box.locator('.plot-abgleich-row').first().isVisible()) await box.locator('.collapsible-toggle').click();
      const row = box.locator('.plot-abgleich-row');
      await expect(row).toHaveCount(1);
      await expect(row).toContainText('Schon-geschrieben');
      if (process.env.SHOT) await page.locator('.card--plot').screenshot({ path: process.env.SHOT });
      await row.locator('.plot-abgleich-action:visible').click();
      await expect.poll(() => page.evaluate((id) => fetch(`/plot?book_id=${window.Alpine.store('nav').selectedBookId}`)
        .then(r => r.json()).then(d => d.beats.find(b => b.id === id).status), ids.fund)).toBe('im_buch');
    } finally {
      await page.evaluate((id) => fetch(`/plot/acts/${id}`, { method: 'DELETE' }), ids.actId);
    }
  });
});

test.describe('plot-backlinks', () => {
  // Plot-Rückverweise („Im Plot") in der Detailansicht der Orte-Karte, gegen die
  // ECHTE App.
  //
  // WARUM DIESE SCHICHT: der Smoke öffnet die Orte-Karte, klappt aber kein Detail
  // auf — die Zeile entsteht erst im String-Include innerhalb des x-for. Geprüft wird
  // die Kette Ort anlegen → Beat mit Ort im Board → Karte lädt GET /plot/links →
  // Detail zeigt die Beat-Referenz → Klick springt per Beat-Permalink aufs Board.
  // Figuren- und Szenen-Detail binden dasselbe Fragment + dieselben Methoden ein.

  const ORT = 'Rückverweis-Bahnhof';
  const BEAT = 'Ankunft am Rückverweis-Bahnhof';

  test('Orte-Detail: „Im Plot" listet den verknüpften Beat und springt aufs Board', async ({ page }) => {
    await bootApp(page);
    const bookId = await selectSeededBook(page);

    const ort = await postJson(page, `/locations/${bookId}`, { name: ORT });
    expect(ort.id).toBeTruthy();
    const act = await postJson(page, '/plot/acts', { book_id: bookId, name: 'Rückverweis-Akt' });
    const beat = await postJson(page, '/plot/beats', { book_id: bookId, act_id: act.id, titel: BEAT, location_ids: [ort.id] });
    expect(beat.id).toBeTruthy();

    // Die App-Suite teilt EINEN Seed-Stand: der Akt fällt am Ende wieder weg (seine
    // Beats per CASCADE), sonst schiebt er spätere Board-Specs (plot-dnd) aus dem Bild.
    try {
      await page.evaluate(async (id) => { await window.__app.openOrtById(id); }, ort.id);
      const row = page.locator('.card--orte .plot-backlinks');
      await expect(row).toBeVisible({ timeout: 15000 });
      const ref = row.locator('.entity-ref--beat', { hasText: BEAT });
      await expect(ref).toBeVisible();

      await ref.click();
      await expect(page).toHaveURL(new RegExp(`#book/${bookId}/plot/${beat.id}$`));
      await page.waitForFunction(() => window.__app.showPlotCard === true, null, { timeout: 15000 });
    } finally {
      await page.evaluate((id) => fetch(`/plot/acts/${id}`, { method: 'DELETE' }), act.id);
    }
  });
});

test.describe('plot-edit-focus', () => {
  // Klick auf Akt- oder Strang-Titel in der Plot-Werkstatt: der Cursor steht im
  // Namensfeld. Der geklickte Titel verschwindet dabei aus dem DOM, `$root` findet
  // die Karte danach nicht mehr.
  test('plot: Titel-Klick setzt den Fokus ins Namensfeld (Akt und Strang)', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
    const ids = await page.evaluate(async () => {
      const book_id = window.Alpine.store('nav').selectedBookId;
      const post = (url, body) => fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }).then(r => r.json());
      const act = await post('/plot/acts', { book_id, name: 'Fokus-Akt' });
      const thread = await post('/plot/threads', { book_id, name: 'Fokus-Strang' });
      return { act: act.id, thread: thread.id };
    });
    try {
      await page.evaluate(() => window.__app.togglePlotCard());
      await page.locator('.card--plot .plot-column-title:visible', { hasText: 'Fokus-Akt' }).first().click();
      await expect(page.locator('.card--plot .plot-column-title-input:visible').first()).toBeFocused();
      await page.keyboard.press('Escape');
      await page.locator('.card--plot .plot-swim-lane-name', { hasText: 'Fokus-Strang' }).click();
      await expect(page.locator('.card--plot .plot-thread-name-input:visible').first()).toBeFocused();
    } finally {
      await page.evaluate(async (i) => {
        await fetch(`/plot/threads/${i.thread}`, { method: 'DELETE' });
        await fetch(`/plot/acts/${i.act}`, { method: 'DELETE' });
      }, ids);
    }
  });
});

test.describe('plot-stage-colors', () => {
  // Plot-Stufen tragen dieselben Töne wie die Stufen-Plakette von Ideen und
  // Recherche (DESIGN.md «Stufen-Plakette»): `geplant` = `offen`, `im_buch` =
  // `eingearbeitet`. Kante der Beat-Karte, Segment der Verteilungsleiste und
  // aktiver Status-Reiter lesen `--stage-accent` aus components/stage.css.
  // Gegen die echte App, weil der Ton an der vollen CSS-Kaskade hängt (Layer,
  // Vererbung der Custom Properties von `.stage--<stufe>`).
  async function seed(page) {
    const bookId = await page.evaluate(() => window.Alpine.store('nav').selectedBookId);
    return page.evaluate(async (bookId) => {
      const post = (url, body) => fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then(r => r.json());
      const act = await post('/plot/acts', { book_id: bookId, name: 'Stufen-Akt' });
      const geplant = await post('/plot/beats', { book_id: bookId, act_id: act.id, titel: 'Stufe geplant', status: 'geplant' });
      const imBuch = await post('/plot/beats', { book_id: bookId, act_id: act.id, titel: 'Stufe im Buch', status: 'im_buch' });
      return { actId: act.id, geplant: geplant.id, imBuch: imBuch.id };
    }, bookId);
  }

  // Referenz-Ton: Rahmenfarbe einer Stufen-Plakette der gleichwertigen Ideen-Stufe.
  async function badgeAccent(page, stage) {
    return page.evaluate((stage) => {
      const el = document.createElement('span');
      el.className = `stage-badge stage--${stage}`;
      document.body.appendChild(el);
      const c = getComputedStyle(el).borderTopColor;
      el.remove();
      return c;
    }, stage);
  }

  test('plot: Stufen-Töne der Beats entsprechen der Stufen-Plakette', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
    const ids = await seed(page);
    try {
      await page.evaluate(() => window.__app.togglePlotCard());
      const offen = await badgeAccent(page, 'offen');
      const eingearbeitet = await badgeAccent(page, 'eingearbeitet');
      expect(offen).not.toBe(eingearbeitet);

      const cardOf = (id) => page.locator(`.card--plot .plot-beat[data-beat-id="${id}"]:visible`).first();
      await expect(cardOf(ids.imBuch)).toBeVisible();
      const edge = (loc) => loc.evaluate((el) => getComputedStyle(el).borderLeftColor);
      expect(await edge(cardOf(ids.geplant))).toBe(offen);
      expect(await edge(cardOf(ids.imBuch))).toBe(eingearbeitet);

      // Verteilungsleiste (board-weit): Segment-Fläche = Stufen-Ton.
      const seg = (s) => page.locator(`.card--plot .plot-progress .plot-dist-seg.stage--${s}`).first()
        .evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(await seg('geplant')).toBe(offen);
      expect(await seg('im_buch')).toBe(eingearbeitet);

      // Aktives Status-Segment im Beat-Edit: Rahmen im Stufen-Ton.
      const card = cardOf(ids.imBuch);
      await card.hover();
      await card.locator('.plot-beat-menu-btn').click();
      await page.locator('.card--plot .context-menu[x-ref="actionMenu"] .context-menu-item:visible').first().click();
      const active = card.locator('.plot-status-seg .seg-toggle--active');
      await expect(active).toBeVisible();
      expect(await active.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe(eingearbeitet);
    } finally {
      await page.evaluate((id) => fetch(`/plot/acts/${id}`, { method: 'DELETE' }), ids.actId);
    }
  });
});

test.describe('plot-thread-collapse', () => {
  // Strang-Zeile im Plot-Grid einklappen: gegen die echte App, weil das Ausblenden
  // der Zellen allein an der CSS-Kaskade (tools.css nach swimlane.css) hängt.
  test('plot: Strang einklappen zeigt nur die Beat-Zahl, bleibt gemerkt, Sprung klappt auf', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
    const ids = await page.evaluate(async () => {
      const bookId = window.Alpine.store('nav').selectedBookId;
      const post = (url, body) => fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: bookId, ...body }),
      }).then(r => r.json());
      const act = await post('/plot/acts', { name: 'Falt-Akt' });
      const thread = await post('/plot/threads', { name: 'Falt-Strang' });
      const beat = await post('/plot/beats', { act_id: act.id, thread_id: thread.id, titel: 'Falt-Beat' });
      return { actId: act.id, threadId: thread.id, beatId: beat.id };
    });
    try {
      await page.evaluate(() => window.__app.togglePlotCard());
      const row = page.locator('.card--plot .plot-swim-row', { has: page.locator('.plot-swim-lane-name', { hasText: 'Falt-Strang' }) });
      const beat = row.locator(`[data-beat-id="${ids.beatId}"]`);
      const toggle = row.locator('.plot-thread-collapse');
      await expect(beat).toBeVisible();
      const before = (await row.boundingBox()).height;

      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(beat).toBeHidden();
      await expect(row.locator('.plot-swim-cell-foot').first()).toBeHidden();
      await expect(row.locator('.plot-swim-cell-count', { hasText: '1' })).toBeVisible();
      expect((await row.boundingBox()).height).toBeLessThan(before);

      await page.evaluate(() => window.Alpine.$data(document.querySelector('.card--plot'))._loadCollapsed());
      await expect(beat).toBeHidden();

      await page.evaluate((id) => window.Alpine.$data(document.querySelector('.card--plot')).revealBeatById(id), ids.beatId);
      await expect(beat).toBeVisible();
    } finally {
      await page.evaluate(async (ids) => {
        await fetch(`/plot/beats/${ids.beatId}`, { method: 'DELETE' });
        await fetch(`/plot/threads/${ids.threadId}`, { method: 'DELETE' });
        await fetch(`/plot/acts/${ids.actId}`, { method: 'DELETE' });
      }, ids);
    }
  });
});

test.describe('plot-thread-edit-keys', () => {
  // Strang-Bearbeiten in der Plot-Werkstatt: dieselbe Tastaturbelegung wie der
  // Beat-Edit (public/CLAUDE.md «Edit-Formulare») — Esc verwirft, Ctrl+S speichert
  // und schliesst, Klick daneben speichert. Gegen die echte App, weil `$editKeys`
  // eine Magic der gebooteten Root ist und das Swimlane-Grid erst mit einem Strang
  // erscheint.
  test('plot: Strang-Edit — Esc verwirft, Ctrl+S und Klick daneben speichern', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
    const bookId = await page.evaluate(() => window.Alpine.store('nav').selectedBookId);

    const ids = await page.evaluate(async (bookId) => {
      const post = (url, body) => fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then(r => r.json());
      const act = await post('/plot/acts', { book_id: bookId, name: 'Tasten-Akt' });
      const thread = await post('/plot/threads', { book_id: bookId, name: 'Tasten-Strang' });
      return { actId: act.id, threadId: thread.id };
    }, bookId);
    const serverName = () => page.evaluate(async ({ b, id }) => {
      const r = await fetch(`/plot?book_id=${b}`).then(x => x.json());
      return (r.threads || []).find(t => t.id === id)?.name;
    }, { b: bookId, id: ids.threadId });

    // Geteilter Seed-Stand der App-Suite: Akt und Strang fallen am Ende wieder weg.
    try {
      await page.evaluate(() => window.__app.togglePlotCard());
      const laneName = page.locator('.card--plot .plot-swim-lane-name', { hasText: 'Tasten-Strang' });
      await expect(laneName).toBeVisible();
      const input = page.locator('.card--plot .plot-swim-lane-edit .plot-thread-name-input');
      const openEdit = async () => {
        await page.locator('.card--plot .plot-swim-lane-name', { hasText: /Tasten-Strang/ }).click();
        await input.click();
      };

      await openEdit();
      await input.fill('verworfen');
      await page.keyboard.press('Escape');
      await expect(input).toHaveCount(0);
      expect(await serverName()).toBe('Tasten-Strang');

      await openEdit();
      await input.fill('Tasten-Strang B');
      await page.keyboard.press('Control+s');
      await expect(input).toHaveCount(0);
      await expect.poll(serverName).toBe('Tasten-Strang B');

      await openEdit();
      await input.fill('Tasten-Strang C');
      await page.locator('.card--plot .card-header').first().click({ position: { x: 5, y: 5 } });
      await expect(input).toHaveCount(0);
      await expect.poll(serverName).toBe('Tasten-Strang C');
    } finally {
      await page.evaluate(async (ids) => {
        await fetch(`/plot/threads/${ids.threadId}`, { method: 'DELETE' });
        await fetch(`/plot/acts/${ids.actId}`, { method: 'DELETE' });
      }, ids);
    }
  });
});

test.describe('plot-view-menu', () => {
  // Ansichts-Menue der Plot-Filterleiste (view-menu.html): die
  // Schalter des Arbeitsmodus stehen in einem Menue statt als Haken in der
  // Leiste. Gegen die echte App, weil `menu()` und die per User persistierten
  // Schalter erst in der gebooteten Karte zusammenspielen.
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
});
