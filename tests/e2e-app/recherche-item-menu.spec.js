// Recherche-Board: das Aktionsmenue eines Fundstuecks (recherche-item-menu.html)
// muss ganz sichtbar und bedienbar sein, auch wenn sein Container kuerzer ist
// als das Menue — ein kurzer Fund in der aufgeklappten Zeile und eine Liste mit
// einem einzigen Eintrag. Dazu seine Schliessregeln (Scroll,
// Doppelklick), die beide in action-menu.js#openActionMenu liegen. Geometrie-Aussage
// gegen das echte Shell-CSS, darum hier und nicht im Fixture-Harness.
const { test, expect } = require('./_helpers/warm-app');
const { bootApp, selectSeededBook } = require('./_helpers/app');

// Angelegte Fundstuecke wieder abraeumen: alle Specs teilen das Seed-Buch, und
// ein liegengebliebener Fund (etwa der „eingearbeitet"-Fund des Board-Tests)
// verfaelscht die Spalten-Zaehlung in recherche-status.spec.js.
let created = [];
test.afterEach(async ({ page }) => {
  const ids = created;
  created = [];
  if (!ids.length) return;
  await page.evaluate(async (list) => {
    for (const id of list) await fetch(`/research/${id}`, { method: 'DELETE' });
  }, ids).catch(() => {});
});

// Letzter Menueeintrag (Loeschen) per Hit-Test: getroffen wird er nur, wenn
// das Menue weder geklippt noch verdeckt ist.
async function expectMenuFullyUsable(page, menu) {
  await expect(menu).toBeVisible();
  const res = await menu.evaluate((el) => {
    const last = el.querySelector('.context-menu-item--danger');
    const r = last.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const m = el.getBoundingClientRect();
    return {
      hitInside: !!hit && last.contains(hit),
      inViewport: m.top >= 0 && m.bottom <= window.innerHeight && m.left >= 0 && m.right <= window.innerWidth,
    };
  });
  expect(res.inViewport, 'Menue liegt ganz im Viewport').toBe(true);
  expect(res.hitInside, 'letzter Menueeintrag ist nicht geklippt').toBe(true);
}

// Menue oeffnen und die Menue-Aussage pruefen. Wiederholt wird der Klick nur,
// wenn das Menue nicht aufging — die Liste rendert bei laufendem Job
// (Recherche-Wortliste, Scraper) neu, und ein Klick mitten darin erreicht den
// Trigger-Handler nicht. Wichtig ist das Warten zwischen den Versuchen:
// `isVisible()` ohne Wartezeit sieht das Menue noch nicht, ein zweiter Klick
// toggle.zt es im selben Frame wieder zu (action-menu.js, TOGGLE_GRACE_MS). Die
// Geometrie wird danach weiterhin streng geprueft — ein Menue, das gar nicht
// aufgeht, faellt durch.
async function openAndCheckMenu(page, trigger, menu) {
  for (let i = 0; i < 3; i++) {
    await trigger.click();
    if (await menu.waitFor({ state: 'visible', timeout: 2000 }).then(() => true).catch(() => false)) break;
  }
  await expectMenuFullyUsable(page, menu);
}

test('recherche: Aktionsmenue bei kurzem Inhalt nicht geklippt (aufgeklappte Zeile + Liste mit einem Eintrag)', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);

  const itemId = await page.evaluate(async (id) => {
    const list = await fetch(`/research?book_id=${id}&archived=1`).then(r => r.json());
    for (const it of (list.items || list || [])) {
      await fetch(`/research/${it.id}`, { method: 'DELETE' });
    }
    const made = await fetch('/research', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: id, kind: 'note', title: 'Kurz' }),
    }).then(r => r.json());
    return made.id;
  }, bookId);
  created.push(itemId);

  // ── Liste mit einem einzigen Eintrag ──────────────────────────────────────
  await page.evaluate((id) => { location.hash = `#book/${id}/recherche`; }, bookId);
  await expect(page.locator('#recherche-card')).toBeVisible();
  const row = page.locator(`[data-research-id="${itemId}"]`);
  await expect(row).toBeVisible();
  await openAndCheckMenu(page,
    row.locator('.research-item-actions > .icon-btn[aria-haspopup="menu"]'),
    page.locator('.research-item-menu'));
  await page.keyboard.press('Escape');
  await expect(page.locator('.research-item-menu')).toBeHidden();

  // ── Aufgeklappte Zeile eines kurzen Funds (Permalink) ─────────────────────
  await page.evaluate(([b, i]) => { location.hash = `#book/${b}/recherche/${i}`; }, [bookId, itemId]);
  await expect(row.locator('.research-detail')).toBeVisible();
  await openAndCheckMenu(page,
    row.locator('.research-item-actions > .icon-btn[aria-haspopup="menu"]'),
    page.locator('.research-item-menu'));
});

// Scroll-Fall: das Menue haengt an den Viewport-Koordinaten des Triggers
// (actionMenuPos aus dessen Rect), also schliesst es nur, was den Trigger auch bewegt.
// Ein Scroll daneben — eine andere Liste, ein Job-Hinweis, der die Seite um ein
// paar Pixel verschiebt — laesst es verankert; vorher riss es das Menue da
// grundlos zu, mitten im Oeffnungsklick des Users.
test('recherche: Aktionsmenue schliesst nur beim Scroll, der den Trigger bewegt', async ({ page }) => {
  // Niedriger Viewport und ein hoher Hauptbereich (unten), damit die Seite sicher
  // scrollt — sonst waere der Fall "Trigger wandert" nicht herstellbar. Eine Karte mit
  // einem Fund passt ganz ins Fenster, und der Seitenbaum endet immer darin.
  await page.setViewportSize({ width: 1280, height: 500 });
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const itemId = await page.evaluate(async (id) => {
    const made = await fetch('/research', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: id, kind: 'note', title: 'Scroll' }),
    }).then(r => r.json());
    return made.id;
  }, bookId);
  created.push(itemId);

  await page.evaluate((id) => { location.hash = `#book/${id}/recherche`; }, bookId);
  const row = page.locator(`[data-research-id="${itemId}"]`);
  await expect(row).toBeVisible();
  await page.evaluate(() => { document.getElementById('main-content').style.minHeight = '700px'; });
  // Scrollposition mit Spiel nach oben UND unten, damit beide Bewegungen
  // wirklich stattfinden (am Seitenende waere scrollTo ein No-op). Aus dem
  // echten Scrollweg gerechnet, nicht als feste Pixel: der haengt an der Hoehe
  // von Kopf und Karte.
  const maxY = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  expect(maxY, 'Seite muss scrollen, sonst ist der Fall nicht herstellbar').toBeGreaterThan(60);
  await page.evaluate((y) => window.scrollTo(0, y), Math.round(maxY / 3));
  const menu = page.locator('.research-item-menu');
  await openAndCheckMenu(page,
    row.locator('.research-item-actions > .icon-btn[aria-haspopup="menu"]'), menu);

  // Scroll-Ereignis ohne Ortswechsel: der Trigger steht, das Menue bleibt.
  await page.evaluate(() => window.dispatchEvent(new Event('scroll')));
  await page.waitForTimeout(150);
  await expect(menu).toBeVisible();

  // Die Seite selbst scrollt: der Trigger wandert mit, das Menue schliesst.
  await page.evaluate((y) => window.scrollTo(0, y), Math.round((2 * maxY) / 3));
  await expect(menu).toBeHidden();
});

// Doppelklick: zwei Klicks kurz nacheinander sind ein verklickter Doppelklick
// (schnelle Maus, Touch, ein Test-Runner, der eine Aktion wiederholt) und
// KEIN Schliessen — im reinen Toggle faelle das Menue im selben Frame wieder zu.
// Nach der Frist schaltet derselbe Trigger weiterhin normal (action-menu.js,
// TOGGLE_GRACE_MS).
test('recherche: Aktionsmenue ueberlebt einen Doppelklick und schaltet danach', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const itemId = await page.evaluate(async (id) => {
    const made = await fetch('/research', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: id, kind: 'note', title: 'Doppelklick' }),
    }).then(r => r.json());
    return made.id;
  }, bookId);
  created.push(itemId);

  await page.evaluate((id) => { location.hash = `#book/${id}/recherche`; }, bookId);
  const row = page.locator(`[data-research-id="${itemId}"]`);
  await expect(row).toBeVisible();
  const trigger = row.locator('.research-item-actions > .icon-btn[aria-haspopup="menu"]');
  const menu = page.locator('.research-item-menu');
  await trigger.click();
  await expect(menu).toBeVisible();

  // Zweiter Klick ohne Rundenzeit dazwischen (ein echter Doppelklick) — als
  // DOM-Event ausgeloest, damit die Frist nicht von der Maschine abhaengt.
  await trigger.evaluate((el) => el.click());
  await page.waitForTimeout(200);
  await expect(menu).toBeVisible();

  // Nach der Frist ist derselbe Trigger wieder ein Schalter.
  await page.waitForTimeout(400);
  await trigger.click();
  await expect(menu).toBeHidden();
});

// Status-Board: die Karte hebt sich beim Hover per transform an; laeuft beim
// Oeffnen eine Transition nach `none`, ist die Karte waehrenddessen der
// Containing-Block des fixed Menues — es sitzt kartenrelativ weit rechts und
// das Board (overflow-x: auto) blendet kurz einen Scrollbalken ein. Pro Frame
// messen, nicht nur den Endzustand.
test('recherche: Aktionsmenue im Status-Board laesst das Board nicht ueberlaufen', async ({ page }) => {
  // Breit genug, dass die vier Spalten ohne Scroll passen — sonst verschwindet
  // der Ausreisser in der ohnehin vorhandenen Scrollbreite.
  await page.setViewportSize({ width: 1400, height: 900 });
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  // Dritte Spalte: der Fehlversatz ist der Kartenabstand zum Viewport-Rand —
  // in der ersten Spalte zu klein, um ueber den Board-Rand zu ragen.
  const itemId = await page.evaluate(async (id) => {
    const made = await fetch('/research', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: id, kind: 'note', title: 'Board' }),
    }).then(r => r.json());
    await fetch(`/research/${made.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'eingearbeitet' }),
    });
    return made.id;
  }, bookId);
  created.push(itemId);
  await page.evaluate((id) => { location.hash = `#book/${id}/recherche`; }, bookId);
  await page.locator('#recherche-card .entity-view-toggle [role=tab]').nth(1).click();
  const btn = page.locator(`.research-status-card[data-research-card-id="${itemId}"] .research-item-actions > .icon-btn[aria-haspopup="menu"]`);
  await btn.hover();
  await page.waitForTimeout(300);
  // Bei schmalem Viewport laeuft das Board mit vier Spalten ohnehin ueber —
  // Massstab ist der Stand vor dem Klick, nicht null.
  const baseline = await page.evaluate(() => {
    const bd = document.querySelector('.research-status-board');
    return bd.scrollWidth - bd.clientWidth;
  });
  await page.evaluate(() => {
    window.__frames = [];
    const tick = () => {
      const bd = document.querySelector('.research-status-board');
      window.__frames.push(bd.scrollWidth - bd.clientWidth);
      if (window.__frames.length < 30) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await btn.click();
  await page.waitForFunction(() => window.__frames.length >= 30);
  const maxOverflow = await page.evaluate(() => Math.max(...window.__frames));
  expect(maxOverflow, 'Board waechst beim Oeffnen nicht in die Breite').toBeLessThanOrEqual(baseline);
});

test('recherche: Upload aus dem Menü ist ein bedienbarer Eintrag und lädt das Bild hoch', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const itemId = await page.evaluate(async (id) => (await (await fetch('/research', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ book_id: id, kind: 'note', title: 'Mit Bild' }),
  })).json()).id, bookId);
  created.push(itemId);
  await page.evaluate((id) => { location.hash = `#book/${id}/recherche`; }, bookId);
  const row = page.locator(`[data-research-id="${itemId}"]`);
  await expect(row).toBeVisible();
  let uploads = 0;
  await page.route(`**/research/${itemId}/image`, (route) => { uploads++; return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }); });
  await row.locator('.research-item-actions > .icon-btn[aria-haspopup="menu"]').click();
  const entry = page.locator('.research-item-menu').getByRole('menuitem').filter({ has: page.locator('use[href="/icons.svg#image"]') });
  await expect(page.locator('.research-item-menu [role="menuitem"]').first()).toBeFocused();
  // Per Tastatur: ein <label> hätte Enter nicht angenommen.
  // Erst anmelden, dann fokussieren: Playwright fängt den Dialog erst nach einem
  // Umlauf zum Browser ab, ein sofortiges Enter käme unter Last davor.
  const chooser = page.waitForEvent('filechooser');
  await entry.focus();
  await expect(entry).toBeFocused();
  await page.keyboard.press('Enter');
  await (await chooser).setFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('89504e47', 'hex') });
  await expect.poll(() => uploads).toBe(1);
  await expect(page.locator('.research-item-menu')).toBeHidden();
});
