// Aktionsmenue (public/js/action-menu.js) gegen die echte App: ⋯-Knopf,
// Rechtsklick und Long-Press oeffnen DASSELBE Menue; Esc schliesst und gibt den
// Fokus zurueck und laesst eine aufgeklappte Zeile darunter offen. Gegen das
// Shell-CSS und den echten Template-Baum, darum e2e-app und kein Harness.
const { test, expect } = require('../e2e/_helpers/fixtures');
const { bootApp, selectSeededBook } = require('./_helpers/app');

const RUN = Date.now();
let cleanup = [];

test.afterAll(async ({ browser }) => {
  if (!cleanup.length) return;
  const page = await browser.newPage();
  try {
    await page.goto('/');
    await page.waitForFunction(() => window.__app && window.Alpine.store('nav').selectedBookId);
    for (const url of cleanup) await page.evaluate((u) => fetch(u, { method: 'DELETE' }), url);
  } finally {
    await page.close();
  }
});

const itemLabels = (menu) => menu.evaluate((el) =>
  [...el.querySelectorAll('.context-menu-item')].filter((i) => i.offsetParent !== null).map((i) => i.textContent.trim()));

test('ideen-karte: Rechtsklick zeigt dasselbe Menue wie der ⋯-Knopf, Esc gibt den Fokus zurueck', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const made = await page.evaluate(async ([id, run]) => {
    const tree = await fetch(`/content/books/${id}/tree`).then((r) => r.json());
    const pageId = tree.chapters?.[0]?.pages?.[0]?.id;
    const idee = await fetch('/ideen', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: id, page_id: pageId, content: `Menue-Probe ${run}` }),
    }).then((r) => r.json());
    return { pageId, ideeId: idee.id };
  }, [bookId, RUN]);
  cleanup.push(`/ideen/${made.ideeId}`);
  await page.evaluate(async (pid) => {
    await window.__app.selectPage(window.Alpine.store('nav').pages.find((p) => p.id === pid));
  }, made.pageId);
  await page.evaluate(() => window.__app.toggleIdeenCard());

  const item = page.locator(`#ideen-card [data-idee-id="${made.ideeId}"]`);
  await expect(item).toBeVisible();
  const trigger = item.locator('.idee-menu button[aria-haspopup="menu"]');
  const menu = page.locator('#ideen-card').locator('xpath=//ancestor::body').locator('.context-menu[x-ref="actionMenu"]:visible');

  await trigger.click();
  await expect(menu).toHaveCount(1);
  // Am ⋯-Knopf keine Ziel-Markierung — der Knopf sitzt in der Zeile.
  await expect(page.locator('[data-menu-target]')).toHaveCount(0);
  const viaButton = await itemLabels(menu);
  expect(viaButton.length).toBeGreaterThan(2);
  // Fokus liegt im Menue (erster Eintrag), Esc schliesst und gibt ihn zurueck.
  await expect.poll(() => menu.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await item.locator('.idee-content').click({ button: 'right' });
  await expect(menu).toHaveCount(1);
  expect(await itemLabels(menu)).toEqual(viaButton);
  // Rechtsklick markiert die Zeile, an der das Menue haengt (action-menu.js).
  await expect(item).toHaveAttribute('data-menu-target', '');
  await expect(page.locator('[data-menu-target]')).toHaveCount(1);
  // An der Maus verankert: der linke Rand liegt beim Klickpunkt, nicht am Knopf.
  const box = await item.locator('.idee-content').boundingBox();
  const mbox = await menu.boundingBox();
  expect(Math.abs(mbox.x - (box.x + box.width / 2))).toBeLessThan(box.width / 2 + 2);
  await page.mouse.click(5, 5);
  await expect(menu).toHaveCount(0);
  await expect(page.locator('[data-menu-target]')).toHaveCount(0);

  // Ein Eintrag, dessen Handler sofort `busy` setzt (Stufenwechsel), schliesst
  // das Menue trotzdem: `:disabled` flippt noch im selben Klick.
  await trigger.click();
  await expect(menu).toHaveCount(1);
  // Die Stufen sind eine Auswahl-Gruppe: genau die aktuelle trägt das Häkchen.
  const stages = menu.getByRole('menuitemradio');
  await expect(stages.first()).toHaveAttribute('aria-checked', 'true');
  await expect(menu.locator('[role="menuitemradio"][aria-checked="true"]')).toHaveCount(1);
  await stages.nth(1).click();
  await expect(menu).toHaveCount(0);
  await expect(item.locator('.idee-status-badge')).not.toHaveClass(/stage--offen/);
});

test('recherche: Long-Press oeffnet das Menue; in der aufgeklappten Zeile schliesst Esc nur das Menue', async ({ browser }) => {
  test.skip(test.info().project.name !== 'chromium', 'CDP-Touch nur in Chromium');
  const ctx = await browser.newContext({ hasTouch: true });
  const page = await ctx.newPage();
  try {
    await bootApp(page);
    const bookId = await selectSeededBook(page);
    const itemId = await page.evaluate(async ([id, run]) => {
      const made = await fetch('/research', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: id, kind: 'note', title: `Menue-Probe ${run}` }),
      }).then((r) => r.json());
      return made.id;
    }, [bookId, RUN]);
    cleanup.push(`/research/${itemId}`);
    await page.evaluate((id) => { location.hash = `#book/${id}/recherche`; }, bookId);
    const row = page.locator(`[data-research-id="${itemId}"]`);
    await expect(row).toBeVisible();
    const menu = page.locator('.research-item-menu');

    // Long-Press auf die Zeile (Touch hat keinen Rechtsklick). Erst ins Bild:
    // CDP-Touch trifft Viewport-Koordinaten.
    await row.scrollIntoViewIfNeeded();
    const box = await row.locator('.research-item-title').boundingBox();
    const x = box.x + 4, y = box.y + box.height / 2;
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await page.waitForTimeout(700);
    await expect(menu).toBeVisible();
    // Long-Press markiert die Zeile wie der Rechtsklick.
    await expect(row).toHaveAttribute('data-menu-target', '');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    // Der nachgereichte Klick klappt die Zeile nicht auf und schliesst das Menue nicht.
    await page.waitForTimeout(250);
    await expect(menu).toBeVisible();
    await expect(row.locator('.research-detail')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();

    // Aufgeklappte Zeile (Permalink): Menue daraus oeffnen. Erst ruhig stellen —
    // der Deep-Link scrollt die Zeile weich ins Bild, und ein Scroll nach dem
    // Oeffnen schliesst das Menue zu Recht. `force` klickt blind auf die
    // Koordinate: vorher abwarten, dass der Knopf aktiv ist, ruhig steht und am
    // Klickpunkt obenauf liegt. Sonst nennt die Meldung, was darueber liegt.
    await page.evaluate(([b, i]) => { location.hash = `#book/${b}/recherche/${i}`; }, [bookId, itemId]);
    await expect(row.locator('.research-detail')).toBeVisible();
    const listBtn = row.locator('.research-item-actions > .icon-btn[aria-haspopup="menu"]');
    const probe = () => listBtn.evaluate((b) => {
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { disabled: b.disabled, x: r.left, y: r.top, onTop: !!hit && b.contains(hit),
        hit: hit ? hit.outerHTML.slice(0, 160) : null };
    });
    await expect.poll(async () => {
      const a = await probe();
      await page.waitForTimeout(150);
      const b = await probe();
      return { ...b, still: a.x === b.x && a.y === b.y };
    }).toMatchObject({ disabled: false, onTop: true, still: true });
    await listBtn.click({ force: true });
    await expect(menu).toBeVisible();
    // Esc schliesst das Menue (und nur das): die Zeile bleibt aufgeklappt.
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(row.locator('.research-detail')).toBeVisible();
  } finally {
    await ctx.close();
  }
});

// Das Menue ist `position: fixed`: am rechten Rand darf seine Breite nicht an
// `left` haengen, sonst misst der ResizeObserver, rueckt nach links, das Menue
// wird breiter, er misst erneut — es waechst sichtbar ueber mehrere Frames, und
// der Browser meldet «ResizeObserver loop …».
test('ideen-karte: Menue am rechten Rand steht mit langem Ideentext sofort in voller Breite', async ({ page }) => {
  await bootApp(page);
  const bookId = await selectSeededBook(page);
  const made = await page.evaluate(async ([id, run]) => {
    const tree = await fetch(`/content/books/${id}/tree`).then((r) => r.json());
    const pageId = tree.chapters?.[0]?.pages?.[0]?.id;
    const idee = await fetch('/ideen', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book_id: id, page_id: pageId, content: `Menue-Breite ${run} ${'langer Ideentext mit vielen Woertern '.repeat(6)}` }),
    }).then((r) => r.json());
    return { pageId, ideeId: idee.id };
  }, [bookId, RUN]);
  cleanup.push(`/ideen/${made.ideeId}`);
  await page.evaluate(async (pid) => {
    await window.__app.selectPage(window.Alpine.store('nav').pages.find((p) => p.id === pid));
  }, made.pageId);
  await page.evaluate(() => window.__app.toggleIdeenCard());
  const trigger = page.locator(`#ideen-card [data-idee-id="${made.ideeId}"] .idee-menu button[aria-haspopup="menu"]`);
  await expect(trigger).toBeVisible();

  const seen = await trigger.evaluate((btn) => new Promise((resolve) => {
    // Knopf an den rechten Fensterrand, wie in der Split-Ansicht.
    // Verschoben um den gemessenen Rest: ein Vorfahre kann Bezugsrahmen sein.
    const rest = window.innerWidth - 12 - btn.getBoundingClientRect().right;
    Object.assign(btn.style, { position: 'relative', left: `${rest}px` });
    const loops = [];
    const onError = (e) => { if (/ResizeObserver loop/.test(e.message || '')) loops.push(e.message); };
    window.addEventListener('error', onError);
    const widths = [];
    const triggerRight = btn.getBoundingClientRect().right;
    btn.click();
    let frames = 0;
    const tick = () => {
      const menu = [...document.querySelectorAll('.context-menu[x-ref="actionMenu"]')].find((m) => m.offsetWidth);
      if (menu) widths.push(menu.offsetWidth);
      if (++frames < 30) { requestAnimationFrame(tick); return; }
      window.removeEventListener('error', onError);
      resolve({ loops, widths, triggerRight, viewport: window.innerWidth });
    };
    requestAnimationFrame(tick);
  }));
  // Voraussetzung der Probe: der Knopf steht wirklich am rechten Rand.
  expect(seen.viewport - seen.triggerRight).toBeLessThan(40);
  expect(seen.widths.length).toBeGreaterThan(5);
  expect([...new Set(seen.widths)]).toHaveLength(1);
  expect(seen.loops).toEqual([]);
});

test('Menüeintrag und Klapp-Knopf mit Zähler bleiben linksbündig', async ({ page }) => {
  await bootApp(page);
  // Echte Klassen im Shell-CSS: der Zähler (auch ausgeblendet) darf nicht zentrieren.
  const offsets = await page.evaluate(() => {
    const box = document.createElement('div');
    box.style.width = '400px';
    const icon = '<svg class="icon"></svg>';
    const badge = '<span class="count-badge" style="display:none">3</span>';
    box.innerHTML = ['', badge].map((b) =>
      `<button class="context-menu-item context-menu-item--icon">${icon}<span>Ideen</span>${b}</button>`
      + `<button class="collapsible-toggle" style="width:100%"><span>Zu prüfen</span>${b}</button>`).join('');
    document.body.append(box);
    const out = [...box.children].map((b) => Math.round(b.firstElementChild.getBoundingClientRect().left - b.getBoundingClientRect().left));
    box.remove();
    return out;
  });
  expect(offsets.slice(2)).toEqual(offsets.slice(0, 2));
});
